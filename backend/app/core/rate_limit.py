"""Limits the login attempts per email address and per client IP, with counters in Redis.

An attempt is counted before its password is checked, and a successful login gives it back.
Counting failures afterwards would let any number of simultaneous attempts through, because
all of them would see the same old count.

Without Redis the login still works and is not limited. An outage of the counter should not
lock everybody out.
"""

import logging

from fastapi import HTTPException, Request, status
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import settings
from app.core.security import hash_token

logger = logging.getLogger(__name__)

KEY_PREFIX = "login:"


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


def _limits(email: str, ip: str | None) -> dict[str, int]:
    limits = {_email_key(email): settings.login_max_attempts}
    if ip is not None:
        limits[f"{KEY_PREFIX}ip:{ip}"] = settings.login_ip_max_attempts
    return limits


async def _refuse(redis: Redis, key: str) -> None:
    ttl = await redis.ttl(key)
    raise HTTPException(
        status.HTTP_429_TOO_MANY_REQUESTS,
        "Too many login attempts. Please try again later.",
        headers={"Retry-After": str(ttl if ttl > 0 else settings.login_attempt_window)},
    )


async def count_login_attempt(redis: Redis, *, email: str, ip: str | None) -> None:
    """Counts this attempt, or refuses it with a 429."""
    limits = _limits(email, ip)
    try:
        # First without counting. Otherwise somebody who keeps trying a locked email address
        # would use up the limit of the IP too, and lock out the rest of the household.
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
                await _refuse(redis, key)
    except RedisError:
        logger.warning("Login attempt not limited: Redis is unavailable", exc_info=True)


async def give_back_login_attempt(redis: Redis, *, email: str, ip: str | None) -> None:
    """After a successful login. The owner of the address is in, so its counter starts again.

    The IP only gets this one attempt back. Otherwise an attacker with an account of their own
    could reset the counter at any time.
    """
    try:
        for key in _limits(email, ip):
            if key == _email_key(email) or await redis.decr(key) < 0:
                # Below zero means that the window ended during the login, so this made a new
                # counter, without an end. At zero it stays, because deleting it could also
                # remove an attempt that was counted just now.
                await redis.delete(key)
    except RedisError:
        logger.warning("Login attempt not given back: Redis is unavailable", exc_info=True)


async def clear_login_throttle(redis: Redis) -> int:
    """For the CLI. Returns how many counters it removed, and does not hide a Redis error."""
    keys = [key async for key in redis.scan_iter(f"{KEY_PREFIX}*")]
    return await redis.delete(*keys) if keys else 0
