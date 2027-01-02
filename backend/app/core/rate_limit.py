"""Limits the login attempts per email address and per client IP, and the guesses of the current
password per user, with counters in Redis. Starting a single sign-on has a limit of its own.

An attempt is counted before its password is checked, and a successful login gives it back.
Counting failures afterwards would let any number of simultaneous attempts through, because
all of them would see the same old count.

Without Redis the login still works and is not limited. An outage of the counter should not
lock everybody out.
"""

import logging
from collections.abc import Iterable
from ipaddress import IPv6Address, ip_address, ip_network

from fastapi import HTTPException, Request, status
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import settings
from app.core.security import hash_token

logger = logging.getLogger(__name__)

KEY_PREFIX = "login:"

# Single sign-ons that one client IP may start within the window. Each adds a row and a request to
# the provider. Far more than people need, because this counts the successful ones too.
SSO_START_MAX_ATTEMPTS = 60


def client_ip(request: Request) -> str | None:
    """The address of the client, from the proxy's headers only when those are trusted.

    X-Real-IP is replaced by the proxy. To X-Forwarded-For it adds the address at the end, and
    everything before that can be made up by the client.
    """
    if settings.trust_forwarded_for:
        if real_ip := request.headers.get("X-Real-IP"):
            return real_ip.strip()
        if forwarded := request.headers.get("X-Forwarded-For"):
            return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else None


def _email_key(email: str) -> str:
    # Hashed, because this is whatever was typed in the email field.
    return f"{KEY_PREFIX}email:{hash_token(email)}"


def _ip_key(ip: str, kind: str = "ip") -> str:
    """One connection with IPv6 has a whole /64 network to pick addresses from, so that network
    counts as one client."""
    try:
        address = ip_address(ip)
    except ValueError:
        return f"{KEY_PREFIX}{kind}:{ip}"
    if isinstance(address, IPv6Address):
        # IPv4 written as IPv6, of which every address is in the same /64.
        address = address.ipv4_mapped or ip_network((address, 64), strict=False)
    return f"{KEY_PREFIX}{kind}:{address}"


def _login_limits(email: str, ip: str | None) -> dict[str, int]:
    limits = {_email_key(email): settings.login_max_attempts}
    if ip is not None:
        limits[_ip_key(ip)] = settings.login_ip_max_attempts
    return limits


def _password_change_key(user_id: int) -> str:
    return f"{KEY_PREFIX}user:{user_id}"


async def _refuse(redis: Redis, key: str) -> None:
    ttl = await redis.ttl(key)
    raise HTTPException(
        status.HTTP_429_TOO_MANY_REQUESTS,
        "Too many attempts. Please try again later.",
        headers={"Retry-After": str(ttl if ttl > 0 else settings.login_attempt_window)},
    )


async def _take_back(redis: Redis, keys: Iterable[str]) -> None:
    for key in keys:
        # Below zero means that the window ended in the meantime, so this made a new counter,
        # without an end. At zero it stays, because deleting it could also remove an attempt
        # that was counted just now.
        if await redis.decr(key) < 0:
            await redis.delete(key)


async def _count_attempt(redis: Redis, limits: dict[str, int]) -> None:
    try:
        # First without counting, so that a locked key costs the other ones nothing.
        for key, limit in limits.items():
            if int(await redis.get(key) or 0) >= limit:
                await _refuse(redis, key)

        async with redis.pipeline(transaction=True) as pipe:
            for key in limits:
                pipe.incr(key)
                # Only when the key has no end yet, so that no attempt extends the window.
                pipe.expire(key, settings.login_attempt_window, nx=True)
            counts = (await pipe.execute())[::2]
        # This is the check that simultaneous attempts cannot get past.
        for (key, limit), count in zip(limits.items(), counts, strict=True):
            if count > limit:
                # A refused attempt does not count. Otherwise a burst on one email address
                # would use up the limit of the IP, and lock out the rest of the household.
                await _take_back(redis, limits)
                await _refuse(redis, key)
    except RedisError:
        logger.warning("Attempt not limited: Redis is unavailable", exc_info=True)


async def count_login_attempt(redis: Redis, *, email: str, ip: str | None) -> None:
    """Counts this attempt, or refuses it with a 429."""
    await _count_attempt(redis, _login_limits(email, ip))


async def give_back_login_attempt(redis: Redis, *, email: str, ip: str | None) -> None:
    """After a successful login. The owner of the address is in, so its counter starts again.

    The IP only gets this one attempt back. Otherwise an attacker with an account of their own
    could reset the counter at any time.
    """
    try:
        await redis.delete(_email_key(email))
        if ip is not None:
            await _take_back(redis, [_ip_key(ip)])
    except RedisError:
        logger.warning("Attempt not given back: Redis is unavailable", exc_info=True)


async def count_sso_start(redis: Redis, *, ip: str | None) -> None:
    """Apart from the login attempts, so that neither uses up the limit of the other."""
    if ip is not None:
        await _count_attempt(redis, {_ip_key(ip, "sso"): SSO_START_MAX_ATTEMPTS})


async def count_password_change(redis: Redis, user_id: int) -> None:
    """Limits guessing the current password from a session that somebody left open."""
    await _count_attempt(redis, {_password_change_key(user_id): settings.login_max_attempts})


async def clear_password_changes(redis: Redis, user_id: int) -> None:
    """After a successful password change."""
    try:
        await redis.delete(_password_change_key(user_id))
    except RedisError:
        logger.warning("Attempts not cleared: Redis is unavailable", exc_info=True)


async def clear_login_throttle(redis: Redis) -> int:
    """For the CLI. Returns how many counters it removed, and does not hide a Redis error."""
    keys = [key async for key in redis.scan_iter(f"{KEY_PREFIX}*")]
    return await redis.delete(*keys) if keys else 0
