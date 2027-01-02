# Accounts and sessions

Only what the code does not show at a glance. It is taken over from isachore, and the differences
are listed at the end.

## Sessions

- The browser has a random token in an HttpOnly cookie. The database has only its SHA-256 hash, so
  a copy of the table cannot be used to log in.
- The cookie is the only way in. There is no `Authorization` header and no API for other clients.
- "Keep me signed in" gives a cookie and a session of 30 days. Without it the browser drops the
  cookie when it closes, and the session ends after a day.
- Disabling a user or resetting their password ends all their sessions. People who change their own
  password keep the session they are using.
- **Change the user first and call `end_sessions` after that.** The login holds a lock on the user
  while it adds its session. The change waits for that lock, so the delete also finds the new
  session.

- Disabling or enabling a user can also give a household another owner, see
  [households.md](households.md#there-is-always-one-owner).

## Login

- Every refusal gives the same answer and costs one Argon2 check, so neither the text nor the time
  tells which email addresses exist.
- **The attempt is counted before the password is checked**, and a successful login gives it back.
  Counting failures afterwards would let any number of simultaneous guesses through.
- A success clears the counter of the email address, but gives the IP only its own attempt back.
  Otherwise somebody with an account could keep resetting the IP counter while guessing at others.
- A refused attempt is taken off the counters again, so a burst on one account does not lock out the
  rest of the household. For IPv6 the /64 network counts as one client.
- Guessing the current password on the profile is limited in the same way, per user. Admins can only
  change their own password there, because the admin pages do not ask for the current one.
- Without Redis the login still works and is not limited.
- **Behind a proxy, set `TRUST_FORWARDED_FOR=true`.** Without it every request seems to come from
  the proxy, and everybody shares one limit of 20 failures. Only set it when the proxy replaces
  `X-Real-IP` itself and the backend cannot be reached around it. `deploy/compose.yml` does both, and
  [deployment.md](deployment.md#the-address-of-the-client) tells how the address gets there.

## Single sign-on

`core/oidc.py` talks to the provider and checks what it says. `api/v1/sso.py` decides who may come in.
The [README](../../README.md#single-sign-on) tells an operator how to set it up.

**Who may come in**

- It never creates an account. An admin does that.
- Issuer and subject together find the user. Only when nobody has them does the email address count,
  and only with `email_verified` as exactly `true` **in the same source**, the ID token or userinfo.
  An address from one and the claim from the other prove nothing together.
- **A link is never replaced**, also not when only the issuer differs. An address can get another
  owner at the provider. `cli unlink-sso` undoes a link and ends the sessions, and `cli init` also
  undoes it for the admin that it restores.
- The refusal for an address that is not verified comes before looking for the account, so that it
  does not tell which addresses exist.
- The query that finds the user also locks the row, for the same reason as in the password login.
- A session is an ordinary one of 30 days, `SSO_REMEMBER` in `core/security.py`. Losing the account
  at the provider does not end it.

**The way there and back**

- Both routes are a GET that answers with a redirect. The cookie with the state is `SameSite=Lax`,
  so a browser would not send it with a POST from the provider. There is no CORS and no wider CSP.
- The state has to be in the address and in the cookie. Otherwise somebody could send you the
  address of their own login, and you would end up in their account.
- One `DELETE ... RETURNING` claims the state, so it works once. It is committed before the provider
  is asked anything, or a slow provider would keep the database connections busy.
- **The return path stays in the browser**, in `sessionStorage`. It can contain the token of an
  invitation, which must not reach a log. So the callback always goes to `/login`, and there is no
  `return_to` that could point to another site. The path is removed when it is used, and when
  somebody opens the login page in the normal way. After a refusal it stays, for the password login.
- Starting has a limit of its own per IP. The callback has none, because it needs a state from a
  start.

**What the provider says**

- The algorithms are a fixed list of signatures with a private key. What the provider says it
  supports is not read, because that could include `none`.
- Redirects are never followed, because they would take the client secret along. Every endpoint must
  be HTTPS when the issuer is.
- Metadata and keys are not cached, so a new key at the provider works right away.
- **The log never has a code, a state, a token, a subject or an address.** An `OidcError` contains
  only our own words and the known error codes. A filter takes the query of the callback out of the
  access log of Uvicorn.
- The access log of our web server leaves out everything after the `?`. Its errors do not, and a proxy
  in front of it has a log of its own, so the code and the state can be there. They are worthless:
  the code works once, and only with the client secret and the verifier, which never leave the
  server. The state also works once.

**Trying it out**

The development stack has no provider. `OIDC_ISSUER` must be the same address for the browser and
for the backend container, and there `localhost` is the container itself. On Linux, a provider in a
container on the network of the stack can be reached by its IP address from both. Plain HTTP works
in development only.

In the tests, `tests/oidc_provider.py` is a provider with a real key that answers in place of the
network. `test_oidc.py` uses it for the protocol, and `test_sso.py` tests who may come in.

## CSRF

Every POST, PUT, PATCH and DELETE needs an `X-CSRF-Token` header, the login included. The value does
not matter. Another site cannot send the header without permission through CORS, which is why
`CORSMiddleware` must never be added.

## The last admin

Admins cannot demote or disable themselves, so whoever takes the rights of somebody else stays
behind as an admin. Two admins doing it to each other at the same moment would still leave none, so
`_protect_last_admin` locks all admins first and then checks that the one acting still is one.

If nobody can get in any more, `python -m app.cli init` creates an admin or restores one. It does
nothing while there is an active admin.

## Audit lines

Events go to stdout with the rest of the log, one line each, through `log_event`. Nothing is stored
in the database. To search for them, look for `audit event=`:

```text
audit event=login_failed user=12 actor=- ip="192.0.2.7" detail="wrong password"
```

The email address of a failed login is never logged, because people sometimes type their password
there. Uvicorn only configures its own loggers, so `configure_logging` is what makes these lines
appear. The CLI writes none, because the output of `docker compose exec` is not part of the log of
the container.

## Refusing to start

Outside development the server does not start with `COOKIES_SECURE=false`, with a database password
that is missing or publicly known, or with single sign-on that is partly configured or not on HTTPS.
The check runs when the server starts and not when the settings load, so that Alembic and the CLI
keep working. `DATABASE_URL` and `REDIS_URL` have no default, so without them nothing starts.

## Different from isachore

- Left out: two-factor login, email confirmation, impersonation, personal access tokens, avatars.
- The login attempt is counted before the password check instead of after a failure.
- The session token is not accepted as a Bearer token, and the CSRF header is also required without
  a session.
- Guessing the current password on the profile is limited.
- Audit events are log lines instead of a table.
- Admins who disable each other at the same moment are handled.
- Single sign-on needs `email_verified`, never replaces a link, and never turns the password login
  off. It does not get the return path, and does not cache the keys. It uses `httpx` and `joserfc`,
  without `authlib`.
