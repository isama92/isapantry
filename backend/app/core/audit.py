"""One log line for everything that matters to the security of an account.

    audit event=login_failed user=12 actor=- ip="192.0.2.7" detail="wrong password"

`user` is the account that it is about and `actor` is who did it. The lines go to stdout with
the rest of the application log, and nothing is stored in the database.

Never pass a password, a token, anything from a single sign-on provider, or the email address of a
failed login. People sometimes type their password in the email field.
"""

import json
import logging
import sys
from enum import StrEnum

from app.core.oidc import CALLBACK_PATH

logger = logging.getLogger("app.audit")


class AuditEvent(StrEnum):
    login = "login"
    login_failed = "login_failed"
    login_throttled = "login_throttled"
    sso_linked = "sso_linked"
    logout = "logout"
    password_changed = "password_changed"
    password_change_failed = "password_change_failed"
    user_created = "user_created"
    user_changed = "user_changed"
    user_disabled = "user_disabled"
    user_enabled = "user_enabled"
    household_created = "household_created"
    household_deleted = "household_deleted"
    household_transferred = "household_transferred"
    household_joined = "household_joined"
    household_left = "household_left"
    household_member_removed = "household_member_removed"


def hide_sso_secrets(record: logging.LogRecord) -> bool:
    """A filter for the access log, which shows addresses with their query. After a single sign-on
    that query has the code and the state."""
    if isinstance(record.args, tuple):
        record.args = tuple(
            arg.partition("?")[0] if isinstance(arg, str) and CALLBACK_PATH in arg else arg
            for arg in record.args
        )
    return True


def configure_logging() -> None:
    """Uvicorn only configures its own loggers, so without this every INFO line is dropped."""
    logging.getLogger("uvicorn.access").addFilter(hide_sso_secrets)
    app_logger = logging.getLogger("app")
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    app_logger.handlers = [handler]
    app_logger.setLevel(logging.INFO)


def _quoted(text: str | None) -> str:
    # JSON escapes quotes and line breaks, so a value cannot end its line and forge another.
    return "-" if text is None else json.dumps(text)


def log_event(
    event: AuditEvent,
    *,
    user_id: int | None,
    actor_id: int | None,
    ip: str | None,
    detail: str | None = None,
) -> None:
    logger.info(
        "audit event=%s user=%s actor=%s ip=%s detail=%s",
        event,
        user_id or "-",
        actor_id or "-",
        _quoted(ip),
        _quoted(detail),
    )
