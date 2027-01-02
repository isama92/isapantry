# Guidelines

How code is written here. Read it once before your first change, and then the document in
[docs/architecture/](docs/architecture/) about the part that you touch. Most sections name a file to
copy from.

Setup and pull requests are in [CONTRIBUTING.md](CONTRIBUTING.md), and the commands in
[CLAUDE.md](CLAUDE.md#commands).

## In general

- **The simplest code that does the job.** No option, layer or dependency for later.
- **Comments say why**, not what the next line does. When the code goes, its comment goes too.
- **Prose is plain UK English**, without em dashes or en dashes. That includes comments and commits.
- ruff, ESLint and Prettier decide about style. A warning of ESLint counts as an error.
- **Only made-up data**, with addresses at `example.com`. The repository is public.

## Backend

| Folder in `backend/app/` | What is in it |
| --- | --- |
| `api/v1/` | The routes, one module per subject, registered in `router.py` |
| `api/deps.py`, `api/responses.py` | Who may call a route, and how a refusal is documented |
| `core/` | Rules that more than one route needs, settings and security |
| `models/`, `schemas/` | The tables, and what goes over the wire |
| `db/` | The database session, Redis and the development seed |

Everything that waits is async. Annotate every signature.

### A route

`api/v1/households.py` is the example.

- **Take who may call it as a parameter**: `CurrentUser`, `AdminUser`, or one of the households below.
  A route for admins goes under `/admin`.
- **Take an id from the path as `RowId`**, and limit an id in a body to `MAX_ID`. Postgres gives an
  error for a larger number, and that would be a 500.
- **Declare the answer with `response_model`, and each refusal with `responses`**. FastAPI cannot see
  what a dependency raises. A 401 for the whole router goes in `router.py`.
- **A refusal is an `HTTPException` with one English sentence.** The codes: 400 for a request that
  makes no sense now, 403 for somebody who may see it but not do it, 404 for what does not exist or
  is not yours, 409 for a conflict with what is there.
- A new row answers 201 with the row, and a delete answers 204.
- **Commit once, at the end**, and call `log_event` after that. Only events about accounts and
  households are logged, with ids and never with what somebody typed.
- **A list without a natural limit is a `Page`**, as in `api/v1/admin_users.py` and `pages/admin/Users.tsx`, with
  `usePagedSearch` and `Pager`.
  Its order ends with the id, or a row could be on two pages. A short one, such as the households of a user,
  is a plain list. Search with `icontains(term, autoescape=True)`. The names of products
  also [ignore accents](docs/architecture/products.md#search).
- Never add `CORSMiddleware`. The [CSRF protection](docs/architecture/auth.md#csrf) depends on it.

### A route about a household

Everything in the pantry belongs to a household, so this is the normal case.

- **Put `household_id` in the path and take `MyHousehold`.** It answers somebody from outside with the
  same 404 as for an unknown id. `OwnedHousehold` is for the owner only, and also locks.
- **Give each subject a module of its own**, registered with the prefix
  `/households/{household_id}/<subject>`. Members and invitations are older, and stand in `households.py`.
- **Put the household in the query for anything inside it**, as `revoke_invitation` does:

  ```python
  delete(HouseholdInvitation).where(
      HouseholdInvitation.id == invitation_id,
      HouseholdInvitation.household_id == access.household.id,
  )
  ```

  With only the id, a member of one household reaches the rows of another. The same goes for an id in
  a body, such as the location of a batch.
- **For a list across households, use `.in_(visible_household_ids(user.id))`.**
- Never take a `household_id` from a body or a query without one of these.

[households.md](docs/architecture/households.md) has the roles, and what "today" is.

### A schema

`schemas/household.py` is the example.

- **Separate classes to create, update and read**, exported from `schemas/__init__.py`.
- **Reuse the types that are there**: `Name` cuts off spaces and refuses what Postgres cannot store,
  `NO_NUL` does that last part for any other text, and `HouseholdName` also joins double spaces. `UniqueName`
  is for a name that is there once in a household. Give
  every text a maximum that fits its column.
- **In an update, an absent field and a null both leave the value as it is.** When null has to clear it,
  look in `model_fields_set`, as `api/v1/profile.py` does.
- **A fixed set of values is a plain `String` column.** The schema refuses an unknown value coming in,
  and a read schema has `str`. So a new value needs no migration, and an unknown one in the database
  breaks no page.
- **Members see each other as `MemberRead`**, never as `UserRead`, which has the email address.

### A model and its migration

`models/household.py` is the example.

- **Export the model from `models/__init__.py`.** Otherwise Alembic does not see it and writes an
  empty migration.
- **A foreign key to the household has `ondelete="CASCADE"` and an index.** Without the first, a
  household cannot be deleted.
- **Let the database guard what must never happen**, with a unique constraint or a partial index. For a
  name that is there once in a household that is `unique_name` in `db/names.py`.
- **An amount is a `Numeric` next to its unit**, a foreign key to `units`. It travels as text, with the `Amount`
  and `AmountRead` of `schemas/product.py`, because a number in JSON becomes a float in a browser. In the
  frontend it stays text too, and `lib/amount.ts` reads and shows it.
- Moments are `DateTime(timezone=True)`. An expiry date is a `date`.
- Production runs Postgres 18, so use nothing newer.

Generate the migration with the [command in CLAUDE.md](CLAUDE.md#commands), read it, and commit it with
the model. A branch adds [at most one](CLAUDE.md#migrations-the-second-branch-moves).
**The tests never run a migration.** They create the tables from the models. CI builds an empty database
from the migrations and compares it with the models. To check yours here:

```bash
docker compose exec backend alembic upgrade head
docker compose exec backend alembic check
docker compose exec backend alembic heads    # exactly one
```

Add something to `db/seed.py` when a new page would be empty without it.

### Two people at the same moment

Two requests can both read the old value and then both write. So whenever a change depends on what is
there, decide how the second one finds out.

- **Lock first, then read.** A query that waits for a lock gets the new version of the row it locks, but
  still sees everything else as it was before the wait. So read the rest in a query of its own after
  that, as `get_access` in `core/households.py` does.
- **Lock with `with_for_update(key_share=True)`.** Others can then still add rows that point at the one you
  hold.
- **Add `populate_existing=True`** when the session may have the row already. Otherwise you keep the old
  values. `session.refresh(row, with_for_update={"key_share": True})` locks and reads again in one go.
- **Lock in the same order everywhere**, or two requests wait for each other forever. A user comes before
  a household, a household before what is in it, and several rows of one table go by id.
- **Lock the household for a change to itself, its members, its owner or its invitations.**
  `MyHouseholdLocked` and `OwnedHousehold` do that.
- **`MyHousehold` locks nothing**, so a route that changes stock calls `hold_for_change` and `lock_stock`, and ends with
  `record`. That holds up nobody except a change to the same product, to the household or to its locations.
  See [stock.md](docs/architecture/stock.md#locks).
- **A row that points at a user locks that user.** So lock them before the household, as `hold_for_change` does.
- **Let a unique constraint decide**, and not a query beforehand. Call `flush`, catch the
  `IntegrityError`, roll back and answer 409, as `_flush_email` in `api/v1/admin_users.py` does. For a
  name in a household, `commit_name` in `api/names.py` does it.
- **Adding a row to a household that is deleted at that moment gives an `IntegrityError` too**, and the answer
  is 404. `exc.orig.sqlstate` tells them apart: `23505` is a value that is taken, `23503` a parent that is gone.
- **Select a row with a lock before you change it**, and answer 404 when it is gone. Without the lock, a row
  that somebody deletes in the meantime gives a `StaleDataError`, which is not an `IntegrityError`.
- Never wait for another server while a transaction is open.

### A setting

It goes in `core/config.py`, `.env.example` and `deploy/.env.example`. Give it a default only when a
wrong value would be noticed. A value that is unsafe in production is refused in `core/startup.py`, and
not in a validator, which would also stop the tests and the command line. `deploy/compose.yml` must
still start with the `.env` that a server already has.

## Frontend

| Folder in `frontend/src/` | What is in it |
| --- | --- |
| `pages/` | One component per address, with the ones for admins in `admin/` |
| `components/` | What pages share. `ui/` comes from shadcn |
| `lib/` | Requests, addresses, types and everything without a component |
| `auth/`, `i18n/` | Who is signed in, and the texts |
| `test/` | The helpers for tests |

### A page

`pages/Households.tsx` is the example of a list, and `pages/Household.tsx` of one item.

1. Its address goes in `lib/routes.ts` and `App.tsx`, the one of the API in `lib/endpoints.ts`, and the
   type of the answer in `lib/types.ts`. That type is written by hand, so keep it equal to the schema.
2. Start with `PageTitle`, and put the rest in a `Card`. `RowLink` is a row that opens a page.
3. Load with `useLoad`, and call `reload` after a change, or `refresh` when nobody asked for it. It keeps the old data meanwhile, so a page about
   another item needs a `key`.
4. Show that it is loading, that it failed, and that there is nothing yet.
5. An address has no dot in it. The web server would take it for a file.

Import from `react-router`, not `react-router-dom`. Send every request with `api` from `lib/api.ts`, which
adds the CSRF header and notices the end of a session. In an effect, set state only after the answer. A
file exports only components, so a hook or a context gets a file of its own, as in `auth/`.

Hiding a button protects nothing. The backend checks every request.

### Which household a page is about

- **A page behind a tab shows the current household.** Wrap it in `CurrentHousehold`, as `pages/Home.tsx` does.
  It has the switcher, the page for somebody without a household, and a key that throws everything away after
  a switch. Take the id from its `children`.
- **Every other page has the household in its address**, as in `/pantry/7/products/new`, and sends its requests
  to that one. So a form that is open during a switch still saves where it was opened for. Give the page a `key`
  with the ids in its address, and show `useHouseholdName` under the title.
- **The current household is a preference and never a permission.** The backend does not use it in any other
  route, so never add one that works on "the current household".

### Texts

- **Every text has a key in both `en.json` and `it.json`**, in `i18n/locales/`. A missing key in English
  is a type error, and a test compares the two languages.
- The Italian is informal, with "tu".
- **A count has two keys**, ending in `_one` and `_other`. Pass it as `count`.
- **In Italian, write `{{percent, al}}%` and not `al {{percent}}%`**, and the same with `il`. It becomes "all'80%" in front of a
  number that starts with a vowel. A day such as "8 gen" needs it too. Another word goes in `i18n/elision.ts`.
- **The backend only speaks English.** For each refusal that you expect, pass a translated text:
  `errorMessage(err, { 404: t('households.notFound') })`.
- A new language also goes in `i18n/languages.ts`, `i18n/i18n.ts` and `Language` in
  `backend/app/schemas/user.py`.

### A form

`components/households/HouseholdForm.tsx` is the example.

- Use `Field`, which ties the label and the hint to the input. Repeat the limits of the schema, such as
  `required` and `maxLength`. A password gets no `maxLength`, because a browser cuts off what somebody pastes
  without saying so.
- Disable the button while saving, and send only what changed.
- **An error stays on the page in a `FormError`. Success is a toast.** An action without a place for an
  error may use a toast for that too.
- **Add the name of each field to `FIELD_LABELS` in `lib/validationError.ts`.** Otherwise a 422 does not
  say which field is wrong. A name has one label in the whole application. A message of your own validator is translated there as well.
- Something that cannot be undone asks first, with `ConfirmButton`. What can be undone does not ask, and the page
  that somebody lands on shows the undo.

### Look and feel

- **Use the colours of `index.css`, never a hex value.** `primary` is for areas with
  `primary-foreground` on top. An accent as text, icon or line is `primary-strong`, because many accents
  are too light in Latte.
- **Never signal with colour alone.** The accent can be red or peach, so a warning also has an icon or
  words.
- **Add a new pair of colours to `PAIRS` in `lib/contrast.test.ts`.** It checks WCAG 2.1 AA in every theme
  with every accent.
- **Design for a phone and one thumb.** Nothing scrolls sideways there, not even with a long name without
  spaces. What people tap is at least 44 pixels high, so leave the sizes `xs`
  and `icon-*` of `Button` alone, except `icon` itself.
- **Some components in `ui/` were changed here**, so answer no when the shadcn CLI wants to overwrite one.

[frontend.md](docs/architecture/frontend.md) has the themes, the tabs and installing.

## Tests

- **Every change ships with its tests**, refusals included: signed out, not allowed, from another
  household, unknown, and a value that is not valid.
- **They go next to the code in the frontend, and in `backend/tests/`.** Look first for the file that already
  tests the page or route. More is in `Tabs.test.tsx`, for example.
- **Break the code and watch the test fail.** A test for one condition has to meet all the others, or it
  passes for another reason. That is why `stranger` in `test_households.py` has a household too.
- **Do not exclude a file to reach the minimum coverage.** Files that no test imports count too.

**Backend.** The fixtures are in `tests/conftest.py`: `client`, `make_user`, `make_household` and
`sign_in`. A test shares one transaction with its requests, which is rolled back.

**Requests at the same moment** need real connections, which is what `committed` gives.
`tests/test_household_races.py` is the example, with `world` and `race` from `conftest.py`. `race` holds each
request at its second query until all of them are there. Otherwise they could run one after the other and
prove nothing. What to know:

- The first query is the session and the second is often the check of the membership, so the requests start
  together but nothing holds them after that. Take the lock or the constraint away, and check that the test fails.
- It only counts `scalar`, `scalars` and `execute`, and not `refresh`, `get` or `flush`.
- Run each pair in both orders, and check what must be true afterwards instead of who wins.
- `committed` cleans up by deleting the households and users. A table that does not follow from those has
  to be added.

**Frontend.** Render the whole application with `renderApp` and answer its requests with `stubApi`, both
in `test/utils.tsx`. Find things by their role and text, as a person would. A request without an answer
fails, and the page shows its general error.
