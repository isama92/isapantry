import re
import unicodedata
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, BeforeValidator, Field, PlainSerializer, WithJsonSchema

from app.models.product import PackLabel
from app.schemas.common import ErrorDetail, Page
from app.schemas.household import HouseholdName

AMOUNT = r"[0-9]{1,5}(\.[0-9]{1,2})?"


def _exact_amount(value: object) -> Decimal:
    # Only text, because a number in JSON is a float in a browser. And no more than two decimals,
    # so that "1.000" is refused. In Italian and Dutch that is a thousand, and not one.
    if not isinstance(value, str) or not re.fullmatch(AMOUNT, value) or not Decimal(value):
        raise ValueError("not a valid amount")
    return Decimal(value)


def _composed(value: object) -> object:
    # An accent can be a character of its own, and the same name would then be free twice.
    return unicodedata.normalize("NFC", value) if isinstance(value, str) else value


def _shortest(value: Decimal) -> str:
    return f"{value.normalize():f}"


# More than zero and less than 100,000. No minimum is null, and not zero.
Amount = Annotated[
    Decimal,
    BeforeValidator(_exact_amount),
    WithJsonSchema({"type": "string", "pattern": f"^{AMOUNT}$", "examples": ["0.5"]}),
]
AmountRead = Annotated[Decimal, PlainSerializer(_shortest, return_type=str)]
ProductName = Annotated[HouseholdName, BeforeValidator(_composed)]
ShelfLife = Annotated[int, Field(strict=True, ge=1, le=9999)]


class PackSize(BaseModel):
    """Such as 500 and "g". One object, so that one cannot come without the other."""

    amount: Amount
    label: PackLabel


class PackSizeRead(BaseModel):
    amount: AmountRead
    label: str


class ProductCreate(BaseModel):
    """Only the name is required. The minimum stock is counted in packs."""

    name: ProductName
    pack_size: PackSize | None = None
    minimum_stock: Amount | None = None
    shelf_life_days: ShelfLife | None = None


class ProductUpdate(BaseModel):
    """An absent field stays as it is. Null clears the three that are optional."""

    name: ProductName | None = None
    pack_size: PackSize | None = None
    minimum_stock: Amount | None = None
    shelf_life_days: ShelfLife | None = None
    is_archived: bool | None = None


class ProductRead(BaseModel):
    id: int
    name: str
    pack_size: PackSizeRead | None
    minimum_stock: AmountRead | None
    shelf_life_days: int | None
    is_archived: bool


class ProductPage(Page[ProductRead]):
    # How many archived products match the same search, to lead people to them.
    archived_total: int


class ProductNameTaken(ErrorDetail):
    # The product that has the name, when it is archived. It can be brought back instead.
    archived_product_id: int | None
