from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # No default on purpose. Every checkout has its own database port, so a default would
    # point tools on the host at the database of another checkout. The +asyncpg scheme is
    # required.
    database_url: str


settings = Settings()
