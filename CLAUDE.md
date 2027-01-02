# isapantry

Self-hosted pantry and grocery tracker for households: what is in the house, how much, and when
it expires. Phone-first, with optional links to Albert Heijn (AH).

**Only accounts and households exist**: login, also through single sign-on, a profile, user
administration, and households with members and invitations. There is no pantry yet. This file
describes what is already true, so do not assume that a command or path from isachore works here.

## Read this first

- **[README.md](README.md)**: what the application does, the open questions, and the roadmap,
  which is the backlog.
- **isachore**: the sibling application with the same stack and conventions, normally checked out
  next to this repository. Until this repository has its own guidelines, follow isachore's
  `guidelines.md` and `docs/architecture/`. Read it, never edit it from here.

This file is the map, not the manual. It carries only the workflow, where things are, and the
traps that bite before you would think to look anything up.

## Workflow

- **Never commit to `main`.** Everything goes through a pull request, the initial setup included.
- **One feature, one branch, one PR**, in the main checkout. Always start from an updated `main`,
  and go back to it after the merge. Take one roadmap item at a time, and check that everything it
  depends on is merged.
- **Use a [worktree](#worktrees) only to work on several features at the same time.**
- **The maintainer reviews and merges. Agents never merge**, and never enable auto-merge.
- When a requirement is ambiguous, or a decision shapes UX or architecture, ask before building.
- **Every feature ships with its tests in the same PR**, covering the negative paths too. Both
  suites must be green before you commit.
- **Test coverage stays at 95% or higher**, for the backend and the frontend separately. CI fails
  below it. Write tests with real assertions, and do not exclude a file to reach the number.
- **The pre-commit hook must pass.** Never skip it with `--no-verify`. CI runs the same linters and
  formatters, and a PR is not ready until CI is green on its last commit.
- **Before opening the PR, run a read-only review subagent** over the changes. It has none of your
  context, so tell it what the feature does, its "done when" line, and which guidelines apply. It
  reports and never edits. Fix the real issues, skip the false positives, and say which were
  which. Run the suites again if a fix touched code.
- Tick off the roadmap item in the same PR that finishes it.
- Commit messages: imperative mood, sentence case, no type prefix, no trailing full stop.
- Prose: UK English, plain and concise, no em dashes or en dashes.

The normal way, in the main checkout:

```bash
# start
git fetch origin
git switch --no-track -c <branch> origin/main

# finish, only after the PR is merged
git switch main
git pull --ff-only
git branch -D <branch>
```

Branch names are short and have no slashes. Check that the PR is really merged before deleting the
branch. `-D` is needed because git does not recognise a squash merge, which also means git will not
warn you.

**All branches in one checkout share its development database.** After a switch, run
`docker compose up -d --build`. When the branch that you left had a migration that the new one does
not have, the backend cannot start. Then delete the development database first, with
`docker compose down -v`.

## Worktrees

Only for several features at the same time. One feature stays in the main checkout, and each of the
others gets a worktree. Worktrees live next to the main checkout, never inside it, in a folder named
after the branch. Run these from the main checkout:

```bash
# create
git fetch origin
git worktree add --no-track -b <branch> ../isapantry-worktrees/<branch> origin/main

# remove, only after the PR is merged
(cd ../isapantry-worktrees/<branch> && docker compose down -v)
git worktree remove ../isapantry-worktrees/<branch>
git branch -D <branch>
```

- Check that the PR is really merged before removing anything, for the same reason as above.
- Take the stack down first. Otherwise its containers and volumes stay behind with no checkout.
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
| Mail catcher, arrives with the first item that sends email | `830${SLOT}` | 8300 | 8303 |

- Before taking a slot for a worktree, look at the `.env` of every checkout in `git worktree list`.
  A stopped stack still owns its slot.
- `COMPOSE_PROJECT_NAME` is set in `.env`, and Compose prefixes volumes and networks with it. So
  `compose.yml` must never set `container_name`, or a fixed `name` on a volume or network.
- Only host ports change. Inside the Compose network every service keeps its standard port.
- None of these are isachore's ports, so both applications can run together. Never stop or change
  another stack to free a port.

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
the first is merged. So a PR with a migration must be up to date with `main` when it is merged.
The last step of part 1 makes GitHub require this for every PR ("Require branches to be up to date
before merging"). Until the maintainer has turned it on, check it yourself.

Generated files, such as an API spec or a lockfile, follow the same idea. Take the version from
`main` and generate the file again. Never resolve it by hand.

## Commands

Run these from the root of the checkout. The backend commands need its stack to be running.

```bash
# start the stack (first time: copy .env.example to .env, and in a worktree choose a free SLOT)
mkdir -p frontend/node_modules
docker compose up -d --build --wait

# backend
docker compose exec backend pytest
docker compose exec backend pytest --cov     # with coverage, fails below 95%
docker compose exec backend ruff check .
docker compose exec backend ruff format .

# frontend, on the host with the Node version from docker/frontend.Dockerfile
cd frontend
npm ci
npm run test
npm run test:coverage   # with coverage, fails below 95%
npm run lint
npm run format
npm run build        # also type checks, tests included

# the production images, run like a server does (how to build them: docs/architecture/deployment.md)
docker/smoke-test.sh <tag>

# what the pre-commit hook runs, on every file (needs `npm ci` in frontend/)
pre-commit run --all-files

# accounts
docker compose exec backend python -m app.cli init --email admin@example.com \
  --first-name Test --last-name Admin                        # the first admin, asks for a password
docker compose exec backend python -m app.cli seed           # fake users and households, development only
docker compose exec backend python -m app.cli clear-login-throttle
docker compose exec backend python -m app.cli unlink-sso --email member@example.com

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

| Looking for | Go to |
|---|---|
| What to build next, and what it depends on | [README.md](README.md#roadmap) |
| What is still unverified about AH | [README.md](README.md#open-questions) |
| Code conventions, until this repository has its own | isachore, `guidelines.md` |
| Sessions, login limit, CSRF, last admin, audit lines | [docs/architecture/auth.md](docs/architecture/auth.md) |
| Single sign-on: linking, refusals, the state, trying it out | [docs/architecture/auth.md](docs/architecture/auth.md#single-sign-on) |
| Setting up a single sign-on provider | [README.md](README.md#single-sign-on) |
| Who sees a household, its owner, invitations, timezone | [docs/architecture/households.md](docs/architecture/households.md) |
| API calls, translations, changed components, test helpers | [docs/architecture/frontend.md](docs/architecture/frontend.md) |
| Tabs, themes and contrast, installing | [docs/architecture/frontend.md](docs/architecture/frontend.md#the-shell) |
| Images, publishing, the web server, the address of the client | [docs/architecture/deployment.md](docs/architecture/deployment.md) |
| Running it on a server | [README.md](README.md#production), `deploy/` |
| Dates in a timezone | isachore, `docs/architecture/` |
| Setup for a fresh clone | [README.md](README.md#development-setup) |
| API routes, settings, database session | `backend/app/`: `api/v1/`, `core/config.py`, `db/session.py` |
| Who may call a route | `backend/app/api/deps.py`: `CurrentUser`, `AdminUser`, `MyHousehold`, `OwnedHousehold` |
| Migrations, and what runs them on boot | `backend/alembic/versions/`, `backend/docker-entrypoint.sh` |
| Pages and shadcn components | `frontend/src/`, `frontend/src/components/ui/` |
| What CI checks | `.github/workflows/ci.yml`, with the backend setup in `.github/actions/backend/` |
| Dockerfiles | `docker/`, with build contexts `backend/` and `frontend/` |
| Code guidelines | Not here yet, they arrive with 1.6 |

## Traps that already apply

**Development stack**

- **Export every new model from `app/models/__init__.py`.** Otherwise Alembic does not see it and
  writes an empty migration.
- **`DATABASE_URL` has no default**, and neither has the proxy target in `vite.config.ts`. A default
  port on the host could belong to another checkout. Run the app in its stack.
- **`REDIS_URL` has no default either.** A wrong one is easy to miss, because the login then works
  without a limit. The tests use a fake Redis.
- **The tests use their own database**, the development one with `_test` added, and create it again
  on every run. So do not run the suite twice at the same time in one stack.
- **Stay on Postgres 18.** Production uses a shared server on that major, so do not use features
  from 19.
- **Backend containers run as root.** Their caches are kept out of the bind mount, because files
  owned by root stop `git worktree remove`.

**Single sign-on**

- **The return path never goes to the server**, because it can contain the token of an invitation.
  Do not add a `return_to`.
- **Never log what the provider sends.** An `OidcError` has only our own words in it.

**Households**

- **Everything in the pantry belongs to a household.** Scope a list with `visible_household_ids`, and
  take `MyHousehold` in a route about one household. Never read a `household_id` from a body or a
  query without one of them, and answer a non-member with the same 404 as for an unknown id.
- **Change the status of a user only together with `settle_ownership`.** Otherwise a household can
  end up with members and without an owner.

**Look and feel**

- **Use `primary-strong` for an accent as text, icon or line**, never `primary`, which is only for
  areas with `primary-foreground` on top. Several accents are too light in Latte otherwise.
- **Never signal with colour alone.** The accent can be red or peach, so a warning also needs an icon
  or words.
- **No service worker.** Installing does not need one, and it could keep household data on the device.

**CI and the pre-commit hook**

- **Do not rename a CI job, and do not add `paths-ignore` or a job-level `if`.** The job names become
  required checks in 1.7. A required check that never reports blocks the PR, and a skipped job counts
  as passed. Only `Publish` has an `if`, and it must never be a required check.
- **CI reads its versions from the repository**: uv and Node from `docker/*.Dockerfile`, Python from
  `backend/.python-version` and Postgres from `compose.yml`. Never write one in the workflow, and
  keep one `FROM python:` or `FROM node:` line per Dockerfile.
- **Some versions are written down twice, and CI fails when they differ**: Python in the Dockerfile
  and `backend/.python-version`, ruff in `backend/uv.lock` and `.pre-commit-config.yaml`, the Node
  major in the Dockerfile and `@types/node`, and Postgres and Redis in the two Compose files.
  Dependabot leaves ruff alone for this reason.
- **Coverage counts files that no test imports.** The settings and the few exclusions, each with its
  reason, are in `backend/pyproject.toml` and `frontend/vite.config.ts`.

**Production**

- **Never use `add_header` in a `location` of `frontend/nginx.conf`.** It drops every security header
  there.
- **No page may have a dot in its address.** The web server takes it for a file and answers 404.
- **Believe `X-Forwarded-For` only from `TRUSTED_PROXY`, and only its last address.** Anything wider
  lets people get around the login limit.
- **A new setting also goes into `deploy/.env.example`**, and a change to `deploy/compose.yml` must
  still start with the `.env` that a server already has.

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
