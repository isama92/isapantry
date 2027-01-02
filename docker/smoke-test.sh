#!/usr/bin/env bash
# Runs the production images the way a server does: only the files from deploy/, behind a real
# proxy with HTTPS. It builds and pushes nothing, and removes everything that it made.
#
#   docker/smoke-test.sh <version>     the tag of two images that are already on this machine
set -euo pipefail

version=${1:?the tag of the images to test}
repo=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
images=ghcr.io/isama92/isapantry
proxy_image=nginx:stable-alpine-slim
project=isapantry-smoke
shared=$project-shared
export COMPOSE_PROJECT_NAME=$project

# Nothing in the environment may win from the .env of the test.
unset ISAPANTRY_VERSION COMPOSE_PROFILES COMPOSE_FILE DATABASE_URL LISTEN TRUSTED_PROXY POSTGRES_PASSWORD

cleanup() {
    result=$?
    set +e
    cd "$dir" || exit 1
    [ "$result" -eq 0 ] || docker compose logs --tail 30 frontend backend >&2
    docker rm -f "$project-proxy" "$project-decoy" "$project-filler" > /dev/null 2>&1
    docker compose down -v --remove-orphans > /dev/null 2>&1
    docker network rm "$shared" > /dev/null 2>&1
    rm -rf "$dir"
    exit "$result"
}
trap cleanup EXIT

expect() { # what, expected, actual
    if [ "$2" != "$3" ]; then
        echo "FAILED: $1: expected '$2', got '$3'" >&2
        exit 1
    fi
    echo "ok: $1"
}
contains() { # what, text to find, text
    case "$3" in
        *"$2"*) echo "ok: $1" ;;
        *) echo "FAILED: $1: '$2' is not in: $3" >&2; exit 1 ;;
    esac
}

echo "--- What is in the images"
files() { docker run --rm -u 0 --entrypoint find "$images-$1:$version" "${@:2}"; }
# Into a variable first. As an argument, a command that fails would look like one that finds nothing.
for image in backend frontend; do
    found=$(files "$image" / -xdev \( -name '.env*' -o -name .git \) -not -path '/proc/*')
    expect "no .env or git data in the $image" "" "$found"
done
expect "only the application in the backend" "/app /app/alembic /app/alembic.ini /app/app" \
    "$(files backend /app -maxdepth 1 | sort | xargs)"
found=$(files backend /opt/venv/bin /usr/local/bin /bin/ \
    \( -name 'uv*' -o -name 'pytest*' -o -name 'ruff*' \) -not -name 'uvicorn*')
expect "no development tools in the backend" "" "$found"
found=$(files frontend /usr/share/nginx/html \( -name '*.map' -o -name '*.ts*' -o -name '*test*' \))
expect "no tests or source maps in the frontend" "" "$found"

echo "--- A proxy that the web server refuses to trust"
for value in "" " , " traefik cafe '*' 0.0.0.0/0 ::/0 172.20.0.0/1 '172.20.0.0/16;' 999.1.1.1 1.2.3.4/99; do
    if output=$(docker run --rm --read-only --tmpfs /tmp -e "TRUSTED_PROXY=$value" \
        "$images-frontend:$version" nginx -e stderr -t 2>&1); then
        echo "FAILED: it accepts '$value'" >&2
        exit 1
    fi
    case "$output" in
        *TRUSTED_PROXY* | *set_real_ip_from*) echo "ok: '$value'" ;;
        *) echo "FAILED: '$value' is refused for another reason: $output" >&2; exit 1 ;;
    esac
done

echo "--- The start"
cp "$repo/deploy/compose.yml" "$dir/compose.yml"
cp "$repo/deploy/.env.example" "$dir/.env"
cd "$dir"
set_to() { sed -i "s|^$1=.*|$1=$2|" .env; }
set_to ISAPANTRY_VERSION "$version"
set_to LISTEN 127.0.0.1:18080
contains "nothing starts without a password" "POSTGRES_PASSWORD" "$(docker compose config -q 2>&1 || true)"
set_to POSTGRES_PASSWORD "$(openssl rand -hex 32)"
set_to TRUSTED_PROXY ""
contains "nothing starts without a proxy" "TRUSTED_PROXY" "$(docker compose config -q 2>&1 || true)"
set_to TRUSTED_PROXY gateway

up() { docker compose up -d --wait --quiet-pull "$@"; }
up --pull missing

# The worst kind of proxy that is still right: it keeps what the client sent and adds to it.
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost \
    -keyout key.pem -out cert.pem 2> /dev/null
chmod 644 key.pem
proxy() { # where the web server is, and the options for docker run
    cat > proxy.conf <<CONF
server {
    listen 18443 ssl;
    ssl_certificate /etc/proxy/cert.pem;
    ssl_certificate_key /etc/proxy/key.pem;
    location / {
        proxy_pass http://$1;
        proxy_pass_header Server;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    }
}
CONF
    docker rm -f "$project-proxy" > /dev/null 2>&1 || true
    docker run -d --name "$project-proxy" "${@:2}" \
        -v "$dir/proxy.conf:/etc/nginx/conf.d/default.conf:ro" \
        -v "$dir/cert.pem:/etc/proxy/cert.pem:ro" -v "$dir/key.pem:/etc/proxy/key.pem:ro" \
        "$proxy_image" > /dev/null
    for _ in $(seq 30); do
        curl -ksf -o /dev/null https://127.0.0.1:18443/healthz && return
        sleep 1
    done
    echo "FAILED: the proxy does not answer" >&2
    docker logs "$project-proxy" >&2
    exit 1
}
proxy 127.0.0.1:18080 --network host

site() { curl -ksS --max-time 20 "${@:2}" "https://127.0.0.1:18443$1"; }
code() { site "$1" -o /dev/null -w '%{http_code}' "${@:2}"; }
# The value of one header, and nothing when it is not there.
header() { site "$2" -o /dev/null -w "%header{$1}" "${@:3}"; }

echo "--- The web server"
page=$(site /)
contains "the page" '<div id="root">' "$page"
expect "a page of the application" "$page" "$(site /households/1)"
script=$(grep -o '/assets/[^"]*\.js' <<< "$page" | head -1)
expect "a script" 200 "$(code "$script")"
expect "a missing script" 404 "$(code /assets/gone.js)"
expect "a missing image" 404 "$(code /gone.png)"
expect "no service worker" 404 "$(code /sw.js)"
expect "the type of the manifest" application/manifest+json "$(header content-type /manifest.webmanifest)"
expect "the cache of a script" max-age=315360000 "$(header cache-control "$script")"
for file in / /households/1 /theme-init.js /manifest.webmanifest /favicon.svg; do
    expect "the cache of $file" no-cache "$(header cache-control "$file")"
done
expect "the cache of the API" no-store "$(header cache-control /api/v1/health)"
contains "a script is compressed" gzip "$(header content-encoding "$script" -H 'Accept-Encoding: gzip')"
for file in / "$script" /manifest.webmanifest /gone.png /healthz /api/v1/health /api/v1/auth/me; do
    for name in content-security-policy x-content-type-options x-frame-options referrer-policy \
        permissions-policy; do
        [ -n "$(header "$name" "$file")" ] || { echo "FAILED: $file has no $name" >&2; exit 1; }
    done
    expect "the headers of $file, without a version" nginx "$(header server "$file")"
done
expect "a redirect of the API stays on HTTPS" /api/v1/health "$(header location /api/v1/health/)"

echo "--- An account"
docker compose exec -T backend python -m app.cli init --email admin@example.com \
    --first-name Test --last-name Admin --password "correct horse battery"
login() { # email, password, and options for curl
    code /api/v1/auth/login -H 'X-CSRF-Token: 1' -H 'Content-Type: application/json' \
        -d "{\"email\": \"$1\", \"password\": \"$2\"}" "${@:3}"
}
expect "the admin logs in" 200 "$(login admin@example.com "correct horse battery" -c jar)"
contains "the cookie is only for HTTPS" TRUE "$(grep HttpOnly jar | cut -f 4)"
expect "the session works" 200 "$(code /api/v1/auth/me -b jar)"

echo "--- Who the client is"
failed_ips() { docker compose logs --no-log-prefix backend | sed -n 's/.*event=login_failed.* ip="\([^"]*\)".*/\1/p'; }
logged=0
# The address of the one failed login since the last time, so that an old line never counts.
new_ip() {
    local ips
    ips=$(failed_ips)
    seen=$(tail -n +$((logged + 1)) <<< "$ips" | xargs)
    logged=$(grep -c . <<< "$ips" || true)
}
spoof=(-H 'X-Forwarded-For: 203.0.113.9' -H 'X-Real-IP: 203.0.113.9' -H 'Forwarded: for=203.0.113.9')
login nobody@example.com wrong --interface 127.0.0.2 "${spoof[@]}" > /dev/null
new_ip
expect "a proxy on the host: the address of the client" 127.0.0.2 "$seen"
for i in $(seq 19); do
    login "nobody$i@example.com" wrong --interface 127.0.0.2 -H "X-Forwarded-For: 203.0.113.$i" > /dev/null
done
expect "the limit holds for an address that lies about itself" 429 \
    "$(login other@example.com wrong --interface 127.0.0.2 -H 'X-Forwarded-For: 203.0.113.77')"
expect "and nobody else is locked out" 401 "$(login other@example.com wrong --interface 127.0.0.3)"

# Somebody who goes around the proxy, from a container in place of another machine.
direct() { # network, and the address of the web server
    docker run --rm --network "$1" --entrypoint sh "$proxy_image" -c "
        ip -4 -o addr show eth0 | awk '{ sub(\"/.*\", \"\", \$4); print \$4 }'
        wget -q -O /dev/null --header 'X-CSRF-Token: 1' --header 'Content-Type: application/json' \
            --header 'X-Forwarded-For: 203.0.113.9' --header 'X-Real-IP: 203.0.113.9' \
            --post-data '{\"email\": \"direct@example.com\", \"password\": \"wrong\"}' \
            http://$2/api/v1/auth/login 2> /dev/null || true"
}
new_ip
own=$(direct "${project}_default" frontend:8080)
new_ip
expect "around the proxy: the address that it connects from" "$own" "$seen"

echo "--- A proxy in a container, and any user"
docker network create "$shared" > /dev/null
# Another application on the same network, with the most obvious name.
docker run -d --name "$project-decoy" --network "$shared" --network-alias backend \
    --network-alias db --network-alias redis "$proxy_image" > /dev/null
subnet=$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "$shared")
gateway=$(docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' "$shared")
set_to TRUSTED_PROXY "$subnet"
cat > compose.override.yml <<CONF
services:
  frontend:
    user: "12345:12345"
    ports: !reset []
    networks:
      default:
      proxy:
        aliases: [pantry]
  backend:
    user: "12345:12345"
networks:
  proxy:
    name: $shared
    external: true
CONF
up
# Not from `docker compose port`, which writes something else in every version when there is none.
expect "no published port" "{}" \
    "$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$(docker compose ps -q frontend)")"
proxy pantry:8080 --network "$shared" -p 127.0.0.1:18443:18443
expect "the session survived the restart" 200 "$(code /api/v1/auth/me -b jar)"
# The client gets in through the gateway of a network that is trusted as a whole. Its address is
# still the last one, and not what it wrote in front of that.
login nobody@example.com wrong "${spoof[@]}" > /dev/null
# The backend is a new container, with a new log.
logged=0
new_ip
expect "a proxy in a container: the address of the client" "$gateway" "$seen"
# The address of a container is not fixed. Something else takes this one while the proxy is away.
address() { docker inspect -f "{{(index .NetworkSettings.Networks \"$shared\").IPAddress}}" "$project-proxy"; }
before=$(address)
docker stop "$project-proxy" > /dev/null
docker run -d --name "$project-filler" --network "$shared" "$proxy_image" > /dev/null
docker start "$project-proxy" > /dev/null
[ "$before" != "$(address)" ] || { echo "FAILED: the proxy kept its address" >&2; exit 1; }
sleep 1
login nobody@example.com wrong "${spoof[@]}" > /dev/null
new_ip
expect "a proxy with another address: the address of the client" "$gateway" "$seen"
expect "and through it the backend answers" 200 "$(code /api/v1/auth/me -b jar)"

echo "--- A migration that fails"
# As after going back to a version that does not know the schema.
sql() { docker compose exec -T db psql -qtA -U isapantry -c "$1"; }
revision=$(sql "SELECT version_num FROM alembic_version")
sql "UPDATE alembic_version SET version_num = 'unknown'"
docker compose stop backend > /dev/null 2>&1
if output=$(timeout 60 docker compose run --rm -T backend 2>&1); then
    echo "FAILED: the backend started" >&2
    exit 1
fi
contains "the start stops" "Can't locate revision" "$output"
case "$output" in *"Uvicorn running"*) echo "FAILED: the server started" >&2; exit 1 ;; esac
sql "UPDATE alembic_version SET version_num = '$revision'"
up
expect "it works again afterwards, without a restart of the web server" 200 "$(code /api/v1/auth/me -b jar)"

echo "Everything is fine."
