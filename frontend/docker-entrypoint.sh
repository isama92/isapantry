#!/bin/sh
# Writes down which proxy may say who the client is, and then starts nginx.
#
# The login limit counts per address. Trusting too much lets people choose their own address,
# and trusting too little gives everybody the address of the proxy.
set -euf

conf=/tmp/trusted-proxy.conf
: > "$conf"

refuse() {
    echo "entrypoint: TRUSTED_PROXY: $1" >&2
    exit 1
}

for address in $(echo "${TRUSTED_PROXY:-}" | tr ',' ' '); do
    if [ "$address" = gateway ]; then
        # Where a connection to a published port comes from when it starts on the host itself.
        address=$(ip route | awk '$1 == "default" { print $3; exit }')
        [ -n "$address" ] || refuse "this container has no gateway, so give the address of the proxy"
    fi
    # No names, because nginx would look one up once and keep that address.
    echo "$address" | grep -Eq '^([0-9]+(\.[0-9]+){3}|[0-9a-fA-F.]*:[0-9a-fA-F:.]+)(/[0-9]+)?$' ||
        refuse "'$address' is not an IP address or a network"
    # A digit that got lost, as in 172.20.0.0/1, would trust half of the internet.
    ! echo "$address" | grep -Eq '/0*[0-7]$' || refuse "'$address' is far too large for a proxy"
    echo "set_real_ip_from $address;" >> "$conf"
    echo "entrypoint: $address may say who the client is, in X-Forwarded-For"
done

[ -s "$conf" ] || refuse "it is missing. Give the address or the network of the proxy in front"

exec "$@"
