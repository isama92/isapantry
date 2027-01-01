import asyncio
from collections.abc import AsyncIterator

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.security import COOKIE_NAME, verify_password
from app.db.session import get_session
from app.main import app
from app.models import AuthToken, User, UserStatus
from tests.conftest import PASSWORD, MakeUser, SignIn, add_session

USERS = "/api/v1/admin/users"
NEW_USER = {
    "email": "New@Example.com",
    "first_name": "New",
    "last_name": "User",
    "password": PASSWORD,
}


@pytest.fixture
async def admin(make_user: MakeUser, sign_in: SignIn) -> User:
    user = await make_user("admin@example.com", first_name="Root", last_name="Admin", is_admin=True)
    await sign_in(user)
    return user


async def sessions_of(session: AsyncSession, user: User) -> int:
    return len((await session.scalars(select(AuthToken).where(AuthToken.user_id == user.id))).all())


async def test_create(client: AsyncClient, admin: User, db_session: AsyncSession) -> None:
    resp = await client.post(USERS, json=NEW_USER)

    assert resp.status_code == 201
    body = resp.json()
    assert (body["email"], body["is_admin"], body["status"]) == ("new@example.com", False, "active")
    assert "password" not in resp.text
    user = await db_session.get(User, body["id"])
    assert user is not None
    assert verify_password(PASSWORD, user.password_hash)


@pytest.mark.parametrize(
    "change",
    [
        {"email": "no address"},
        {"password": "7chars!"},
        {"first_name": " "},
        {"last_name": "x" * 256},
    ],
)
async def test_create_refuses_invalid_values(
    client: AsyncClient, admin: User, change: dict[str, str]
) -> None:
    resp = await client.post(USERS, json=NEW_USER | change)

    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"] == ["body", *change]


async def test_an_email_address_is_used_once(
    client: AsyncClient, admin: User, make_user: MakeUser
) -> None:
    await make_user("new@example.com")
    other_id = (await make_user("other@example.com")).id

    created = await client.post(USERS, json=NEW_USER)
    changed = await client.patch(f"{USERS}/{other_id}", json={"email": "NEW@example.com"})

    assert (created.status_code, changed.status_code) == (409, 409)


async def test_get(client: AsyncClient, admin: User) -> None:
    assert (await client.get(f"{USERS}/{admin.id}")).json()["email"] == "admin@example.com"


@pytest.mark.parametrize("method", ["GET", "PATCH", "DELETE"])
async def test_an_unknown_user_is_not_found(client: AsyncClient, admin: User, method: str) -> None:
    resp = await client.request(method, f"{USERS}/{admin.id + 1000}", json={})

    assert resp.status_code == 404


async def test_update(
    client: AsyncClient, admin: User, make_user: MakeUser, db_session: AsyncSession
) -> None:
    user = await make_user()
    await add_session(db_session, user)

    resp = await client.patch(
        f"{USERS}/{user.id}",
        json={"email": "Ada@example.com", "first_name": "Ada", "is_admin": True},
    )

    assert resp.status_code == 200
    assert (user.email, user.first_name, user.last_name) == ("ada@example.com", "Ada", "Member")
    assert user.is_admin
    # None of this is a reason to sign anybody out.
    assert await sessions_of(db_session, user) == 1


async def test_an_admin_can_be_demoted_by_another(
    client: AsyncClient, admin: User, make_user: MakeUser
) -> None:
    other = await make_user(is_admin=True)

    resp = await client.patch(f"{USERS}/{other.id}", json={"is_admin": False})

    assert resp.status_code == 200
    assert not other.is_admin


async def test_a_password_reset_ends_the_sessions(
    client: AsyncClient, admin: User, make_user: MakeUser, db_session: AsyncSession
) -> None:
    user = await make_user()
    await add_session(db_session, user)

    await client.patch(f"{USERS}/{user.id}", json={"password": "another good password"})

    assert verify_password("another good password", user.password_hash)
    assert await sessions_of(db_session, user) == 0
    assert await sessions_of(db_session, admin) == 1


@pytest.mark.parametrize(("method", "body"), [("DELETE", None), ("PATCH", {"status": "disabled"})])
async def test_a_disabled_user_is_out_until_enabled(
    client: AsyncClient,
    admin: User,
    make_user: MakeUser,
    db_session: AsyncSession,
    method: str,
    body: dict[str, str] | None,
) -> None:
    user = await make_user()
    admin_token = client.cookies[COOKIE_NAME]
    user_token = await add_session(db_session, user)
    credentials = {"email": user.email, "password": PASSWORD}

    assert (await client.request(method, f"{USERS}/{user.id}", json=body)).is_success

    client.cookies.set(COOKIE_NAME, user_token)
    assert (await client.get("/api/v1/auth/me")).status_code == 401
    assert (await client.post("/api/v1/auth/login", json=credentials)).status_code == 401
    # Nothing is deleted.
    assert await db_session.get(User, user.id) is user

    client.cookies.set(COOKIE_NAME, admin_token)
    await client.patch(f"{USERS}/{user.id}", json={"status": "active"})
    # The old session does not come back with the account.
    client.cookies.set(COOKIE_NAME, user_token)
    assert (await client.get("/api/v1/auth/me")).status_code == 401
    assert (await client.post("/api/v1/auth/login", json=credentials)).status_code == 200


@pytest.mark.parametrize(
    ("method", "body"),
    [("DELETE", None), ("PATCH", {"status": "disabled"}), ("PATCH", {"is_admin": False})],
)
async def test_admins_cannot_lock_themselves_out(
    client: AsyncClient,
    admin: User,
    make_user: MakeUser,
    method: str,
    body: dict[str, object] | None,
) -> None:
    await make_user("second@example.com", is_admin=True)

    resp = await client.request(method, f"{USERS}/{admin.id}", json=body)

    assert resp.status_code == 400
    assert (admin.is_admin, admin.status) == (True, "active")


@pytest.mark.parametrize(("method", "body"), [("DELETE", None), ("PATCH", {"is_admin": False})])
async def test_two_admins_cannot_remove_each_other_at_once(
    client: AsyncClient,
    committed: async_sessionmaker[AsyncSession],
    test_engine: AsyncEngine,
    method: str,
    body: dict[str, object] | None,
) -> None:
    # Both requests have passed the admin check before either of them changes anything. Without
    # that they could simply run one after the other, and the test would prove nothing.
    both_ready = asyncio.Barrier(2)

    class SlowSession(AsyncSession):
        waited = False

        async def scalars(self, *args: object, **kwargs: object):  # type: ignore[no-untyped-def]
            # Only the first time, because the one that succeeds goes on alone.
            if not self.waited:
                self.waited = True
                await both_ready.wait()
            return await super().scalars(*args, **kwargs)

    async def own_session() -> AsyncIterator[AsyncSession]:
        async with SlowSession(test_engine, expire_on_commit=False) as session:
            yield session

    app.dependency_overrides[get_session] = own_session
    async with committed() as session:
        admins = [
            User(
                email=f"admin{n}@example.com",
                first_name="Test",
                last_name="Admin",
                password_hash="unused",
                is_admin=True,
            )
            for n in (1, 2)
        ]
        session.add_all(admins)
        await session.commit()
        tokens = [await add_session(session, user) for user in admins]

    async with asyncio.timeout(10):
        answers = await asyncio.gather(
            *(
                client.request(
                    method,
                    f"{USERS}/{target.id}",
                    json=body,
                    headers={"Cookie": f"{COOKIE_NAME}={token}"},
                )
                for token, target in zip(tokens, reversed(admins), strict=True)
            )
        )

    assert sorted(resp.is_success for resp in answers) == [False, True]
    assert {resp.status_code for resp in answers if not resp.is_success} == {403}
    async with committed() as session:
        left = await session.scalars(
            select(User).where(User.is_admin, User.status == UserStatus.active)
        )
        assert len(left.all()) == 1


async def test_the_list_is_sorted_and_paged(
    client: AsyncClient, admin: User, make_user: MakeUser
) -> None:
    for name in ("bob", "Ada", "Cleo"):
        await make_user(f"{name}@example.com".lower(), first_name=name)

    first = (await client.get(USERS, params={"page_size": 3})).json()
    second = (await client.get(USERS, params={"page_size": 3, "page": 2})).json()

    assert [user["first_name"] for user in first["items"]] == ["Ada", "bob", "Cleo"]
    assert [user["first_name"] for user in second["items"]] == ["Root"]
    assert (first["total"], first["page"], first["page_size"]) == (4, 1, 3)


@pytest.mark.parametrize(
    ("search", "found"),
    [
        ("ada love", ["Ada"]),
        ("BOB@", ["Bob"]),
        (" bob ", ["Bob"]),
        ("nobody", []),
        # Not wildcards.
        ("%", []),
        ("_", []),
    ],
)
async def test_search(
    client: AsyncClient, admin: User, make_user: MakeUser, search: str, found: list[str]
) -> None:
    await make_user("one@example.com", first_name="Ada", last_name="Lovelace")
    await make_user("bob@example.com", first_name="Bob")

    body = (await client.get(USERS, params={"search": search})).json()

    assert [user["first_name"] for user in body["items"]] == found
    assert body["total"] == len(found)


async def test_admins_change_their_own_password_on_the_profile(
    client: AsyncClient, admin: User
) -> None:
    resp = await client.patch(f"{USERS}/{admin.id}", json={"password": "another good password"})

    assert resp.status_code == 400
    assert verify_password(PASSWORD, admin.password_hash)


@pytest.mark.parametrize("method", ["GET", "PATCH", "DELETE"])
@pytest.mark.parametrize("user_id", ["0", "99999999999"])
async def test_an_impossible_id_is_refused(
    client: AsyncClient, admin: User, method: str, user_id: str
) -> None:
    resp = await client.request(method, f"{USERS}/{user_id}", json={})

    assert resp.status_code == 422


async def test_a_search_that_postgres_cannot_store_is_refused(
    client: AsyncClient, admin: User
) -> None:
    assert (await client.get(USERS, params={"search": "\x00"})).status_code == 422
