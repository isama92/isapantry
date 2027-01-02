"""Everything in the house, with a total per product. Everybody in the household may see it."""

from collections import defaultdict
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import ColumnElement, and_, exists, func, or_, select

from app.api.deps import MyHousehold, SessionDep
from app.api.responses import refusal
from app.core.expiring import count_urgent
from app.core.households import today_in
from app.db.names import name_contains, without_accents
from app.models import Batch, Location, Product
from app.schemas import LocationRead, PantryItem, PantryPage
from app.schemas.common import MAX_ID
from app.schemas.user import NO_NUL

router = APIRouter()


def _has_batch(*conditions: ColumnElement[bool]) -> ColumnElement[bool]:
    return exists().where(
        Batch.household_id == Product.household_id, Batch.product_id == Product.id, *conditions
    )


@router.get(
    "",
    response_model=PantryPage,
    responses=refusal(
        404, "No household with this id that the user is in, or no such location in it"
    ),
)
async def list_pantry(
    access: MyHousehold,
    session: SessionDep,
    search: Annotated[str, Query(max_length=255, pattern=NO_NUL)] = "",
    stock: Literal["in", "out", "any"] = "in",
    location: Annotated[int, Query(ge=1, le=MAX_ID)] | Literal["none"] | None = None,
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
) -> PantryPage:
    """The products that are in the house, those that are not, or both. An archived one is only
    there while some of it is left. With a location it is about what is in there, and "none" is for
    what has no location. The search ignores case and accents."""
    household_id = access.household.id
    if isinstance(location, int) and not await session.scalar(
        select(exists().where(Location.id == location, Location.household_id == household_id))
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Location not found")
    location_id = None if location == "none" else location

    conditions = [Product.household_id == household_id, name_contains(Product.name, search)]
    in_house = _has_batch()
    out_of_house = and_(~in_house, ~Product.is_archived)
    shown = {"in": in_house, "out": out_of_house, "any": or_(in_house, ~Product.is_archived)}[stock]
    if location is not None:
        # None becomes IS NULL.
        shown = and_(shown, _has_batch(Batch.location_id == location_id))

    counts = await session.execute(
        select(
            *(
                func.count().filter(condition)
                for condition in (shown, in_house, out_of_house, Product.is_archived)
            )
        )
        .select_from(Product)
        .where(*conditions)
    )
    total, in_total, out_total, archived_total = counts.one()
    products = (
        await session.scalars(
            select(Product)
            .where(*conditions, shown)
            # The same as in the list of products, and the id makes it certain.
            .order_by(without_accents(Product.name), Product.id)
            .limit(page_size)
            .offset((page - 1) * page_size)
        )
    ).all()

    part = Batch.quantity % 1
    groups = await session.execute(
        select(
            Batch.product_id,
            Location,
            func.sum(Batch.quantity),
            func.array_agg(part).filter(part > 0),
            func.min(Batch.expires_on),
        )
        .outerjoin(Location, Location.id == Batch.location_id)
        .where(
            Batch.household_id == household_id,
            Batch.product_id.in_([product.id for product in products]),
        )
        .group_by(Batch.product_id, Location.id)
        # In the order of the list of locations, and without one last.
        .order_by(Location.id)
    )
    places = defaultdict(list)
    for product_id, *place in groups:
        places[product_id].append(place)

    def read(product: Product) -> PantryItem:
        there = places[product.id]
        # With a location chosen, only what is in it counts.
        counted = [
            place
            for place in there
            if location is None or (place[0].id if place[0] else None) == location_id
        ]
        return PantryItem(
            id=product.id,
            name=product.name,
            is_archived=product.is_archived,
            quantity=sum(quantity for _, quantity, _, _ in counted) or None,
            parts=sorted((one for _, _, parts, _ in counted for one in parts or ()), reverse=True),
            first_expires_on=min((day for *_, day in counted if day), default=None),
            locations=[LocationRead.model_validate(place) for place, *_ in there if place],
            has_no_location=any(place is None for place, *_ in there),
        )

    today = today_in(access.household)
    expired_total, soon_total = await count_urgent(session, household_id, today)
    return PantryPage(
        items=[read(product) for product in products],
        total=total,
        page=page,
        page_size=page_size,
        today=today,
        in_total=in_total,
        out_total=out_total,
        archived_total=archived_total,
        expired_total=expired_total,
        soon_total=soon_total,
    )
