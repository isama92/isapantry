"""Refuses to start a production server whose settings are unsafe.

This runs from the lifespan in app/main.py and is not a validator on Settings. Settings are
built on import by every process, so a validator would also stop pytest, Alembic and
`python -m app.cli`.
"""

import logging

from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

from app.core.config import is_dev_environment, settings

logger = logging.getLogger("app.startup")

# The placeholder from .env.example and the usual defaults. An exact list and not a rule about
# length, so that it never refuses a strong password.
KNOWN_DB_PASSWORDS = frozenset(
    {"isapantry_dev_password", "isapantry", "postgres", "password", "changeme"}
)


def _database_password_problem() -> str | None:
    try:
        url = make_url(settings.database_url)
    except ArgumentError, ValueError:
        # The exception can contain the URL, and with it the password, so it is not repeated.
        return "DATABASE_URL could not be parsed"
    # A password can also be a query parameter, and a repeated one arrives as a tuple.
    from_query = url.query.get("password")
    if isinstance(from_query, tuple):
        from_query = from_query[0]
    password = url.password or from_query
    if not password:
        return "DATABASE_URL has no password"
    if password.lower() in KNOWN_DB_PASSWORDS:
        return "DATABASE_URL uses a publicly known password"
    return None


def _single_sign_on_problems() -> list[str]:
    provider = {
        "OIDC_ISSUER": settings.oidc_issuer,
        "OIDC_CLIENT_ID": settings.oidc_client_id,
        "OIDC_CLIENT_SECRET": settings.oidc_client_secret,
    }
    if not any(provider.values()):
        return []
    needed = provider | {"APP_BASE_URL": settings.app_base_url}
    problems = []
    if missing := [name for name, value in needed.items() if not value]:
        # Otherwise the button would just not be there, without a reason.
        problems.append(f"single sign-on is partly configured, without {', '.join(missing)}")
    problems += [
        f"{name} is not https, so the secrets of single sign-on would travel over plain HTTP"
        for name in ("OIDC_ISSUER", "APP_BASE_URL")
        if (value := needed[name]) and not value.lower().startswith("https://")
    ]
    return problems


def startup_problems() -> list[str]:
    """What must be fixed before this server may start. Always empty in development."""
    if is_dev_environment():
        return []
    problems = []
    if not settings.cookies_secure:
        problems.append("COOKIES_SECURE is false, so session cookies would travel over plain HTTP")
    if problem := _database_password_problem():
        problems.append(problem)
    return problems + _single_sign_on_problems()


def enforce_startup_config() -> None:
    problems = startup_problems()
    if not problems:
        return
    for problem in problems:
        logger.error("refusing to start: %s", problem)
    raise RuntimeError(
        f"refusing to start in environment {settings.environment!r}: {'; '.join(problems)}"
    )
