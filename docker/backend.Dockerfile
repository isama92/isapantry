# syntax=docker/dockerfile:1
# CI reads the versions of Python and uv from this file, so each stands here exactly once.
FROM python:3.15-slim AS base
# The venv lives outside /app so that the ./backend bind mount cannot hide it.
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /app

FROM base AS tools
COPY --from=ghcr.io/astral-sh/uv:0.14 /uv /uvx /bin/
ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=0 \
    UV_PROJECT_ENVIRONMENT=/opt/venv

FROM tools AS dev
# The container runs as root, so caches written to the bind mount would be owned by root on
# the host and `git worktree remove` could not delete them. Keep them all out of /app.
# PYTHONDONTWRITEBYTECODE above is there for the same reason.
ENV PYTEST_ADDOPTS="-o cache_dir=/tmp/pytest_cache" \
    COVERAGE_FILE=/tmp/coverage \
    RUFF_CACHE_DIR=/tmp/ruff_cache
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-install-project
# Outside /app for the same reason as the venv.
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]

FROM tools AS build
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-install-project --no-dev

FROM base AS prod
COPY --from=build /opt/venv /opt/venv
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# By name and not `COPY . .`, so that a new file is only published on purpose. Everybody may
# read them, whatever the umask of the checkout was, because the container can run as any user.
COPY --chmod=u=rwX,go=rX alembic.ini ./
COPY --chmod=u=rwX,go=rX alembic ./alembic
COPY --chmod=u=rwX,go=rX app ./app
# A number without an account. Nothing in the image belongs to it, and nothing is written.
USER 10001:10001
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
