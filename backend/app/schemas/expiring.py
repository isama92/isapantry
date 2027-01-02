from datetime import date

from pydantic import BaseModel

from app.schemas.batch import BatchRead
from app.schemas.common import Page
from app.schemas.stock_change import StockChangeRead


class ExpiringBatch(BatchRead):
    """A batch that has expired or is about to, with what a list over several products needs."""

    product_name: str
    is_archived: bool
    # From today in the household. Zero is today, and below zero it has expired.
    days_left: int
    # Whether the product has other batches, with any date.
    has_others: bool


class ExpiringChange(BaseModel):
    product_name: str
    change: StockChangeRead


class ExpiringPage(Page[ExpiringBatch]):
    # The day in the household.
    today: date
    # The last day that counts is this many days after today.
    soon_days: int
    # The newest change of something that was in this list, also when it was undone. So the undo is
    # still there when the batch is not.
    last_change: ExpiringChange | None
