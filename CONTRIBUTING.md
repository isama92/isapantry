# Contributing

Thanks for looking. The [roadmap](README.md#roadmap) says what is planned. For anything else, open an
issue before you build it.

## Set it up

You need Git, Docker with the Compose plugin, [uv](https://docs.astral.sh/uv/), and the major version of
Node in `docker/frontend.Dockerfile`. Without write access, fork the repository on GitHub and clone your fork
instead.

```bash
git clone https://github.com/isama92/isapantry.git
cd isapantry
cp .env.example .env
mkdir -p frontend/node_modules   # otherwise Docker creates it, owned by root
docker compose up -d --build --wait
docker compose exec backend python -m app.cli seed
```

The last command adds fake users and two households, and prints the password. Log in at
<http://localhost:5180> as `member@example.com`, or as `admin@example.com` to manage users. To start
without them, [create an admin](CLAUDE.md#commands) instead.

Then install what the tests of the frontend and the Git hook need on your own machine:

```bash
(cd frontend && npm ci)
uv tool install pre-commit
pre-commit install
```

The application reloads when you save a file. `docker compose down` stops it, and with `-v` it also
deletes the database.

The ports end in `SLOT` from `.env`, which is 0. For a second clone on the same machine, choose another digit
before its first start. With slot 3 the page is on port 5183.
[CLAUDE.md](CLAUDE.md#ports-compose-names-and-volumes-one-slot-per-checkout) has the details.

## Make a change

```bash
git fetch origin
git switch --no-track -c <branch> origin/main
```

In a fork, first bring its `main` up to date with "Sync fork" on GitHub. Choose a short name without slashes.
Then read [guidelines.md](guidelines.md), and run the tests and
linters with the [commands in CLAUDE.md](CLAUDE.md#commands).

All branches in one checkout share its database. After a switch, run
`docker compose up -d --build --wait`. When
the other branch had a migration that this one does not have, the backend cannot start. Then run
`docker compose down -v` first, which deletes the development database.

## What a pull request needs

- **One subject**, with its tests. Also correct each document that it makes wrong.
- **Both suites pass, with at least 95% coverage each.**
- **The Git hook passes.** It fixes what it can, so add those changes and commit again. Never skip it.
- **Green CI on the last commit, and a branch that is up to date with `main`.** CI runs the same checks. It
  also builds a database from the [migrations](guidelines.md#a-model-and-its-migration) and tests the
  production images.
- **A commit message that starts with a verb**, such as `Add a list of locations`. It has no prefix and no
  full stop. Say why in the body when the change does not show it.
- **No personal data, hostnames or secrets.** Everybody can read this repository.

The maintainer reviews and merges. All commits of a pull request become one.

A security problem does not belong in an issue or a pull request. See [SECURITY.md](SECURITY.md).

By contributing you agree that your work is published under the [GPLv3](LICENSE).
