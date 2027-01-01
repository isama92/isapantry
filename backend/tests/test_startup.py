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
