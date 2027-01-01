import hashlib
import secrets
from datetime import timedelta

from fastapi import Response
from pwdlib import PasswordHash

from app.core.config import settings

COOKIE_NAME = "isapantry_token"
# A login with "keep me signed in". The cookie gets the same lifetime.
REMEMBERED_SESSION_TTL = timedelta(days=30)
# A login without it. The browser drops the cookie when it closes, and this ends the session on
# the server, where nobody can see that the browser closed.
SESSION_TTL = timedelta(days=1)

_password_hash = PasswordHash.recommended()

# Checked when nobody has the email address, so that the answer takes as long as for an address
# that does exist.
DUMMY_PASSWORD_HASH = _password_hash.hash("no account has this password")


def hash_password(password: str) -> str:
    return _password_hash.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    return _password_hash.verify(password, password_hash)


def generate_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    # A fast hash is enough, because the token is random and cannot be guessed like a password.
    return hashlib.sha256(token.encode()).hexdigest()


def set_session_cookie(response: Response, token: str, *, remember: bool) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=int(REMEMBERED_SESSION_TTL.total_seconds()) if remember else None,
        httponly=True,
        samesite="lax",
        secure=settings.cookies_secure,
    )


def clear_session_cookie(response: Response) -> None:
    # The same attributes as above, or a browser may keep the cookie.
    response.delete_cookie(
        COOKIE_NAME, httponly=True, samesite="lax", secure=settings.cookies_secure
    )
