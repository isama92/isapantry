"""Everything that talks to the OpenID Connect provider: where it is, the exchange of the code for
tokens, and the check of the ID token. Who may come in is decided in app/api/v1/sso.py.

Every failure is an OidcError. Its text goes to the log, so it never contains a token, a code, a
subject or an email address, and nothing that the provider wrote freely.

The metadata and the keys of the provider are fetched again for every login. A household does not
log in often, and new keys then work right away.
"""

import base64
import hashlib
import logging
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote_plus, urlencode

import httpx
from joserfc import jwt
from joserfc.errors import ClaimError, JoseError
from joserfc.jwk import JWKRegistry, KeySet
from pydantic import TypeAdapter, ValidationError

from app.core.config import settings
from app.core.security import generate_token
from app.schemas.user import NormalisedEmail

logger = logging.getLogger(__name__)

CALLBACK_PATH = "/api/v1/auth/oidc/callback"
SCOPES = "openid email"
TIMEOUT = 10.0  # seconds, for each step of a request
# For a clock that is a little off.
CLOCK_LEEWAY = 120  # seconds
# The width of the columns in `users`.
MAX_IDENTITY_LENGTH = 255

# Only signatures made with a private key of the provider. What the provider says it supports is not
# read, because "none" means no signature, and HS256 is made with a secret that both sides have.
ALGORITHMS = [
    *("RS256", "RS384", "RS512"),
    *("PS256", "PS384", "PS512"),
    *("ES256", "ES384", "ES512"),
    # The same signature twice. RFC 9864 replaces the first name by the second.
    *("EdDSA", "Ed25519"),
]

# The error codes of RFC 6749. Any other text from the provider stays out of the log.
KNOWN_ERRORS = frozenset(
    {
        "access_denied",
        "invalid_client",
        "invalid_grant",
        "invalid_request",
        "invalid_scope",
        "server_error",
        "temporarily_unavailable",
        "unauthorized_client",
        "unsupported_grant_type",
        "unsupported_response_type",
    }
)

_email = TypeAdapter(NormalisedEmail)


class OidcError(Exception):
    pass


@dataclass(frozen=True)
class OidcIdentity:
    """Who signed in at the provider. Issuer and subject together never change."""

    issuer: str
    subject: str
    # None unless the provider says that this address is verified.
    verified_email: str | None


@dataclass(frozen=True)
class LoginRequest:
    """Where to send the browser, and the two secrets that `complete` needs afterwards."""

    url: str
    nonce: str
    code_verifier: str


def oidc_configured() -> bool:
    return all(
        (
            settings.oidc_issuer,
            settings.oidc_client_id,
            settings.oidc_client_secret,
            settings.app_base_url,
        )
    )


def redirect_uri() -> str:
    """The address to register with the provider."""
    return f"{(settings.app_base_url or '').rstrip('/')}{CALLBACK_PATH}"


def known_error(error: object) -> str:
    """An error code of the provider, in a form that may be logged."""
    return error if isinstance(error, str) and error in KNOWN_ERRORS else "unknown error"


def _client() -> httpx.AsyncClient:
    # No redirects, because they would take the client secret or the access token along.
    return httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False)


async def _fetch(client: httpx.AsyncClient, what: str, method: str, url: str, **kwargs: Any) -> Any:
    """The JSON object in the answer. `what` names the request in the log."""
    try:
        response = await client.request(method, url, **kwargs)
    # A ValueError is a character that does not fit in a header.
    except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
        raise OidcError(f"{what}: {type(exc).__name__}") from exc
    try:
        body = response.json()
    except ValueError:
        body = None
    if response.status_code != httpx.codes.OK:
        error = known_error(body.get("error") if isinstance(body, dict) else None)
        raise OidcError(f"{what}: status {response.status_code}, {error}")
    if not isinstance(body, dict):
        raise OidcError(f"{what}: the answer is not a JSON object")
    return body


async def _discover(client: httpx.AsyncClient) -> dict[str, Any]:
    issuer = (settings.oidc_issuer or "").rstrip("/")
    metadata = await _fetch(client, "metadata", "GET", f"{issuer}/.well-known/openid-configuration")
    # People write the address with and without the slash at the end. The ID token is compared with
    # how the provider spells it.
    advertised = metadata.get("issuer")
    if not isinstance(advertised, str) or advertised.rstrip("/") != issuer:
        raise OidcError("metadata: the provider calls itself something else than OIDC_ISSUER")
    return metadata


def _endpoint(metadata: dict[str, Any], name: str) -> str:
    url = metadata.get(name)
    if not isinstance(url, str) or not url:
        raise OidcError(f"metadata: no {name}")
    if metadata["issuer"].startswith("https://") and not url.startswith("https://"):
        raise OidcError(f"metadata: {name} is not https")
    return url


async def begin(state: str) -> LoginRequest:
    async with _client() as client:
        metadata = await _discover(client)
    nonce = generate_token()
    code_verifier = generate_token()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest())
    query = urlencode(
        {
            "response_type": "code",
            "client_id": settings.oidc_client_id,
            "redirect_uri": redirect_uri(),
            "scope": SCOPES,
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge.rstrip(b"=").decode(),
            "code_challenge_method": "S256",
        }
    )
    endpoint = _endpoint(metadata, "authorization_endpoint")
    separator = "&" if "?" in endpoint else "?"
    return LoginRequest(f"{endpoint}{separator}{query}", nonce, code_verifier)


async def _exchange(
    client: httpx.AsyncClient, metadata: dict[str, Any], code: str, code_verifier: str
) -> dict[str, Any]:
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "code_verifier": code_verifier,
        "redirect_uri": redirect_uri(),
    }
    credentials = (settings.oidc_client_id or "", settings.oidc_client_secret or "")
    # A header is the default of the specification, and what a provider without this list expects.
    methods = metadata.get("token_endpoint_auth_methods_supported")
    auth = None
    if not isinstance(methods, list) or not methods or "client_secret_basic" in methods:
        auth = httpx.BasicAuth(*map(quote_plus, credentials))
    else:
        form["client_id"], form["client_secret"] = credentials
    endpoint = _endpoint(metadata, "token_endpoint")
    return await _fetch(client, "token exchange", "POST", endpoint, data=form, auth=auth)


def _usable_keys(published: dict[str, Any]) -> KeySet:
    """Without the keys that we cannot read, such as one with an unknown curve. The provider may
    have them for another application. A token signed with one of them is still refused."""
    entries = published.get("keys")
    keys = []
    for entry in entries if isinstance(entries, list) else []:
        try:
            keys.append(JWKRegistry.import_key(entry))
        except (JoseError, AttributeError, KeyError, TypeError, ValueError) as exc:
            logger.info("single sign-on skips a key of the provider: %s", type(exc).__name__)
    if not keys:
        raise OidcError("signing keys: none that can be used")
    return KeySet(keys)


async def _verify_id_token(
    client: httpx.AsyncClient, metadata: dict[str, Any], id_token: str, nonce: str
) -> dict[str, Any]:
    """The claims of the token, once its signature and everything it must say are checked."""
    published = await _fetch(client, "signing keys", "GET", _endpoint(metadata, "jwks_uri"))
    keys = _usable_keys(published)

    client_id = settings.oidc_client_id or ""
    registry = jwt.JWTClaimsRegistry(
        leeway=CLOCK_LEEWAY,
        iss={"essential": True, "value": metadata["issuer"]},
        aud={"essential": True, "values": [client_id]},
        nonce={"essential": True, "value": nonce},
        sub={"essential": True},
        exp={"essential": True},
        iat={"essential": True},
    )
    try:
        claims = jwt.decode(id_token, keys, algorithms=ALGORITHMS).claims
        registry.validate(claims)
    except ClaimError as exc:
        raise OidcError(f"ID token: {type(exc).__name__} for {exc.claim}") from exc
    except (JoseError, TypeError, ValueError) as exc:
        raise OidcError(f"ID token: {type(exc).__name__}") from exc

    # `azp` is the client that the token was made for. With only our name in the list of `aud`, it
    # could be a token that another application received.
    audience = claims["aud"]
    if "azp" not in claims and isinstance(audience, list) and len(audience) > 1:
        raise OidcError("ID token: several audiences and no azp")
    if claims.get("azp", client_id) != client_id:
        raise OidcError("ID token: azp is another client")
    return claims


async def _fetch_userinfo(
    client: httpx.AsyncClient, metadata: dict[str, Any], access_token: object, subject: str
) -> dict[str, Any]:
    try:
        info = await _fetch(
            client,
            "userinfo",
            "GET",
            _endpoint(metadata, "userinfo_endpoint"),
            headers={"Authorization": f"Bearer {access_token}"},
        )
    except OidcError as exc:
        # Only a first login needs the address, so a broken endpoint must not stop everybody else.
        logger.warning("single sign-on goes on without userinfo: %s", exc)
        return {}
    # This answer is not signed, so the subject is what ties it to the ID token.
    if info.get("sub") != subject:
        raise OidcError("userinfo: another subject than in the ID token")
    return info


def _verified_email(source: dict[str, Any]) -> str | None:
    """The address in the ID token or in userinfo, when that same source says it is verified.

    Exactly `true`, because "false" in quotes would count as true otherwise."""
    if source.get("email_verified") is not True:
        return None
    try:
        return _email.validate_python(source.get("email"))
    except ValidationError:
        return None


def _storable(text: str) -> bool:
    """Postgres takes neither of these, and JSON can contain both."""
    try:
        text.encode()
    except UnicodeEncodeError:
        return False
    return "\x00" not in text


async def complete(*, code: str, code_verifier: str, nonce: str) -> OidcIdentity:
    async with _client() as client:
        metadata = await _discover(client)
        tokens = await _exchange(client, metadata, code, code_verifier)
        id_token = tokens.get("id_token")
        if not isinstance(id_token, str):
            raise OidcError("token exchange: no ID token")
        claims = await _verify_id_token(client, metadata, id_token, nonce)

        issuer, subject = metadata["issuer"], claims["sub"]
        # Refused and not cut off, because a shorter subject could be somebody else.
        if not _storable(subject):
            raise OidcError("ID token: the subject is not a usable text")
        if max(len(issuer), len(subject)) > MAX_IDENTITY_LENGTH:
            raise OidcError("ID token: the issuer or the subject is too long")

        email = _verified_email(claims)
        # Some providers only send the address here.
        if email is None and metadata.get("userinfo_endpoint"):
            info = await _fetch_userinfo(client, metadata, tokens.get("access_token"), subject)
            email = _verified_email(info)
    return OidcIdentity(issuer=issuer, subject=subject, verified_email=email)
