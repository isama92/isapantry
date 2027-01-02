import asyncio
import getpass
import sys
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import cli
from app.core.config import settings
from app.core.security import verify_password
from app.db.seed import SEED_HOUSEHOLDS, SEED_PASSWORD, SEED_USERS
from app.models import AuthToken, HouseholdMember, StockChange, User, UserStatus
from app.schemas import UserCreate
from tests.conftest import MakeHousehold, MakeUser, add_session

ADMIN = UserCreate(
    email="Admin@example.com",
    first_name="Test",
    last_name="Admin",
    password="first password",
    is_admin=True,
)
INIT = ["init", "--email", "admin@example.com", "--first-name", "Test", "--last-name", "Admin"]


@pytest.fixture
def run(
    committed: async_sessionmaker[AsyncSession],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
):
    monkeypatch.setattr(cli, "async_session_factory", committed)

    def run_command(*args: str) -> str:
        monkeypatch.setattr(sys, "argv", ["app.cli", *args])
        cli.main()
        return capsys.readouterr().out

    return run_command


async def test_init_creates_the_first_admin(db_session: AsyncSession) -> None:
    assert await cli.init_admin(db_session, ADMIN) == "created admin admin@example.com"

    user = (await db_session.scalars(select(User))).one()
    assert (user.email, user.is_admin, user.status) == ("admin@example.com", True, "active")
    assert verify_password("first password", user.password_hash)


async def test_init_does_nothing_while_there_is_an_active_admin(
    db_session: AsyncSession, make_user: MakeUser
) -> None:
    await make_user("other@example.com", is_admin=True)

    assert "nothing to do" in await cli.init_admin(db_session, ADMIN)
    assert await db_session.scalar(select(func.count()).select_from(User)) == 1


@pytest.mark.parametrize(
    "lost", [{"is_admin": True, "status": UserStatus.disabled}, {"is_admin": False}]
)
async def test_init_restores_an_account(
    db_session: AsyncSession, make_user: MakeUser, lost: dict[str, object]
) -> None:
    user = await make_user(
        "admin@example.com", first_name="Ada", oidc_issuer="i", oidc_subject="s", **lost
    )
    await add_session(db_session, user)

    assert "active admin again" in await cli.init_admin(db_session, ADMIN)

    assert (user.is_admin, user.status, user.first_name) == (True, "active", "Ada")
    assert verify_password("first password", user.password_hash)
    assert (user.oidc_issuer, user.oidc_subject) == (None, None)
    assert (await db_session.scalars(select(AuthToken))).all() == []


async def test_init_gives_a_household_that_waited_an_owner(
    db_session: AsyncSession, make_user: MakeUser, make_household: MakeHousehold
) -> None:
    owner = await make_user("owner@example.com", status=UserStatus.disabled)
    member = await make_user("admin@example.com", status=UserStatus.disabled)
    household = await make_household(owner, member)

    await cli.init_admin(db_session, ADMIN)

    membership = await db_session.get(
        HouseholdMember, (household.id, member.id), populate_existing=True
    )
    assert membership is not None
    assert membership.role == "owner"


def test_init_from_the_command_line(run, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(getpass, "getpass", lambda _: "first password")

    assert run(*INIT) == "created admin admin@example.com\n"
    assert "nothing to do" in run(*INIT, "--password", "first password")


def test_init_wants_the_same_password_twice(run, monkeypatch: pytest.MonkeyPatch) -> None:
    answers = iter(["first password", "frist password"])
    monkeypatch.setattr(getpass, "getpass", lambda _: next(answers))

    with pytest.raises(SystemExit, match="not the same"):
        run(*INIT)


def test_init_explains_a_refused_password_without_showing_it(run) -> None:
    with pytest.raises(SystemExit) as refused:
        run(*INIT, "--password", "sh0rt")

    assert refused.value.code == "error: password: String should have at least 8 characters"


def test_seed_adds_fake_data_once(run, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "environment", "dev")

    first = run("seed")

    assert all(str(user["email"]) in first for user in SEED_USERS)
    assert all(str(user["email"]).endswith("@example.com") for user in SEED_USERS)
    assert all(f"products of {household['name']}" in first for household in SEED_HOUSEHOLDS)
    assert all(f"locations of {household['name']}" in first for household in SEED_HOUSEHOLDS)
    assert all(f"batches of {household['name']}" in first for household in SEED_HOUSEHOLDS)
    assert all(f"shopping list of {household['name']}" in first for household in SEED_HOUSEHOLDS)
    assert SEED_PASSWORD in first
    assert "added nothing" in run("seed")


def test_seed_adds_a_history(
    run, committed: async_sessionmaker[AsyncSession], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "environment", "dev")

    async def changes() -> list[tuple[str, int | None]]:
        async with committed() as session:
            rows = await session.scalars(select(StockChange).order_by(StockChange.id))
            return [(one.kind, one.user_id) for one in rows]

    run("seed")
    first = asyncio.run(changes())

    assert {kind for kind, _ in first} == {"added", "opened", "used"}
    assert len({user for _, user in first}) > 1
    run("seed")
    assert asyncio.run(changes()) == first


def test_seed_refuses_outside_development(run, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "environment", "prod")

    with pytest.raises(SystemExit, match="not a development environment"):
        run("seed")


def test_clear_login_throttle(run, monkeypatch: pytest.MonkeyPatch) -> None:
    redis = AsyncMock()
    monkeypatch.setattr(cli, "redis_client", redis)
    monkeypatch.setattr(cli, "clear_login_throttle", AsyncMock(return_value=3))

    assert run("clear-login-throttle") == "removed 3 login counters\n"
    redis.aclose.assert_awaited_once()


async def _linked_user(factory: async_sessionmaker[AsyncSession]) -> None:
    async with factory() as session:
        user = User(
            email="member@example.com",
            first_name="Test",
            last_name="Member",
            password_hash="x",
            oidc_issuer="https://auth.example.com",
            oidc_subject="subject-1",
        )
        session.add(user)
        await session.commit()
        await add_session(session, user)


def test_unlink_sso(run, committed: async_sessionmaker[AsyncSession]) -> None:
    asyncio.run(_linked_user(committed))

    async def state() -> tuple[str | None, str | None, int]:
        async with committed() as session:
            user = (await session.scalars(select(User))).one()
            sessions = (await session.scalars(select(AuthToken))).all()
            return user.oidc_issuer, user.oidc_subject, len(sessions)

    assert "was linked" in run("unlink-sso", "--email", " Member@Example.com ")
    assert asyncio.run(state()) == (None, None, 0)
    assert "was not linked" in run("unlink-sso", "--email", "member@example.com")
    with pytest.raises(SystemExit, match="no user has this email"):
        run("unlink-sso", "--email", "nobody@example.com")
