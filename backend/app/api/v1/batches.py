"""What is in the house: packs of a product, with a date and a location. Everybody in the household
may do all of this. Every change holds the household first, see `hold_household`."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import MyHousehold, RowId, SessionDep
from app.api.responses import refusal
from app.core.households import hold_household, today_in
from app.models import PACK, Batch, Location, Product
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


async def _hold(session: AsyncSession, household_id: int) -> None:
    if not await hold_household(session, household_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")


async def _lock_batch(session: AsyncSession, household_id: int, batch_id: int) -> Batch:
    await _hold(session, household_id)
    batch = await session.scalar(
        select(Batch)
        .where(Batch.id == batch_id, Batch.household_id == household_id)
        .with_for_update(key_share=True)
    )
    if batch is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Batch not found")
    return batch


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
    """What is in the house of one product, in the order in which it expires. Also for an archived
    product."""
    product = await session.scalar(
        select(Product).where(Product.id == product_id, Product.household_id == access.household.id)
    )
    if product is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    rows = await session.execute(
        select(Batch, Location)
        .outerjoin(Location, Location.id == Batch.location_id)
        .where(Batch.household_id == access.household.id, Batch.product_id == product_id)
        # On the same day an opened pack comes first. The id makes the order certain.
        .order_by(Batch.expires_on.nulls_last(), Batch.opened_on.nulls_last(), Batch.id)
    )
    today = today_in(access.household)
    return Stock(
        today=today,
        suggested_expires_on=_after(today, product.shelf_life_days),
        batches=[
            BatchInStock(
                **_read(batch, location).model_dump(),
                expires_on_if_opened=_if_opened(batch, product, today),
            )
            for batch, location in rows
        ],
    )


@router.post(
    "",
    response_model=BatchRead,
    status_code=status.HTTP_201_CREATED,
    responses=NOT_FOUND | refusal(409, "The product is archived"),
)
async def create_batch(payload: BatchCreate, access: MyHousehold, session: SessionDep) -> BatchRead:
    household_id = access.household.id
    await _hold(session, household_id)
    product = await session.scalar(
        select(Product)
        .where(Product.id == payload.product_id, Product.household_id == household_id)
        # Waits for somebody who is archiving it, and the other way around.
        .with_for_update(read=True)
    )
    if product is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    if product.is_archived:
        raise HTTPException(status.HTTP_409_CONFLICT, "This product is archived")
    location = await _find_location(session, household_id, payload.location_id)
    batch = Batch(household_id=household_id, unit=PACK, **payload.model_dump())
    session.add(batch)
    await session.commit()
    return _read(batch, location)


@router.patch(
    "/{batch_id}",
    response_model=BatchRead,
    responses=NOT_FOUND
    | refusal(409, "The quantity has changed, or is more than one for an opened pack"),
)
async def update_batch(
    batch_id: RowId, payload: BatchUpdate, access: MyHousehold, session: SessionDep
) -> BatchRead:
    """Corrects a batch. Moving it is a change of its location."""
    household_id = access.household.id
    batch = await _lock_batch(session, household_id, batch_id)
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
    await session.commit()
    return _read(batch, location)


@router.post(
    "/{batch_id}/open",
    response_model=BatchRead,
    responses=NOT_FOUND | refusal(409, "It is opened already, or the quantity has changed"),
)
async def open_pack(
    batch_id: RowId, payload: BatchOpen, access: MyHousehold, session: SessionDep
) -> BatchRead:
    """Makes one pack an opened one, with a date of its own, and answers with that pack. The rest
    stays as it is, so the total never changes."""
    household_id = access.household.id
    batch = await _lock_batch(session, household_id, batch_id)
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
    await session.commit()
    return _read(opened, location)


@router.delete("/{batch_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
async def delete_batch(batch_id: RowId, access: MyHousehold, session: SessionDep) -> None:
    """For a batch that was added by mistake."""
    batch = await _lock_batch(session, access.household.id, batch_id)
    await session.delete(batch)
    await session.commit()
