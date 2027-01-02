from datetime import date

from pydantic import BaseModel

from app.schemas.common import Page
from app.schemas.location import LocationRead
from app.schemas.product import AmountRead


class PantryItem(BaseModel):
    """A product and what there is of it. With a location chosen, the quantity, the parts and the
    date are about that one. The locations never are."""

    id: int
    name: str
    is_archived: bool
    # Exactly all of it, in packs. Null when there is nothing.
    quantity: AmountRead | None
    # What is left in each pack that is not full, the fullest one first. These are in the quantity
    # too. Without them, two packs at 50% would look like a full one.
    parts: list[AmountRead]
    # The earliest date of any pack. That can be another one than the pack that is used first.
    first_expires_on: date | None
    locations: list[LocationRead]
    # Whether some of it is in no location.
    has_no_location: bool


class PantryPage(Page[PantryItem]):
    # The day in the household, to see what has expired.
    today: date
    # How many products match the same search in the whole house, whatever else was chosen.
    in_total: int
    # And how many that are not in the house, without the archived ones.
    out_total: int
    # And how many are archived, also with something left. It is the length of that list.
    archived_total: int
    # How many batches have expired, and how many are about to. That is of the whole house, whatever
    # was searched for or chosen, and together it is the length of that list.
    expired_total: int
    soon_total: int
