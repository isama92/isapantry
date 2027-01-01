from collections.abc import AsyncIterator

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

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


def test_the_spec_documents_the_refusal() -> None:
    responses = app.openapi()["paths"]["/api/v1/health"]["get"]["responses"]

    for code in ("200", "503"):
        schema = responses[code]["content"]["application/json"]["schema"]
        assert schema["$ref"].endswith("/HealthRead")
