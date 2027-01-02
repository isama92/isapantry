from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.schemas.common import ErrorDetail, Id
from app.schemas.product import Amount, AmountRead


class PickedBatch(BaseModel):
    """One batch to take from, with the quantity that was on the screen. One object, so that one
    cannot come without the other."""

    id: Id
    quantity_was: Amount


class StockUse(BaseModel):
    """Takes from the stock of a product, in the order of use and from as many batches as it needs.
    With a batch it is only that one."""

    product_id: Id
    kind: Literal["used", "thrown_away"]
    quantity: Amount
    batch: PickedBatch | None = None
    # A new one for everything that somebody does, and the same one again when the answer got lost.
    # The second request then changes nothing.
    request_id: UUID


class PersonRead(BaseModel):
    """Who did something. Members never see each other's email address."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    first_name: str
    last_name: str


class StockChangeRead(BaseModel):
    id: int
    kind: str
    # How many packs were added or taken. Zero when only something else changed.
    quantity: AmountRead
    # What was in the batches that changed, before and after. For a correction.
    quantity_before: AmountRead
    quantity_after: AmountRead
    # In the timezone of the household, so its first ten characters are the day there.
    at: datetime
    by: PersonRead | None
    is_undone: bool
    undone_by: PersonRead | None
    # Only for the last change of a product that was not undone yet.
    can_undo: bool


class NotEnough(ErrorDetail):
    # How much there is, when that is the reason. Null when somebody changed the picked batch.
    available: AmountRead | None
