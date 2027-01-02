from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import Id
from app.schemas.household import UniqueName
from app.schemas.product import AmountRead

# Whole packs, or whole candles. A number and not an `Amount`, because nobody buys half of one.
ToBuy = Annotated[int, Field(strict=True, ge=1, le=999)]


class ShoppingAdd(BaseModel):
    """A product, or anything else by its name. A name that a product has becomes that product."""

    product_id: Id | None = None
    name: UniqueName | None = None
    quantity: ToBuy | None = None

    @model_validator(mode="after")
    def _one_of_both(self) -> ShoppingAdd:
        if (self.product_id is None) == (self.name is None):
            raise ValueError("either a product or a name")
        return self


class ShoppingUpdate(BaseModel):
    """An absent field stays as it is. Null clears the quantity. With one, a product counts as added
    by hand."""

    is_ticked: bool | None = None
    quantity: ToBuy | None = None


class ShoppingClear(BaseModel):
    """What somebody saw in the question, so that nothing else goes."""

    thing_ids: Annotated[list[Id], Field(min_length=1, max_length=200)]


class ShoppingRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    # Exactly one of these. A thing is whatever is not a product.
    product_id: int | None
    thing_id: int | None
    name: str
    # How many whole packs to buy, or how many of a thing. Null when nobody said.
    quantity: int | None
    # How many of those are to get back to the minimum. Null when it is not below that.
    needed: int | None
    # Whether somebody added it by hand.
    is_asked: bool
    # Only when there is less than this in the house, which is then why it is here.
    minimum: AmountRead | None
    # What there is of a product, as in the pantry. Null when there is nothing.
    in_house: AmountRead | None
    parts: list[AmountRead]
    is_ticked: bool
