"""Fake users for development. The CLI refuses to run this outside a development environment."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models import User, UserStatus

SEED_PASSWORD = "password"

SEED_USERS = (
    {"email": "admin@example.com", "first_name": "Test", "last_name": "Admin", "is_admin": True},
    {"email": "member@example.com", "first_name": "Test", "last_name": "Member"},
    {
        "email": "italian@example.com",
        "first_name": "Test",
        "last_name": "Italian",
        "language": "it",
    },
    {
        "email": "disabled@example.com",
        "first_name": "Test",
        "last_name": "Disabled",
        "status": UserStatus.disabled,
    },
)


async def seed(session: AsyncSession) -> list[str]:
    """Adds the users that are missing and returns their addresses. Leaves the others alone."""
    existing = set(await session.scalars(select(User.email)))
    missing = [user for user in SEED_USERS if user["email"] not in existing]
    session.add_all(User(password_hash=hash_password(SEED_PASSWORD), **user) for user in missing)
    await session.commit()
    return [str(user["email"]) for user in missing]
