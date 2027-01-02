from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.core.config import settings
from app.core.security import COOKIE_NAME, hash_password, hash_token
from app.main import app
from app.models import AuthToken, User, UserStatus
from tests.conftest import PASSWORD, MakeUser, SignIn, add_session

LOGIN = "/api/v1/auth/login"
LOGOUT = "/api/v1/auth/logout"
ME = "/api/v1/auth/me"


async def count_sessions(session: AsyncSession) -> int | None:
    return await session.scalar(select(func.count()).select_from(AuthToken))


async def test_login_opens_a_session(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession
) -> None:
    user = await make_user()

    resp = await client.post(LOGIN, json={"email": user.email, "password": PASSWORD})

    assert resp.status_code == 200
    assert resp.json() == {
        "id": user.id,
        "email": "member@example.com",
        "first_name": "Test",
        "last_name": "Member",
        "is_admin": False,
        "status": "active",
        "language": None,
        "theme": None,
        "accent_color": None,
    }
    assert (await client.get(ME)).json()["id"] == user.id
    # The database only has the hash of what the browser got.
    stored = await db_session.scalar(select(AuthToken.token_hash))
    assert stored == hash_token(client.cookies[COOKIE_NAME])


async def test_login_ignores_the_case_of_the_email(
    client: AsyncClient, make_user: MakeUser
) -> None:
    await make_user("member@example.com")

    resp = await client.post(LOGIN, json={"email": "Member@Example.COM", "password": PASSWORD})

    assert resp.status_code == 200


@pytest.mark.parametrize(
    ("remember", "max_age", "ttl"),
    [(False, None, timedelta(days=1)), (True, "Max-Age=2592000", timedelta(days=30))],
)
async def test_remember_decides_how_long_a_session_lasts(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    remember: bool,
    max_age: str | None,
    ttl: timedelta,
) -> None:
    await make_user()

    resp = await client.post(
        LOGIN, json={"email": "member@example.com", "password": PASSWORD, "remember": remember}
    )

    cookie = resp.headers["set-cookie"]
    assert (max_age in cookie) if max_age else ("Max-Age" not in cookie)
    expires_at = await db_session.scalar(select(AuthToken.expires_at))
    assert expires_at is not None
    assert abs(expires_at - datetime.now(UTC) - ttl) < timedelta(minutes=1)


@pytest.mark.parametrize("secure", [True, False])
async def test_the_cookie_is_protected(
    client: AsyncClient, make_user: MakeUser, monkeypatch: pytest.MonkeyPatch, secure: bool
) -> None:
    await make_user()
    monkeypatch.setattr(settings, "cookies_secure", secure)

    resp = await client.post(LOGIN, json={"email": "member@example.com", "password": PASSWORD})

    cookie = resp.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert ("Secure" in cookie) is secure


async def test_every_refused_login_gets_the_same_answer(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession
) -> None:
    await make_user("member@example.com")
    await make_user("disabled@example.com", status=UserStatus.disabled)

    answers = [
        await client.post(LOGIN, json={"email": email, "password": password})
        for email, password in (
            ("member@example.com", "wrong password"),
            ("nobody@example.com", PASSWORD),
            ("disabled@example.com", PASSWORD),
        )
    ]

    assert {(resp.status_code, resp.text) for resp in answers} == {
        (401, '{"detail":"Invalid email or password"}')
    }
    assert all("set-cookie" not in resp.headers for resp in answers)
    assert await count_sessions(db_session) == 0


async def test_an_unknown_email_also_costs_a_password_check(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    checked = []
    monkeypatch.setattr(
        security, "verify_password", lambda _, hashed: checked.append(hashed) or False
    )

    await client.post(LOGIN, json={"email": "nobody@example.com", "password": PASSWORD})

    assert checked == [security.DUMMY_PASSWORD_HASH]


@pytest.mark.parametrize(
    "change", [{"status": UserStatus.disabled}, {"password_hash": "a new hash"}]
)
async def test_a_change_during_the_password_check_still_counts(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    change: dict[str, str],
) -> None:
    """An admin disables the user, or resets the password, while the login is going on."""
    user = await make_user()
    refresh = db_session.refresh

    async def change_first(instance: User, **kwargs: object) -> None:
        for field, value in change.items():
            setattr(instance, field, value)
        await db_session.commit()
        await refresh(instance, **kwargs)

    monkeypatch.setattr(db_session, "refresh", change_first)

    resp = await client.post(LOGIN, json={"email": user.email, "password": PASSWORD})

    assert resp.status_code == 401
    assert await count_sessions(db_session) == 0


async def test_login_removes_expired_sessions(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession
) -> None:
    user = await make_user()
    await add_session(db_session, user, ttl=timedelta(seconds=-1))
    valid = await add_session(db_session, user)

    await client.post(LOGIN, json={"email": user.email, "password": PASSWORD})

    hashes = set(await db_session.scalars(select(AuthToken.token_hash)))
    assert hashes == {hash_token(valid), hash_token(client.cookies[COOKIE_NAME])}


async def test_logout_ends_the_session(
    client: AsyncClient, make_user: MakeUser, sign_in: SignIn
) -> None:
    await sign_in(await make_user())
    token = client.cookies[COOKIE_NAME]

    resp = await client.post(LOGOUT)

    assert resp.status_code == 204
    assert f'{COOKIE_NAME}=""' in resp.headers["set-cookie"]
    # Also for somebody who kept a copy of the cookie.
    client.cookies.set(COOKIE_NAME, token)
    assert (await client.get(ME)).status_code == 401


@pytest.mark.parametrize("token", [None, "unknown"])
async def test_logout_without_a_session_succeeds(client: AsyncClient, token: str | None) -> None:
    if token:
        client.cookies.set(COOKIE_NAME, token)

    assert (await client.post(LOGOUT)).status_code == 204


async def test_a_session_needs_a_valid_token(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession
) -> None:
    user = await make_user()
    expired = await add_session(db_session, user, ttl=timedelta(seconds=-1))
    valid = await add_session(db_session, user)

    for token, expected in (
        (None, 401),
        ("made up", 401),
        (expired, 401),
        (hash_token(valid), 401),
        (valid, 200),
    ):
        client.cookies.clear()
        if token:
            client.cookies.set(COOKIE_NAME, token)
        assert (await client.get(ME)).status_code == expected, token


async def test_the_session_of_a_disabled_user_is_refused(
    make_user: MakeUser, sign_in: SignIn, db_session: AsyncSession
) -> None:
    user = await make_user()
    client = await sign_in(user)
    user.status = UserStatus.disabled
    await db_session.commit()

    assert (await client.get(ME)).status_code == 401


async def test_a_token_in_the_authorization_header_is_ignored(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession
) -> None:
    token = await add_session(db_session, await make_user())

    resp = await client.get(ME, headers={"Authorization": f"Bearer {token}"})

    assert resp.status_code == 401


def routes() -> list[tuple[str, str]]:
    return [
        (method.upper(), path.replace("{user_id}", "1"))
        for path, methods in app.openapi()["paths"].items()
        for method in methods
    ]


UNSAFE = [route for route in routes() if route[0] != "GET"]
PUBLIC = {
    ("GET", "/api/v1/health"),
    ("POST", LOGIN),
    ("POST", LOGOUT),
    ("GET", "/api/v1/auth/methods"),
    ("GET", "/api/v1/auth/oidc/start"),
    ("GET", "/api/v1/auth/oidc/callback"),
}


def test_the_route_lists_are_not_empty() -> None:
    assert len(UNSAFE) >= 6
    assert set(routes()) > PUBLIC


async def test_no_answer_stays_in_the_cache_of_a_browser(client: AsyncClient) -> None:
    unauthorised = await client.get("/api/v1/auth/me")
    assert unauthorised.status_code == 401
    del client.headers["X-CSRF-Token"]
    refused = await client.post("/api/v1/auth/logout")
    assert refused.status_code == 403
    assert [r.headers["Cache-Control"] for r in (unauthorised, refused)] == ["no-store"] * 2


@pytest.mark.parametrize(("method", "path"), UNSAFE)
async def test_every_change_needs_the_csrf_header(
    make_user: MakeUser, sign_in: SignIn, method: str, path: str
) -> None:
    client = await sign_in(await make_user(is_admin=True))
    del client.headers["X-CSRF-Token"]

    resp = await client.request(method, path)

    assert resp.status_code == 403
    assert resp.json() == {"detail": "Missing X-CSRF-Token header"}


@pytest.mark.parametrize(("method", "path"), [r for r in routes() if r not in PUBLIC])
async def test_every_other_route_needs_a_session(
    client: AsyncClient, method: str, path: str
) -> None:
    assert (await client.request(method, path, json={})).status_code == 401


@pytest.mark.parametrize(("method", "path"), [r for r in routes() if "/admin/" in r[1]])
async def test_every_admin_route_refuses_a_normal_user(
    make_user: MakeUser, sign_in: SignIn, method: str, path: str
) -> None:
    client = await sign_in(await make_user())

    resp = await client.request(method, path, json={})

    assert resp.status_code == 403
    assert resp.json() == {"detail": "Only an admin can do this"}


async def test_a_rejected_password_is_not_repeated(make_user: MakeUser, sign_in: SignIn) -> None:
    client = await sign_in(await make_user())

    resp = await client.patch("/api/v1/profile", json={"new_password": "sh0rt"})

    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"] == ["body", "new_password"]
    assert "sh0rt" not in resp.text


def test_a_password_is_not_stored_readably() -> None:
    assert PASSWORD not in hash_password(PASSWORD)
