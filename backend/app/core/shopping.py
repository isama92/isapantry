"""The rules about the shopping list. What is below its minimum, and how much of it to buy, follows
from the stock every time somebody looks. Only what people did by hand is stored."""

from datetime import timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    CTE,
    Integer,
    Select,
    Subquery,
    and_,
    case,
    cast,
    delete,
    func,
    literal,
    null,
    or_,
    select,
    union_all,
    update,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Batch, BatchState, ChangeKind, Product, ShoppingItem, StockChange

# Correcting or removing packs this soon after they were added means that fewer were bought. Later
# it makes up for use that nobody wrote down, and the list would ask again for what was bought.
JUST_ADDED = timedelta(hours=1)


def is_short(product: Product, quantity: Decimal) -> bool:
    """Below its minimum, and not at it. The same as `short` in `on_the_list`."""
    minimum = product.minimum_stock
    return minimum is not None and not product.is_archived and quantity < minimum


async def drop_tick(session: AsyncSession, product: Product, since: int = 0) -> None:
    """For a product that there is more to buy of. A tick from before that would hide it. With
    `since` only one that was made after that change. Lock the product first."""
    ticked = (
        ShoppingItem.household_id == product.household_id,
        ShoppingItem.product_id == product.id,
        ShoppingItem.ticked_after >= since,
    )
    await session.execute(delete(ShoppingItem).where(*ticked, ShoppingItem.asked_after.is_(None)))
    await session.execute(update(ShoppingItem).where(*ticked).values(ticked_after=None))


async def take_off(session: AsyncSession, product: Product) -> None:
    """Forgets everything that people did with it on the list. Lock the product first."""
    await session.execute(
        delete(ShoppingItem).where(
            ShoppingItem.household_id == product.household_id,
            ShoppingItem.product_id == product.id,
        )
    )


def _added_since(household_id: int) -> Subquery:
    """How many packs were added after somebody asked for a product, and whether that ends the
    tick of somebody. What was undone does not count. Worked out once for each, and not in every
    place that needs it, because Postgres would then plan it again and again."""
    is_added = StockChange.kind == ChangeKind.added
    of_batch = (ShoppingItem.id, BatchState.batch_id)
    packs = (
        select(
            ShoppingItem.id,
            ShoppingItem.asked_after,
            ShoppingItem.ticked_after,
            case((BatchState.is_after, BatchState.quantity), else_=-BatchState.quantity).label(
                "quantity"
            ),
            StockChange.id.label("change_id"),
            StockChange.created_at.label("at"),
            # Null for a batch that was there before, which says nothing about what was bought.
            func.min(StockChange.id).filter(is_added).over(partition_by=of_batch).label("added_in"),
            func.min(StockChange.created_at)
            .filter(is_added)
            .over(partition_by=of_batch)
            .label("added_at"),
        )
        .join(
            StockChange,
            and_(
                StockChange.household_id == ShoppingItem.household_id,
                StockChange.product_id == ShoppingItem.product_id,
                # Postgres ignores a null here.
                StockChange.id > func.least(ShoppingItem.asked_after, ShoppingItem.ticked_after),
                StockChange.kind.in_((ChangeKind.added, ChangeKind.corrected, ChangeKind.removed)),
                StockChange.undone_at.is_(None),
            ),
        )
        .join(BatchState, BatchState.change_id == StockChange.id)
        .where(ShoppingItem.household_id == household_id)
        .subquery()
    )
    return (
        select(
            packs.c.id,
            func.sum(packs.c.quantity)
            .filter(packs.c.added_in > packs.c.asked_after)
            .label("asked"),
            or_(
                func.bool_or(packs.c.added_in > packs.c.ticked_after),
                # Fewer were bought after all, so there is more to buy than somebody ticked.
                func.sum(packs.c.quantity).filter(packs.c.change_id > packs.c.ticked_after) < 0,
            ).label("ends_tick"),
        )
        .where(packs.c.at <= packs.c.added_at + JUST_ADDED)
        .group_by(packs.c.id)
        .subquery()
    )


def on_the_list(household_id: int) -> CTE:
    """Everything on the list of a household: products that are below their minimum or that somebody
    added, and whatever else somebody added. A product is there once."""
    stock = (
        select(
            Batch.product_id,
            func.sum(Batch.quantity).label("quantity"),
            func.array_agg(Batch.quantity % 1).filter(Batch.quantity % 1 > 0).label("parts"),
        )
        .where(Batch.household_id == household_id)
        .group_by(Batch.product_id)
        .subquery()
    )
    added = _added_since(household_id)
    in_house = func.coalesce(stock.c.quantity, 0)
    short = and_(~Product.is_archived, in_house < Product.minimum_stock)
    product = (
        select(
            Product.id,
            Product.name,
            stock.c.quantity.label("in_house"),
            stock.c.parts,
            case((short, Product.minimum_stock)).label("minimum"),
            # A minimum of 4 with 1.5 in the house is 3 whole packs.
            case((short, func.ceil(Product.minimum_stock - in_house))).label("needed"),
            ShoppingItem.asked_after,
            ShoppingItem.quantity.label("asked"),
            func.coalesce(added.c.asked, 0).label("added"),
            and_(
                ShoppingItem.ticked_after.is_not(None),
                ~func.coalesce(added.c.ends_tick, False),
            ).label("is_ticked"),
        )
        .outerjoin(stock, stock.c.product_id == Product.id)
        .outerjoin(
            ShoppingItem,
            and_(
                ShoppingItem.household_id == Product.household_id,
                ShoppingItem.product_id == Product.id,
            ),
        )
        .outerjoin(added, added.c.id == ShoppingItem.id)
        .where(Product.household_id == household_id)
        .subquery()
    )
    # Without an amount, the first packs are enough.
    is_asked = and_(
        product.c.asked_after.is_not(None),
        or_(
            and_(product.c.asked.is_(None), product.c.added == 0),
            product.c.asked > product.c.added,
        ),
    )
    still = case((is_asked, func.ceil(product.c.asked - product.c.added)))
    products: Select[Any] = select(
        product.c.id.label("product_id"),
        cast(null(), Integer).label("thing_id"),
        product.c.name,
        # The larger of the two, because a product by hand is not on top of its minimum. A null is
        # ignored here too.
        cast(func.greatest(product.c.needed, still), Integer).label("quantity"),
        cast(product.c.needed, Integer).label("needed"),
        func.coalesce(is_asked, False).label("is_asked"),
        product.c.minimum,
        product.c.in_house,
        product.c.parts,
        product.c.is_ticked,
    ).where(or_(product.c.needed.is_not(None), is_asked))
    things: Select[Any] = select(
        cast(null(), Integer),
        ShoppingItem.id,
        ShoppingItem.name,
        ShoppingItem.quantity,
        cast(null(), Integer),
        literal(True),
        cast(null(), product.c.minimum.type),
        cast(null(), product.c.in_house.type),
        cast(null(), product.c.parts.type),
        ShoppingItem.ticked_after.is_not(None),
    ).where(ShoppingItem.household_id == household_id, ShoppingItem.name.is_not(None))
    return union_all(products, things).cte("on_the_list")
