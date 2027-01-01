from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, HTTPException, Security, status
from fastapi.security import APIKeyCookie
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import client_ip
from app.core.security import COOKIE_NAME, hash_token
from app.db.redis import get_redis
from app.db.session import get_session
from app.models import AuthToken, User, UserStatus

SessionDep = Annotated[AsyncSession, Depends(get_session)]
RedisDep = Annotated[Redis, Depends(get_redis)]
ClientIp = Annotated[str | None, Depends(client_ip)]
# A security scheme and not a plain Cookie, so that the API documentation shows which routes
# need a session.
SessionToken = Annotated[
    str | None, Security(APIKeyCookie(name=COOKIE_NAME, scheme_name="session", auto_error=False))
]


async def get_current_user(token: SessionToken, session: SessionDep) -> User:
    user = None
    if token:
        user = await session.scalar(
            select(User)
            .join(AuthToken, AuthToken.user_id == User.id)
            .where(
                AuthToken.token_hash == hash_token(token),
                AuthToken.expires_at > datetime.now(UTC),
                User.status == UserStatus.active,
            )
        )
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def require_admin(user: CurrentUser) -> User:
    if not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an admin can do this")
    return user


AdminUser = Annotated[User, Depends(require_admin)]
