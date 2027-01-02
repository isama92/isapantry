from fastapi import APIRouter, HTTPException, Response, status
from sqlalchemy import delete, select

from app.api.deps import ClientIp, CurrentUser, RedisDep, SessionDep, SessionToken
from app.api.responses import THROTTLED, UNAUTHENTICATED, refusal
from app.core import security
from app.core.audit import AuditEvent, log_event
from app.core.config import settings
from app.core.oidc import oidc_configured
from app.core.rate_limit import count_login_attempt, give_back_login_attempt
from app.core.sessions import open_session
from app.models import AuthToken, User, UserStatus
from app.schemas import AuthMethods, LoginRequest, UserRead

router = APIRouter()


@router.post(
    "/login",
    response_model=UserRead,
    responses=refusal(401, "The email and password do not match an active account") | THROTTLED,
)
async def login(
    payload: LoginRequest, session: SessionDep, redis: RedisDep, ip: ClientIp, response: Response
) -> User:
    user = await session.scalar(select(User).where(User.email == payload.email))
    user_id = user.id if user else None
    unknown = None if user else "unknown account"

    try:
        await count_login_attempt(redis, email=payload.email, ip=ip)
    except HTTPException:
        log_event(AuditEvent.login_throttled, user_id=user_id, actor_id=None, ip=ip, detail=unknown)
        raise

    password_hash = user.password_hash if user else security.DUMMY_PASSWORD_HASH
    problem = unknown
    if not security.verify_password(payload.password, password_hash):
        problem = problem or "wrong password"
    if user and not problem:
        # Read the user again and hold on to the row. Somebody may have disabled the account or
        # changed its password during the check, and would not see the session added below.
        await session.refresh(user, with_for_update={"read": True})
        if user.status != UserStatus.active:
            problem = "disabled account"
        elif user.password_hash != password_hash:
            problem = "wrong password"
    if user is None or problem:
        log_event(AuditEvent.login_failed, user_id=user_id, actor_id=None, ip=ip, detail=problem)
        # The same answer in every case, so that it does not tell which addresses exist.
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")

    token = await open_session(session, user.id, remember=payload.remember)
    await session.commit()
    await give_back_login_attempt(redis, email=payload.email, ip=ip)
    log_event(AuditEvent.login, user_id=user.id, actor_id=user.id, ip=ip)
    security.set_session_cookie(response, token, remember=payload.remember)
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    token: SessionToken, session: SessionDep, ip: ClientIp, response: Response
) -> None:
    # Also succeeds without a session, so that signing out twice is not an error.
    if token:
        user_id = await session.scalar(
            delete(AuthToken)
            .where(AuthToken.token_hash == security.hash_token(token))
            .returning(AuthToken.user_id)
        )
        await session.commit()
        if user_id is not None:
            log_event(AuditEvent.logout, user_id=user_id, actor_id=user_id, ip=ip)
    security.clear_session_cookie(response)


@router.get("/me", response_model=UserRead, responses=UNAUTHENTICATED)
async def me(user: CurrentUser) -> User:
    return user


@router.get("/methods", response_model=AuthMethods)
async def methods() -> AuthMethods:
    """For the login page, so it needs no session."""
    name = settings.oidc_provider_name.strip() or "SSO"
    return AuthMethods(sso_provider=name if oidc_configured() else None)
