from fastapi import APIRouter, HTTPException, status

from app.api.deps import ClientIp, CurrentUser, SessionDep, SessionToken
from app.api.responses import refusal
from app.core.audit import AuditEvent, log_event
from app.core.security import hash_password, verify_password
from app.core.sessions import end_sessions
from app.models import User, UserStatus
from app.schemas import ProfileUpdate, UserRead

router = APIRouter()


@router.patch(
    "",
    response_model=UserRead,
    responses=refusal(400, "The current password is missing or not correct"),
)
async def update_profile(
    payload: ProfileUpdate,
    user: CurrentUser,
    token: SessionToken,
    session: SessionDep,
    ip: ClientIp,
) -> User:
    if payload.new_password is not None:
        checked_hash = user.password_hash
        correct = verify_password(payload.current_password or "", checked_hash)
        new_hash = hash_password(payload.new_password)
        # Read the user again and lock the row, as in the login. Otherwise this could overwrite
        # the password that an admin has set since the request began.
        await session.refresh(user, with_for_update=True)
        if not correct or user.password_hash != checked_hash or user.status != UserStatus.active:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your current password is incorrect")
        user.password_hash = new_hash
        await end_sessions(session, user.id, except_token=token)

    changed = []
    for field in ("first_name", "last_name", "language"):
        value = getattr(payload, field)
        if value is not None and value != getattr(user, field):
            setattr(user, field, value)
            changed.append(field)

    await session.commit()
    if changed:
        log_event(
            AuditEvent.user_changed,
            user_id=user.id,
            actor_id=user.id,
            ip=ip,
            detail=",".join(changed),
        )
    if payload.new_password is not None:
        log_event(AuditEvent.password_changed, user_id=user.id, actor_id=user.id, ip=ip)
    return user
