"""What has expired or is about to, over all products. Everybody in the household may see it."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.api.deps import MyHousehold, SessionDep
from app.api.responses import refusal
from app.api.stock import read_batch, read_changes
from app.core.expiring import SOON_DAYS, count_urgent, is_urgent
from app.core.households import today_in
from app.db.names import without_accents
from app.models import Batch, BatchState, Household, Location, Product, StockChange
from app.schemas import ExpiringBatch, ExpiringChange, ExpiringPage

router = APIRouter()


@router.get(
    "",
    response_model=ExpiringPage,
    responses=refusal(404, "No household with this id that the user is in"),
)
async def list_expiring(
    access: MyHousehold,
    session: SessionDep,
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
) -> ExpiringPage:
    """Every batch that has expired or is about to, the earliest date first. Also of an archived
    product, and never one without a date."""
    household = access.household
    today = today_in(household)
    other = aliased(Batch)
    has_others = exists().where(
        other.household_id == Batch.household_id,
        other.product_id == Batch.product_id,
        other.id != Batch.id,
    )
    rows = await session.execute(
        select(Batch, Product, Location, has_others)
        .join(Product, Product.id == Batch.product_id)
        .outerjoin(Location, Location.id == Batch.location_id)
        .where(Batch.household_id == household.id, is_urgent(Batch.expires_on, today))
        # On the same day an opened pack first, as in the order of use. The id makes it certain.
        .order_by(
            Batch.expires_on,
            Batch.opened_on.nulls_last(),
            without_accents(Product.name),
            Batch.id,
        )
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return ExpiringPage(
        items=[
            ExpiringBatch(
                **read_batch(batch, location).model_dump(),
                product_name=product.name,
                is_archived=product.is_archived,
                days_left=(batch.expires_on - today).days,
                has_others=others,
            )
            for batch, product, location, others in rows
        ],
        total=sum(await count_urgent(session, household.id, today)),
        page=page,
        page_size=page_size,
        today=today,
        soon_days=SOON_DAYS,
        last_change=await _last_change(session, household, today),
    )


async def _last_change(
    session: AsyncSession, household: Household, today: date
) -> ExpiringChange | None:
    was_here = exists().where(
        BatchState.change_id == StockChange.id,
        ~BatchState.is_after,
        is_urgent(BatchState.expires_on, today),
    )
    last = (
        await session.execute(
            select(StockChange.id, Product)
            .join(Product, Product.id == StockChange.product_id)
            .where(StockChange.household_id == household.id, was_here)
            .order_by(StockChange.id.desc())
            .limit(1)
        )
    ).one_or_none()
    if last is None:
        return None
    change_id, product = last
    (change,) = await read_changes(
        session, household, product, StockChange.id == change_id, limit=1
    )
    return ExpiringChange(product_name=product.name, change=change)
