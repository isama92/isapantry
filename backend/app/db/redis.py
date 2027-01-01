from redis.asyncio import Redis, from_url

from app.core.config import settings

# Connects on the first command, not here, so importing this needs no Redis. The timeouts keep a
# Redis that does not answer from holding up every login.
redis_client: Redis = from_url(
    settings.redis_url, decode_responses=True, socket_timeout=2, socket_connect_timeout=2
)


async def get_redis() -> Redis:
    return redis_client
