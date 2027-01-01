from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, HTTPException, Path, Security, status
from fastapi.security import APIKeyCookie
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.households import HouseholdAccess, get_access
from app.core.rate_limit import client_ip
from app.core.security import COOKIE_NAME, hash_token
from app.db.redis import get_redis
from app.db.session import get_session
from app.models import AuthToken, User, UserStatus
from app.schemas.common import MAX_ID

SessionDep = Annotated[AsyncSession, Depends(get_session)]
RedisDep = Annotated[Redis, Depends(get_redis)]
ClientIp = Annotated[str | None, Depends(client_ip)]
RowId = Annotated[int, Path(ge=1, le=MAX_ID)]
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


def _or_not_found(access: HouseholdAccess | None) -> HouseholdAccess:
    # The same answer for a household that does not exist and for one of somebody else, so that
    # it does not tell which ids exist.
    if access is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    return access


async def get_my_household(
    household_id: RowId, user: CurrentUser, session: SessionDep
) -> HouseholdAccess:
    return _or_not_found(await get_access(session, household_id, user.id))


async def get_my_household_locked(
    household_id: RowId, user: CurrentUser, session: SessionDep
) -> HouseholdAccess:
    return _or_not_found(await get_access(session, household_id, user.id, lock=True))


# For any route about one household, with its id in the path as `household_id`. Everybody in the
# household gets in, and for everybody else it does not exist.
MyHousehold = Annotated[HouseholdAccess, Depends(get_my_household)]
# The same, for a route that changes who is in the household. See app/core/households.py.
MyHouseholdLocked = Annotated[HouseholdAccess, Depends(get_my_household_locked)]


async def require_owner(access: MyHouseholdLocked) -> HouseholdAccess:
    if not access.is_owner:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner can do this")
    return access


# Locked as well, because only changes to the household itself are for the owner alone.
OwnedHousehold = Annotated[HouseholdAccess, Depends(require_owner)]
