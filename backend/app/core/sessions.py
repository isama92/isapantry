from datetime import UTC, datetime

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    REMEMBERED_SESSION_TTL,
    SESSION_TTL,
    generate_token,
    hash_token,
)
from app.models import AuthToken


async def open_session(session: AsyncSession, user_id: int, *, remember: bool) -> str:
    """Adds a session and returns its token. The caller commits."""
    now = datetime.now(UTC)
    # Expired sessions are refused anyway. Removing them here keeps the table small without a
    # scheduled job.
    await session.execute(delete(AuthToken).where(AuthToken.expires_at < now))
    token = generate_token()
    ttl = REMEMBERED_SESSION_TTL if remember else SESSION_TTL
    session.add(AuthToken(token_hash=hash_token(token), user_id=user_id, expires_at=now + ttl))
    return token


async def end_sessions(
    session: AsyncSession, user_id: int, *, except_token: str | None = None
) -> None:
    """Signs a user out everywhere, except in the browser with `except_token`.

    Change the user first. The pending change is written before this delete, which then waits
    for a login that is going on at the same time and removes its session too.
    """
    query = delete(AuthToken).where(AuthToken.user_id == user_id)
    if except_token is not None:
        query = query.where(AuthToken.token_hash != hash_token(except_token))
    await session.execute(query)
