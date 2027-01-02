# Images and deployment

Only what the files do not show at a glance. How to run it is in the
[README](../../README.md#production).

## The images

- **Both images are the last stage of the Dockerfile that development uses too**, called `prod`. The
  backend copies `app`, `alembic` and `alembic.ini` by name, so a new folder next to those is only in
  the image when somebody adds it.
- **They run as any user, on a read-only file system, without a capability.** The backend writes
  nothing. nginx writes to `/tmp` only, so it listens on 8080 and has a configuration and an entrypoint
  of its own instead of those of its image.
- **Each Dockerfile has one line that starts from Python or Node.** CI reads the version from it, and
  two of them would break that.
- **Migrations run in the entrypoint**, before the server, and a failed one stops it. They do not run
  with another command, so `docker compose run --rm backend alembic history` changes nothing.
- There is no lock around them, so run one backend per database.

## Publishing

- **The job `Publish` pushes the files that the job `Images` tested**, and does not build them again. It
  is the only job with the right to push, and it runs nothing from the repository.
- **`latest` only moves when the commit is still the newest on `main`.** Otherwise the slower of two
  runs, or an old run that somebody starts again, would put it back. When the newest commit then fails
  its checks, `latest` waits for the next one that passes.
- A tag is the full hash of the commit. Nothing removes old ones.
- **New packages on GHCR start as private**, whatever the repository is. After the first publish, the
  maintainer makes `isapantry-backend` and `isapantry-frontend` public once, in the settings of each
  package, or checks that they are. Until then `docker compose pull` says `denied`.
- The images get the fixes of their base images when they are built, so only on a merge.

`docker/smoke-test.sh` runs `deploy/` with two images, behind a real proxy on the host and then behind
one in a container. CI does this on every pull request. To run it here:

```bash
docker build --target prod -f docker/backend.Dockerfile -t ghcr.io/isama92/isapantry-backend:test backend
docker build --target prod -f docker/frontend.Dockerfile -t ghcr.io/isama92/isapantry-frontend:test frontend
docker/smoke-test.sh test
```

## The address of the client

The chain is a proxy with HTTPS, then our web server, then the backend.

- **Our web server believes `X-Forwarded-For` only from `TRUSTED_PROXY`.** Anybody else counts as the
  address that they connect from. It does not trust every private range, which is what isachore does,
  because then anybody at home could choose an address and get around the login limit.
- **It takes the last address in the header**, the one that the proxy added itself. What the client
  sends comes before it. That is why `real_ip_recursive` is off: with a whole network in
  `TRUSTED_PROXY`, it would skip a last address from that network and believe the one before it.
- To the backend it replaces `X-Real-IP` and `X-Forwarded-For`, and the backend has no port outside the
  Compose network. The backend itself believes whoever reaches it, so it must never share a network
  with other applications.
- **A missing or unreadable `TRUSTED_PROXY` stops the start.** `gateway` is the gateway of the
  container, where a connection to a published port comes from when it starts on the host itself. That
  is only safe because the port is published on 127.0.0.1.

## The web server

`frontend/nginx.conf`, tested by `docker/smoke-test.sh`.

- **Never put an `add_header` in a `location`.** It would drop all the security headers there. Caching
  uses `expires` for that reason.
- **Only files in `/assets/` are cached for good**, because their names have a hash. Everything else
  keeps its name when it changes, so a browser asks again each time.
- **A path with a dot is a file, and any other is a page.** So a missing file is a 404 and never
  `index.html`, and no page may have a dot in its address.
- **`/api/` keeps its own `Cache-Control`**, which is `no-store`, so that no household data stays in the
  cache of a browser.
- **The Content-Security-Policy allows `'unsafe-inline'` for styles only**, for the toasts.
- **The camera is switched off in the `Permissions-Policy`.** Item 3.3 has to change that.
- **It finds the backend as `isapantry-backend`**, and the backend finds Redis as `isapantry-redis`. On a network that is shared with a proxy, `backend`
  could be the one of another application. It looks the name up again every few seconds, because an
  update gives the backend another address.
- There is no `Strict-Transport-Security`, because HTTPS belongs to the proxy in front.
