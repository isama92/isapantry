"""Fake users, households, locations and products for development. The CLI refuses to run this
elsewhere."""

from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models import (
    PACK,
    Household,
    HouseholdMember,
    HouseholdRole,
    Location,
    Product,
    User,
    UserStatus,
)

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
        "locations": ("Fridge", "Freezer", "Cupboard", "Cellar"),
        "products": (
            {"name": "Milk", "size": ("1", "l"), "minimum": "2", "days": 7},
            {"name": "Caffè macinato", "size": ("250", "g"), "minimum": "0.5", "days": 365},
            {"name": "Eggs", "size": ("10", "pieces"), "minimum": "1", "days": 21},
            {"name": "Pasta", "size": ("500", "g"), "minimum": "2.5"},
            {"name": "Apples"},
            {"name": "Oat drink", "size": ("1", "l"), "is_archived": True},
        ),
    },
    {
        "name": "Test holiday home",
        "timezone": "Europe/Rome",
        "people": ("italian@example.com", "member@example.com"),
        "locations": ("Frigorifero", "Credenza"),
        "products": (
            {"name": "Olive oil", "size": ("0.75", "l"), "minimum": "1"},
            {"name": "Salt", "size": ("1", "kg")},
            {"name": "Milk"},
        ),
    },
)


async def seed(session: AsyncSession) -> list[str]:
    """Adds the users and households that are missing, and products and locations to a household
    without any. Returns their addresses and names, and leaves the others alone."""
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
    await session.flush()

    filled = [home for home in SEED_HOUSEHOLDS if await _add_products(session, home)]
    placed = [home for home in SEED_HOUSEHOLDS if await _add_locations(session, home)]
    await session.commit()
    return [
        *(str(user["email"]) for user in missing),
        *(str(home["name"]) for home in missing_households),
        *(f"products of {home['name']}" for home in filled),
        *(f"locations of {home['name']}" for home in placed),
    ]


async def _find(session: AsyncSession, home: dict) -> int | None:
    return await session.scalar(
        select(Household.id).where(Household.name == home["name"]).order_by(Household.id).limit(1)
    )


async def _add_locations(session: AsyncSession, home: dict) -> bool:
    household_id = await _find(session, home)
    has_locations = select(Location.id).where(Location.household_id == household_id).limit(1)
    if await session.scalar(has_locations) is not None:
        return False
    session.add_all(Location(household_id=household_id, name=name) for name in home["locations"])
    return True


async def _add_products(session: AsyncSession, home: dict) -> bool:
    household_id = await _find(session, home)
    has_products = select(Product.id).where(Product.household_id == household_id).limit(1)
    if await session.scalar(has_products) is not None:
        return False
    for item in home["products"]:
        amount, label = item.get("size", (None, None))
        minimum = item.get("minimum")
        session.add(
            Product(
                household_id=household_id,
                name=item["name"],
                pack_size_amount=amount and Decimal(amount),
                pack_size_label=label,
                minimum_stock=minimum and Decimal(minimum),
                minimum_stock_unit=minimum and PACK,
                shelf_life_days=item.get("days"),
                is_archived=item.get("is_archived", False),
            )
        )
    return True
