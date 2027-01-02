from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime, timedelta

import fakeredis.aioredis
import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from redis.asyncio import Redis
from sqlalchemy import delete, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import NullPool

from app.core import security
from app.core.config import settings
from app.db.base import Base
from app.db.redis import get_redis
from app.db.session import get_session
from app.main import app
from app.models import (
    AuthToken,
    Household,
    HouseholdMember,
    HouseholdRole,
    User,
    UserStatus,
)
from tests.oidc_provider import Provider, configure

PASSWORD = "correct horse battery"

MakeUser = Callable[..., Awaitable[User]]
MakeHousehold = Callable[..., Awaitable[Household]]
SignIn = Callable[[User], Awaitable[AsyncClient]]

# Next to the development database, so that the tests never touch its data.
DEV_DB_URL = make_url(settings.database_url)
TEST_DB_URL = DEV_DB_URL.set(database=f"{DEV_DB_URL.database}_test")


@pytest.fixture(autouse=True)
def _no_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    """Whatever the .env of this checkout says about single sign-on."""
    for name in ("app_base_url", "oidc_issuer", "oidc_client_id", "oidc_client_secret"):
        monkeypatch.setattr(settings, name, None)
    monkeypatch.setattr(settings, "oidc_provider_name", "")


@pytest.fixture(scope="session", autouse=True)
def _cheap_hashes() -> None:
    """Still Argon2, but with the lowest cost, or hashing would take most of the time."""
    cheap = PasswordHash((Argon2Hasher(time_cost=1, memory_cost=8, parallelism=1),))
    security._password_hash = cheap
    security.DUMMY_PASSWORD_HASH = cheap.hash("no account has this password")


@pytest_asyncio.fixture(scope="session")
async def test_engine() -> AsyncIterator[AsyncEngine]:
    server = create_async_engine(DEV_DB_URL, isolation_level="AUTOCOMMIT")
    async with server.connect() as conn:
        await conn.execute(text(f'DROP DATABASE IF EXISTS "{TEST_DB_URL.database}" WITH (FORCE)'))
        await conn.execute(text(f'CREATE DATABASE "{TEST_DB_URL.database}"'))
    await server.dispose()

    # Without a pool no connection is tied to an event loop, which the CLI tests need.
    engine = create_async_engine(TEST_DB_URL, poolclass=NullPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()


@pytest_asyncio.fixture
async def db_session(test_engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """Everything that a test does in here is rolled back, commits included."""
    async with test_engine.connect() as conn:
        outer = await conn.begin()
        async with AsyncSession(
            conn, join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as session:
            yield session
        await outer.rollback()


@pytest_asyncio.fixture
async def committed(test_engine: AsyncEngine) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Sessions that really commit, each on a connection of its own, for what one shared
    transaction cannot show: requests at the same moment, and the CLI."""
    factory = async_sessionmaker(test_engine, expire_on_commit=False)
    yield factory
    async with factory() as session:
        await session.execute(delete(Household))
        await session.execute(delete(User))
        await session.commit()


@pytest_asyncio.fixture
async def fake_redis() -> AsyncIterator[Redis]:
    redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    yield redis
    await redis.aclose()


@pytest_asyncio.fixture
async def client(
    db_session: AsyncSession, fake_redis: Redis, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[AsyncClient]:
    # The test client uses plain HTTP and does not send a Secure cookie back.
    monkeypatch.setattr(settings, "cookies_secure", False)
    app.dependency_overrides[get_session] = lambda: db_session
    app.dependency_overrides[get_redis] = lambda: fake_redis
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://testserver",
        headers={"X-CSRF-Token": "1"},
    ) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def make_user(db_session: AsyncSession) -> MakeUser:
    async def make(email: str = "member@example.com", **fields: object) -> User:
        password = fields.pop("password", PASSWORD)
        values = {"first_name": "Test", "last_name": "Member", "status": UserStatus.active}
        user = User(
            email=email,
            password_hash=security.hash_password(str(password)),
            **(values | fields),
        )
        db_session.add(user)
        await db_session.commit()
        return user

    return make


@pytest.fixture
def sign_in(client: AsyncClient, db_session: AsyncSession) -> SignIn:
    """Gives the client a session of this user, without going through the login."""

    async def enter(user: User) -> AsyncClient:
        token = await add_session(db_session, user)
        client.cookies.set(security.COOKIE_NAME, token)
        return client

    return enter


@pytest.fixture
def make_household(db_session: AsyncSession) -> MakeHousehold:
    async def make(owner: User, *members: User, name: str = "Home") -> Household:
        return await add_household(db_session, owner, *members, name=name)

    return make


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> Provider:
    """Single sign-on is configured, and this is what answers."""
    configure(monkeypatch)
    fake = Provider()

    async def answer(_: object, request: httpx.Request) -> httpx.Response:
        return await fake.answer(request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", answer)
    return fake


async def add_household(
    session: AsyncSession, owner: User, *members: User, name: str = "Home"
) -> Household:
    """The members join a day after each other, in this order."""
    household = Household(name=name, timezone="Europe/Amsterdam")
    session.add(household)
    await session.flush()
    session.add_all(
        HouseholdMember(
            household_id=household.id,
            user_id=user.id,
            role=HouseholdRole.member if day else HouseholdRole.owner,
            joined_at=datetime(2027, 1, 1 + day, tzinfo=UTC),
        )
        for day, user in enumerate((owner, *members))
    )
    await session.commit()
    return household


async def add_session(
    session: AsyncSession, user: User, ttl: timedelta = timedelta(hours=1)
) -> str:
    token = security.generate_token()
    session.add(
        AuthToken(
            token_hash=security.hash_token(token),
            user_id=user.id,
            expires_at=datetime.now(UTC) + ttl,
        )
    )
    await session.commit()
    return token
