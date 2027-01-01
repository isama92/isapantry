"""Refusals for the API documentation. FastAPI cannot see what a dependency raises."""

from typing import Any

from app.schemas import ErrorDetail

Responses = dict[int | str, dict[str, Any]]


def refusal(code: int, description: str) -> Responses:
    return {code: {"model": ErrorDetail, "description": description}}


UNAUTHENTICATED = refusal(401, "No valid session of an active user")
ADMIN_ONLY = UNAUTHENTICATED | refusal(403, "The user is not an admin")
THROTTLED = refusal(429, "Too many attempts. Retry-After has the number of seconds to wait")
