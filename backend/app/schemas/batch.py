import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, Field

from app.schemas.common import Id
from app.schemas.location import LocationRead
from app.schemas.product import Amount, AmountRead
from app.schemas.stock_change import StockChangeRead


def _calendar_day(value: object) -> object:
    # Otherwise a number is taken for a moment, and so for a day in UTC.
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("not a valid date")
    return value


# One in the past is fine, because people also add what they find. The limits stop a year that is
# only half typed, such as 0027.
ExpiryDate = Annotated[
    date, BeforeValidator(_calendar_day), Field(ge=date(2000, 1, 1), le=date(2099, 12, 31))
]


class BatchCreate(BaseModel):
    """The quantity is counted in packs."""

    product_id: Id
    quantity: Amount
    expires_on: ExpiryDate | None = None
    location_id: Id | None = None


class BatchUpdate(BaseModel):
    """An absent field stays as it is. Null clears the date and the location."""

    quantity: Amount | None = None
    # What the quantity was on the screen. Needed with a new one, which is refused when somebody
    # changed it since, for example by opening a pack.
    quantity_was: Amount | None = None
    expires_on: ExpiryDate | None = None
    location_id: Id | None = None
    # Only to take it back after a mistake. Opening has a route of its own.
    opened: Literal[False] | None = None


class BatchOpen(BaseModel):
    """Both are what somebody saw in the question. So the date is required, also when it is null,
    and the quantity decides which pack it is."""

    quantity_was: Amount
    expires_on: ExpiryDate | None


class BatchRead(BaseModel):
    id: int
    product_id: int
    quantity: AmountRead
    expires_on: date | None
    location: LocationRead | None
    opened_on: date | None


class BatchInStock(BatchRead):
    # What to suggest as the date of a pack that is opened today.
    expires_on_if_opened: date | None


class Stock(BaseModel):
    """What is in the house of one product."""

    # The day in the household, to see what has expired.
    today: date
    # What to suggest for a pack that is bought today. Null without a usual shelf life.
    suggested_expires_on: date | None
    # In the order of use.
    batches: list[BatchInStock]
    # The newest one, also when it was undone. Null for a product that never had any stock.
    last_change: StockChangeRead | None
