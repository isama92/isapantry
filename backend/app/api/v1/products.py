"""The products of a household. Everybody in it may do all of this. Nothing is ever deleted here,
only archived."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy import ColumnElement, func, literal, literal_column, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import MyHousehold, RowId, SessionDep
from app.api.responses import HOUSEHOLD_NOT_FOUND, Responses, refusal
from app.core.households import lock_household
from app.models import PACK, Product
from app.schemas import (
    PackSize,
    PackSizeRead,
    ProductCreate,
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
FOREIGN_KEY_VIOLATION = "23503"


def _lower(value: ColumnElement[str]) -> ColumnElement[str]:
    # The same as in the unique index on the name.
    return func.lower(value.collate("pg_c_utf8"))


def _without_accents(value: ColumnElement[str]) -> ColumnElement[str]:
    """In lower case too. Takes each accent off its letter and drops it. The extension that does
    this is not always there, because only a superuser can add it."""
    apart = func.normalize(_lower(value), literal_column("NFD"))
    return func.regexp_replace(apart, "[\u0300-\u036f]", "", "g")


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


async def _save(
    session: AsyncSession, household_id: int, product: Product, name: str | None
) -> ProductRead | JSONResponse:
    """Commits, unless another product in the household has this name."""
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        if getattr(exc.orig, "sqlstate", None) == FOREIGN_KEY_VIOLATION:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found") from exc
        archived_id = await session.scalar(
            select(Product.id).where(
                Product.household_id == household_id,
                _lower(Product.name) == _lower(literal(name)),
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
    conditions = [Product.household_id == access.household.id]
    # Names have single spaces.
    if term := " ".join(search.split()):
        conditions.append(
            func.strpos(_without_accents(Product.name), _without_accents(literal(term))) > 0
        )
    counts = await session.execute(
        select(Product.is_archived, func.count()).where(*conditions).group_by(Product.is_archived)
    )
    totals = dict(counts.tuples().all())
    products = await session.scalars(
        select(Product)
        .where(*conditions, Product.is_archived == archived)
        # The id makes the order certain, or a product could show up on two pages.
        .order_by(_without_accents(Product.name), Product.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return ProductPage(
        items=[_read(product) for product in products],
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
    product = await session.scalar(
        select(Product)
        .where(Product.id == product_id, Product.household_id == household_id)
        .with_for_update(key_share=True)
    )
    if product is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    _change(product, payload)
    if payload.is_archived is not None:
        product.is_archived = payload.is_archived
    return await _save(session, household_id, product, payload.name)
