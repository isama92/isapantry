from pydantic import BaseModel


class ErrorDetail(BaseModel):
    """The body of every refusal except a 422, which has a list of issues."""

    detail: str


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    page_size: int
