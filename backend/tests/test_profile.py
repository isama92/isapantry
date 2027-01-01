import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import COOKIE_NAME, hash_token, verify_password
from app.models import AuthToken
from tests.conftest import PASSWORD, MakeUser, SignIn, add_session

PROFILE = "/api/v1/profile"
NEW_PASSWORD = "another good password"


async def test_users_change_their_name_and_language(make_user: MakeUser, sign_in: SignIn) -> None:
    client = await sign_in(await make_user())

    resp = await client.patch(PROFILE, json={"first_name": " Ada ", "language": "it"})

    assert resp.status_code == 200
    me = (await client.get("/api/v1/auth/me")).json()
    assert (me["first_name"], me["last_name"], me["language"]) == ("Ada", "Member", "it")


@pytest.mark.parametrize(
    "body", [{"first_name": "  "}, {"language": "xx"}, {"new_password": "7chars!"}]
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
