"""Households, who is in them, and the links to invite somebody. Nothing creates a household
automatically, so having none is normal."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ClientIp,
    CurrentUser,
    MyHousehold,
    MyHouseholdLocked,
    OwnedHousehold,
    RowId,
    SessionDep,
)
from app.api.responses import HOUSEHOLD_NOT_FOUND, OWNER_ONLY, refusal
from app.core.audit import AuditEvent, log_event
from app.core.households import (
    HouseholdAccess,
    change_owner,
    close_invitations,
    count_members,
    current_household_id,
)
from app.core.security import generate_token, hash_token
from app.models import (
    Household,
    HouseholdInvitation,
    HouseholdMember,
    HouseholdRole,
    Location,
    User,
    UserStatus,
)
from app.schemas import (
    HouseholdCreate,
    HouseholdDelete,
    HouseholdRead,
    HouseholdUpdate,
    InvitationCreated,
    InvitationRead,
    MemberRead,
    MyHouseholdRead,
    OwnerUpdate,
)
from app.schemas.user import Language

# What a new household starts with. After that they are like any other location.
FIRST_LOCATIONS: dict[Language, tuple[str, ...]] = {
    "en": ("Fridge", "Freezer", "Cupboard"),
    "it": ("Frigorifero", "Freezer", "Credenza"),
}
INVITATION_TTL = timedelta(days=7)

router = APIRouter()


async def read_household(session: AsyncSession, access: HouseholdAccess) -> HouseholdRead:
    household = access.household
    counts = await count_members(session, [household.id])
    return HouseholdRead(
        id=household.id,
        name=household.name,
        timezone=household.timezone,
        role=access.role,
        # None left is possible, when the last one is disabled or deletes it at this moment.
        member_count=counts.get(household.id, 0),
    )


async def _delete_member(session: AsyncSession, household_id: int, user_id: int) -> None:
    member = await session.get(HouseholdMember, (household_id, user_id))
    if member is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    if member.role == HouseholdRole.owner:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "The owner must transfer or delete the household first"
        )
    await session.delete(member)


@router.get("", response_model=list[MyHouseholdRead])
async def list_households(user: CurrentUser, session: SessionDep) -> list[MyHouseholdRead]:
    rows = (
        await session.execute(
            select(Household, HouseholdMember.role)
            .join(HouseholdMember, HouseholdMember.household_id == Household.id)
            .where(HouseholdMember.user_id == user.id)
            .order_by(func.lower(Household.name), Household.id)
        )
    ).all()
    counts = await count_members(session, [household.id for household, _ in rows])
    current_id = await current_household_id(session, user.id)
    return [
        MyHouseholdRead(
            id=household.id,
            name=household.name,
            timezone=household.timezone,
            role=role,
            member_count=counts.get(household.id, 0),
            is_current=household.id == current_id,
        )
        for household, role in rows
    ]


@router.post("", response_model=HouseholdRead, status_code=status.HTTP_201_CREATED)
async def create_household(
    payload: HouseholdCreate, user: CurrentUser, session: SessionDep, ip: ClientIp
) -> HouseholdRead:
    household = Household(name=payload.name, timezone=payload.timezone)
    session.add(household)
    await session.flush()
    session.add(
        HouseholdMember(household_id=household.id, user_id=user.id, role=HouseholdRole.owner)
    )
    session.add_all(
        Location(household_id=household.id, name=name) for name in FIRST_LOCATIONS[payload.language]
    )
    await session.commit()
    log_event(
        AuditEvent.household_created,
        user_id=user.id,
        actor_id=user.id,
        ip=ip,
        detail=f"household={household.id}",
    )
    return await read_household(session, HouseholdAccess(household, HouseholdRole.owner))


@router.get("/{household_id}", response_model=HouseholdRead, responses=HOUSEHOLD_NOT_FOUND)
async def get_household(access: MyHousehold, session: SessionDep) -> HouseholdRead:
    return await read_household(session, access)


@router.patch("/{household_id}", response_model=HouseholdRead, responses=OWNER_ONLY)
async def update_household(
    payload: HouseholdUpdate, access: OwnedHousehold, session: SessionDep
) -> HouseholdRead:
    for field, value in payload.model_dump(exclude_none=True).items():
        setattr(access.household, field, value)
    await session.commit()
    return await read_household(session, access)


@router.put(
    "/{household_id}/current",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=HOUSEHOLD_NOT_FOUND,
)
async def choose_household(access: MyHousehold, user: CurrentUser, session: SessionDep) -> None:
    """Makes this the household that the pantry opens with, on every device of this user."""
    # Without a lock. When the membership ends at this moment there is nothing left to choose.
    await session.execute(
        update(HouseholdMember)
        .where(
            HouseholdMember.household_id == access.household.id,
            HouseholdMember.user_id == user.id,
        )
        .values(chosen_at=datetime.now(UTC))
    )
    await session.commit()


# Not a DELETE, because a proxy may drop the body of one, and in the address the name would end up
# in the access log.
@router.post(
    "/{household_id}/delete",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=OWNER_ONLY | refusal(400, "The name is not the name of the household"),
)
async def delete_household(
    payload: HouseholdDelete,
    access: OwnedHousehold,
    user: CurrentUser,
    session: SessionDep,
    ip: ClientIp,
) -> None:
    """Deletes the household with everything in it. This cannot be undone."""
    household = access.household
    if payload.name != household.name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This is not the name of the household")
    await session.execute(delete(Household).where(Household.id == household.id))
    await session.commit()
    log_event(
        AuditEvent.household_deleted,
        user_id=user.id,
        actor_id=user.id,
        ip=ip,
        detail=f"household={household.id}",
    )


@router.get(
    "/{household_id}/members", response_model=list[MemberRead], responses=HOUSEHOLD_NOT_FOUND
)
async def list_members(access: MyHousehold, session: SessionDep) -> list[MemberRead]:
    """Without disabled users. They keep their place, and are back when they are enabled."""
    rows = await session.execute(
        select(User.id, User.first_name, User.last_name, HouseholdMember.role)
        .join(HouseholdMember, HouseholdMember.user_id == User.id)
        .where(
            HouseholdMember.household_id == access.household.id, User.status == UserStatus.active
        )
        .order_by(func.lower(User.first_name), func.lower(User.last_name), User.id)
    )
    return [MemberRead.model_validate(row) for row in rows]


@router.delete(
    "/{household_id}/members/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=OWNER_ONLY
    | refusal(404, "No household with this id that the user is in, or no such member in it")
    | refusal(409, "The owner cannot be removed"),
)
async def remove_member(
    user_id: RowId, access: OwnedHousehold, user: CurrentUser, session: SessionDep, ip: ClientIp
) -> None:
    household_id = access.household.id
    await _delete_member(session, household_id, user_id)
    # Or they could come back with a link that they have seen.
    await close_invitations(session, household_id)
    await session.commit()
    log_event(
        AuditEvent.household_member_removed,
        user_id=user_id,
        actor_id=user.id,
        ip=ip,
        detail=f"household={household_id}",
    )


@router.post(
    "/{household_id}/leave",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=HOUSEHOLD_NOT_FOUND | refusal(409, "The owner cannot leave"),
)
async def leave_household(
    access: MyHouseholdLocked, user: CurrentUser, session: SessionDep, ip: ClientIp
) -> None:
    household_id = access.household.id
    await _delete_member(session, household_id, user.id)
    await session.commit()
    log_event(
        AuditEvent.household_left,
        user_id=user.id,
        actor_id=user.id,
        ip=ip,
        detail=f"household={household_id}",
    )


@router.put(
    "/{household_id}/owner",
    response_model=HouseholdRead,
    responses=OWNER_ONLY | refusal(400, "The new owner is not an active member"),
)
async def transfer_household(
    payload: OwnerUpdate,
    access: OwnedHousehold,
    user: CurrentUser,
    session: SessionDep,
    ip: ClientIp,
) -> HouseholdRead:
    """Makes another member the owner. The previous owner stays as a member."""
    household = access.household
    if payload.user_id == user.id:
        return await read_household(session, access)
    is_member = await session.scalar(
        select(HouseholdMember.user_id)
        .join(User, User.id == HouseholdMember.user_id)
        .where(
            HouseholdMember.household_id == household.id,
            User.id == payload.user_id,
            User.status == UserStatus.active,
        )
    )
    if is_member is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The new owner must be a member")
    await change_owner(session, household.id, payload.user_id)
    await session.commit()
    log_event(
        AuditEvent.household_transferred,
        user_id=payload.user_id,
        actor_id=user.id,
        ip=ip,
        detail=f"household={household.id}",
    )
    return await read_household(session, HouseholdAccess(household, HouseholdRole.member))


@router.get(
    "/{household_id}/invitations", response_model=list[InvitationRead], responses=OWNER_ONLY
)
async def list_invitations(
    access: OwnedHousehold, session: SessionDep
) -> list[HouseholdInvitation]:
    invitations = await session.scalars(
        select(HouseholdInvitation)
        .where(
            HouseholdInvitation.household_id == access.household.id,
            HouseholdInvitation.expires_at > datetime.now(UTC),
        )
        .order_by(HouseholdInvitation.id)
    )
    return list(invitations)


@router.post(
    "/{household_id}/invitations",
    response_model=InvitationCreated,
    status_code=status.HTTP_201_CREATED,
    responses=OWNER_ONLY,
)
async def create_invitation(access: OwnedHousehold, session: SessionDep) -> InvitationCreated:
    now = datetime.now(UTC)
    # Expired links are refused anyway. Removing them here keeps the table small without a
    # scheduled job. Only those of this household, because that is the one that is locked.
    await session.execute(
        delete(HouseholdInvitation).where(
            HouseholdInvitation.household_id == access.household.id,
            HouseholdInvitation.expires_at < now,
        )
    )
    token = generate_token()
    invitation = HouseholdInvitation(
        token_hash=hash_token(token),
        household_id=access.household.id,
        created_at=now,
        expires_at=now + INVITATION_TTL,
    )
    session.add(invitation)
    await session.commit()
    return InvitationCreated(
        id=invitation.id,
        created_at=invitation.created_at,
        expires_at=invitation.expires_at,
        token=token,
    )


@router.delete(
    "/{household_id}/invitations/{invitation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=OWNER_ONLY,
)
async def revoke_invitation(
    invitation_id: RowId, access: OwnedHousehold, session: SessionDep
) -> None:
    # Also succeeds when the link is already used or revoked. It does not work either way.
    await session.execute(
        delete(HouseholdInvitation).where(
            HouseholdInvitation.id == invitation_id,
            HouseholdInvitation.household_id == access.household.id,
        )
    )
    await session.commit()
