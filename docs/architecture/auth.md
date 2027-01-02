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
  `X-Real-IP` itself and the backend cannot be reached around it.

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

Outside development the server does not start with `COOKIES_SECURE=false` or with a database
password that is missing or publicly known. The check runs when the server starts and not when the
settings load, so that Alembic and the CLI keep working. `DATABASE_URL` and `REDIS_URL` have no
default, so without them nothing starts.

## Different from isachore

- Left out: two-factor login, email confirmation, impersonation, personal access tokens, avatars.
- The login attempt is counted before the password check instead of after a failure.
- The session token is not accepted as a Bearer token, and the CSRF header is also required without
  a session.
- Guessing the current password on the profile is limited.
- Audit events are log lines instead of a table.
- Admins who disable each other at the same moment are handled.
