"""Using stock and throwing it away, the history of a product, and undoing the last change.
Everybody in the household may do all of this, also with a change of somebody else."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, MyHousehold, RowId, SessionDep
from app.api.responses import Responses, refusal
from app.api.stock import find_product, hold, lock_product, read_changes
from app.core.households import HouseholdAccess
from app.core.stock import last_change_id, record, take, undo
from app.models import ChangeKind, Product, StockChange
from app.schemas import NotEnough, Page, StockChangeRead, StockUse
from app.schemas.common import MAX_ID

router = APIRouter()

NOT_FOUND = refusal(
    404, "No household with this id that the user is in, or something else is not in it"
)
NOT_ENOUGH: Responses = {
    409: {"model": NotEnough, "description": "There is not that much, or the batch has changed"}
}


async def _read(
    session: AsyncSession, access: HouseholdAccess, product: Product, change_id: int
) -> StockChangeRead:
    changes = await read_changes(
        session, access.household, product, StockChange.id == change_id, limit=1
    )
    return changes[0]


@router.get("", response_model=Page[StockChangeRead], responses=NOT_FOUND)
async def list_changes(
    product_id: Annotated[int, Query(ge=1, le=MAX_ID)],
    access: MyHousehold,
    session: SessionDep,
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 50,
) -> Page[StockChangeRead]:
    """The history of one product, the newest first."""
    product = await find_product(session, access.household.id, product_id)
    total = await session.scalar(
        select(func.count()).where(
            StockChange.household_id == access.household.id, StockChange.product_id == product_id
        )
    )
    items = await read_changes(
        session, access.household, product, limit=page_size, offset=(page - 1) * page_size
    )
    return Page(items=items, total=total or 0, page=page, page_size=page_size)


@router.post(
    "",
    response_model=StockChangeRead,
    status_code=status.HTTP_201_CREATED,
    responses=NOT_FOUND | NOT_ENOUGH,
)
async def use_stock(
    payload: StockUse, access: MyHousehold, user: CurrentUser, session: SessionDep
) -> StockChangeRead | JSONResponse:
    """Uses packs or throws them away. The same request twice changes something once, and both get
    the same answer."""
    household_id = access.household.id
    await hold(session, household_id, user.id)
    stock = await lock_product(session, household_id, payload.product_id)
    done = await session.scalar(
        select(StockChange.id).where(
            StockChange.product_id == payload.product_id,
            StockChange.request_id == payload.request_id,
        )
    )
    if done is not None:
        return await _read(session, access, stock.product, done)

    batches = stock.batches
    picked = payload.batch
    if picked is not None:
        batches = [batch for batch in batches if batch.id == picked.id]
        if not batches:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Batch not found")
        if batches[0].quantity != picked.quantity_was:
            changed = NotEnough(detail="The quantity has changed", available=None)
            return JSONResponse(changed.model_dump(), status.HTTP_409_CONFLICT)
    available = sum(batch.quantity for batch in batches)
    if payload.quantity > available:
        refused = NotEnough(detail="There is not that much in the house", available=available)
        return JSONResponse(refused.model_dump(), status.HTTP_409_CONFLICT)

    take(batches, payload.quantity)
    for batch in batches:
        if not batch.quantity:
            await session.delete(batch)
    change = await record(
        session, stock, ChangeKind(payload.kind), user.id, request_id=payload.request_id
    )
    assert change is not None  # An amount is never zero.
    answer = await _read(session, access, stock.product, change.id)
    await session.commit()
    return answer


@router.post(
    "/{change_id}/undo",
    response_model=StockChangeRead,
    responses=NOT_FOUND | refusal(409, "Something else changed the stock of this product since"),
)
async def undo_change(
    change_id: RowId, access: MyHousehold, user: CurrentUser, session: SessionDep
) -> StockChangeRead:
    """Takes back the last change of a product. One that was undone already stays as it is, so twice
    is the same as once."""
    household_id = access.household.id
    await hold(session, household_id, user.id)
    product_id = await session.scalar(
        select(StockChange.product_id).where(
            StockChange.id == change_id, StockChange.household_id == household_id
        )
    )
    if product_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Change not found")
    stock = await lock_product(session, household_id, product_id)
    # Only now, because somebody else may have undone it during the wait.
    change = await session.get_one(StockChange, change_id, populate_existing=True)
    if change.undone_at is None:
        if change_id != await last_change_id(session, stock.product):
            raise HTTPException(status.HTTP_409_CONFLICT, "This is no longer the last change")
        await undo(session, stock, change, user.id)
    answer = await _read(session, access, stock.product, change_id)
    await session.commit()
    return answer
