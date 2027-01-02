# isapantry

Self-hosted pantry and grocery tracker for a household. It answers three questions: what is in
the house, how much of it, and when it expires.

It is built for a phone first, because that is what you are holding in front of the fridge.
It can track everything you buy, but it never forces you to. Most groceries are expected to
come from an online order at Albert Heijn (ah.nl), with the rest added by hand, such as meat
from a farmers market.

**Status: accounts and households exist.** People can log in, also through single sign-on, create a
household and invite others to it, and an admin can manage the users. The pantry itself is not there
yet.

## Stack

isapantry uses the same stack and conventions as its sibling application isachore, and reuses
its authentication, single sign-on, households, scheduler and UI where they fit.

| Layer    | Tech                                                    |
| -------- | ------------------------------------------------------- |
| Backend  | FastAPI, async SQLAlchemy, Alembic, Python              |
| Frontend | React, TypeScript, Vite, Tailwind CSS, shadcn/ui        |
| Database | PostgreSQL, and Redis for the login limit               |
| Infra    | Docker for development and production, images on GHCR    |

## Development setup

You need Git and Docker with the Compose plugin.

```bash
git clone https://github.com/isama92/isapantry.git
cd isapantry
cp .env.example .env
mkdir -p frontend/node_modules   # otherwise Docker creates it, owned by root
docker compose up -d --build --wait
```

Database migrations run each time the backend container starts. There is no registration, so create
the first admin from the command line. It asks for a password:

```bash
docker compose exec backend python -m app.cli init \
  --email admin@example.com --first-name Test --last-name Admin
```

Then log in at <http://localhost:5180>. For a few fake users, one of them an admin, and two
households, run `docker compose exec backend python -m app.cli seed` instead. It prints their
password, and it refuses to run outside development.

To run a second checkout at the same time, give it another `SLOT` in its `.env` before you start it.
The slot is the last digit of every port, so slot 3 has its page on 5183.
[CLAUDE.md](CLAUDE.md#ports-compose-names-and-volumes-one-slot-per-checkout) has the full rule, and
the commands for tests and linting.

To commit changes, install the Git hook that lints and formats them. You need
[uv](https://docs.astral.sh/uv/) and the Node version from `docker/frontend.Dockerfile`:

```bash
uv tool install pre-commit
pre-commit install       # once per clone, and it covers all its worktrees
cd frontend && npm ci    # once per checkout, because the hook runs ESLint and Prettier from here
```

`docker compose down` stops the stack. Adding `-v` also deletes its database.

## Production

A server needs Docker 25 with Compose 2.24.4, or newer, two files from this repository, and a proxy in front
that does HTTPS. It builds nothing. The images are for amd64.

### First start

```bash
mkdir -m 700 isapantry && cd isapantry
files=https://raw.githubusercontent.com/isama92/isapantry/main/deploy
curl -fsSL -o compose.yml "$files/compose.yml"
curl -fsSL -o .env "$files/.env.example"
chmod 600 .env
```

Fill in `POSTGRES_PASSWORD` in `.env`, with the output of `openssl rand -hex 32`, and read the other
settings there. Then start it, and create the first admin. That asks for a password:

```bash
docker compose up -d --wait
docker compose exec backend python -m app.cli init \
  --email admin@example.com --first-name Test --last-name Admin
```

The password of the database is set on this first start. To change it later, also run
`docker compose exec db psql -U isapantry -c '\password'`.

### The proxy in front

It does HTTPS, sends people from HTTP to HTTPS, and adds the address of the client to
`X-Forwarded-For`. Most proxies do that last one by themselves. **The login limit needs it**, and only
believes the proxy that `TRUSTED_PROXY` names. There can be exactly one proxy. With a second one in
front of it, such as a CDN, everybody behind that shares one limit.

**A proxy on the same machine, not in a container**, works with the settings as they are. It sends
everything to `127.0.0.1:8080`. For Caddy this is all:

```text
pantry.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

**A proxy in a container, such as Traefik**, reaches the web server over a Docker network that they
share, and no port is published. Put this in `compose.override.yml`, next to `compose.yml`, with the
names from your own Traefik:

```yaml
services:
  frontend:
    ports: !reset []
    networks:
      default:
      proxy:
    labels:
      traefik.enable: "true"
      traefik.docker.network: proxy
      traefik.http.routers.isapantry.rule: Host(`pantry.example.com`)
      traefik.http.routers.isapantry.entrypoints: websecure
      traefik.http.routers.isapantry.tls.certresolver: letsencrypt
      traefik.http.services.isapantry.loadbalancer.server.port: "8080"

networks:
  proxy:
    external: true
```

The address of a container changes, so `TRUSTED_PROXY` in `.env` is the whole network:

```bash
docker network inspect proxy --format '{{(index .IPAM.Config 0).Subnet}}'
```

Every other container on that network is then trusted as well, and could get around the login limit.
So keep only what you trust on it.

**A proxy on another machine** needs two settings: `LISTEN` with the address of this machine in your
own network, and `TRUSTED_PROXY` with the address of the proxy.

### Updating, and going back

Make a [backup](#backup-and-restore) first. The new version changes the database when it starts.

```bash
docker compose pull
docker compose up -d --wait
```

Every merge to `main` makes a new version, called after the full hash of its commit, and `latest` is
the newest one that passed every check. This shows which one is running:

```bash
docker inspect "$(docker compose ps -q backend)" \
  --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
```

To go back, put the hash of the older version in `ISAPANTRY_VERSION` in `.env`, and run
`docker compose up -d --wait`. When the database has changed since that version, the backend refuses to
start, and its log says `Can't locate revision`. Then the older version needs the older data: restore
the backup from before the update. What people entered since then is lost.

A new version can also need a newer `compose.yml`. Download it again when an update does not start.

### Backup and restore

The database is the only thing to keep, together with `.env`.

```bash
docker compose exec -T db pg_dump -U isapantry -Fc isapantry > isapantry.dump
```

The file contains the names, email addresses and password hashes of everybody, so keep it private.

Restoring replaces everything that is there now. On a new server, do the first start up to `.env`,
and then this:

```bash
docker compose stop frontend backend
docker compose up -d --wait db
docker compose exec -T db dropdb -U isapantry --force isapantry
docker compose exec -T db createdb -U isapantry isapantry
docker compose exec -T db pg_restore -U isapantry -d isapantry --exit-on-error < isapantry.dump
docker compose up -d --wait
```

Accounts come back as they were too. So look again at who was disabled since the backup.

**`docker compose down -v` deletes the database.** Without `-v` it stays.

### A Postgres of your own

It has to be Postgres 18. Make a user and an empty database there:

```sql
CREATE ROLE isapantry LOGIN PASSWORD 'PASSWORD';
CREATE DATABASE isapantry OWNER isapantry;
```

In `.env`, remove `COMPOSE_PROFILES` and `POSTGRES_PASSWORD`, and fill in `DATABASE_URL`. Backups are then up to you.

When that Postgres is a container, make a network with `docker network create isapantry-db`, for
only these two. Add Postgres to it, and the backend in `compose.override.yml`:

```yaml
services:
  backend:
    networks:
      default:
      isapantry-db:

networks:
  isapantry-db:
    external: true
```

**Do not use a network that other applications are on as well.** The backend believes whoever reaches
it about the address of the client, so they could get around the login limit.

### Reading the log

```bash
docker compose logs -f backend    # logins, errors and migrations
docker compose logs -f frontend   # every request, with the address of the client
```

Lines with `audit event=` say who logged in, who failed to, and what an admin changed. When the
backend does not start, its log says what is wrong, with `refusing to start` when it is a setting.
When all logins seem to come from one address, `TRUSTED_PROXY` is not right. The frontend writes down
which address it trusts when it starts.

## On your phone

Open the application in the browser of the phone and choose "Add to Home screen" or "Install app" in
its menu, or in the share menu on an iPhone. It then opens like any other app. This needs HTTPS.
There is no offline mode, and nothing of your household is kept on the phone.

Under More, Profile, everybody chooses a theme and an accent colour. It starts as
Latte, which is light, with the accent flamingo. It can also be light or dark like the device.

## Single sign-on

Optional. People can log in through one OpenID Connect provider, such as Authentik, Authelia or
Keycloak. The password login always stays, and without a provider nothing of this is visible.

Register a confidential client with the provider, for the authorisation code flow:

| At the provider | Value |
| --------------- | ----- |
| Redirect address | `<APP_BASE_URL>/api/v1/auth/oidc/callback`, for example `https://pantry.example.com/api/v1/auth/oidc/callback` |
| Scopes | `openid` and `email` |
| Signing key | A key pair, such as RS256. A token signed with the client secret (HS256) is refused |

Then fill in these settings in `.env`, in production and in development alike, and run
`docker compose up -d`. A `restart` does not read them
again.

| Setting | Value |
| ------- | ----- |
| `APP_BASE_URL` | Where people open the application, such as `https://pantry.example.com` |
| `OIDC_ISSUER` | The address before `/.well-known/openid-configuration`. For Authentik it looks like `https://auth.example.com/application/o/isapantry/` |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | From the provider |
| `OIDC_PROVIDER_NAME` | The name on the button, "SSO" when left out |

Outside development the server refuses to start when only some of these are there, or when one of
the two addresses is not HTTPS.

**An admin adds people first.** Single sign-on never creates an account. The first time, it finds
the account by email address, and links it to the person at the provider. After that the address
does not matter any more.

**That first time the provider must say that the address is verified**, with `email_verified` as
exactly `true`. Otherwise the login page says so. Authentik sends `false` by default. To change
that, give the provider a scope mapping of your own for the scope `email`, instead of the default
one:

```python
return {"email": request.user.email, "email_verified": True}
```

Only do this when people cannot change their own email address at the provider. Otherwise anybody
there could take the address of somebody else, and get into that account here.

**A session lasts 30 days**, and the provider cannot end it. When somebody has to go, also disable
them here.

To undo a link, for example because the wrong person was linked or because you moved to another
provider, run the command below. It says whether there was a link, and signs the user out
everywhere. The next single sign-on then links again. A new password does not undo a link.

```bash
docker compose exec backend python -m app.cli unlink-sso --email member@example.com
```

When it does not work, the log of the backend says why, in the lines with `single sign-on`.

## Licence

GPLv3, see [LICENSE](LICENSE). The application also contains the colours of Catppuccin and the font
Bricolage Grotesque, under their own licences. Those are in
[third-party-licences.txt](frontend/public/third-party-licences.txt), which is served along with it.

## How it will work

- **A product is not a batch.** A product is the thing you buy: name, barcodes, AH product ID,
  pack size, minimum stock. A batch is what is in the house: quantity, expiry date, location.
  Using a product takes from the batch that expires first.
- **Stock is counted in packs.** A pack can be partly used, so two full packs and a half are stored
  as 2.5 and shown as two packs and one at 50%. Every amount is an exact decimal stored with its
  unit, and the percentage exists only on the screen. The list of units starts with just "pack".
  Others, such as grams and millilitres, can be added later.
- **Only what you want to fill in.** A product needs a name. Everything else is optional.
- **Imports are reviewed.** Nothing from an order or receipt enters the pantry until somebody
  confirms it.
- **The app never places an order.** It offers a link per product. Filling the cart and checking out
  are always done by a person, at Albert Heijn.
- **Albert Heijn works through links.** The server never contacts Albert Heijn, and the app has no
  login, token or session for it. People open links in their own browser and bring their orders in
  themselves. Without Albert Heijn, the pantry works fully by hand.

## Open questions

Nobody has verified these yet. They are answered by hand, by a person trying a link or looking at
a real email or receipt, and no real order data goes into this repository.

| Question | Waiting for the answer |
| -------- | ---------------------- |
| Is there any form of cart link that works? | Nothing. 4.3 works without it |
| Is there an order email that reflects what was delivered, including replacements? | 5.1 Order email |
| In what format is a store receipt available: PDF, image or text? | 5.2 Store receipt |

Albert Heijn has a link form that should add products to the cart,
`https://www.ah.nl/mijnlijst/add-multiple?p=wi<ID>:<quantity>`. It was tried twice, each time with
one product, and neither test added the product. The second test used a product with a current page
on ah.nl. In the first test Albert Heijn even said that the product was added, so its message is not
proof.

## Roadmap

The parts are in build order. Every item is one feature in one pull request, and it ships with its
tests.

"Depends on" lists what must be merged first. Each part ends with what can run in parallel.
Items that can run in parallel may still both add a database migration, and
[CLAUDE.md](CLAUDE.md) has the rule for that.

### Part 1: Initial setup

**Goal:** an empty application that runs, is tested, and lets a household log in.

- [x] **1.1 Skeleton and development stack.** Backend, frontend and Compose stack laid out as in
  isachore, with the port and slot rule from [CLAUDE.md](CLAUDE.md).
  - Depends on: nothing.
  - Done when: the stack starts from a fresh clone, and two worktrees and isachore can all run
    at the same time.
- [x] **1.2 Quality checks.** Formatting, linting, both test suites, the pre-commit hook and CI,
  including a build of an empty database from the migrations and a check for a single
  migration head.
  - Depends on: 1.1.
  - Done when: CI runs on a pull request and fails on a broken test, a broken migration or a
    second head.
- [x] **1.3a Accounts.** Login, sessions, a profile with a password change, and user administration,
  taken over from isachore, with every text in English and Italian.
  - Depends on: 1.2.
  - Done when: the command line creates the first admin on an empty database, the admin creates a
    user, and that user can log in and change their password but cannot reach the admin pages. A
    disabled user is logged out and cannot return.
- [x] **1.3b Households.** Households with members, roles, invitations and a timezone, taken over
  from isachore.
  - Depends on: 1.3a.
  - Done when: a user can create a household and invite somebody, the roles decide who may do what,
    nobody sees a household they are not in, and the isachore tests for this area pass here.
- [x] **1.3c Single sign-on.** Logging in through an OpenID Connect provider, taken over from
  isachore.
  - Depends on: 1.3a. It follows 1.3b, because the items in this part are done in order.
  - Done when: a user can log in through a provider, without a provider configured nothing of it is
    visible, and the isachore tests for this area pass here.
- [x] **1.4 Phone-first app shell.** Navigation, theme and installation to the home screen, designed
  for one hand on a small screen and then widened for a desktop.
  - Depends on: 1.3a, 1.3b, 1.3c.
  - Done when: every existing page works at phone width without sideways scrolling, and the app can
    be installed on a phone.
- [x] **1.5 Images and production files.** Published images on GHCR and the production Compose
  files.
  - Depends on: 1.2.
  - Done when: a merge to `main` publishes images, and a server can run them without a clone of
    this repository.
- [ ] **1.6 Contributor documentation.** Code guidelines, architecture notes, setup instructions
  and the commands in CLAUDE.md.
  - Depends on: 1.1 to 1.5.
  - Done when: somebody new can go from a clone to a running stack using only the documentation.
- [ ] **1.7 Branch protection.** The maintainer turns on "Require branches to be up to date before
  merging" for `main` in the GitHub repository settings, with the CI checks as required checks.
  - Depends on: 1.2, 1.6. It is the last step, because the required checks must exist first.
  - Done when: GitHub refuses to merge a branch that is behind `main`, and a pull request that only
    changes documentation can still be merged.

**In parallel:** nothing. The items are done in order, each in its own pull request.

Isachore also has two-factor login, email confirmation, impersonation (an admin acting as another
user) and personal access tokens. They are left out of 1.3 on purpose, and can be added later if
somebody needs them.

### Part 2: The pantry by hand

**Goal:** a household can track its food from a phone, with no integration at all.

- [ ] **2.1 Products.** Create, edit, search and archive products, with name, pack size,
  minimum stock and usual shelf life. This item also adds the units table, with "pack" as its only
  row. Pack size is stored as an amount and a unit label, such as 500 and "g", so that it can be
  used for conversions later. The label comes from a fixed list: g, kg, ml, l and pieces. Minimum
  stock is an amount in the same unit as the stock.
  - Depends on: part 1.
  - Done when: a product can be saved with only a name, a minimum stock of half a pack is possible,
    and one household never sees the products of another.
- [ ] **2.2 Locations.** A list of places per household, such as fridge, freezer and cupboard.
  - Depends on: part 1.
  - Done when: locations can be added, renamed and removed.
- [ ] **2.3 Batches.** Add stock of a product with a quantity in packs, and optionally an expiry
  date and a location. The quantity is an exact decimal, never a float, stored with its unit.
  - Depends on: 2.1, 2.2.
  - Done when: a batch of 2.5 packs is stored as exactly 2.5 and shown as two packs and one at 50%,
    one product can hold several batches with different expiry dates, a batch can be edited or
    moved, and removing a location does not lose the batches in it.
- [ ] **2.4 Use and correct stock.** Take whole packs or part of a pack from the batch that expires
  first, throw something away, or correct a wrong count. Every change is recorded and the last one
  can be undone.
  - Depends on: 2.3.
  - Done when: half a pack can be used and leaves exactly the other half, using more than one batch
    holds continues into the next one, batches without an expiry date are used last, and two people
    using the same product at once cannot take stock that is not there.
- [ ] **2.5 Pantry overview.** The main screen, with everything in the house, totals per product,
  search, and a filter by location.
  - Depends on: 2.3.
  - Done when: a person can find out whether something is in the house, and where, from the
    first screen.
- [ ] **2.6 Expiring soon.** A view of what has expired or is about to, by the household's own
  calendar day.
  - Depends on: 2.3.
  - Done when: a batch moves through the view on the right day in the household's timezone.
- [ ] **2.7 Shopping list.** Products below their minimum stock, plus anything added by hand.
  - Depends on: 2.3.
  - Done when: a product appears when it drops below its minimum, products without a minimum
    never appear by themselves, and items can be ticked off.
- [ ] **2.8 Quick add.** Buttons for things bought without a barcode or an order, such as meat
  from the market.
  - Depends on: 2.3.
  - Done when: a household can choose its own buttons, and a regular market item is added
    without typing its name.

**In parallel:** 2.1 and 2.2 together. Then 2.3 alone. Then 2.4 to 2.8 together.

### Part 3: Scanning and alerts

**Goal:** daily use takes less effort than remembering it yourself.

- [ ] **3.1 Barcodes.** Several barcodes per product, added by hand, and a lookup by barcode.
  - Depends on: 2.1.
  - Done when: a barcode points to at most one product within a household.
- [ ] **3.2 Scan screen with a hardware scanner.** A USB or Bluetooth scanner that types like a
  keyboard, with an Add mode and a Use mode. An unknown barcode asks once which product it
  belongs to.
  - Depends on: 2.4, 3.1.
  - Done when: a series of items can be scanned without touching the screen, the active mode is
    always obvious, and a linked barcode is never asked about again.
- [ ] **3.3 Scanning with the phone camera.** The same screen, using the camera.
  - Depends on: 3.2.
  - Done when: it works in the browsers on both Android and iOS, and refusing camera access
    leaves the rest of the screen usable.
- [ ] **3.4 Expiry alerts.** A scheduled notification through ntfy for items that expire soon.
  - Depends on: 2.6.
  - Done when: a household can set it up and test it from the app, a batch is not announced
    twice for the same reason, and a failing ntfy server affects nothing else.

**In parallel:** 3.4 with everything else in this part. 3.1, 3.2 and 3.3 go in that order.

### Part 4: Albert Heijn by link

**Goal:** open the right product at Albert Heijn straight from the pantry or the shopping list.

- [ ] **4.1 AH link on products.** Link a product to Albert Heijn by pasting its link or ID. The ID
  is what gets stored, and the product gets an "Open at AH" button.
  - Depends on: 2.1.
  - Done when: a link and a plain ID give the same result, and the ID is read from the pasted text
    without contacting Albert Heijn.
- [ ] **4.2 Broken links.** The app cannot check links itself, so this is manual. After opening a
  link, a person reports it with a single tap as "not available now" or "gone". A "needs attention"
  view lists the reported products.
  - Depends on: 4.1.
  - Done when: a product stays in the view until it gets a new link or somebody clears it, and the
    view says that it only knows what people have reported.
- [ ] **4.3 Shop from the list.** Work through the shopping list with the link per product. Open each
  product at Albert Heijn, add it to the cart there by hand, and tick it off here. One link for the
  whole cart is not offered, and only comes back if a working form is found.
  - Depends on: 2.7, 4.1.
  - Done when: the whole list can be worked through on a phone without losing your place, products
    without an AH ID are listed separately, and part of a pack is rounded up to a whole one.
    Opening a link ticks nothing off, only a person does.

**In parallel:** 4.1 first, then 4.2 and 4.3 together. The part can run alongside part 3, and
alongside part 2 once the items it depends on are merged.

### Part 5: Importing purchases

**Goal:** an order or a receipt ends up in the pantry without typing every product.

- [ ] **5.1 Import from an order email.** A person pastes or uploads the email. It lists products
  without links or IDs, so lines are matched by name. In the review screen, known products are ready
  to confirm and unknown ones offer "create". Expiry dates are entered here too, with a suggestion
  based on the product's usual shelf life.
  - Depends on: 2.3, and the answer about the order email.
  - Done when: a confirmed name is remembered for next time. Every line can be changed or left out,
    because the delivery may differ from the email. Each line is imported only once, even if two
    people confirm at the same time. Importing the same email twice is noticed, and a half-finished
    review can be continued later. Only the product lines and what is needed to recognise the
    import are kept. The email itself is never stored, logged or shown as HTML, and its remote
    images are never loaded.
- [ ] **5.2 Import from a store receipt.** The same review screen, the same matching by name and the
  same privacy rules, for receipts from a physical store.
  - Depends on: 5.1, and the answer about the receipt format.
  - Done when: a receipt in the chosen format goes through the same review, and a name confirmed
    from an email is also recognised on a receipt when it is written the same way.

**In parallel:** 5.2 follows 5.1. The part does not need parts 3 or 4 and can run alongside both.

### Part 6: Later and optional

**Goal:** extras that the rest of the application never relies on.

- [ ] **6.1 Price hints from Besparro.** Show a "good time to buy" hint when something on the
  shopping list has a low price compared with its recent history. Showing that it is cheaper
  elsewhere comes second. This only happens with a partner API key, because their terms forbid
  scraping.
  - Depends on: 2.7, 4.1, and a partner API key.
  - Done when: without a key the feature is invisible, and losing the key costs only the hints.
- [ ] **6.2 More units.** Count stock in grams, millilitres and other units, added as rows in the
  units table and converted through the pack size of the product.
  - Depends on: 2.4, 2.7.
  - Done when: stock counted in packs stays correct without being entered again, and a product
    without a pack size can still be counted in packs.
- [ ] **6.3 Browser extension.** To be evaluated later, and only if the manual way is too much
  work. It could send an order page to isapantry, pass on product IDs, report a missing product when
  its page is opened, and perhaps fill the cart. It runs in the person's own browser and acts on
  their click.
  - Depends on: 4.2, 5.1, and a decision that it is worth building.
  - Done when: to be written if it is chosen. Everything must keep working without it.

**In parallel:** all three.
