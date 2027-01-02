# isapantry

Self-hosted pantry and grocery tracker for households: what is in the house, how much, and when
it expires. Phone-first, with optional links to Albert Heijn (AH).

**Only accounts, households, products, locations, batches, their history and a shopping list exist**: login, also through single sign-on, a profile, user
administration, households with members and invitations, and products, locations and
what is in the house per household, which people can find, use, throw away, correct and undo, with a list of what
expires soon and one of what to buy. This file describes what is already true.

## Read this first

- **[CONTRIBUTING.md](CONTRIBUTING.md)**: setup, branches, and what a pull request needs.
- **[guidelines.md](guidelines.md)**: how code is written here. Read it before your first change.
- **[README.md](README.md)**: what the application does, how to run it, the open questions, and the
  roadmap, which is the backlog.

This file is the map, not the manual. It carries only the workflow, the commands, where things are, and the
traps that bite before you would think to look anything up.

## Workflow

[CONTRIBUTING.md](CONTRIBUTING.md) applies to everybody. On top of that:

- **Never commit to `main`**, and never skip the hook with `--no-verify`.
- **One feature, one branch, one PR**, in the main checkout. Take one roadmap item at a time, and check
  that everything it depends on is merged. Tick it off in the same PR.
- **Use a [worktree](#worktrees) only to work on several features at the same time.**
- **The maintainer reviews and merges. Agents never merge**, and never enable auto-merge.
- When a requirement is ambiguous, or a decision shapes UX or architecture, ask before building.
- **Before opening the PR, run a read-only review subagent** over the changes. It has none of your
  context, so tell it what the feature does, its "done when" line, and which guidelines apply. It
  reports and never edits. Fix the real issues, skip the false positives, and say which were
  which. Run the suites again if a fix touched code.

After the merge:

```bash
git switch main
git pull --ff-only
git branch -D <branch>
```

Check that the PR is really merged first. `-D` is needed because git does not recognise a squash merge,
which also means git will not warn you.

## Worktrees

Only for several features at the same time. One feature stays in the main checkout, and each of the
others gets a worktree. Worktrees live next to the main checkout, never inside it, in a folder named
after the branch. Run these from the main checkout:

```bash
# create
git fetch origin
git worktree add --no-track -b <branch> ../isapantry-worktrees/<branch> origin/main

# remove, only after the PR is merged
(cd ../isapantry-worktrees/<branch> && docker compose down -v --rmi local)
git worktree remove ../isapantry-worktrees/<branch>
git branch -D <branch>
```

- Check that the PR is really merged before removing anything, for the same reason as above.
- Every worktree needs its own `.env` and its own `npm ci` in `frontend/`, because the hook runs ESLint and
  Prettier from there. The hook itself is installed once per clone.
- Take the stack down first. Otherwise its containers, volumes and images stay behind with no
  checkout.
- If `git worktree remove` refuses, find out why. Never add `--force` to get past uncommitted work.

### Ports, Compose names and volumes: one slot per checkout

Every checkout has a `.env`, copied from `.env.example`, with its own `SLOT`, a single digit.
The main checkout is slot 0 and worktrees use 1 to 9. Without worktrees there is only slot 0, and
`.env.example` has it already. Everything else follows from it:

| What | Value | Slot 0 | Slot 3 |
|---|---|---|---|
| Compose project | `isapantry-${SLOT}` | `isapantry-0` | `isapantry-3` |
| Frontend | `518${SLOT}` | 5180 | 5183 |
| Backend | `820${SLOT}` | 8200 | 8203 |
| Postgres | `550${SLOT}` | 5500 | 5503 |

- Before taking a slot, look at the `.env` of every checkout in `git worktree list`, and of any other clone.
  A stopped stack still owns its slot.
- `COMPOSE_PROJECT_NAME` is set in `.env`, and Compose prefixes volumes and networks with it. So
  `compose.yml` must never set `container_name`, or a fixed `name` on a volume or network.
- Only host ports change. Inside the Compose network every service keeps its standard port.
- Never stop or change another stack to free a port.

### Migrations: the second branch moves

Two branches that each add an Alembic migration both point at the same parent, which gives two
heads once both are merged. The rule:

1. A branch adds at most one migration.
2. The first PR to merge wins. Any other open branch with a migration then merges `origin/main`
   into itself and changes the `down_revision` of its own migration to the new head.
3. It recreates its development database, checks that there is exactly one head, and runs the
   suites again.
4. Never use `alembic merge`, and never edit a migration that is already on `main`.

A green check is not enough here. Both PRs pass on their own, and the second head only appears once
the first is merged. That is why GitHub only merges a branch that is up to date with `main`.

A lockfile follows the same idea. Take the version from `main` and generate the file again. Never
resolve it by hand.

## Commands

Run these from the root of the checkout. The backend commands need its stack to be running. Do not run
the backend tests twice at the same time in one stack, because both would recreate the same database.

```bash
# start the stack (first time: copy .env.example to .env, and in a worktree choose a free SLOT)
mkdir -p frontend/node_modules
docker compose up -d --build --wait

# backend
docker compose exec backend pytest
docker compose exec backend pytest --cov     # with coverage, fails below 95%
docker compose exec backend ruff check .
docker compose exec backend ruff format .    # writes, with --check it only checks

# frontend, on the host with the Node version from docker/frontend.Dockerfile
(cd frontend && npm ci)
(cd frontend && npm run test)
(cd frontend && npm run test:coverage)   # with coverage, fails below 95%
(cd frontend && npm run lint)
(cd frontend && npm run format)          # writes, `format:check` only checks
(cd frontend && npm run build)           # also type checks, tests included

# the production images, run like a server does (how to build them: docs/architecture/deployment.md)
docker/smoke-test.sh <tag>

# what the pre-commit hook runs, on every file that git knows, so `git add` a new one first
pre-commit run --all-files

# accounts
docker compose exec backend python -m app.cli init --email admin@example.com \
  --first-name Test --last-name Admin                        # the first admin, asks for a password
docker compose exec backend python -m app.cli seed           # fake users, households, what is in them and what to buy, development only
docker compose exec backend python -m app.cli clear-login-throttle
docker compose exec backend python -m app.cli unlink-sso --email member@example.com

# the API by hand, with the port of your own slot. All routes are on http://localhost:8200/docs
curl -c /tmp/jar -H 'X-CSRF-Token: 1' --json '{"email": "member@example.com", "password": "password"}' \
  http://localhost:8200/api/v1/auth/login
curl -b /tmp/jar http://localhost:8200/api/v1/households

# new migration, as your own user so that root does not own the file
docker compose exec -u "$(id -u):$(id -g)" backend alembic revision --autogenerate -m "Describe it"
docker compose exec backend alembic upgrade head
```

After a dependency change, the containers need it too:

```bash
docker compose up -d --build                               # backend/uv.lock
docker compose exec frontend npm ci && docker compose restart frontend   # package-lock.json
```

## Where things are

**Read the document before you change the subject.** Each has rules that a reasonable change breaks without
an error.

| Subject | Go to |
|---|---|
| What to build next, and what it depends on | [README.md](README.md#roadmap) |
| What is still unverified about AH | [README.md](README.md#open-questions) |
| A route, schema, model, migration or setting | [guidelines.md](guidelines.md#backend) |
| Locks, and two requests at the same moment | [guidelines.md](guidelines.md#two-people-at-the-same-moment) |
| A page, form, text or colour | [guidelines.md](guidelines.md#frontend) |
| Tests and their helpers | [guidelines.md](guidelines.md#tests) |
| Sessions, login limit, CSRF, last admin, audit lines | [docs/architecture/auth.md](docs/architecture/auth.md) |
| Single sign-on: linking, refusals, the state, trying it out | [docs/architecture/auth.md](docs/architecture/auth.md#single-sign-on) |
| Who sees a household, its owner, invitations | [docs/architecture/households.md](docs/architecture/households.md) |
| Which household a page shows | [guidelines.md](guidelines.md#which-household-a-page-is-about) |
| Products: names, search, amounts, archiving | [docs/architecture/products.md](docs/architecture/products.md) |
| The first page: totals, the first date, the filter, what is hidden | [docs/architecture/pantry.md](docs/architecture/pantry.md) |
| What expires soon: which days count, the line, the undo, what 3.4 can use | [docs/architecture/expiring.md](docs/architecture/expiring.md) |
| Batches, opening a pack | [docs/architecture/batches.md](docs/architecture/batches.md) |
| Changing stock: the order of use, its history, undo, locks | [docs/architecture/stock.md](docs/architecture/stock.md) |
| The shopping list: what is on it, ticks, two phones | [docs/architecture/shopping.md](docs/architecture/shopping.md) |
| Locations: the first three, the order, removing | [docs/architecture/locations.md](docs/architecture/locations.md) |
| Expiry dates, and what "today" is | [docs/architecture/households.md](docs/architecture/households.md#timezone) |
| Tabs, themes, the language, installing | [docs/architecture/frontend.md](docs/architecture/frontend.md) |
| Images, publishing, the web server, the address of the client | [docs/architecture/deployment.md](docs/architecture/deployment.md) |
| Running it on a server, setting up single sign-on | [README.md](README.md#production), `deploy/` |
| What runs the migrations | `backend/docker-entrypoint.sh` |
| What CI checks | `.github/workflows/ci.yml`, with the backend setup in `.github/actions/backend/` |
| Dockerfiles | `docker/`, with build contexts `backend/` and `frontend/` |

Much of part 1 came from the sibling application
[isachore](https://github.com/isama92/isachore), and item 3.4 can take over its scheduler. Its rules do not
apply here. Never edit it from here.

## Traps that already apply

**Everywhere**

- **Everything in the pantry belongs to a household.** Take `MyHousehold` or `visible_household_ids` in
  every route, see [guidelines.md](guidelines.md#a-route-about-a-household).
- **Backend containers run as root.** Their caches are kept out of the bind mount, because files
  owned by root stop `git worktree remove`. So run a command that writes files as your own user.

**CI and the pre-commit hook**

- **Do not rename a CI job, and do not add `paths-ignore` or a job-level `if`.** Branch protection finds
  the required checks by these names. One that never reports blocks the PR, and a skipped job counts
  as passed. Only `Publish` has an `if`, and it must never be a required check.
- **CI reads its versions from the repository**: uv and Node from `docker/*.Dockerfile`, Python from
  `backend/.python-version` and Postgres from `compose.yml`. Never write one in the workflow, and
  keep one `FROM python:` or `FROM node:` line per Dockerfile.
- **Some versions are written down twice, and CI fails when they differ**: Python in the Dockerfile
  and `backend/.python-version`, ruff in `backend/uv.lock` and `.pre-commit-config.yaml`, the Node
  major in the Dockerfile and `@types/node`, and Postgres and Redis in the two Compose files.
  Dependabot leaves ruff alone for this reason.
- **The settings of the coverage** and the few exclusions, each with its reason, are in
  `backend/pyproject.toml` and `frontend/vite.config.ts`.

**This repository is public**

- No personal names, home domains, hostnames, account details, tokens or order data, in code,
  fixtures, commits or PRs. An order email or receipt contains several of these, so write fixtures
  by hand and do not trim real ones.

**Albert Heijn**

- **The server never contacts AH.** No API, no browser automation, no login, token or session. This
  is a decision, not a gap. People open links in their own browser and bring orders in themselves.
  Do not add a request to check a link or look up a name, and tests make none either.
- **The app never places an order**, and it does not fill the cart. It offers a link per product.
- **Do not add a link for the whole cart.** The known form failed in two tests, even when AH said the
  product was added. The README has the details.
- **Opening a link ticks nothing off.** The app cannot see what happened at AH, so a person does it.
- **The open questions in the README are not facts.** Do not build on a guess about them.
- Store the AH product ID, not only a URL.

**Imported emails and receipts**

- **They are personal data**, with a name and an address. Read the product lines, then discard the
  rest. Never store or log the original, and keep it out of error messages and error reports.
- **They are untrusted input.** Never render their HTML or load their remote images.

**Besparro**

- **Never scrape it.** Its terms forbid it. Only a partner API key is allowed.

**Running several stacks**

- **Cookies ignore ports.** Two stacks on `localhost` share their cookies, so logging in to one
  logs you out of the other. Use a separate browser profile or private window for each.
- **A phone camera needs HTTPS.** Browsers only allow it on a secure origin or on `localhost`, so
  scanning cannot be tested from a phone over plain HTTP.
