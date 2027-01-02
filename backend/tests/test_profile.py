from collections.abc import AsyncIterator

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.rate_limit import client_ip
from app.core.security import COOKIE_NAME, hash_password, hash_token, verify_password
from app.db.session import get_session
from app.main import app
from app.models import AuthToken, User, UserStatus
from tests.conftest import PASSWORD, MakeUser, SignIn, add_session

PROFILE = "/api/v1/profile"
NEW_PASSWORD = "another good password"


async def test_users_change_their_name_and_language(make_user: MakeUser, sign_in: SignIn) -> None:
    client = await sign_in(await make_user())

    resp = await client.patch(PROFILE, json={"first_name": " Ada ", "language": "it"})

    assert resp.status_code == 200
    me = (await client.get("/api/v1/auth/me")).json()
    assert (me["first_name"], me["last_name"], me["language"]) == ("Ada", "Member", "it")


async def test_users_choose_a_theme_and_an_accent(make_user: MakeUser, sign_in: SignIn) -> None:
    client = await sign_in(await make_user())

    resp = await client.patch(PROFILE, json={"theme": "mocha", "accent_color": "mauve"})

    assert resp.status_code == 200
    me = (await client.get("/api/v1/auth/me")).json()
    assert (me["theme"], me["accent_color"]) == ("mocha", "mauve")


async def test_following_the_device_is_a_choice_of_its_own(
    make_user: MakeUser, sign_in: SignIn
) -> None:
    client = await sign_in(await make_user())

    await client.patch(PROFILE, json={"theme": "device"})

    assert (await client.get("/api/v1/auth/me")).json()["theme"] == "device"


async def test_null_takes_only_the_choice_of_a_theme_or_accent_away(
    make_user: MakeUser, sign_in: SignIn
) -> None:
    client = await sign_in(await make_user())
    chosen = {"theme": "frappe", "accent_color": "peach", "language": "it"}
    await client.patch(PROFILE, json=chosen)

    me = (await client.patch(PROFILE, json={"theme": None, "language": None})).json()
    # The accent was left out of the request, and a language cannot be cleared.
    assert (me["theme"], me["accent_color"], me["language"]) == (None, "peach", "it")

    me = (await client.patch(PROFILE, json={"accent_color": None})).json()
    assert (me["theme"], me["accent_color"]) == (None, None)


@pytest.mark.parametrize(
    "body",
    [
        {"first_name": "  "},
        {"first_name": "A\x00"},
        {"language": "xx"},
        {"theme": "solarized"},
        {"accent_color": "chartreuse"},
        {"new_password": "7chars!"},
    ],
)
async def test_invalid_values_are_refused(
    make_user: MakeUser, sign_in: SignIn, body: dict[str, str]
) -> None:
    client = await sign_in(await make_user())

    assert (await client.patch(PROFILE, json=body)).status_code == 422


async def test_users_cannot_change_what_only_an_admin_may(
    make_user: MakeUser, sign_in: SignIn
) -> None:
    user = await make_user()
    client = await sign_in(user)

    await client.patch(
        PROFILE, json={"is_admin": True, "email": "new@example.com", "status": "disabled"}
    )

    assert (user.is_admin, user.email, user.status) == (False, "member@example.com", "active")


async def test_a_new_password_ends_the_other_sessions(
    make_user: MakeUser, sign_in: SignIn, db_session: AsyncSession
) -> None:
    user = await make_user()
    bystander = await add_session(db_session, await make_user("other@example.com"))
    await add_session(db_session, user)
    client = await sign_in(user)

    resp = await client.patch(
        PROFILE, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    )

    assert resp.status_code == 200
    assert verify_password(NEW_PASSWORD, user.password_hash)
    hashes = set(await db_session.scalars(select(AuthToken.token_hash)))
    assert hashes == {hash_token(client.cookies[COOKIE_NAME]), hash_token(bystander)}


@pytest.mark.parametrize("current", [None, "", "wrong password"])
async def test_a_new_password_needs_the_current_one(
    make_user: MakeUser, sign_in: SignIn, db_session: AsyncSession, current: str | None
) -> None:
    user = await make_user()
    client: AsyncClient = await sign_in(user)

    resp = await client.patch(
        PROFILE,
        json={"first_name": "Ada", "current_password": current, "new_password": NEW_PASSWORD},
    )

    assert resp.status_code == 400
    await db_session.rollback()
    await db_session.refresh(user)
    assert verify_password(PASSWORD, user.password_hash)
    # The rest of the request is not saved either.
    assert user.first_name == "Test"


@pytest.mark.parametrize(
    "change", [{"password_hash": "set by an admin"}, {"status": UserStatus.disabled}]
)
async def test_a_password_change_does_not_undo_what_an_admin_just_did(
    client: AsyncClient,
    committed: async_sessionmaker[AsyncSession],
    monkeypatch: pytest.MonkeyPatch,
    change: dict[str, str],
) -> None:
    """The admin is done after the request has read the user, and before it writes."""
    async with committed() as session:
        user = User(
            email="race@example.com",
            first_name="Test",
            last_name="Member",
            password_hash=hash_password(PASSWORD),
        )
        session.add(user)
        await session.commit()
        token = await add_session(session, user)

    async def own_session() -> AsyncIterator[AsyncSession]:
        async with committed() as session:
            yield session

    async def admin_is_faster() -> str:
        async with committed() as session:
            await session.execute(update(User).where(User.id == user.id).values(**change))
            await session.commit()
        return "192.0.2.1"

    client.cookies.set(COOKIE_NAME, token)
    monkeypatch.setitem(app.dependency_overrides, get_session, own_session)
    # The IP is looked up after the user, so this is where the admin gets in between.
    monkeypatch.setitem(app.dependency_overrides, client_ip, admin_is_faster)

    resp = await client.patch(
        PROFILE, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    )

    assert resp.status_code == 400
    async with committed() as session:
        stored = await session.get_one(User, user.id)
        assert {field: getattr(stored, field) for field in change} == change


async def test_guessing_the_current_password_is_limited_per_user(
    make_user: MakeUser, sign_in: SignIn, db_session: AsyncSession
) -> None:
    user = await make_user()
    other = await make_user("other@example.com")
    client = await sign_in(user)
    guess = {"current_password": "wrong password", "new_password": NEW_PASSWORD}
    right = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}

    codes = [(await client.patch(PROFILE, json=guess)).status_code for _ in range(6)]

    assert codes == [400] * 5 + [429]
    assert (await client.patch(PROFILE, json=right)).status_code == 429
    assert verify_password(PASSWORD, user.password_hash)
    # The rest of the profile still works, and so do other users on the same address.
    assert (await client.patch(PROFILE, json={"language": "it"})).status_code == 200
    client.cookies.set(COOKIE_NAME, await add_session(db_session, other))
    assert (await client.patch(PROFILE, json=right)).status_code == 200


async def test_a_changed_password_clears_the_wrong_guesses(
    make_user: MakeUser, sign_in: SignIn
) -> None:
    client = await sign_in(await make_user())
    guess = {"current_password": "wrong password", "new_password": NEW_PASSWORD}
    for _ in range(4):
        await client.patch(PROFILE, json=guess)

    await client.patch(PROFILE, json=guess | {"current_password": PASSWORD})

    assert (await client.patch(PROFILE, json=guess)).status_code == 400
    assert (await client.patch(PROFILE, json=guess)).status_code == 400
