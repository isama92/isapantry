"""What is in the house: packs of a product, with a date and a location. Everybody in the household
may do all of this. How a change is locked and recorded is in app/core/stock.py."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, MyHousehold, RowId, SessionDep
from app.api.responses import refusal
from app.api.stock import find_product, hold, lock_product, read_changes
from app.core.households import today_in
from app.core.stock import LockedStock, in_order_of_use, record
from app.models import PACK, Batch, ChangeKind, Location, Product
from app.schemas import (
    BatchCreate,
    BatchInStock,
    BatchOpen,
    BatchRead,
    BatchUpdate,
    LocationRead,
    Stock,
)
from app.schemas.common import MAX_ID

router = APIRouter()

NOT_FOUND = refusal(
    404, "No household with this id that the user is in, or something else is not in it"
)


def _read(batch: Batch, location: Location | None) -> BatchRead:
    return BatchRead(
        id=batch.id,
        product_id=batch.product_id,
        quantity=batch.quantity,
        expires_on=batch.expires_on,
        location=LocationRead.model_validate(location) if location else None,
        opened_on=batch.opened_on,
    )


def _after(today: date, days: int | None) -> date | None:
    return None if days is None else today + timedelta(days=days)


def _if_opened(batch: Batch, product: Product, today: date) -> date | None:
    """Opening never makes a pack keep longer."""
    days = [batch.expires_on, _after(today, product.opened_shelf_life_days)]
    return min((day for day in days if day is not None), default=None)


async def _lock_batch(
    session: AsyncSession, household_id: int, user_id: int, batch_id: int
) -> tuple[LockedStock, Batch]:
    await hold(session, household_id, user_id)
    product_id = await session.scalar(
        select(Batch.product_id).where(Batch.id == batch_id, Batch.household_id == household_id)
    )
    if product_id is not None:
        stock = await lock_product(session, household_id, product_id)
        # It can be used up since the query before this one.
        for batch in stock.batches:
            if batch.id == batch_id:
                return stock, batch
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Batch not found")


async def _find_location(
    session: AsyncSession, household_id: int, location_id: int | None
) -> Location | None:
    """Nobody can remove it after this, because that waits for the household."""
    if location_id is None:
        return None
    location = await session.scalar(
        select(Location).where(Location.id == location_id, Location.household_id == household_id)
    )
    if location is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Location not found")
    return location


@router.get("", response_model=Stock, responses=NOT_FOUND)
async def list_batches(
    product_id: Annotated[int, Query(ge=1, le=MAX_ID)], access: MyHousehold, session: SessionDep
) -> Stock:
    """What is in the house of one product, in the order of use. Also for an archived product."""
    product = await find_product(session, access.household.id, product_id)
    rows = await session.execute(
        select(Batch, Location)
        .outerjoin(Location, Location.id == Batch.location_id)
        .where(Batch.household_id == access.household.id, Batch.product_id == product_id)
    )
    locations: dict[Batch, Location | None] = dict(rows.all())
    today = today_in(access.household)
    last = await read_changes(session, access.household, product, limit=1)
    return Stock(
        today=today,
        suggested_expires_on=_after(today, product.shelf_life_days),
        batches=[
            BatchInStock(
                **_read(batch, locations[batch]).model_dump(),
                expires_on_if_opened=_if_opened(batch, product, today),
            )
            for batch in in_order_of_use(locations)
        ],
        last_change=last[0] if last else None,
    )


@router.post(
    "",
    response_model=BatchRead,
    status_code=status.HTTP_201_CREATED,
    responses=NOT_FOUND | refusal(409, "The product is archived"),
)
async def create_batch(
    payload: BatchCreate, access: MyHousehold, user: CurrentUser, session: SessionDep
) -> BatchRead:
    household_id = access.household.id
    await hold(session, household_id, user.id)
    # Waits for somebody who is archiving it, and the other way around.
    stock = await lock_product(session, household_id, payload.product_id)
    if stock.product.is_archived:
        raise HTTPException(status.HTTP_409_CONFLICT, "This product is archived")
    location = await _find_location(session, household_id, payload.location_id)
    batch = Batch(household_id=household_id, unit=PACK, **payload.model_dump())
    session.add(batch)
    await record(session, stock, ChangeKind.added, user.id)
    await session.commit()
    return _read(batch, location)


@router.patch(
    "/{batch_id}",
    response_model=BatchRead,
    responses=NOT_FOUND
    | refusal(409, "The quantity has changed, or is more than one for an opened pack"),
)
async def update_batch(
    batch_id: RowId,
    payload: BatchUpdate,
    access: MyHousehold,
    user: CurrentUser,
    session: SessionDep,
) -> BatchRead:
    """Corrects a batch. Moving it is a change of its location."""
    household_id = access.household.id
    stock, batch = await _lock_batch(session, household_id, user.id, batch_id)
    sent = payload.model_fields_set
    location_id = payload.location_id if "location_id" in sent else batch.location_id
    location = await _find_location(session, household_id, location_id)
    batch.location_id = location_id
    if payload.opened is False:
        batch.opened_on = None
    if payload.quantity is not None:
        if payload.quantity_was != batch.quantity:
            raise HTTPException(status.HTTP_409_CONFLICT, "The quantity has changed")
        if batch.opened_on is not None and payload.quantity > 1:
            raise HTTPException(status.HTTP_409_CONFLICT, "An opened pack is at most one pack")
        batch.quantity = payload.quantity
    if "expires_on" in sent:
        batch.expires_on = payload.expires_on
    recounted = batch.quantity != stock.before[batch_id]["quantity"]
    kind = ChangeKind.corrected if recounted else ChangeKind.edited
    await record(session, stock, kind, user.id)
    await session.commit()
    return _read(batch, location)


@router.post(
    "/{batch_id}/open",
    response_model=BatchRead,
    responses=NOT_FOUND | refusal(409, "It is opened already, or the quantity has changed"),
)
async def open_pack(
    batch_id: RowId,
    payload: BatchOpen,
    access: MyHousehold,
    user: CurrentUser,
    session: SessionDep,
) -> BatchRead:
    """Makes one pack an opened one, with a date of its own, and answers with that pack. The rest
    stays as it is, so the total never changes."""
    household_id = access.household.id
    stock, batch = await _lock_batch(session, household_id, user.id, batch_id)
    if batch.opened_on is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This pack is opened already")
    if payload.quantity_was != batch.quantity:
        raise HTTPException(status.HTTP_409_CONFLICT, "The quantity has changed")
    location = await _find_location(session, household_id, batch.location_id)
    # A pack that is not full comes first, because somebody has been in it already.
    quantity = batch.quantity % 1 or Decimal(1)
    opened = batch
    if quantity < batch.quantity:
        batch.quantity -= quantity
        opened = Batch(
            household_id=household_id,
            product_id=batch.product_id,
            location_id=batch.location_id,
            quantity=quantity,
            unit=batch.unit,
        )
        session.add(opened)
    opened.opened_on = today_in(access.household)
    opened.expires_on = payload.expires_on
    await record(session, stock, ChangeKind.opened, user.id)
    await session.commit()
    return _read(opened, location)


@router.delete("/{batch_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
async def delete_batch(
    batch_id: RowId, access: MyHousehold, user: CurrentUser, session: SessionDep
) -> None:
    """For a batch that was added by mistake."""
    stock, batch = await _lock_batch(session, access.household.id, user.id, batch_id)
    await session.delete(batch)
    await record(session, stock, ChangeKind.removed, user.id)
    await session.commit()
