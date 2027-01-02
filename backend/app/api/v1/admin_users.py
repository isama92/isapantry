from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AdminUser, ClientIp, RowId, SessionDep
from app.api.responses import refusal
from app.core.audit import AuditEvent, log_event
from app.core.households import settle_ownership
from app.core.security import hash_password
from app.core.sessions import end_sessions
from app.models import User, UserStatus
from app.schemas import Page, UserCreate, UserRead, UserUpdate
from app.schemas.user import NO_NUL

router = APIRouter()

NOT_FOUND = refusal(404, "No user with this id")
EMAIL_TAKEN = refusal(409, "Another user already has this email address")
NOT_YOURSELF = refusal(400, "You cannot demote or disable yourself, or reset your own password")


async def _get_user(session: AsyncSession, user_id: int) -> User:
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    return user


async def _flush_email(session: AsyncSession) -> None:
    # The constraint decides and not a query beforehand, because two requests could both find
    # the address free.
    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A user with this email already exists"
        ) from exc


async def _protect_last_admin(session: AsyncSession, admin: User, user_id: int) -> None:
    """Call this before taking admin rights or access away from `user_id`.

    Nobody can do that to themselves, so whoever does it to somebody else stays behind as an
    admin. That only holds while the one acting still is an admin. So all admins are locked, and
    of two admins who disable each other, the second finds out here. The fixed order keeps the
    two from waiting for each other.
    """
    if user_id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot demote or disable yourself")
    admin_ids = await session.scalars(
        select(User.id)
        .where(User.is_admin, User.status == UserStatus.active)
        .order_by(User.id)
        .with_for_update(key_share=True)
    )
    if admin.id not in admin_ids.all():
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an admin can do this")


@router.get("", response_model=Page[UserRead])
async def list_users(
    _: AdminUser,
    session: SessionDep,
    search: Annotated[str, Query(max_length=255, pattern=NO_NUL)] = "",
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> Page[UserRead]:
    query = select(User)
    if term := search.strip():
        full_name = User.first_name + " " + User.last_name
        query = query.where(
            or_(
                full_name.icontains(term, autoescape=True),
                User.email.icontains(term, autoescape=True),
            )
        )
    total = await session.scalar(select(func.count()).select_from(query.subquery()))
    users = await session.scalars(
        # The id makes the order certain, or a user could show up on two pages.
        query.order_by(func.lower(User.first_name), func.lower(User.last_name), User.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return Page(
        items=[UserRead.model_validate(user) for user in users],
        total=total or 0,
        page=page,
        page_size=page_size,
    )


@router.get("/{user_id}", response_model=UserRead, responses=NOT_FOUND)
async def get_user(user_id: RowId, _: AdminUser, session: SessionDep) -> User:
    return await _get_user(session, user_id)


@router.post(
    "", response_model=UserRead, status_code=status.HTTP_201_CREATED, responses=EMAIL_TAKEN
)
async def create_user(
    payload: UserCreate, admin: AdminUser, session: SessionDep, ip: ClientIp
) -> User:
    user = User(
        **payload.model_dump(exclude={"password"}),
        password_hash=hash_password(payload.password),
    )
    session.add(user)
    await _flush_email(session)
    await session.commit()
    log_event(AuditEvent.user_created, user_id=user.id, actor_id=admin.id, ip=ip)
    return user


@router.patch(
    "/{user_id}",
    response_model=UserRead,
    responses=NOT_YOURSELF | NOT_FOUND | EMAIL_TAKEN,
)
async def update_user(
    user_id: RowId, payload: UserUpdate, admin: AdminUser, session: SessionDep, ip: ClientIp
) -> User:
    if payload.password is not None and user_id == admin.id:
        # The profile asks for the current password, and this must not be a way around that.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Change your own password on your profile")
    if payload.is_admin is False or payload.status == UserStatus.disabled:
        await _protect_last_admin(session, admin, user_id)
    user = await _get_user(session, user_id)

    changed = []
    for field in ("email", "first_name", "last_name", "is_admin", "status"):
        value = getattr(payload, field)
        if value is not None and value != getattr(user, field):
            setattr(user, field, value)
            changed.append(field)
    if payload.password is not None:
        user.password_hash = hash_password(payload.password)
    await _flush_email(session)
    if payload.password is not None or user.status == UserStatus.disabled:
        await end_sessions(session, user.id)
    new_owners = await settle_ownership(session, user.id) if "status" in changed else []
    await session.commit()

    events: list[tuple[AuditEvent, str | None]] = []
    if "status" in changed:
        changed.remove("status")
        disabled = user.status == UserStatus.disabled
        events.append((AuditEvent.user_disabled if disabled else AuditEvent.user_enabled, None))
    if changed:
        events.append((AuditEvent.user_changed, ",".join(changed)))
    if payload.password is not None:
        events.append((AuditEvent.password_changed, None))
    for event, detail in events:
        log_event(event, user_id=user.id, actor_id=admin.id, ip=ip, detail=detail)
    for household_id, owner_id in new_owners:
        log_event(
            AuditEvent.household_transferred,
            user_id=owner_id,
            actor_id=admin.id,
            ip=ip,
            detail=f"household={household_id} automatic",
        )
    return user


@router.delete(
    "/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=NOT_YOURSELF | NOT_FOUND,
)
async def disable_user(user_id: RowId, admin: AdminUser, session: SessionDep, ip: ClientIp) -> None:
    """Disables the user. The row stays, because other data will point at it."""
    await update_user(user_id, UserUpdate(status=UserStatus.disabled), admin, session, ip)
