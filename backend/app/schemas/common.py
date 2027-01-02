from typing import Annotated

from pydantic import BaseModel, Field

# The range of an id column. Postgres gives an error for anything larger.
MAX_ID = 2**31 - 1
# An id in a body.
Id = Annotated[int, Field(strict=True, ge=1, le=MAX_ID)]


class ErrorDetail(BaseModel):
    """The body of every refusal except a 422, which has a list of issues."""

    detail: str


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    page_size: int
