"""Who may come in through single sign-on. The provider is replaced by its answer here, except in
the tests of the whole way. The protocol is tested in test_oidc.py."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient, Response
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.cli import unlink_sso
from app.core import oidc, rate_limit
from app.core.audit import configure_logging
from app.core.config import settings
from app.core.oidc import OidcError, OidcIdentity
from app.core.security import COOKIE_NAME, SSO_COOKIE_NAME, hash_token
from app.db.session import engine, get_session
from app.main import app
from app.models import AuthToken, OidcLoginState, User, UserStatus
from tests.conftest import PASSWORD, MakeUser, SignIn, add_session
from tests.oidc_provider import (
    ISSUER,
    Provider,
    configure,
)
from tests.test_audit import lines

START = "/api/v1/auth/oidc/start"
CALLBACK = "/api/v1/auth/oidc/callback"
METHODS = "/api/v1/auth/methods"
SSO_PATH = "/api/v1/auth/oidc"


class Answer:
    """What the provider says about the person who signs in."""

    def __init__(self) -> None:
        self.issuer = ISSUER
        self.subject = "subject-1"
        self.email: str | None = "member@example.com"
        self.error: str | None = None
        self.seen: list[dict[str, str]] = []

    async def complete(self, **kwargs: str) -> OidcIdentity:
        self.seen.append(kwargs)
        if self.error:
            raise OidcError(self.error)
        return OidcIdentity(self.issuer, self.subject, self.email)


@pytest.fixture
def answer(monkeypatch: pytest.MonkeyPatch) -> Answer:
    configure(monkeypatch)

    async def begin(state: str) -> oidc.LoginRequest:
        url = f"https://auth.example.com/authorize?state={state}"
        return oidc.LoginRequest(url, f"nonce of {state}", f"verifier of {state}"[:64])

    fake = Answer()
    monkeypatch.setattr(oidc, "begin", begin)
    monkeypatch.setattr(oidc, "complete", fake.complete)
    return fake


async def start(client: AsyncClient) -> str:
    resp = await client.get(START)
    assert resp.status_code == 302, resp.text
    return client.cookies[SSO_COOKIE_NAME]


async def come_back(client: AsyncClient, state: str, **params: str) -> Response:
    return await client.get(CALLBACK, params={"state": state, "code": "the-code"} | params)


async def sign_on(client: AsyncClient) -> Response:
    return await come_back(client, await start(client))


def check_refused(resp: Response, code: str) -> None:
    assert resp.status_code == 302
    assert resp.headers["location"] == f"/login?sso_error={code}"
    assert COOKIE_NAME not in resp.cookies


async def count(session: AsyncSession, model: type) -> int | None:
    return await session.scalar(select(func.count()).select_from(model))


# --- Without a provider ---


@pytest.mark.parametrize("path", [START, CALLBACK])
async def test_without_a_provider_there_is_nothing(client: AsyncClient, path: str) -> None:
    resp = await client.get(path)

    assert resp.status_code == 404
    assert (await client.get(METHODS)).json() == {"sso_provider": None}


@pytest.mark.parametrize(("name", "shown"), [("  Authentik ", "Authentik"), ("", "SSO")])
async def test_the_login_page_gets_the_name_of_the_provider(
    client: AsyncClient, answer: Answer, monkeypatch: pytest.MonkeyPatch, name: str, shown: str
) -> None:
    monkeypatch.setattr(settings, "oidc_provider_name", name)

    assert (await client.get(METHODS)).json() == {"sso_provider": shown}


# --- Coming in ---


async def test_the_first_login_links_the_account(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession, answer: Answer
) -> None:
    user = await make_user()

    state = await start(client)
    resp = await come_back(client, state)

    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?sso=ok"
    assert (await client.get("/api/v1/auth/me")).json()["id"] == user.id
    await db_session.refresh(user)
    assert (user.oidc_issuer, user.oidc_subject) == (ISSUER, "subject-1")
    assert answer.seen == [
        {
            "code": "the-code",
            "nonce": f"nonce of {state}",
            "code_verifier": f"verifier of {state}"[:64],
        }
    ]
    assert SSO_COOKIE_NAME not in client.cookies


async def test_a_session_lasts_thirty_days(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession, answer: Answer
) -> None:
    await make_user()

    resp = await sign_on(client)

    cookie = next(c for c in resp.headers.get_list("set-cookie") if c.startswith(COOKIE_NAME))
    assert "Max-Age=2592000" in cookie
    expires_at = await db_session.scalar(select(AuthToken.expires_at))
    assert expires_at is not None
    assert abs(expires_at - datetime.now(UTC) - timedelta(days=30)) < timedelta(minutes=1)


@pytest.mark.parametrize("email", ["renamed@example.com", "other@example.com", None])
async def test_after_that_the_email_does_not_matter(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    answer: Answer,
    email: str | None,
) -> None:
    user = await make_user(oidc_issuer=ISSUER, oidc_subject="subject-1")
    await make_user("other@example.com")
    answer.email = email

    await sign_on(client)

    assert (await client.get("/api/v1/auth/me")).json()["id"] == user.id
    await db_session.refresh(user)
    assert user.email == "member@example.com"


async def test_the_same_subject_of_another_issuer_is_somebody_else(
    client: AsyncClient, make_user: MakeUser, answer: Answer
) -> None:
    await make_user(
        "other@example.com", oidc_issuer="https://old.example.com", oidc_subject="subject-1"
    )
    user = await make_user()

    await sign_on(client)

    assert (await client.get("/api/v1/auth/me")).json()["id"] == user.id


async def test_the_password_still_works_after_linking(
    client: AsyncClient, make_user: MakeUser, answer: Answer
) -> None:
    await make_user(oidc_issuer=ISSUER, oidc_subject="subject-1")

    resp = await client.post(
        "/api/v1/auth/login", json={"email": "member@example.com", "password": PASSWORD}
    )

    assert resp.status_code == 200


# --- Staying out ---


async def test_single_sign_on_never_creates_an_account(
    client: AsyncClient, db_session: AsyncSession, answer: Answer
) -> None:
    check_refused(await sign_on(client), "no_account")

    assert await count(db_session, User) == 0


@pytest.mark.parametrize("known", [True, False])
async def test_without_a_verified_address_nobody_is_linked(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    answer: Answer,
    known: bool,
) -> None:
    """The same answer with and without an account."""
    user = await make_user("member@example.com" if known else "other@example.com")
    answer.email = None

    check_refused(await sign_on(client), "email_unverified")

    await db_session.refresh(user)
    assert user.oidc_subject is None


@pytest.mark.parametrize(
    "link", [{}, {"oidc_issuer": ISSUER, "oidc_subject": "subject-1"}], ids=["new", "linked"]
)
async def test_a_disabled_user_stays_out(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    answer: Answer,
    link: dict[str, str],
) -> None:
    user = await make_user(status=UserStatus.disabled, **link)

    check_refused(await sign_on(client), "account_disabled")

    assert await count(db_session, AuthToken) == 0
    await db_session.refresh(user)
    assert user.oidc_subject == link.get("oidc_subject")


@pytest.mark.parametrize(
    "link",
    [(ISSUER, "subject-of-somebody-else"), ("https://old.example.com", "subject-1")],
    ids=["another subject", "another issuer"],
)
async def test_a_link_is_never_replaced(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    answer: Answer,
    link: tuple[str, str],
) -> None:
    user = await make_user(oidc_issuer=link[0], oidc_subject=link[1])

    check_refused(await sign_on(client), "already_linked")

    await db_session.refresh(user)
    assert (user.oidc_issuer, user.oidc_subject) == link


async def test_an_answer_that_does_not_check_out(
    client: AsyncClient, make_user: MakeUser, answer: Answer
) -> None:
    await make_user()
    answer.error = "ID token: BadSignatureError"

    check_refused(await sign_on(client), "provider")


@pytest.mark.parametrize("params", [{"error": "access_denied"}, {"code": ""}])
async def test_a_refusal_by_the_provider(
    client: AsyncClient, make_user: MakeUser, answer: Answer, params: dict[str, str]
) -> None:
    await make_user()

    check_refused(await come_back(client, await start(client), **params), "provider")

    assert answer.seen == []


# --- The state ---


async def test_the_cookie_and_the_row(
    client: AsyncClient,
    db_session: AsyncSession,
    answer: Answer,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "cookies_secure", True)

    resp = await client.get(START)

    state = resp.headers["location"].partition("state=")[2]
    cookie = resp.headers["set-cookie"]
    assert cookie.startswith(f"{SSO_COOKIE_NAME}={state};")
    for attribute in ("HttpOnly", "SameSite=lax", "Secure", "Max-Age=600", f"Path={SSO_PATH}"):
        assert attribute in cookie
    row = (await db_session.scalars(select(OidcLoginState))).one()
    assert row.state_hash == hash_token(state)
    assert abs(row.expires_at - datetime.now(UTC) - timedelta(minutes=10)) < timedelta(minutes=1)


async def test_the_login_must_have_started_in_this_browser(
    client: AsyncClient, make_user: MakeUser, answer: Answer
) -> None:
    """The state of an attacker, who sends the address to somebody else."""
    await make_user()
    attacker = await start(client)
    client.cookies.clear()
    check_refused(await come_back(client, attacker), "state")

    # Also when the other person is signing in at that moment and so has a cookie too.
    attacker = await start(client)
    client.cookies.clear()
    await start(client)
    check_refused(await come_back(client, attacker), "state")
    assert answer.seen == []


async def test_a_refusal_in_one_tab_does_not_stop_another(
    client: AsyncClient, make_user: MakeUser, answer: Answer
) -> None:
    await make_user()
    first = await start(client)
    second = await start(client)

    check_refused(await come_back(client, first), "state")
    assert (await come_back(client, second)).headers["location"] == "/login?sso=ok"


@pytest.mark.parametrize("state", ["made-up", "é", ""])
async def test_an_unknown_state_is_refused(client: AsyncClient, answer: Answer, state: str) -> None:
    headers = {"Cookie": f"{SSO_COOKIE_NAME}={state}".encode()}

    resp = await client.get(CALLBACK, params={"state": state, "code": "c"}, headers=headers)

    check_refused(resp, "state")
    assert answer.seen == []


async def test_a_login_works_once(client: AsyncClient, make_user: MakeUser, answer: Answer) -> None:
    await make_user()
    state = await start(client)
    assert (await come_back(client, state)).headers["location"] == "/login?sso=ok"
    client.cookies.clear()
    client.cookies.set(SSO_COOKIE_NAME, state)

    check_refused(await come_back(client, state), "state")
    assert len(answer.seen) == 1


async def test_a_login_expires_and_is_removed_by_the_next_one(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession, answer: Answer
) -> None:
    await make_user()
    state = await start(client)
    row = (await db_session.scalars(select(OidcLoginState))).one()
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()

    check_refused(await come_back(client, state), "state")
    assert await count(db_session, OidcLoginState) == 1

    state = await start(client)
    hashes = (await db_session.scalars(select(OidcLoginState.state_hash))).all()
    assert hashes == [hash_token(state)]


# --- The start ---


async def test_a_provider_that_cannot_be_reached(
    client: AsyncClient,
    db_session: AsyncSession,
    answer: Answer,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def begin(state: str) -> oidc.LoginRequest:
        raise OidcError("metadata: ConnectError")

    monkeypatch.setattr(oidc, "begin", begin)

    check_refused(await client.get(START), "provider")
    assert await count(db_session, OidcLoginState) == 0


async def test_starting_has_a_limit_of_its_own(
    client: AsyncClient,
    make_user: MakeUser,
    db_session: AsyncSession,
    fake_redis: Redis,
    answer: Answer,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rate_limit, "SSO_START_MAX_ATTEMPTS", 2)
    monkeypatch.setattr(settings, "login_ip_max_attempts", 1)
    await make_user()
    await start(client)
    await start(client)

    check_refused(await client.get(START), "throttled")
    assert await count(db_session, OidcLoginState) == 2
    # The password login has not used up anything.
    login = {"email": "member@example.com", "password": PASSWORD}
    assert (await client.post("/api/v1/auth/login", json=login)).status_code == 200
    # The command line removes this counter too.
    assert await rate_limit.clear_login_throttle(fake_redis) >= 1
    await start(client)


# --- At the same moment ---


@pytest.fixture
def separate_sessions(
    client: AsyncClient, committed: async_sessionmaker[AsyncSession]
) -> async_sessionmaker[AsyncSession]:
    """Every request commits on a connection of its own."""

    async def session_per_request():
        async with committed() as session:
            yield session

    app.dependency_overrides[get_session] = session_per_request
    return committed


async def test_the_state_is_gone_before_the_provider_is_asked(
    client: AsyncClient,
    separate_sessions: async_sessionmaker[AsyncSession],
    answer: Answer,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    left = []

    async def complete(**_: str) -> OidcIdentity:
        async with separate_sessions() as session:
            left.append(await count(session, OidcLoginState))
        raise OidcError("stop here")

    monkeypatch.setattr(oidc, "complete", complete)

    check_refused(await sign_on(client), "provider")
    assert left == [0]


@pytest.mark.parametrize("linked", [True, False])
async def test_a_user_who_is_disabled_at_that_moment_has_no_session(
    client: AsyncClient,
    separate_sessions: async_sessionmaker[AsyncSession],
    answer: Answer,
    linked: bool,
) -> None:
    """The admin has changed the row but not committed yet when the callback gets to it."""
    async with separate_sessions() as session:
        user = User(
            email="member@example.com",
            first_name="Test",
            last_name="Member",
            password_hash="x",
            oidc_issuer=ISSUER if linked else None,
            oidc_subject="subject-1" if linked else None,
        )
        session.add(user)
        await session.commit()
    state = await start(client)

    async with separate_sessions() as admin:
        row = await admin.get(User, user.id)
        assert row is not None
        row.status = UserStatus.disabled
        await admin.flush()
        request = asyncio.create_task(come_back(client, state))
        done, _ = await asyncio.wait({request}, timeout=0.5)
        assert not done, "the callback did not wait for the admin"
        await admin.commit()

    check_refused(await request, "account_disabled")
    async with separate_sessions() as session:
        assert await count(session, AuthToken) == 0


async def test_two_first_logins_at_the_same_moment(
    client: AsyncClient,
    separate_sessions: async_sessionmaker[AsyncSession],
    answer: Answer,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The second one waits, and then finds the link of the first."""
    caplog.set_level(logging.INFO, logger="app")
    async with separate_sessions() as session:
        session.add(
            User(email="member@example.com", first_name="T", last_name="M", password_hash="x")
        )
        await session.commit()
    states = [await start(client), await start(client)]

    answers = await asyncio.gather(
        *(
            client.get(
                CALLBACK,
                params={"state": state, "code": "c"},
                headers={"Cookie": f"{SSO_COOKIE_NAME}={state}"},
            )
            for state in states
        )
    )

    assert [resp.headers["location"] for resp in answers] == ["/login?sso=ok"] * 2
    assert sum("event=sso_linked" in line for line in lines(caplog)) == 1


async def test_one_identity_is_never_linked_to_two_accounts(
    client: AsyncClient,
    separate_sessions: async_sessionmaker[AsyncSession],
    answer: Answer,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The address changed at the provider, and another login links the old one at this moment."""
    async with separate_sessions() as session:
        for email in ("member@example.com", "old@example.com"):
            session.add(User(email=email, first_name="T", last_name="M", password_hash="x"))
        await session.commit()
    state = await start(client)

    async with separate_sessions() as other:
        old = await other.scalar(select(User).where(User.email == "old@example.com"))
        assert old is not None
        old.oidc_issuer, old.oidc_subject = ISSUER, "subject-1"
        await other.flush()
        request = asyncio.create_task(come_back(client, state))
        done, _ = await asyncio.wait({request}, timeout=0.5)
        assert not done, "the callback did not wait for the other login"
        await other.commit()

    check_refused(await request, "provider")
    assert "subject-1" not in caplog.text
    async with separate_sessions() as session:
        assert await count(session, AuthToken) == 0
        linked = await session.scalars(select(User.email).where(User.oidc_subject.is_not(None)))
        assert linked.all() == ["old@example.com"]


# --- The whole way ---


async def test_with_a_real_answer_from_the_provider(
    client: AsyncClient, make_user: MakeUser, provider: Provider
) -> None:
    user = await make_user()
    resp = await client.get(START)
    query = provider.authorize(resp.headers["location"])

    resp = await come_back(client, query["state"])

    assert resp.headers["location"] == "/login?sso=ok"
    assert (await client.get("/api/v1/auth/me")).json()["id"] == user.id


async def test_a_login_as_somebody_else_replaces_the_session(
    make_user: MakeUser, sign_in: SignIn, answer: Answer
) -> None:
    client = await sign_in(await make_user("other@example.com"))
    user = await make_user()

    resp = await sign_on(client)

    client.cookies.clear()
    client.cookies.set(COOKIE_NAME, resp.cookies[COOKIE_NAME])
    assert (await client.get("/api/v1/auth/me")).json()["id"] == user.id


# --- The log ---


def test_a_database_error_does_not_show_the_values_of_a_query() -> None:
    assert engine.sync_engine.hide_parameters


@pytest.mark.parametrize("path", [START, CALLBACK])
def test_the_documentation_shows_the_redirect(path: str) -> None:
    responses = app.openapi()["paths"][path]["get"]["responses"]

    assert {"302", "404"} <= set(responses)
    assert "200" not in responses
    assert "content" not in responses["302"]
    assert "Location" in responses["302"]["headers"]


async def test_the_log_says_what_happened_without_secrets(
    client: AsyncClient,
    make_user: MakeUser,
    provider: Provider,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="app")
    user = await make_user()
    secrets = ["subject-1", "the-code", "access-1", "@example.com", "a secret"]

    async def attempt(**params: str) -> None:
        resp = await client.get(START)
        query = provider.authorize(resp.headers["location"])
        secrets.extend((query["state"], query["nonce"], provider.id_token()))
        await come_back(client, query["state"], **params)

    await attempt()
    await attempt(error="access_denied")
    await attempt(error="the-code@example.com")
    provider.claims = {"aud": "subject-1"}
    await attempt()
    provider.claims = {"sub": "subject-2", "email_verified": "true"}
    provider.userinfo = {"sub": "subject-2"}
    await attempt()
    provider.claims = {"sub": "subject-2"}
    await attempt()
    await client.get(CALLBACK)
    monkeypatch.setattr(rate_limit, "SSO_START_MAX_ATTEMPTS", 0)
    await client.get(START)

    ip = 'ip="127.0.0.1"'
    failed = f'audit event=login_failed user=- actor=- {ip} detail="single sign-on: '
    assert lines(caplog) == [
        f"audit event=sso_linked user={user.id} actor={user.id} {ip} detail=-",
        f'audit event=login user={user.id} actor={user.id} {ip} detail="single sign-on"',
        f'{failed}the provider said access_denied"',
        f'{failed}the provider said unknown error"',
        f'{failed}no valid answer from the provider"',
        f'{failed}no verified email address"',
        f"audit event=login_failed user={user.id} actor=- {ip} "
        'detail="single sign-on: linked to another identity"',
        f'{failed}unknown state"',
        f'audit event=login_throttled user=- actor=- {ip} detail="single sign-on"',
    ]
    assert "single sign-on failed: ID token: InvalidClaimError for aud" in caplog.text
    for secret in [*secrets, "subject-2"]:
        assert secret not in caplog.text


def test_the_access_log_does_not_show_the_code(caplog: pytest.LogCaptureFixture) -> None:
    access = logging.getLogger("uvicorn.access")
    app_logger = logging.getLogger("app")
    handlers, level = app_logger.handlers, app_logger.level
    try:
        configure_logging()
    finally:
        app_logger.handlers = handlers
        app_logger.setLevel(level)
    caplog.set_level(logging.INFO, logger="uvicorn.access")
    message = '%s - "%s %s HTTP/%s" %d'

    # As uvicorn calls it.
    access.info(message, "192.0.2.7:1", "GET", f"{CALLBACK}?code=abc&state=def", "1.1", 302)
    access.info(message, "192.0.2.7:1", "GET", "/api/v1/admin/users?page=2", "1.1", 200)
    access.info("no arguments")

    assert [r.getMessage() for r in caplog.records if r.name == "uvicorn.access"] == [
        f'192.0.2.7:1 - "GET {CALLBACK} HTTP/1.1" 302',
        '192.0.2.7:1 - "GET /api/v1/admin/users?page=2 HTTP/1.1" 200',
        "no arguments",
    ]


async def test_unlinking_lets_the_next_login_link_again(
    client: AsyncClient, make_user: MakeUser, db_session: AsyncSession, answer: Answer
) -> None:
    user = await make_user(oidc_issuer=ISSUER, oidc_subject="the-wrong-person")
    await add_session(db_session, user)

    await unlink_sso(db_session, user.email)
    assert await count(db_session, AuthToken) == 0
    await sign_on(client)

    await db_session.refresh(user)
    assert user.oidc_subject == "subject-1"
