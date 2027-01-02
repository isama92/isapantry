import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import fakeredis.aioredis
import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient, Response
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from redis.asyncio import Redis
from sqlalchemy import delete, select, text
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
from app.core.security import COOKIE_NAME, hash_token
from app.db.base import Base
from app.db.redis import get_redis
from app.db.session import get_session
from app.main import app
from app.models import (
    AuthToken,
    Household,
    HouseholdInvitation,
    HouseholdMember,
    HouseholdRole,
    User,
    UserStatus,
)
from tests.oidc_provider import Provider, configure

PASSWORD = "correct horse battery"

PEOPLE = ("admin", "owner", "first", "second", "guest", "other")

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
async def member(make_user: MakeUser, sign_in: SignIn) -> User:
    """Signed in, and not the owner of `home`. A file can have a `member` of its own."""
    user = await make_user()
    await sign_in(user)
    return user


@pytest.fixture
async def home(member: User, make_user: MakeUser, make_household: MakeHousehold) -> Household:
    return await make_household(await make_user("owner@example.com"), member)


@pytest.fixture
def root(home: Household) -> str:
    return f"/api/v1/households/{home.id}"


@pytest.fixture
async def milk(client: AsyncClient, root: str) -> int:
    created = await post(
        client, f"{root}/products", name="Milk", shelf_life_days=7, opened_shelf_life_days=3
    )
    return created["id"]


@pytest.fixture
async def fridge(client: AsyncClient, root: str) -> dict:
    return await post(client, f"{root}/locations", name="Fridge")


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> Provider:
    """Single sign-on is configured, and this is what answers."""
    configure(monkeypatch)
    fake = Provider()

    async def answer(_: object, request: httpx.Request) -> httpx.Response:
        return await fake.answer(request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", answer)
    return fake


async def post(client: AsyncClient, url: str, **body: object) -> dict:
    resp = await client.post(url, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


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


@dataclass
class World:
    """For requests at the same moment. A household of the owner, where `first` joined before
    `second`. The others are not in it."""

    client: AsyncClient
    factory: async_sessionmaker[AsyncSession]
    household_id: int
    user_ids: dict[str, int]
    cookies: dict[str, str]

    async def request(self, who: str, method: str, path: str, body: object = None) -> Response:
        return await self.client.request(
            method,
            f"/api/v1{path}",
            json=body,
            headers={"Cookie": f"{COOKIE_NAME}={self.cookies[who]}"},
        )

    async def members(self) -> dict[int, tuple[str, str]]:
        async with self.factory() as session:
            rows = await session.execute(
                select(HouseholdMember.user_id, HouseholdMember.role, User.status).join(
                    User, User.id == HouseholdMember.user_id
                )
            )
            return {user_id: (role, status) for user_id, role, status in rows}

    async def check_owner(self) -> None:
        active = [role for role, status in (await self.members()).values() if status == "active"]
        assert not active or active.count("owner") == 1


Action = Callable[[World], tuple[str, str, str, object]]


def household(who: str, method: str, path: str, body: object = None) -> Action:
    return lambda w: (who, method, f"/households/{w.household_id}{path}", body)


BOTH_ORDERS = pytest.mark.parametrize("swapped", [False, True])
DELETE_HOME = household("owner", "POST", "/delete", {"name": "Home"})


async def in_order(race, one: Action, two: Action, swapped: bool) -> tuple[int, int]:  # type: ignore[no-untyped-def]
    """The codes of `one` and `two`, whichever of them went first."""
    if swapped:
        second, first = await race(two, one)
        return first, second
    first, second = await race(one, two)
    return first, second


@pytest.fixture
async def world(client: AsyncClient, committed: async_sessionmaker[AsyncSession]) -> World:
    async def own_session() -> AsyncIterator[AsyncSession]:
        async with committed() as session:
            yield session

    # For the requests before a race. In the one session of `client` they would keep their locks.
    app.dependency_overrides[get_session] = own_session
    async with committed() as session:
        users = {
            name: User(
                email=f"{name}@example.com",
                first_name=name,
                last_name="Test",
                password_hash="unused",
                is_admin=name == "admin",
            )
            for name in PEOPLE
        }
        session.add_all(users.values())
        await session.commit()
        home = await add_household(session, users["owner"], users["first"], users["second"])
        session.add_all(
            HouseholdInvitation(
                token_hash=hash_token(token),
                household_id=home.id,
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
            for token in ("link", "second link")
        )
        await session.commit()
        cookies = {name: await add_session(session, user) for name, user in users.items()}
        return World(
            client, committed, home.id, {name: user.id for name, user in users.items()}, cookies
        )


@pytest.fixture
def race(world: World, test_engine: AsyncEngine) -> Callable[..., object]:
    async def run(*actions: Action) -> list[int]:
        # Every request is past the check of its session before any of them goes on. Without that
        # they could simply run one after the other, and the test would prove nothing.
        all_ready = asyncio.Barrier(len(actions))

        class SlowSession(AsyncSession):
            queries = 0

            async def _wait(self) -> None:
                self.queries += 1
                if self.queries == 2:
                    await all_ready.wait()

            async def scalar(self, *args: object, **kwargs: object):  # type: ignore[no-untyped-def]
                await self._wait()
                return await super().scalar(*args, **kwargs)

            async def scalars(self, *args: object, **kwargs: object):  # type: ignore[no-untyped-def]
                await self._wait()
                return await super().scalars(*args, **kwargs)

            async def execute(self, *args: object, **kwargs: object):  # type: ignore[no-untyped-def]
                await self._wait()
                return await super().execute(*args, **kwargs)

        async def own_session() -> AsyncIterator[AsyncSession]:
            async with SlowSession(test_engine, expire_on_commit=False) as session:
                yield session

        app.dependency_overrides[get_session] = own_session
        async with asyncio.timeout(10):
            answers = await asyncio.gather(*(world.request(*action(world)) for action in actions))
        return [answer.status_code for answer in answers]

    return run
