"""Who may see and do what in a household, and the rules about who owns it.

Anything that belongs to a household is found through here. For a list use
`visible_household_ids`. For one household use `MyHousehold` or `OwnedHousehold` from
app/api/deps.py.

Everything that changes the members, the owner or the invitations of a household locks its row
first, and only then reads who is in it. So those changes happen one after the other, and each of
them decides on what the previous one left behind.
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import Select, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Household,
    HouseholdInvitation,
    HouseholdMember,
    HouseholdRole,
    User,
    UserStatus,
)


@dataclass(frozen=True)
class HouseholdAccess:
    """A household, and what the user of this request is in it."""

    household: Household
    role: str

    @property
    def is_owner(self) -> bool:
        return self.role == HouseholdRole.owner


def visible_household_ids(user_id: int) -> Select[tuple[int]]:
    """The households that this user may see, for use in `.in_()`."""
    return select(HouseholdMember.household_id).where(HouseholdMember.user_id == user_id)


async def current_household_id(session: AsyncSession, user_id: int) -> int | None:
    """The household that the pages of the pantry show to this user. It is the one they chose last,
    or else the one they joined first. Never use this to decide what somebody may see or change.

    The choice is in the membership, so it goes away together with it. Nothing has to be cleaned up
    when somebody leaves a household or when it is deleted."""
    return await session.scalar(
        select(HouseholdMember.household_id)
        .where(HouseholdMember.user_id == user_id)
        .order_by(
            HouseholdMember.chosen_at.desc().nulls_last(),
            HouseholdMember.joined_at,
            HouseholdMember.household_id,
        )
        .limit(1)
    )


async def lock_household(session: AsyncSession, household_id: int) -> Household | None:
    """Holds the household until the transaction ends. Rows that only point at it, such as a
    product, can still be added in the meantime."""
    return await session.scalar(
        select(Household)
        .where(Household.id == household_id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )


async def hold_household(session: AsyncSession, household_id: int) -> bool:
    """For everything that changes what is in the house. Any number of those go on together, and
    only whoever uses `lock_household` or deletes the household has to wait, or is waited for.
    False when the household is gone."""
    held = await session.scalar(
        select(Household.id).where(Household.id == household_id).with_for_update(read=True)
    )
    return held is not None


def today_in(household: Household) -> date:
    """The calendar day in the household. Not in Postgres, which has timezones of its own."""
    return datetime.now(ZoneInfo(household.timezone)).date()


async def get_access(
    session: AsyncSession, household_id: int, user_id: int, *, lock: bool = False
) -> HouseholdAccess | None:
    """None when the household does not exist, and also when the user is not in it."""
    if lock and await lock_household(session, household_id) is None:
        return None
    # Always a query of its own after the lock. One that had to wait for the lock would still see
    # the members as they were before.
    row = (
        await session.execute(
            select(Household, HouseholdMember.role)
            .join(HouseholdMember, HouseholdMember.household_id == Household.id)
            .join(User, User.id == HouseholdMember.user_id)
            .where(
                Household.id == household_id,
                User.id == user_id,
                # Checked at the start of the request too, but this may be after a wait.
                User.status == UserStatus.active,
            )
        )
    ).one_or_none()
    return HouseholdAccess(*row) if row else None


async def change_owner(session: AsyncSession, household_id: int, user_id: int) -> None:
    """Makes a member the owner, and the owner a member. Lock the household first."""
    # The links of the previous owner end here. Otherwise somebody who gives the household away
    # and is removed from it could still let themselves back in.
    await close_invitations(session, household_id)
    # In this order, because the database refuses a second owner at any moment.
    for condition, role in (
        (HouseholdMember.role == HouseholdRole.owner, HouseholdRole.member),
        (HouseholdMember.user_id == user_id, HouseholdRole.owner),
    ):
        await session.execute(
            update(HouseholdMember)
            .where(HouseholdMember.household_id == household_id, condition)
            .values(role=role)
        )


async def close_invitations(session: AsyncSession, household_id: int) -> None:
    await session.execute(
        delete(HouseholdInvitation).where(HouseholdInvitation.household_id == household_id)
    )


async def settle_ownership(session: AsyncSession, user_id: int) -> list[tuple[int, int]]:
    """Call this after a user was disabled or enabled, before the commit.

    A household of this user without an active owner goes to the active member who joined first.
    If everybody in it is disabled it waits for the first one to come back. Returns each household
    that got another owner, with that owner.
    """
    # Writes the new status first, so that whoever waits for these locks finds it.
    await session.flush()
    household_ids = (
        await session.scalars(
            select(Household.id)
            .where(Household.id.in_(visible_household_ids(user_id)))
            # The same order for everybody, so that two of these never wait for each other.
            .order_by(Household.id)
            .with_for_update(key_share=True)
        )
    ).all()
    members = await session.execute(
        select(HouseholdMember.household_id, HouseholdMember.user_id, HouseholdMember.role)
        .join(User, User.id == HouseholdMember.user_id)
        .where(HouseholdMember.household_id.in_(household_ids), User.status == UserStatus.active)
        # The id decides between two people who joined at the same moment.
        .order_by(HouseholdMember.joined_at, HouseholdMember.user_id)
    )
    active: defaultdict[int, list[tuple[int, str]]] = defaultdict(list)
    for household_id, member_id, role in members:
        active[household_id].append((member_id, role))

    changes = []
    for household_id in household_ids:
        if any(role == HouseholdRole.owner for _, role in active[household_id]):
            continue
        if active[household_id]:
            new_owner_id = active[household_id][0][0]
            await change_owner(session, household_id, new_owner_id)
            changes.append((household_id, new_owner_id))
        else:
            # Nobody is left to let anybody in.
            await close_invitations(session, household_id)
    return changes


async def get_invited_household(session: AsyncSession, token_hash: str) -> Household | None:
    """The household behind a link, or None when the link is unknown, used, revoked or expired."""
    return await session.scalar(
        select(Household)
        .join(HouseholdInvitation, HouseholdInvitation.household_id == Household.id)
        .where(
            HouseholdInvitation.token_hash == token_hash,
            HouseholdInvitation.expires_at > datetime.now(UTC),
        )
    )


async def count_members(session: AsyncSession, household_ids: list[int]) -> dict[int, int]:
    """The number of members per household. Disabled users are not shown, so they do not count."""
    rows = await session.execute(
        select(HouseholdMember.household_id, func.count())
        .join(User, User.id == HouseholdMember.user_id)
        .where(HouseholdMember.household_id.in_(household_ids), User.status == UserStatus.active)
        .group_by(HouseholdMember.household_id)
    )
    return dict(rows.all())
