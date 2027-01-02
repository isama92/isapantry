from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api.v1.router import api_router
from app.core.audit import configure_logging
from app.core.csrf import CsrfProtectMiddleware
from app.core.no_store import NoStoreMiddleware
from app.core.startup import enforce_startup_config
from app.db.redis import redis_client

configure_logging()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    enforce_startup_config()
    yield
    await redis_client.aclose()


app = FastAPI(
    title="isapantry API",
    version="0.1.0",
    description=(
        "Every POST, PUT, PATCH and DELETE needs an `X-CSRF-Token` header with any value, and is "
        "refused with a 403 without it. Logging in sets the session cookie."
    ),
    lifespan=lifespan,
)


@app.exception_handler(RequestValidationError)
async def hide_rejected_values(_: Request, exc: RequestValidationError) -> JSONResponse:
    """FastAPI's own 422 repeats the rejected value, so a password that is too short would come
    back in the response."""
    issues = [{key: value for key, value in e.items() if key != "input"} for e in exc.errors()]
    return JSONResponse({"detail": jsonable_encoder(issues)}, status_code=422)


app.add_middleware(CsrfProtectMiddleware)
# Added last, so that it is the outermost and covers the refusals of the one above.
app.add_middleware(NoStoreMiddleware)
app.include_router(api_router, prefix="/api/v1")
