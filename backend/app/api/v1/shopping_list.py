"""What to buy: products below their minimum, and whatever people add by hand. Everybody in the
household may do all of this. Nothing here ever changes the stock."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import ColumnElement, delete, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import MyHousehold, RowId, SessionDep
from app.api.responses import HOUSEHOLD_NOT_FOUND, refusal
from app.api.stock import lock_product
from app.core.households import hold_household, lock_household
from app.core.shopping import on_the_list
from app.db.names import lower_case, without_accents
from app.models import Product, ShoppingItem, StockChange
from app.schemas import Page, ShoppingAdd, ShoppingClear, ShoppingRead, ShoppingUpdate

router = APIRouter()

NOT_FOUND = refusal(
    404, "No household with this id that the user is in, or no such thing on its list"
)
# Of what is not a product. Of those there is at most one row per product.
MAX_THINGS = 200


def _no_household() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")


def _not_on_the_list() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "This is not on the list")


async def _hold(session: AsyncSession, household_id: int) -> None:
    """Not the user, as a change of the stock does, because nothing here points at them."""
    if not await hold_household(session, household_id):
        raise _no_household()


async def _find(
    session: AsyncSession, household_id: int, *, product_id: int | None = None, thing_id: int = 0
) -> ShoppingRead | None:
    listed = on_the_list(household_id)
    wanted: ColumnElement[bool] = (
        listed.c.thing_id == thing_id if product_id is None else listed.c.product_id == product_id
    )
    row = (await session.execute(select(listed).where(wanted))).one_or_none()
    return _read(row) if row else None


def _read(row: object) -> ShoppingRead:
    values = dict(row._mapping)  # type: ignore[attr-defined]
    return ShoppingRead(**values | {"parts": sorted(values["parts"] or (), reverse=True)})


async def _find_item(
    session: AsyncSession, household_id: int, product_id: int
) -> ShoppingItem | None:
    """What people did with this product. Nobody else changes it while the product is locked."""
    return await session.scalar(
        select(ShoppingItem)
        .where(ShoppingItem.household_id == household_id, ShoppingItem.product_id == product_id)
        .execution_options(populate_existing=True)
    )


async def _last_change_id(session: AsyncSession, household_id: int, product_id: int) -> int:
    """Also one that was undone. It only has to come before whatever happens next."""
    last = await session.scalar(
        select(func.max(StockChange.id)).where(
            StockChange.household_id == household_id, StockChange.product_id == product_id
        )
    )
    return last or 0


async def _lock_thing(session: AsyncSession, household_id: int, thing_id: int) -> ShoppingItem:
    thing = await session.scalar(
        select(ShoppingItem)
        .where(
            ShoppingItem.id == thing_id,
            ShoppingItem.household_id == household_id,
            ShoppingItem.name.is_not(None),
        )
        .with_for_update()
    )
    if thing is None:
        raise _not_on_the_list()
    return thing


@router.get("", response_model=Page[ShoppingRead], responses=HOUSEHOLD_NOT_FOUND)
async def list_shopping(
    access: MyHousehold,
    session: SessionDep,
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
) -> Page[ShoppingRead]:
    """By name, and what is in the basket after the rest."""
    listed = on_the_list(access.household.id)
    total = await session.scalar(select(func.count()).select_from(listed))
    rows = await session.execute(
        select(listed)
        # The ids make the order certain.
        .order_by(
            listed.c.is_ticked,
            without_accents(listed.c.name),
            listed.c.product_id,
            listed.c.thing_id,
        )
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return Page(
        items=[_read(row) for row in rows], total=total or 0, page=page, page_size=page_size
    )


@router.post(
    "",
    response_model=ShoppingRead,
    status_code=status.HTTP_201_CREATED,
    responses=NOT_FOUND | refusal(409, "The product is archived, or the list is full"),
)
async def add_to_list(
    payload: ShoppingAdd, access: MyHousehold, session: SessionDep
) -> ShoppingRead | None:
    """What is there already stays one row, and only loses its tick. A new quantity takes the place
    of the old one."""
    household_id = access.household.id
    product_id = payload.product_id
    if payload.name is None:
        await _hold(session, household_id)
    else:
        # One at a time, so that two people who add the same make one row, and for the limit.
        if await lock_household(session, household_id) is None:
            raise _no_household()
        typed = literal(payload.name)
        product_id = await session.scalar(
            select(Product.id)
            .where(
                Product.household_id == household_id,
                ~Product.is_archived,
                without_accents(Product.name) == without_accents(typed),
            )
            # "Caffe" and "Caffè" can both be there.
            .order_by((lower_case(Product.name) == lower_case(typed)).desc(), Product.id)
            .limit(1)
        )
    if product_id is None:
        item = await _add_thing(session, household_id, payload)
    else:
        item = await _add_product(session, household_id, product_id, payload.quantity)
    item.ticked_after = None
    await session.flush()
    answer = await _find(session, household_id, product_id=product_id, thing_id=item.id)
    await session.commit()
    return answer


async def _add_product(
    session: AsyncSession, household_id: int, product_id: int, quantity: int | None
) -> ShoppingItem:
    stock = await lock_product(session, household_id, product_id)
    if stock.product.is_archived:
        raise HTTPException(status.HTTP_409_CONFLICT, "This product is archived")
    item = await _find_item(session, household_id, product_id)
    if item is None:
        item = ShoppingItem(household_id=household_id, product_id=product_id)
        session.add(item)
    listed = await _find(session, household_id, product_id=product_id)
    if quantity is not None or listed is None:
        item.quantity = quantity
        item.asked_after = await _last_change_id(session, household_id, product_id)
    return item


async def _add_thing(
    session: AsyncSession, household_id: int, payload: ShoppingAdd
) -> ShoppingItem:
    typed = literal(payload.name)
    item = await session.scalar(
        select(ShoppingItem)
        .where(
            ShoppingItem.household_id == household_id,
            without_accents(ShoppingItem.name) == without_accents(typed),
        )
        .with_for_update()
    )
    if item is None:
        count = await session.scalar(
            select(func.count()).where(
                ShoppingItem.household_id == household_id, ShoppingItem.name.is_not(None)
            )
        )
        if (count or 0) >= MAX_THINGS:
            raise HTTPException(status.HTTP_409_CONFLICT, "The list is full")
        item = ShoppingItem(household_id=household_id, name=payload.name, asked_after=0)
        session.add(item)
    if payload.quantity is not None:
        item.quantity = payload.quantity
    return item


@router.patch(
    "/products/{product_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=NOT_FOUND,
)
async def update_product_on_list(
    product_id: RowId, payload: ShoppingUpdate, access: MyHousehold, session: SessionDep
) -> None:
    """Ticks a product or takes the tick away, or says how many to buy. Twice is the same as
    once."""
    household_id = access.household.id
    await _hold(session, household_id)
    # So that nobody adds its packs, or changes its minimum, between looking and ticking.
    await lock_product(session, household_id, product_id)
    listed = await _find(session, household_id, product_id=product_id)
    if listed is None:
        raise _not_on_the_list()
    item = await _find_item(session, household_id, product_id)
    if item is None:
        item = ShoppingItem(household_id=household_id, product_id=product_id)
        session.add(item)
    if not listed.is_ticked:
        # It can have ended, which follows from `asked_after`. Once that moves it would be back.
        item.ticked_after = None
    last_id = await _last_change_id(session, household_id, product_id)
    if "quantity" in payload.model_fields_set:
        item.quantity = payload.quantity
        item.asked_after = last_id
    if payload.is_ticked is not None:
        item.ticked_after = last_id if payload.is_ticked else None
    await session.commit()


@router.delete(
    "/products/{product_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
async def remove_product_from_list(
    product_id: RowId, access: MyHousehold, session: SessionDep
) -> None:
    """Takes back that somebody added it. It stays for as long as it is below its minimum."""
    household_id = access.household.id
    await _hold(session, household_id)
    await lock_product(session, household_id, product_id)
    listed = await _find(session, household_id, product_id=product_id)
    item = await _find_item(session, household_id, product_id)
    if item is not None:
        if listed is None or not listed.is_ticked:
            # As in `update_product_on_list`.
            item.ticked_after = None
        item.quantity = None
        item.asked_after = None
        await session.commit()


@router.patch("/things/{thing_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
async def update_thing(
    thing_id: RowId, payload: ShoppingUpdate, access: MyHousehold, session: SessionDep
) -> None:
    """The same for something that is not a product."""
    await _hold(session, access.household.id)
    thing = await _lock_thing(session, access.household.id, thing_id)
    if "quantity" in payload.model_fields_set:
        thing.quantity = payload.quantity
    if payload.is_ticked is not None:
        thing.ticked_after = 0 if payload.is_ticked else None
    await session.commit()


@router.delete("/things/{thing_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
async def remove_thing(thing_id: RowId, access: MyHousehold, session: SessionDep) -> None:
    await _hold(session, access.household.id)
    await session.delete(await _lock_thing(session, access.household.id, thing_id))
    await session.commit()


@router.post("/clear", status_code=status.HTTP_204_NO_CONTENT, responses=HOUSEHOLD_NOT_FOUND)
async def clear_things(payload: ShoppingClear, access: MyHousehold, session: SessionDep) -> None:
    """Takes away what is ticked and is not a product. Something that is gone already, or that lost
    its tick in the meantime, is left alone."""
    household_id = access.household.id
    await _hold(session, household_id)
    ticked = (
        await session.scalars(
            select(ShoppingItem.id)
            .where(
                ShoppingItem.household_id == household_id,
                ShoppingItem.id.in_(payload.thing_ids),
                ShoppingItem.name.is_not(None),
                ShoppingItem.ticked_after.is_not(None),
            )
            .order_by(ShoppingItem.id)
            .with_for_update()
        )
    ).all()
    await session.execute(delete(ShoppingItem).where(ShoppingItem.id.in_(ticked)))
    await session.commit()
