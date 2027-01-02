from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings

# An error of the database goes to the log, and SQLAlchemy would add the values of its query, such
# as an email address. Postgres itself still names the value that breaks a unique constraint, so
# catch an IntegrityError where one can happen.
engine = create_async_engine(settings.database_url, pool_pre_ping=True, hide_parameters=True)
async_session_factory = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with async_session_factory() as session:
        yield session
