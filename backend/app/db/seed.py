"""Fake users, households, locations, products and batches for development, with a little history
and a shopping list.
The CLI refuses to run this elsewhere."""

from datetime import UTC, datetime, timedelta
from decimal import ROUND_CEILING, Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.households import today_in
from app.core.security import hash_password
from app.core.stock import lock_stock, record
from app.models import (
    PACK,
    Batch,
    ChangeKind,
    Household,
    HouseholdMember,
    HouseholdRole,
    Location,
    Product,
    ShoppingItem,
    StockChange,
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
            {"name": "Milk", "size": ("1", "l"), "minimum": "2", "days": 7, "opened_days": 3},
            {"name": "Caffè macinato", "size": ("250", "g"), "minimum": "0.5", "days": 365},
            {"name": "Eggs", "size": ("10", "pieces"), "minimum": "1", "days": 21},
            {"name": "Pasta", "size": ("500", "g"), "minimum": "2.5"},
            {"name": "Yoghurt", "size": ("500", "g"), "minimum": "4", "days": 14},
            {"name": "Apples"},
            {"name": "Oat drink", "size": ("1", "l"), "is_archived": True},
        ),
        # The product, the packs, the days until it expires, the location, and how many days ago it
        # was opened. The history has the whole packs that somebody added, and then what was used.
        "batches": (
            ("Milk", "1", -2, "Cellar", None),
            ("Milk", "2", 7, "Fridge", None),
            ("Milk", "6", None, "Cupboard", None),
            ("Milk", "0.5", 2, "Fridge", 1),
            ("Eggs", "1", 12, "Fridge", None),
            ("Pasta", "2.5", 400, "Cupboard", None),
            ("Yoghurt", "1.5", 9, "Fridge", None),
            ("Apples", "1", None, None, None),
            ("Oat drink", "1", 30, "Cupboard", None),
        ),
        # What somebody added by hand, how many, and whether it is in the basket. The coffee and the
        # yoghurt are on the list by themselves.
        "shopping": (
            ("Apples", 2, False),
            ("Bin bags", None, False),
            ("Candles", 10, True),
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
        "batches": (("Olive oil", "1.25", 200, "Credenza", None),),
        "shopping": (("Salt", None, True),),
    },
)


async def seed(session: AsyncSession) -> list[str]:
    """Adds the users and households that are missing, and products, locations, batches and a
    shopping list to a household without any. Returns their addresses and names, and leaves the
    others alone."""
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
    await session.flush()
    stocked = [home for home in SEED_HOUSEHOLDS if await _add_batches(session, home)]
    await session.flush()
    listed = [home for home in SEED_HOUSEHOLDS if await _add_shopping(session, home)]
    await session.commit()
    return [
        *(str(user["email"]) for user in missing),
        *(str(home["name"]) for home in missing_households),
        *(f"products of {home['name']}" for home in filled),
        *(f"locations of {home['name']}" for home in placed),
        *(f"batches of {home['name']}" for home in stocked),
        *(f"shopping list of {home['name']}" for home in listed),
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
                opened_shelf_life_days=item.get("opened_days"),
                is_archived=item.get("is_archived", False),
            )
        )
    return True


async def _add_shopping(session: AsyncSession, home: dict) -> bool:
    """Something without a product of that name is added as it is."""
    household_id = await _find(session, home)
    has_items = select(ShoppingItem.id).where(ShoppingItem.household_id == household_id).limit(1)
    if await session.scalar(has_items) is not None:
        return False
    for name, quantity, is_ticked in home["shopping"]:
        product_id = await session.scalar(
            select(Product.id).where(
                Product.household_id == household_id, Product.name == name, ~Product.is_archived
            )
        )
        last_id = await session.scalar(
            select(func.max(StockChange.id)).where(StockChange.product_id == product_id)
        )
        session.add(
            ShoppingItem(
                household_id=household_id,
                product_id=product_id,
                name=None if product_id else name,
                quantity=quantity,
                asked_after=last_id or 0,
                ticked_after=(last_id or 0) if is_ticked else None,
            )
        )
    return True


async def _add_batches(session: AsyncSession, home: dict) -> bool:
    """Leaves out a product that somebody renamed, and the location when that is gone."""
    household = await session.get_one(Household, await _find(session, home))
    has_batches = select(Batch.id).where(Batch.household_id == household.id).limit(1)
    if await session.scalar(has_batches) is not None:
        return False
    products, locations = [
        dict(
            (
                await session.execute(
                    select(model.name, model.id).where(model.household_id == household.id)
                )
            ).all()
        )
        for model in (Product, Location)
    ]
    owner, other = [
        await session.scalar(select(User.id).where(User.email == email))
        for email in home["people"][:2]
    ]
    today = today_in(household)

    async def change(
        product_id: int, kind: ChangeKind, user_id: int | None, days_ago: int, **fields: object
    ) -> None:
        """Gives these fields to the newest batch of this product, or to a new one."""
        stock = await lock_stock(session, household.id, product_id)
        assert stock is not None and user_id is not None
        if kind == ChangeKind.added:
            session.add(
                Batch(household_id=household.id, product_id=product_id, unit=PACK, **fields)
            )
        else:
            newest = max(stock.batches, key=lambda batch: batch.id)
            for name, value in fields.items():
                setattr(newest, name, value)
        recorded = await record(session, stock, kind, user_id)
        assert recorded is not None
        recorded.created_at = datetime.now(UTC) - timedelta(days=days_ago)

    added = [batch for batch in home["batches"] if batch[0] in products]
    for name, quantity, days, location, opened in added:
        product_id, packs = products[name], Decimal(quantity)
        whole = packs.to_integral_value(ROUND_CEILING)
        expires_on = None if days is None else today + timedelta(days=days)
        await change(
            product_id,
            ChangeKind.added,
            owner,
            3,
            quantity=whole,
            location_id=locations.get(location),
            # Opening it made the date earlier.
            expires_on=expires_on and expires_on + timedelta(days=5 if opened else 0),
        )
        if opened is not None:
            opened_on = today - timedelta(days=opened)
            await change(
                product_id,
                ChangeKind.opened,
                owner,
                opened,
                opened_on=opened_on,
                expires_on=expires_on,
            )
        if packs != whole:
            await change(product_id, ChangeKind.used, other, 0, quantity=packs)
    return bool(added)
