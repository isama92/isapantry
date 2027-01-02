# Contributing

Thanks for looking. The [roadmap](README.md#roadmap) says what is planned. Only collaborators can open a pull
request at the moment, so start with an issue.

## Set it up

You need Git, Docker with the Compose plugin, [uv](https://docs.astral.sh/uv/), and the major version of
Node in `docker/frontend.Dockerfile`.

The ports end in `SLOT` from `.env`, which is 0. If this machine has another clone, choose another digit before
the first start. With slot 3 the page is on port 5183.
[CLAUDE.md](CLAUDE.md#ports-compose-names-and-volumes-one-slot-per-checkout) has the details.

```bash
git clone https://github.com/isama92/isapantry.git
cd isapantry
cp .env.example .env
mkdir -p frontend/node_modules   # otherwise Docker creates it, owned by root
docker compose up -d --build --wait
docker compose exec backend python -m app.cli seed
```

The last command adds fake users and two households with products, locations, batches and a little
history, and prints the password. Log in at
<http://localhost:5180> as `member@example.com`, or as `admin@example.com` to manage users. To start
without them, [create an admin](CLAUDE.md#commands) instead.

Then install what the tests of the frontend and the Git hook need on your own machine:

```bash
(cd frontend && npm ci)
uv tool install pre-commit
pre-commit install
```

The application reloads when you save a file. `docker compose down` stops it, and with `-v` it also
deletes the database. Add `--rmi local` to remove its images too.

## Make a change

```bash
git fetch origin
git switch --no-track -c <branch> origin/main
```

Choose a short name without slashes. Then read [guidelines.md](guidelines.md), and run the tests and
linters with the [commands in CLAUDE.md](CLAUDE.md#commands).

All branches in one checkout share its database. After a switch, run
`docker compose up -d --build --wait`. When the other branch had a migration that this one does not have, the
backend cannot start. Then run `docker compose down -v` first, which deletes the development database.

## What a pull request needs

- **One subject**, with its tests. Also correct each document that it makes wrong.
- **Both suites pass, with at least 95% coverage each.**
- **The Git hook passes.** It fixes what it can, so add those changes and commit again. Never skip it.
- **Green CI on the last commit, and a branch that is up to date with `main`.** CI runs the suites and
  linters. It also builds a database from the
  [migrations](guidelines.md#a-model-and-its-migration) and tests the production images.
- **A title that starts with a verb**, such as `Add a list of locations`, without a prefix or a full stop. Say
  why in the description. The two become the one commit on `main`. Write your own commits the same way.
- **No personal data, hostnames or secrets.** Everybody can read this repository.

The maintainer reviews and merges.

A security problem does not belong in an issue or a pull request. See [SECURITY.md](SECURITY.md).

By contributing you agree that your work is published under the [GPLv3](LICENSE).
