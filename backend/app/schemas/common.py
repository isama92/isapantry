from pydantic import BaseModel

# The range of an id column. Postgres gives an error for anything larger.
MAX_ID = 2**31 - 1


class ErrorDetail(BaseModel):
    """The body of every refusal except a 422, which has a list of issues."""

    detail: str


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    page_size: int
