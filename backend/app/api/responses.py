"""Refusals for the API documentation. FastAPI cannot see what a dependency raises."""

from typing import Any

from app.schemas import ErrorDetail

Responses = dict[int | str, dict[str, Any]]


def refusal(code: int, description: str) -> Responses:
    return {code: {"model": ErrorDetail, "description": description}}


UNAUTHENTICATED = refusal(401, "No valid session of an active user")
ADMIN_ONLY = UNAUTHENTICATED | refusal(403, "The user is not an admin")
THROTTLED = refusal(429, "Too many attempts. Retry-After has the number of seconds to wait")
HOUSEHOLD_NOT_FOUND = refusal(404, "No household with this id that the user is in")
OWNER_ONLY = HOUSEHOLD_NOT_FOUND | refusal(403, "The user is not the owner of this household")
