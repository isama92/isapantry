import asyncio
from collections.abc import AsyncIterator

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.api.v1 import health
from app.db.session import get_session
from app.main import app


async def test_health_reaches_the_database(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/health")

    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "database": "ok"}


async def test_health_reports_an_unreachable_database(client: AsyncClient) -> None:
    async def unreachable_session() -> AsyncIterator[AsyncSession]:
        # Nothing listens on port 1, so this is a real refused connection.
        engine = create_async_engine("postgresql+asyncpg://nobody@127.0.0.1:1/nothing")
        async with AsyncSession(engine) as session:
            yield session
        await engine.dispose()

    app.dependency_overrides[get_session] = unreachable_session

    resp = await client.get("/api/v1/health")

    assert resp.status_code == 503
    assert resp.json() == {"status": "error", "database": "unreachable"}


async def test_health_gives_up_on_a_database_that_never_answers(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def stay_silent(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        await reader.read()
        writer.close()

    server = await asyncio.start_server(stay_silent, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]

    async def silent_session() -> AsyncIterator[AsyncSession]:
        engine = create_async_engine(f"postgresql+asyncpg://nobody@127.0.0.1:{port}/nothing")
        async with AsyncSession(engine) as session:
            yield session
        await engine.dispose()

    app.dependency_overrides[get_session] = silent_session
    monkeypatch.setattr(health, "TIMEOUT_SECONDS", 0.1)

    async with server, asyncio.timeout(5):
        resp = await client.get("/api/v1/health")

    assert resp.status_code == 503
    assert resp.json() == {"status": "error", "database": "unreachable"}


def test_the_spec_documents_the_refusal() -> None:
    responses = app.openapi()["paths"]["/api/v1/health"]["get"]["responses"]

    for code in ("200", "503"):
        schema = responses[code]["content"]["application/json"]["schema"]
        assert schema["$ref"].endswith("/HealthRead")


def test_proof_broken() -> None:
    assert 1 == 2
