"""Two requests at the same moment. Whichever wins, the rules about a household must hold."""

import asyncio
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.security import COOKIE_NAME, hash_token
from app.db.session import get_session
from app.main import app
from app.models import HouseholdInvitation, HouseholdMember, User, UserStatus
from tests.conftest import add_household, add_session

PEOPLE = ("admin", "owner", "first", "second", "guest", "other")


@dataclass
class World:
    """A household of the owner, where `first` joined before `second`. The others are not in it."""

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


def set_status(target: str, status: str) -> Action:
    return lambda w: ("admin", "PATCH", f"/admin/users/{w.user_ids[target]}", {"status": status})


def accept(who: str, token: str = "link") -> Action:
    return lambda w: (who, "POST", "/invitations/accept", {"token": token})


def transfer_to(target: str) -> Action:
    return lambda w: (
        "owner",
        "PUT",
        f"/households/{w.household_id}/owner",
        {"user_id": w.user_ids[target]},
    )


def remove(target: str) -> Action:
    return lambda w: (
        "owner",
        "DELETE",
        f"/households/{w.household_id}/members/{w.user_ids[target]}",
        None,
    )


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


@pytest.mark.parametrize("swapped", [False, True])
@pytest.mark.parametrize(
    ("one", "two"),
    [
        (set_status("owner", "disabled"), household("first", "POST", "/leave")),
        (set_status("owner", "disabled"), remove("first")),
        (set_status("owner", "disabled"), transfer_to("first")),
        (set_status("owner", "disabled"), accept("guest")),
        (set_status("owner", "disabled"), household("owner", "POST", "/invitations")),
        (set_status("owner", "disabled"), set_status("first", "disabled")),
        (set_status("first", "disabled"), transfer_to("first")),
        (household("first", "POST", "/leave"), transfer_to("first")),
        (transfer_to("first"), transfer_to("second")),
        (household("owner", "POST", "/delete", {"name": "Home"}), accept("guest")),
    ],
)
async def test_there_is_always_one_owner(world: World, race, one, two, swapped: bool) -> None:  # type: ignore[no-untyped-def]
    codes = await race(*((two, one) if swapped else (one, two)))

    assert max(codes) < 500
    assert min(codes) < 300
    await world.check_owner()


async def test_nobody_joins_a_household_that_lost_everybody(world: World, race) -> None:  # type: ignore[no-untyped-def]
    for name in ("first", "second"):
        await world.request(*household(name, "POST", "/leave")(world))

    codes = await race(set_status("owner", "disabled"), accept("guest"))

    assert codes[0] == 200
    assert codes[1] in (200, 404)
    await world.check_owner()


async def test_two_who_come_back_together_make_one_owner(world: World, race) -> None:  # type: ignore[no-untyped-def]
    for name in ("first", "second", "owner"):
        await world.request(*set_status(name, "disabled")(world))

    assert await race(set_status("first", "active"), set_status("second", "active")) == [200, 200]

    await world.check_owner()


async def test_a_link_lets_in_one_person(world: World, race) -> None:  # type: ignore[no-untyped-def]
    codes = await race(accept("guest"), accept("other"))

    assert sorted(codes) == [200, 404]
    members = await world.members()
    assert (world.user_ids["guest"] in members) != (world.user_ids["other"] in members)


async def test_one_person_with_two_links_uses_one(world: World, race) -> None:  # type: ignore[no-untyped-def]
    assert sorted(await race(accept("guest"), accept("guest", "second link"))) == [200, 409]

    async with world.factory() as session:
        assert len((await session.scalars(select(HouseholdInvitation))).all()) == 1


async def test_a_disabled_owner_leaves_no_link_behind(world: World, race) -> None:  # type: ignore[no-untyped-def]
    await race(set_status("owner", "disabled"), household("owner", "POST", "/invitations"))

    async with world.factory() as session:
        assert (await session.scalars(select(HouseholdInvitation))).all() == []
        owner = await session.get(User, world.user_ids["owner"])
        assert owner is not None
        assert owner.status == UserStatus.disabled


async def test_somebody_who_is_being_disabled_cannot_join(world: World) -> None:
    async with world.factory() as admin:
        guest = await admin.get(User, world.user_ids["guest"])
        assert guest is not None
        guest.status = UserStatus.disabled
        # Written but not committed, so the accept still sees an active user.
        await admin.flush()
        accepting = asyncio.create_task(world.request(*accept("guest")(world)))
        done, _ = await asyncio.wait([accepting], timeout=0.5)
        assert not done
        await admin.commit()

    assert (await accepting).status_code == 401
    assert world.user_ids["guest"] not in await world.members()
