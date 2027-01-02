from fastapi import APIRouter, HTTPException, status

from app.api.deps import ClientIp, CurrentUser, RedisDep, SessionDep, SessionToken
from app.api.responses import THROTTLED, refusal
from app.core.audit import AuditEvent, log_event
from app.core.rate_limit import clear_password_changes, count_password_change
from app.core.security import hash_password, verify_password
from app.core.sessions import end_sessions
from app.models import User, UserStatus
from app.schemas import ProfileUpdate, UserRead

router = APIRouter()

# Here null is a choice: back to following the device, or to the default.
CLEARABLE = ("theme", "accent_color")


@router.patch(
    "",
    response_model=UserRead,
    responses=refusal(400, "The current password is missing or not correct") | THROTTLED,
)
async def update_profile(
    payload: ProfileUpdate,
    user: CurrentUser,
    token: SessionToken,
    session: SessionDep,
    redis: RedisDep,
    ip: ClientIp,
) -> User:
    def log(event: AuditEvent, detail: str | None = None) -> None:
        log_event(event, user_id=user.id, actor_id=user.id, ip=ip, detail=detail)

    if payload.new_password is not None:
        try:
            await count_password_change(redis, user.id)
        except HTTPException:
            log(AuditEvent.password_change_failed, "too many attempts")
            raise
        checked_hash = user.password_hash
        correct = verify_password(payload.current_password or "", checked_hash)
        new_hash = hash_password(payload.new_password)
        # Read the user again and lock the row, as in the login. Otherwise this could overwrite
        # the password that an admin has set since the request began.
        await session.refresh(user, with_for_update=True)
        if not correct or user.password_hash != checked_hash or user.status != UserStatus.active:
            log(AuditEvent.password_change_failed, "wrong password")
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your current password is incorrect")
        user.password_hash = new_hash
        await end_sessions(session, user.id, except_token=token)

    changed = []
    for field in ("first_name", "last_name", "language", *CLEARABLE):
        value = getattr(payload, field)
        given = value is not None or (field in CLEARABLE and field in payload.model_fields_set)
        if given and value != getattr(user, field):
            setattr(user, field, value)
            changed.append(field)

    await session.commit()
    if changed:
        log(AuditEvent.user_changed, ",".join(changed))
    if payload.new_password is not None:
        await clear_password_changes(redis, user.id)
        log(AuditEvent.password_changed)
    return user
