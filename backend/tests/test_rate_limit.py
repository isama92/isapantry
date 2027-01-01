import asyncio
from collections.abc import AsyncIterator

import pytest
from fastapi import HTTPException, Request
from httpx import AsyncClient
from redis.asyncio import Redis
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core import rate_limit
from app.core.config import settings
from app.core.rate_limit import (
    clear_login_throttle,
    client_ip,
    count_login_attempt,
    give_back_login_attempt,
)
from app.core.security import hash_password
from app.db.session import get_session
from app.main import app
from app.models import User
from tests.conftest import PASSWORD, MakeUser

LOGIN = "/api/v1/auth/login"
EMAIL = "member@example.com"
IP = "192.0.2.1"
IP_KEY = f"login:ip:{IP}"
EMAIL_KEY = rate_limit._email_key(EMAIL)


async def fail(client: AsyncClient, email: str = EMAIL) -> int:
    resp = await client.post(LOGIN, json={"email": email, "password": "wrong password"})
    return resp.status_code


async def test_an_email_address_is_locked_after_five_failures(
    client: AsyncClient, make_user: MakeUser
) -> None:
    await make_user(EMAIL)
    await make_user("other@example.com")

    assert [await fail(client) for _ in range(6)] == [401] * 5 + [429]

    # Also with the right password, or an attacker could simply go on.
    resp = await client.post(LOGIN, json={"email": EMAIL, "password": PASSWORD})
    assert resp.status_code == 429
    assert 0 < int(resp.headers["Retry-After"]) <= settings.login_attempt_window
    # Nobody else is affected.
    resp = await client.post(LOGIN, json={"email": "other@example.com", "password": PASSWORD})
    assert resp.status_code == 200


async def test_an_ip_is_locked_after_twenty_failures(client: AsyncClient) -> None:
    codes = [await fail(client, f"guess{n}@example.com") for n in range(21)]

    assert codes == [401] * 20 + [429]


async def test_simultaneous_attempts_cannot_pass_the_limit(
    client: AsyncClient, committed: async_sessionmaker[AsyncSession]
) -> None:
    async def own_session() -> AsyncIterator[AsyncSession]:
        async with committed() as session:
            yield session

    app.dependency_overrides[get_session] = own_session
    async with committed() as session:
        session.add(
            User(
                email=EMAIL,
                first_name="Test",
                last_name="Member",
                password_hash=hash_password(PASSWORD),
            )
        )
        await session.commit()

    codes = await asyncio.gather(*(fail(client) for _ in range(15)))

    assert sorted(codes) == [401] * 5 + [429] * 10


async def test_attempts_that_pass_the_first_check_together_are_still_limited(
    fake_redis: Redis, monkeypatch: pytest.MonkeyPatch
) -> None:
    everybody = asyncio.Barrier(15)
    read = fake_redis.get

    async def read_together(key: str) -> str | None:
        value = await read(key)
        await everybody.wait()
        return value

    monkeypatch.setattr(fake_redis, "get", read_together)

    results = await asyncio.gather(
        *(count_login_attempt(fake_redis, email=EMAIL, ip=IP) for _ in range(15)),
        return_exceptions=True,
    )

    assert sum(result is None for result in results) == 5
    assert all(isinstance(r, HTTPException) for r in results if r is not None)


async def test_a_refused_attempt_changes_no_counter(fake_redis: Redis) -> None:
    for _ in range(5):
        await count_login_attempt(fake_redis, email=EMAIL, ip=IP)
    await fake_redis.expire(EMAIL_KEY, 100)
    await fake_redis.expire(IP_KEY, 100)

    with pytest.raises(HTTPException) as refused:
        await count_login_attempt(fake_redis, email=EMAIL, ip=IP)

    assert refused.value.headers == {"Retry-After": "100"}
    assert await fake_redis.mget(EMAIL_KEY, IP_KEY) == ["5", "5"]
    assert await fake_redis.ttl(EMAIL_KEY) == await fake_redis.ttl(IP_KEY) == 100


async def test_a_counted_attempt_does_not_extend_the_window(fake_redis: Redis) -> None:
    await count_login_attempt(fake_redis, email=EMAIL, ip=IP)
    assert await fake_redis.ttl(EMAIL_KEY) == settings.login_attempt_window
    await fake_redis.expire(EMAIL_KEY, 100)

    await count_login_attempt(fake_redis, email=EMAIL, ip=IP)

    assert await fake_redis.ttl(EMAIL_KEY) == 100


async def test_a_login_gives_back_one_attempt_of_the_ip(
    client: AsyncClient, make_user: MakeUser, fake_redis: Redis
) -> None:
    await make_user(EMAIL)
    for email in (EMAIL, EMAIL, "other@example.com"):
        await fail(client, email)

    await client.post(LOGIN, json={"email": EMAIL, "password": PASSWORD})

    assert await fake_redis.get(EMAIL_KEY) is None
    assert await fake_redis.get("login:ip:127.0.0.1") == "3"


async def test_giving_back_after_the_window_leaves_no_counter(fake_redis: Redis) -> None:
    await give_back_login_attempt(fake_redis, email=EMAIL, ip=IP)

    assert await fake_redis.keys() == []


async def test_without_an_ip_only_the_email_counts(fake_redis: Redis) -> None:
    await count_login_attempt(fake_redis, email=EMAIL, ip=None)

    assert await fake_redis.keys() == [EMAIL_KEY]


async def test_login_works_without_redis(
    client: AsyncClient,
    make_user: MakeUser,
    fake_redis: Redis,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def refuse(*_: object, **__: object) -> None:
        raise RedisConnectionError("refused")

    monkeypatch.setattr(fake_redis, "get", refuse)
    monkeypatch.setattr(fake_redis, "delete", refuse)
    await make_user(EMAIL)

    resp = await client.post(LOGIN, json={"email": EMAIL, "password": PASSWORD})

    assert resp.status_code == 200
    warnings = [r.getMessage() for r in caplog.records if r.levelname == "WARNING"]
    assert warnings == [
        "Attempt not limited: Redis is unavailable",
        "Attempt not given back: Redis is unavailable",
    ]


async def test_the_typed_email_is_not_readable_in_redis(
    client: AsyncClient, fake_redis: Redis
) -> None:
    await fail(client, "typed@example.com")

    assert not [key for key in await fake_redis.keys() if "typed" in key]


async def test_clearing_only_removes_login_counters(fake_redis: Redis) -> None:
    await count_login_attempt(fake_redis, email=EMAIL, ip=IP)
    await fake_redis.set("something-else", "1")

    assert await clear_login_throttle(fake_redis) == 2
    assert await clear_login_throttle(fake_redis) == 0
    assert await fake_redis.keys() == ["something-else"]


@pytest.mark.parametrize(
    ("trusted", "headers", "expected"),
    [
        (False, {"X-Real-IP": "198.51.100.1", "X-Forwarded-For": "198.51.100.2"}, IP),
        (True, {"X-Real-IP": " 198.51.100.1 ", "X-Forwarded-For": "1.1.1.1"}, "198.51.100.1"),
        # The client can send the first part itself.
        (True, {"X-Forwarded-For": "1.1.1.1, 198.51.100.2"}, "198.51.100.2"),
        (True, {}, IP),
    ],
)
def test_client_ip(
    monkeypatch: pytest.MonkeyPatch, trusted: bool, headers: dict[str, str], expected: str
) -> None:
    monkeypatch.setattr(settings, "trust_forwarded_for", trusted)
    raw = [(name.lower().encode(), value.encode()) for name, value in headers.items()]

    request = Request({"type": "http", "headers": raw, "client": (IP, 1234)})

    assert client_ip(request) == expected


def test_client_ip_can_be_unknown() -> None:
    assert client_ip(Request({"type": "http", "headers": [], "client": None})) is None


async def test_a_burst_on_one_account_does_not_use_up_the_limit_of_the_ip(
    fake_redis: Redis, monkeypatch: pytest.MonkeyPatch
) -> None:
    everybody = asyncio.Barrier(20)
    read = fake_redis.get

    async def read_together(key: str) -> str | None:
        value = await read(key)
        await everybody.wait()
        return value

    with monkeypatch.context() as patch:
        patch.setattr(fake_redis, "get", read_together)
        await asyncio.gather(
            *(count_login_attempt(fake_redis, email=EMAIL, ip=IP) for _ in range(20)),
            return_exceptions=True,
        )

    assert await fake_redis.mget(EMAIL_KEY, IP_KEY) == ["5", "5"]
    await count_login_attempt(fake_redis, email="other@example.com", ip=IP)


@pytest.mark.parametrize(
    ("ip", "key"),
    [
        ("2001:db8:1:2:aaaa::1", "login:ip:2001:db8:1:2::/64"),
        ("2001:db8:1:2:bbbb::2", "login:ip:2001:db8:1:2::/64"),
        ("2001:db8:1:3::1", "login:ip:2001:db8:1:3::/64"),
        # IPv4 in the notation of IPv6, which must not put everybody in one network.
        ("::ffff:192.0.2.1", IP_KEY),
        ("not an address", "login:ip:not an address"),
    ],
)
async def test_an_ipv6_network_counts_as_one_client(fake_redis: Redis, ip: str, key: str) -> None:
    await count_login_attempt(fake_redis, email=EMAIL, ip=ip)

    assert set(await fake_redis.keys()) == {EMAIL_KEY, key}
