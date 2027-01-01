import logging

import pytest
from httpx import AsyncClient
from redis.asyncio import Redis

from app.core.audit import AuditEvent, configure_logging, log_event
from app.core.config import settings
from app.models import UserStatus
from tests.conftest import PASSWORD, MakeUser, SignIn

LOGIN = "/api/v1/auth/login"
USERS = "/api/v1/admin/users"


def lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.name == "app.audit"]


@pytest.fixture(autouse=True)
def _capture(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="app")


async def test_login_and_logout(
    client: AsyncClient, make_user: MakeUser, caplog: pytest.LogCaptureFixture
) -> None:
    user = await make_user()

    await client.post(LOGIN, json={"email": user.email, "password": PASSWORD})
    await client.post("/api/v1/auth/logout")
    # Nobody was signed in any more, so this is not an event.
    await client.post("/api/v1/auth/logout")

    ids = f"user={user.id} actor={user.id}"
    assert lines(caplog) == [
        f'audit event=login {ids} ip="127.0.0.1" detail=-',
        f'audit event=logout {ids} ip="127.0.0.1" detail=-',
    ]


async def test_failed_logins_never_show_what_was_typed(
    client: AsyncClient,
    make_user: MakeUser,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(settings, "login_max_attempts", 1)
    member = await make_user()
    disabled = await make_user("disabled@example.com", status=UserStatus.disabled)
    typed = "my-secret@example.com"

    for email in (member.email, member.email, disabled.email, typed, typed):
        password = PASSWORD if email == disabled.email else "typed-password"
        await client.post(LOGIN, json={"email": email, "password": password})

    ip = 'actor=- ip="127.0.0.1"'
    assert lines(caplog) == [
        f'audit event=login_failed user={member.id} {ip} detail="wrong password"',
        f"audit event=login_throttled user={member.id} {ip} detail=-",
        f'audit event=login_failed user={disabled.id} {ip} detail="disabled account"',
        f'audit event=login_failed user=- {ip} detail="unknown account"',
        f'audit event=login_throttled user=- {ip} detail="unknown account"',
    ]
    for secret in ("my-secret", "typed-password", PASSWORD, "@example.com"):
        assert secret not in caplog.text


async def test_changes_by_an_admin(
    make_user: MakeUser, sign_in: SignIn, caplog: pytest.LogCaptureFixture
) -> None:
    admin = await make_user("admin@example.com", is_admin=True)
    client = await sign_in(admin)
    created = await client.post(
        USERS,
        json={
            "email": "new@example.com",
            "first_name": "New",
            "last_name": "User",
            "password": PASSWORD,
        },
    )
    user_id = created.json()["id"]
    url = f"{USERS}/{user_id}"

    await client.patch(url, json={"first_name": "Ada", "password": "a-new-password"})
    await client.patch(url, json={"first_name": "Ada"})  # changes nothing
    await client.delete(url)
    await client.patch(url, json={"status": "active", "is_admin": True})

    rest = f'user={user_id} actor={admin.id} ip="127.0.0.1" detail='
    assert lines(caplog) == [
        f"audit event=user_created {rest}-",
        f'audit event=user_changed {rest}"first_name"',
        f"audit event=password_changed {rest}-",
        f"audit event=user_disabled {rest}-",
        f"audit event=user_enabled {rest}-",
        f'audit event=user_changed {rest}"is_admin"',
    ]
    assert "a-new-password" not in caplog.text
    assert "new@example.com" not in caplog.text


async def test_changes_by_users_themselves(
    make_user: MakeUser,
    sign_in: SignIn,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    user = await make_user()
    client = await sign_in(user)
    new = {"new_password": "a-new-password"}

    await client.patch("/api/v1/profile", json={"language": "it", "last_name": "Byron"})
    await client.patch("/api/v1/profile", json=new | {"current_password": "wrong password"})
    await client.patch("/api/v1/profile", json=new | {"current_password": PASSWORD})
    monkeypatch.setattr(settings, "login_max_attempts", 0)
    await client.patch("/api/v1/profile", json=new | {"current_password": PASSWORD})

    rest = f'user={user.id} actor={user.id} ip="127.0.0.1" detail='
    assert lines(caplog) == [
        f'audit event=user_changed {rest}"last_name,language"',
        f'audit event=password_change_failed {rest}"wrong password"',
        f"audit event=password_changed {rest}-",
        f'audit event=password_change_failed {rest}"too many attempts"',
    ]
    assert "a-new-password" not in caplog.text


async def test_a_header_cannot_forge_a_line(
    client: AsyncClient,
    fake_redis: Redis,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(settings, "trust_forwarded_for", True)
    forged = '1.1.1.1" detail=-\naudit event=login user=1'

    log_event(AuditEvent.login_failed, user_id=None, actor_id=None, ip=forged)
    await client.post(
        LOGIN,
        json={"email": "nobody@example.com", "password": "x"},
        headers={"X-Real-IP": '1.1.1.1" event=login'},
    )

    direct, through_http = lines(caplog)
    assert "\n" not in direct
    assert 'ip="1.1.1.1\\" detail=-\\naudit event=login user=1" detail=-' in direct
    assert 'ip="1.1.1.1\\" event=login"' in through_http


def test_the_lines_reach_stdout(capsys: pytest.CaptureFixture[str]) -> None:
    app_logger = logging.getLogger("app")
    handlers, level = app_logger.handlers, app_logger.level
    try:
        app_logger.setLevel(logging.NOTSET)
        configure_logging()
        configure_logging()  # a reload does not double the lines
        log_event(AuditEvent.login, user_id=1, actor_id=1, ip=None)
    finally:
        app_logger.handlers = handlers
        app_logger.setLevel(level)

    out = capsys.readouterr().out
    assert out.endswith(" INFO app.audit audit event=login user=1 actor=1 ip=- detail=-\n")
    assert out.count("\n") == 1
