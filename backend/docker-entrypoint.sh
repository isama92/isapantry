#!/bin/sh
# Brings the schema up to date before the web server starts.
#
# `set -e` matters: a failed migration stops the container, instead of serving requests
# against a schema that the code does not match.
set -e

# Only for the web server, so that `docker compose run backend alembic ...` does not migrate
# behind its own back.
if [ "$1" = "uvicorn" ]; then
    echo "entrypoint: running alembic upgrade head"
    alembic upgrade head
fi

exec "$@"
