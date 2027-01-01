"""What somebody can do with an invitation link. Both need a session, because a link does not
create an account. The owner manages the links in households.py."""

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, select

from app.api.deps import ClientIp, CurrentUser, SessionDep
from app.api.responses import refusal
from app.api.v1.households import read_household
from app.core.audit import AuditEvent, log_event
from app.core.households import (
    HouseholdAccess,
    get_invited_household,
    lock_household,
)
from app.core.security import hash_token
from app.models import HouseholdInvitation, HouseholdMember, HouseholdRole, User, UserStatus
from app.schemas import HouseholdRead, InvitationInfo, InvitationToken

router = APIRouter()

INVALID = refusal(404, "The link is unknown, used, revoked or expired")


def _invalid_link() -> HTTPException:
    # One answer for every case, so that it does not tell which one it is.
    return HTTPException(status.HTTP_404_NOT_FOUND, "This invitation is not valid")


@router.post("/preview", response_model=InvitationInfo, responses=INVALID)
async def preview_invitation(
    payload: InvitationToken, user: CurrentUser, session: SessionDep
) -> InvitationInfo:
    """Changes nothing. It is a POST to keep the token out of the address."""
    household = await get_invited_household(session, hash_token(payload.token))
    if household is None:
        raise _invalid_link()
    owner_first_name = await session.scalar(
        select(User.first_name)
        .join(HouseholdMember, HouseholdMember.user_id == User.id)
        .where(
            HouseholdMember.household_id == household.id,
            HouseholdMember.role == HouseholdRole.owner,
        )
    )
    return InvitationInfo(
        household_name=household.name,
        owner_first_name=owner_first_name or "",
        already_member=await session.get(HouseholdMember, (household.id, user.id)) is not None,
    )


@router.post(
    "/accept",
    response_model=HouseholdRead,
    responses=INVALID | refusal(409, "The user is already in this household"),
)
async def accept_invitation(
    payload: InvitationToken, user: CurrentUser, session: SessionDep, ip: ClientIp
) -> HouseholdRead:
    # Holds on to the user as well, and before the household, in the same order as an admin who
    # disables somebody. That admin then finds this membership, or this finds a disabled user.
    await session.refresh(user, with_for_update={"read": True})
    if user.status != UserStatus.active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    token_hash = hash_token(payload.token)
    # Only to find out which household to lock. Whether the link is valid is decided after that,
    # so that it cannot be used twice, or while the owner revokes it.
    found = await get_invited_household(session, token_hash)
    if found is None or await lock_household(session, found.id) is None:
        raise _invalid_link()
    household = await get_invited_household(session, token_hash)
    if household is None:
        raise _invalid_link()
    if await session.get(HouseholdMember, (household.id, user.id)) is not None:
        # The link stays valid for the person it was meant for.
        raise HTTPException(status.HTTP_409_CONFLICT, "You are already in this household")
    await session.execute(
        delete(HouseholdInvitation).where(HouseholdInvitation.token_hash == token_hash)
    )
    session.add(
        HouseholdMember(household_id=household.id, user_id=user.id, role=HouseholdRole.member)
    )
    await session.commit()
    log_event(
        AuditEvent.household_joined,
        user_id=user.id,
        actor_id=user.id,
        ip=ip,
        detail=f"household={household.id}",
    )
    return await read_household(session, HouseholdAccess(household, HouseholdRole.member))
