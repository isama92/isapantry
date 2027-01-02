"""Fake users and households for development. The CLI refuses to run this anywhere else."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models import Household, HouseholdMember, HouseholdRole, User, UserStatus

SEED_PASSWORD = "password"

SEED_USERS = (
    {"email": "admin@example.com", "first_name": "Test", "last_name": "Admin", "is_admin": True},
    {"email": "member@example.com", "first_name": "Test", "last_name": "Member"},
    {
        "email": "italian@example.com",
        "first_name": "Test",
        "last_name": "Italian",
        "language": "it",
        "theme": "frappe",
        "accent_color": "peach",
    },
    {
        "email": "disabled@example.com",
        "first_name": "Test",
        "last_name": "Disabled",
        "status": UserStatus.disabled,
    },
)


# The owner comes first. The admin is in none of them, and so sees the page for somebody without a
# household.
SEED_HOUSEHOLDS = (
    {
        "name": "Test household",
        "timezone": "Europe/Amsterdam",
        "people": ("member@example.com", "italian@example.com", "disabled@example.com"),
    },
    {
        "name": "Test holiday home",
        "timezone": "Europe/Rome",
        "people": ("italian@example.com", "member@example.com"),
    },
)


async def seed(session: AsyncSession) -> list[str]:
    """Adds the users and households that are missing and returns their addresses and names.
    Leaves the others alone."""
    existing = set(await session.scalars(select(User.email)))
    missing = [user for user in SEED_USERS if user["email"] not in existing]
    session.add_all(User(password_hash=hash_password(SEED_PASSWORD), **user) for user in missing)
    await session.flush()

    user_ids = dict((await session.execute(select(User.email, User.id))).all())
    existing_names = set(await session.scalars(select(Household.name)))
    missing_households = [home for home in SEED_HOUSEHOLDS if home["name"] not in existing_names]
    for home in missing_households:
        household = Household(name=home["name"], timezone=home["timezone"])
        session.add(household)
        await session.flush()
        session.add_all(
            HouseholdMember(
                household_id=household.id,
                user_id=user_ids[email],
                role=HouseholdRole.member if position else HouseholdRole.owner,
            )
            for position, email in enumerate(home["people"])
        )
    await session.commit()
    return [str(user["email"]) for user in missing] + [
        str(home["name"]) for home in missing_households
    ]
