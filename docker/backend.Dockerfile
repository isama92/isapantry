# syntax=docker/dockerfile:1
FROM python:3.15-slim AS dev
COPY --from=ghcr.io/astral-sh/uv:0.14 /uv /uvx /bin/
# The venv lives outside /app so that the ./backend bind mount cannot hide it.
ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=0 \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:$PATH"
# The container runs as root, so caches written to the bind mount would be owned by root on
# the host and `git worktree remove` could not delete them. Keep them all out of /app.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTEST_ADDOPTS="-o cache_dir=/tmp/pytest_cache" \
    COVERAGE_FILE=/tmp/coverage \
    RUFF_CACHE_DIR=/tmp/ruff_cache
WORKDIR /app
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-install-project
# Outside /app for the same reason as the venv.
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
