"""What the routes about batches and about changes of the stock share."""

from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.stock import LockedStock, hold_for_change, last_change_id, lock_stock
from app.models import Batch, BatchState, Household, Location, Product, StockChange, User
from app.schemas import BatchRead, LocationRead, PersonRead, StockChangeRead


def _no_product() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")


async def hold(session: AsyncSession, household_id: int, user_id: int) -> None:
    if not await hold_for_change(session, household_id, user_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")


async def lock_product(session: AsyncSession, household_id: int, product_id: int) -> LockedStock:
    stock = await lock_stock(session, household_id, product_id)
    if stock is None:
        raise _no_product()
    return stock


async def find_product(session: AsyncSession, household_id: int, product_id: int) -> Product:
    product = await session.scalar(
        select(Product).where(Product.id == product_id, Product.household_id == household_id)
    )
    if product is None:
        raise _no_product()
    return product


def read_batch(batch: Batch, location: Location | None) -> BatchRead:
    return BatchRead(
        id=batch.id,
        product_id=batch.product_id,
        quantity=batch.quantity,
        expires_on=batch.expires_on,
        location=LocationRead.model_validate(location) if location else None,
        opened_on=batch.opened_on,
    )


def _person(user: User | None) -> PersonRead | None:
    return PersonRead.model_validate(user) if user else None


async def read_changes(
    session: AsyncSession,
    household: Household,
    product: Product,
    *conditions: ColumnElement[bool],
    limit: int,
    offset: int = 0,
) -> list[StockChangeRead]:
    """The changes of a product, the newest first."""
    last_id = await last_change_id(session, product)
    timezone = ZoneInfo(household.timezone)
    by, undone_by = aliased(User), aliased(User)
    before, after = (
        select(
            func.coalesce(func.sum(case((BatchState.is_after == is_after, BatchState.quantity))), 0)
        )
        .where(BatchState.change_id == StockChange.id)
        .scalar_subquery()
        for is_after in (False, True)
    )
    rows = await session.execute(
        select(StockChange, by, undone_by, before, after)
        .outerjoin(by, by.id == StockChange.user_id)
        .outerjoin(undone_by, undone_by.id == StockChange.undone_by_id)
        .where(
            StockChange.household_id == household.id,
            StockChange.product_id == product.id,
            *conditions,
        )
        .order_by(StockChange.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return [
        StockChangeRead(
            id=change.id,
            kind=change.kind,
            quantity=abs(had - has),
            quantity_before=had,
            quantity_after=has,
            at=change.created_at.astimezone(timezone),
            by=_person(who),
            is_undone=change.undone_at is not None,
            undone_by=_person(undoer),
            can_undo=change.id == last_id,
        )
        for change, who, undoer, had, has in rows
    ]
