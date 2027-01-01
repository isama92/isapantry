import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.schemas import HealthRead

logger = logging.getLogger(__name__)

# Below the 3 seconds that the health check in compose.yml waits.
TIMEOUT_SECONDS = 2

router = APIRouter()


@router.get(
    "/health",
    responses={503: {"model": HealthRead, "description": "The database is unreachable"}},
)
async def health(
    session: Annotated[AsyncSession, Depends(get_session)], response: Response
) -> HealthRead:
    try:
        # A database that accepts connections but never answers would hang the request.
        async with asyncio.timeout(TIMEOUT_SECONDS):
            await session.execute(text("SELECT 1"))
    except Exception:
        # Broad on purpose: a refused connection, an unknown host and a wrong password each
        # raise a different type, and not all of them are wrapped by SQLAlchemy.
        logger.exception("Health check could not reach the database")
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthRead(status="error", database="unreachable")
    return HealthRead(status="ok", database="ok")
