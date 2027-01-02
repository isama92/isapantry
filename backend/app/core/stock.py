"""The rules about what is in the house: the order of use, and a record of every change.

Every change goes through `lock_stock` and ends with `record`. The first lets only one change to a
product go on at a time. So each of them decides on what the previous one left behind, and the last
change of a product is the one with the highest id.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.households import hold_household
from app.core.shopping import drop_tick, is_short
from app.models import Batch, BatchState, ChangeKind, Product, StockChange, User

# What a change can do to a batch, and so what undoing it brings back.
FIELDS = ("quantity", "unit", "expires_on", "location_id", "opened_on")

States = dict[int, dict[str, Any]]


@dataclass
class LockedStock:
    """A product with its batches, which nobody else changes until the transaction ends."""

    product: Product
    batches: list[Batch]
    before: States


def _started(batch: Batch) -> Decimal:
    """What is left of the pack that somebody has been in, also when nobody marked it as opened."""
    return batch.quantity if batch.opened_on is not None else batch.quantity % 1


def in_order_of_use(batches: Iterable[Batch]) -> list[Batch]:
    """A started pack goes first, also when a closed one expires earlier. Then by date, and without
    a date last. On the same day, one that is marked as opened. The id makes the order certain."""
    return sorted(
        batches,
        key=lambda batch: (
            not _started(batch),
            batch.expires_on or date.max,
            batch.opened_on or date.max,
            batch.id,
        ),
    )


def take(batches: Iterable[Batch], quantity: Decimal) -> None:
    """Takes this many packs in the order of use. There have to be that many. A batch that is used
    up is left at zero."""
    batches = list(batches)
    # First every started pack, and only then the closed ones. A batch of 2.5 has both, and its full
    # packs wait for their date like any other.
    for part_of in (_started, lambda batch: batch.quantity):
        for batch in in_order_of_use(batches):
            part = min(quantity, part_of(batch))
            batch.quantity -= part
            quantity -= part


def _states(batches: Iterable[Batch]) -> States:
    return {batch.id: {name: getattr(batch, name) for name in FIELDS} for batch in batches}


def _total(states: States) -> Decimal:
    return sum((state["quantity"] for state in states.values()), Decimal(0))


async def _load(session: AsyncSession, product: Product) -> list[Batch]:
    return list(
        await session.scalars(
            select(Batch)
            .where(Batch.household_id == product.household_id, Batch.product_id == product.id)
            .execution_options(populate_existing=True)
        )
    )


async def hold_for_change(session: AsyncSession, household_id: int, user_id: int) -> bool:
    """False when the household is gone."""
    # The record points at the user, which locks that row. A user comes before a household, or this
    # and an admin who changes the address of this user and disables them wait for each other.
    await session.execute(
        select(User.id).where(User.id == user_id).with_for_update(read=True, key_share=True)
    )
    return await hold_household(session, household_id)


async def lock_stock(
    session: AsyncSession, household_id: int, product_id: int
) -> LockedStock | None:
    """After `hold_for_change`. None when the product is not in this household. The product stands
    for all of its batches, because one that is used up cannot be locked any more."""
    product = await session.scalar(
        select(Product)
        .where(Product.id == product_id, Product.household_id == household_id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    if product is None:
        return None
    batches = await _load(session, product)
    return LockedStock(product, batches, _states(batches))


def _drops_below(stock: LockedStock, after: States) -> bool:
    return is_short(stock.product, _total(after)) and not is_short(
        stock.product, _total(stock.before)
    )


async def record(
    session: AsyncSession,
    stock: LockedStock,
    kind: ChangeKind,
    user_id: int,
    request_id: UUID | None = None,
) -> StockChange | None:
    """Writes down what changed since `lock_stock`. Call it before the commit. None when nothing
    did."""
    await session.flush()
    after = _states(await _load(session, stock.product))
    changed = [
        batch_id
        for batch_id in sorted(stock.before.keys() | after.keys())
        if stock.before.get(batch_id) != after.get(batch_id)
    ]
    if not changed:
        return None
    if _drops_below(stock, after):
        await drop_tick(session, stock.product)
    household_id = stock.product.household_id
    change = StockChange(
        household_id=household_id,
        product_id=stock.product.id,
        kind=kind,
        request_id=request_id,
        user_id=user_id,
    )
    session.add(change)
    await session.flush()
    session.add_all(
        BatchState(
            change_id=change.id,
            batch_id=batch_id,
            is_after=is_after,
            household_id=household_id,
            **states[batch_id],
        )
        for batch_id in changed
        for is_after, states in ((False, stock.before), (True, after))
        if batch_id in states
    )
    await session.flush()
    return change


async def last_change_id(session: AsyncSession, product: Product) -> int | None:
    """The one that can be undone. What was undone already does not count."""
    return await session.scalar(
        select(func.max(StockChange.id)).where(
            StockChange.household_id == product.household_id,
            StockChange.product_id == product.id,
            StockChange.undone_at.is_(None),
        )
    )


async def undo(
    session: AsyncSession, stock: LockedStock, change: StockChange, user_id: int
) -> None:
    """Puts every batch of the last change back as it was. Nothing changed them since, because that
    would be the last change now. Only removing a location did, and that also empties it here."""
    there = {batch.id: batch for batch in stock.batches}
    states = (
        await session.scalars(select(BatchState).where(BatchState.change_id == change.id))
    ).all()
    before = {state.batch_id: state for state in states if not state.is_after}
    for batch_id in {state.batch_id for state in states} - before.keys():
        await session.delete(there[batch_id])
    for batch_id, state in before.items():
        batch = there.get(batch_id)
        if batch is None:
            # With its old id, which the changes before this one still know it by.
            batch = Batch(
                id=batch_id, household_id=change.household_id, product_id=change.product_id
            )
            session.add(batch)
        for name in FIELDS:
            setattr(batch, name, getattr(state, name))
    await session.flush()
    if _total(_states(await _load(session, stock.product))) < _total(stock.before):
        # Also when it was below its minimum already, because there is more to buy now. A tick from
        # before the change was about what is there again now, so that one stays.
        await drop_tick(session, stock.product, since=change.id)
    change.undone_at = datetime.now(UTC)
    change.undone_by_id = user_id
