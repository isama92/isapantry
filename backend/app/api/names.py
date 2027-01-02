"""Saving a row with a name that is there once in its household, see app/db/names.py."""

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

FOREIGN_KEY_VIOLATION = "23503"


async def commit_name(session: AsyncSession) -> bool:
    """Commits, or rolls back and returns False when something else in the household has the name.
    A 404 when the household was deleted at this moment."""
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        if getattr(exc.orig, "sqlstate", None) == FOREIGN_KEY_VIOLATION:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found") from exc
        return False
    return True
