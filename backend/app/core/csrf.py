"""Refuses every unsafe request without an X-CSRF-Token header.

The browser sends the session cookie along with requests that another site starts. SameSite=Lax
already stops most of those, and this is a second layer. Another site cannot set a header of its
own without asking first through CORS, and this application never allows that. So the value does
not matter, only that the header is there. Do not add CORSMiddleware.

Requests without a session are not exempt. Otherwise another site could log a visitor in to the
attacker's account.
"""

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS", "TRACE"})


class CsrfProtectMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and scope["method"] not in SAFE_METHODS
            and not Headers(scope=scope).get("X-CSRF-Token")
        ):
            response = JSONResponse({"detail": "Missing X-CSRF-Token header"}, status_code=403)
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)
