"""The products of a household. Everybody in it may do all of this. Nothing is ever deleted here,
only archived."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy import exists, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import MyHousehold, RowId, SessionDep
from app.api.names import commit_name
from app.api.responses import HOUSEHOLD_NOT_FOUND, Responses, refusal
from app.core.households import hold_household, lock_household
from app.core.shopping import drop_tick, is_short, take_off
from app.db.names import lower_case, name_contains, without_accents
from app.models import PACK, Batch, Product
from app.schemas import (
    PackSize,
    PackSizeRead,
    ProductCreate,
    ProductInList,
    ProductNameTaken,
    ProductPage,
    ProductRead,
    ProductUpdate,
)
from app.schemas.user import NO_NUL

router = APIRouter()

NOT_FOUND = refusal(404, "No household with this id that the user is in, or no such product in it")
NAME_TAKEN: Responses = {
    409: {"model": ProductNameTaken, "description": "Another product already has this name"}
}


def _read(product: Product) -> ProductRead:
    size = None
    if product.pack_size_amount is not None and product.pack_size_label is not None:
        size = PackSizeRead(amount=product.pack_size_amount, label=product.pack_size_label)
    return ProductRead(
        id=product.id,
        name=product.name,
        pack_size=size,
        minimum_stock=product.minimum_stock,
        shelf_life_days=product.shelf_life_days,
        opened_shelf_life_days=product.opened_shelf_life_days,
        is_archived=product.is_archived,
    )


def _change(product: Product, payload: ProductCreate | ProductUpdate) -> None:
    """Takes over the fields that were sent."""
    sent = payload.model_fields_set
    if payload.name is not None:
        product.name = payload.name
    if "pack_size" in sent:
        size: PackSize | None = payload.pack_size
        product.pack_size_amount = size.amount if size else None
        product.pack_size_label = size.label if size else None
    if "minimum_stock" in sent:
        product.minimum_stock = payload.minimum_stock
        product.minimum_stock_unit = None if payload.minimum_stock is None else PACK
    if "shelf_life_days" in sent:
        product.shelf_life_days = payload.shelf_life_days
    if "opened_shelf_life_days" in sent:
        product.opened_shelf_life_days = payload.opened_shelf_life_days


async def _save(
    session: AsyncSession, household_id: int, product: Product, name: str | None
) -> ProductRead | JSONResponse:
    """Commits, unless another product in the household has this name."""
    if not await commit_name(session):
        archived_id = await session.scalar(
            select(Product.id).where(
                Product.household_id == household_id,
                lower_case(Product.name) == lower_case(literal(name)),
                Product.is_archived,
            )
        )
        taken = ProductNameTaken(
            detail="A product with this name already exists", archived_product_id=archived_id
        )
        return JSONResponse(taken.model_dump(), status.HTTP_409_CONFLICT)
    return _read(product)


@router.get("", response_model=ProductPage, responses=HOUSEHOLD_NOT_FOUND)
async def list_products(
    access: MyHousehold,
    session: SessionDep,
    search: Annotated[str, Query(max_length=255, pattern=NO_NUL)] = "",
    archived: bool = False,
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
) -> ProductPage:
    """Either the archived products or the others. The search ignores case and accents."""
    conditions = [Product.household_id == access.household.id, name_contains(Product.name, search)]
    counts = await session.execute(
        select(Product.is_archived, func.count()).where(*conditions).group_by(Product.is_archived)
    )
    totals = dict(counts.tuples().all())
    in_stock = exists().where(
        Batch.household_id == Product.household_id, Batch.product_id == Product.id
    )
    products = await session.execute(
        select(Product, in_stock)
        .where(*conditions, Product.is_archived == archived)
        # The id makes the order certain, or a product could show up on two pages.
        .order_by(without_accents(Product.name), Product.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return ProductPage(
        items=[
            ProductInList(**_read(product).model_dump(), in_stock=stocked)
            for product, stocked in products
        ],
        total=totals.get(archived, 0),
        page=page,
        page_size=page_size,
        archived_total=totals.get(True, 0),
    )


@router.post(
    "",
    response_model=ProductRead,
    status_code=status.HTTP_201_CREATED,
    responses=HOUSEHOLD_NOT_FOUND | NAME_TAKEN,
)
async def create_product(
    payload: ProductCreate, access: MyHousehold, session: SessionDep
) -> ProductRead | JSONResponse:
    household_id = access.household.id
    product = Product(household_id=household_id)
    _change(product, payload)
    session.add(product)
    return await _save(session, household_id, product, payload.name)


@router.get("/{product_id}", response_model=ProductRead, responses=NOT_FOUND)
async def get_product(product_id: RowId, access: MyHousehold, session: SessionDep) -> ProductRead:
    product = await session.scalar(
        select(Product).where(Product.id == product_id, Product.household_id == access.household.id)
    )
    if product is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    return _read(product)


@router.patch("/{product_id}", response_model=ProductRead, responses=NOT_FOUND | NAME_TAKEN)
async def update_product(
    product_id: RowId, payload: ProductUpdate, access: MyHousehold, session: SessionDep
) -> ProductRead | JSONResponse:
    """Archives a product and brings it back too."""
    household_id = access.household.id
    if payload.name is not None:
        # One new name at a time. Two products that take over each other's name at the same moment
        # would wait for each other forever. When the household is gone, so is the product.
        await lock_household(session, household_id)
    else:
        # Before the product, as everywhere, because this can also change the shopping list.
        await hold_household(session, household_id)
    product = await session.scalar(
        select(Product)
        .where(Product.id == product_id, Product.household_id == household_id)
        .with_for_update(key_share=True)
    )
    if product is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    in_house = await session.scalar(
        select(func.coalesce(func.sum(Batch.quantity), 0)).where(
            Batch.household_id == household_id, Batch.product_id == product_id
        )
    )
    was_short = is_short(product, in_house)
    _change(product, payload)
    if payload.is_archived is not None:
        product.is_archived = payload.is_archived
    # The new name goes to the database in `_save`, which knows what to say when it is taken.
    with session.no_autoflush:
        if product.is_archived:
            await take_off(session, product)
        elif is_short(product, in_house) and not was_short:
            await drop_tick(session, product)
    return await _save(session, household_id, product, payload.name)
