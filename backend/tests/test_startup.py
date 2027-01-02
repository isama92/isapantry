import pytest

from app.core.config import is_dev_environment, settings
from app.core.startup import enforce_startup_config, startup_problems
from app.main import app

SAFE_URL = "postgresql+asyncpg://app:x9-long-random-value@db/app"


@pytest.fixture(autouse=True)
def _production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "environment", "prod")
    monkeypatch.setattr(settings, "cookies_secure", True)
    monkeypatch.setattr(settings, "database_url", SAFE_URL)


@pytest.mark.parametrize("url", [SAFE_URL, "postgresql+asyncpg://app@db/app?password=x9-random"])
def test_safe_settings_pass(monkeypatch: pytest.MonkeyPatch, url: str) -> None:
    monkeypatch.setattr(settings, "database_url", url)

    enforce_startup_config()


@pytest.mark.parametrize(
    ("url", "problem"),
    [
        ("postgresql+asyncpg://app:isapantry_dev_password@db/app", "publicly known password"),
        ("postgresql+asyncpg://app:Postgres@db/app", "publicly known password"),
        ("postgresql+asyncpg://app@db/app?password=changeme&password=x", "publicly known password"),
        ("postgresql+asyncpg://app@db/app", "no password"),
        ("s3cret-and-not-a-url", "could not be parsed"),
    ],
)
def test_an_unsafe_database_url_is_refused(
    monkeypatch: pytest.MonkeyPatch, url: str, problem: str
) -> None:
    monkeypatch.setattr(settings, "database_url", url)

    with pytest.raises(RuntimeError, match=problem) as refused:
        enforce_startup_config()

    assert "s3cret" not in str(refused.value)


async def test_the_server_does_not_start_with_insecure_cookies(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "cookies_secure", False)

    with pytest.raises(RuntimeError, match="COOKIES_SECURE is false"):
        async with app.router.lifespan_context(app):
            pytest.fail("the server started")


async def test_the_server_starts_with_safe_settings() -> None:
    async with app.router.lifespan_context(app):
        pass


@pytest.mark.parametrize(
    ("environment", "is_dev"), [("dev", True), ("TEST", True), ("prod", False), ("devv", False)]
)
def test_only_a_known_name_is_development(
    monkeypatch: pytest.MonkeyPatch, environment: str, is_dev: bool
) -> None:
    monkeypatch.setattr(settings, "environment", environment)
    monkeypatch.setattr(settings, "cookies_secure", False)

    assert is_dev_environment() is is_dev
    assert (startup_problems() == []) is is_dev


SINGLE_SIGN_ON = {
    "oidc_issuer": "https://auth.example.com",
    "oidc_client_id": "client",
    "oidc_client_secret": "secret",
    "app_base_url": "https://pantry.example.com",
}


@pytest.mark.parametrize(
    ("changes", "problem"),
    [
        ({}, None),
        # The base address alone does not mean that somebody wants single sign-on.
        (dict.fromkeys(("oidc_issuer", "oidc_client_id", "oidc_client_secret")), None),
        ({"oidc_issuer": ""}, "without OIDC_ISSUER"),
        ({"oidc_client_id": None}, "without OIDC_CLIENT_ID"),
        ({"oidc_client_secret": None}, "without OIDC_CLIENT_SECRET"),
        ({"app_base_url": None}, "without APP_BASE_URL"),
        ({"oidc_issuer": "http://auth.example.com"}, "OIDC_ISSUER is not https"),
        ({"app_base_url": "http://pantry.example.com"}, "APP_BASE_URL is not https"),
    ],
)
def test_single_sign_on_is_complete_and_safe_or_off(
    monkeypatch: pytest.MonkeyPatch, changes: dict[str, str | None], problem: str | None
) -> None:
    for name, value in (SINGLE_SIGN_ON | changes).items():
        monkeypatch.setattr(settings, name, value)

    if problem is None:
        enforce_startup_config()
        return
    with pytest.raises(RuntimeError, match=problem):
        enforce_startup_config()
    monkeypatch.setattr(settings, "environment", "dev")
    enforce_startup_config()
