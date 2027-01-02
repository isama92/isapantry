"""Single sign-on: who may come in with an identity from the provider. The protocol itself is in
app/core/oidc.py.

Both routes are a GET that answers with a redirect, because the browser goes from page to page
here. It also has to be a GET for the SameSite=Lax cookie to come along from the provider.

The callback always ends at the login page, which knows where the user wanted to go. That address
never comes here, because it can contain the token of an invitation.
"""

import logging
import secrets
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, status
from fastapi.responses import RedirectResponse
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ClientIp, RedisDep, SessionDep
from app.api.responses import refusal

# The module and not its functions, so that the tests can replace them.
from app.core import oidc, security
from app.core.audit import AuditEvent, log_event
from app.core.rate_limit import count_sso_start
from app.core.sessions import open_session
from app.models import OidcLoginState, User, UserStatus

logger = logging.getLogger(__name__)

NOT_CONFIGURED = "Single sign-on is not configured"

router = APIRouter(
    default_response_class=RedirectResponse,
    responses=refusal(404, NOT_CONFIGURED)
    | {
        302: {
            "description": "To the provider, or to the login page with `sso` or `sso_error`",
            "headers": {"Location": {"schema": {"type": "string"}}},
        }
    },
)


def _require_provider() -> None:
    if not oidc.oidc_configured():
        raise HTTPException(status.HTTP_404_NOT_FOUND, NOT_CONFIGURED)


def _to_login(query: str) -> RedirectResponse:
    # Without a host, so it always stays on this site.
    return RedirectResponse(f"/login?{query}", status.HTTP_302_FOUND)


def _refuse(
    code: str, reason: str, *, ip: str | None, user_id: int | None = None
) -> RedirectResponse:
    """The login page has a text for each code, in frontend/src/lib/sso.ts."""
    log_event(
        AuditEvent.login_failed,
        user_id=user_id,
        actor_id=None,
        ip=ip,
        detail=f"single sign-on: {reason}",
    )
    return _to_login(f"sso_error={code}")


@router.get("/start", status_code=status.HTTP_302_FOUND)
async def start(session: SessionDep, redis: RedisDep, ip: ClientIp) -> RedirectResponse:
    _require_provider()
    try:
        await count_sso_start(redis, ip=ip)
    except HTTPException:
        log_event(
            AuditEvent.login_throttled, user_id=None, actor_id=None, ip=ip, detail="single sign-on"
        )
        return _to_login("sso_error=throttled")

    state = security.generate_token()
    try:
        request = await oidc.begin(state)
    except oidc.OidcError as exc:
        logger.warning("single sign-on could not start: %s", exc)
        return _to_login("sso_error=provider")

    now = datetime.now(UTC)
    # Somebody who gives up halfway leaves a row behind.
    await session.execute(delete(OidcLoginState).where(OidcLoginState.expires_at < now))
    session.add(
        OidcLoginState(
            state_hash=security.hash_token(state),
            nonce=request.nonce,
            code_verifier=request.code_verifier,
            expires_at=now + security.SSO_STATE_TTL,
        )
    )
    await session.commit()
    response = RedirectResponse(request.url, status.HTTP_302_FOUND)
    security.set_sso_cookie(response, state)
    return response


async def _claim_state(
    session: AsyncSession, state: str | None, cookie: str | None
) -> tuple[str, str] | None:
    """The nonce and the code verifier of this login, which cannot be used again after this."""
    if not state or not cookie:
        return None
    # The same browser must have started this login. Otherwise an attacker could send somebody the
    # address of their own callback, and that person would end up in the attacker's account.
    state_hash = security.hash_token(state)
    if not secrets.compare_digest(state_hash, security.hash_token(cookie)):
        return None
    # One statement, so that of two simultaneous callbacks only one gets the row.
    row = (
        await session.execute(
            delete(OidcLoginState)
            .where(
                OidcLoginState.state_hash == state_hash,
                OidcLoginState.expires_at > datetime.now(UTC),
            )
            .returning(OidcLoginState.nonce, OidcLoginState.code_verifier)
        )
    ).one_or_none()
    # Here and not at the end, so that a slow provider does not keep a database connection busy.
    await session.commit()
    return (row.nonce, row.code_verifier) if row else None


@router.get("/callback", status_code=status.HTTP_302_FOUND)
async def callback(
    session: SessionDep,
    ip: ClientIp,
    state: str | None = None,
    code: str | None = None,
    error: str | None = None,
    cookie: Annotated[
        str | None, Cookie(alias=security.SSO_COOKIE_NAME, include_in_schema=False)
    ] = None,
) -> RedirectResponse:
    _require_provider()
    claimed = await _claim_state(session, state, cookie)
    if claimed is None:
        return _refuse("state", "unknown state", ip=ip)
    if error or not code:
        return _refuse("provider", f"the provider said {oidc.known_error(error)}", ip=ip)
    nonce, code_verifier = claimed
    try:
        identity = await oidc.complete(code=code, code_verifier=code_verifier, nonce=nonce)
    except oidc.OidcError as exc:
        logger.warning("single sign-on failed: %s", exc)
        return _refuse("provider", "no valid answer from the provider", ip=ip)

    # Both queries hold on to the user, as the password login does. Somebody who disables the
    # account at this moment waits, and then also ends the session added below.
    user = await session.scalar(
        select(User)
        .where(User.oidc_issuer == identity.issuer, User.oidc_subject == identity.subject)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if user is None:
        # Before looking for the account, so that it does not tell which addresses exist.
        if identity.verified_email is None:
            return _refuse("email_unverified", "no verified email address", ip=ip)
        user = await session.scalar(
            select(User)
            .where(User.email == identity.verified_email)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if user is None:
            return _refuse("no_account", "unknown account", ip=ip)
    if user.status != UserStatus.active:
        return _refuse("account_disabled", "disabled account", ip=ip, user_id=user.id)

    linked = (user.oidc_issuer, user.oidc_subject)
    is_new = linked == (None, None)
    if is_new:
        user.oidc_issuer, user.oidc_subject = identity.issuer, identity.subject
        try:
            await session.flush()
        except IntegrityError:
            # Another login has just linked the same identity to another account, because the
            # address changed at the provider in between. The next attempt finds that link.
            await session.rollback()
            return _refuse("provider", "identity linked elsewhere at the same moment", ip=ip)
    elif linked != (identity.issuer, identity.subject):
        # An address can get another owner at the provider, so it never replaces a link.
        return _refuse("already_linked", "linked to another identity", ip=ip, user_id=user.id)

    token = await open_session(session, user.id, remember=security.SSO_REMEMBER)
    await session.commit()
    if is_new:
        log_event(AuditEvent.sso_linked, user_id=user.id, actor_id=user.id, ip=ip)
    log_event(AuditEvent.login, user_id=user.id, actor_id=user.id, ip=ip, detail="single sign-on")
    response = _to_login("sso=ok")
    # Not after a refusal, because the cookie may belong to another tab that is still busy.
    security.clear_sso_cookie(response)
    security.set_session_cookie(response, token, remember=security.SSO_REMEMBER)
    return response
