"""The protocol of single sign-on, with a real key and signed tokens. Who may come in is tested in
test_sso.py."""

import base64
import time
from urllib.parse import parse_qs, quote_plus

import httpx
import pytest
from joserfc import jws
from joserfc.jwk import ECKey, OctKey, OKPKey

from app.core import oidc
from app.core.config import settings
from app.core.oidc import OidcError, OidcIdentity
from tests.oidc_provider import (
    BASE_URL,
    CLIENT_ID,
    CLIENT_SECRET,
    ISSUER,
    KEY,
    OTHER_KEY,
    Provider,
)

METADATA = "openid-configuration"


async def run(provider: Provider) -> OidcIdentity:
    request = await oidc.begin("the-state")
    provider.authorize(request.url)
    return await oidc.complete(
        code="the-code", code_verifier=request.code_verifier, nonce=request.nonce
    )


async def test_the_whole_exchange(provider: Provider) -> None:
    assert await run(provider) == OidcIdentity(ISSUER, "subject-1", "member@example.com")

    (token_request,) = provider.asked("/token")
    assert token_request.method == "POST"
    form = {key: values[0] for key, values in parse_qs(token_request.content.decode()).items()}
    assert form.pop("code_verifier")
    assert form == {
        "grant_type": "authorization_code",
        "code": "the-code",
        "redirect_uri": f"{BASE_URL}/api/v1/auth/oidc/callback",
    }
    credentials = f"{CLIENT_ID}:{quote_plus(CLIENT_SECRET)}".encode()
    expected = f"Basic {base64.b64encode(credentials).decode()}"
    assert token_request.headers["Authorization"] == expected


async def test_the_login_request(provider: Provider) -> None:
    request = await oidc.begin("the-state")

    query = provider.authorize(request.url)
    # The challenge is compared with the verifier by the provider, in `_token`.
    assert len(query.pop("code_challenge")) == 43
    assert query == {
        "response_type": "code",
        "client_id": CLIENT_ID,
        "redirect_uri": f"{BASE_URL}/api/v1/auth/oidc/callback",
        "scope": "openid email",
        "state": "the-state",
        "nonce": request.nonce,
        "code_challenge_method": "S256",
    }
    assert request.code_verifier not in request.url
    assert len(request.code_verifier) >= 43
    again = await oidc.begin("the-state")
    assert again.nonce != request.nonce
    assert again.code_verifier != request.code_verifier


async def test_the_authorization_endpoint_keeps_its_own_query(provider: Provider) -> None:
    provider.metadata["authorization_endpoint"] = "https://auth.example.com/authorize?tenant=1"

    assert "/authorize?tenant=1&response_type=code&" in (await oidc.begin("s")).url


async def test_another_verifier_is_refused(provider: Provider) -> None:
    request = await oidc.begin("the-state")
    provider.authorize(request.url)

    with pytest.raises(OidcError, match="token exchange: status 400, invalid_grant"):
        await oidc.complete(code="c", code_verifier="x" * 43, nonce=request.nonce)


async def test_the_secret_goes_in_the_form_when_the_provider_wants_that(
    provider: Provider,
) -> None:
    provider.metadata["token_endpoint_auth_methods_supported"] = ["client_secret_post"]

    await run(provider)

    (request,) = provider.asked("/token")
    form = parse_qs(request.content.decode())
    assert (form["client_id"], form["client_secret"]) == ([CLIENT_ID], [CLIENT_SECRET])
    assert "Authorization" not in request.headers


@pytest.mark.parametrize("methods", [None, [], 5, "client_secret_post"])
async def test_the_secret_goes_in_a_header_otherwise(provider: Provider, methods: object) -> None:
    provider.metadata["token_endpoint_auth_methods_supported"] = methods

    await run(provider)

    assert provider.asked("/token")[0].headers["Authorization"].startswith("Basic ")


async def test_every_request_has_a_timeout(provider: Provider) -> None:
    provider.claims = {"email_verified": None}

    await run(provider)

    assert {request.url.path.rsplit("/", 1)[-1] for request in provider.requests} == {
        METADATA,
        "token",
        "jwks",
        "userinfo",
    }
    for request in provider.requests:
        assert set(request.extensions["timeout"].values()) == {oidc.TIMEOUT}


@pytest.mark.parametrize("name", [METADATA, "token", "jwks"])
async def test_a_redirect_is_not_followed(provider: Provider, name: str) -> None:
    provider.broken[name] = httpx.Response(307, headers={"Location": "https://evil.example/"})

    with pytest.raises(OidcError, match="status 307"):
        await run(provider)

    assert all(request.url.host == "auth.example.com" for request in provider.requests)


# --- The signature ---


async def test_a_token_signed_with_another_key_is_refused(provider: Provider) -> None:
    provider.signing_key = OTHER_KEY

    with pytest.raises(OidcError, match="BadSignatureError"):
        await run(provider)


async def test_an_unknown_key_id_is_refused(provider: Provider) -> None:
    provider.header["kid"] = "second"

    with pytest.raises(OidcError, match="InvalidKeyIdError"):
        await run(provider)


async def test_a_new_key_works_right_away(provider: Provider) -> None:
    await run(provider)
    provider.signing_key = OTHER_KEY
    provider.published = {"keys": [OTHER_KEY.as_dict(private=False)]}

    assert (await run(provider)).subject == "subject-1"


async def test_an_elliptic_curve_key_works(provider: Provider) -> None:
    key = ECKey.generate_key("P-256", parameters={"kid": "first"})
    provider.signing_key, provider.header["alg"] = key, "ES256"
    provider.published = {"keys": [key.as_dict(private=False)]}

    assert (await run(provider)).subject == "subject-1"


@pytest.mark.filterwarnings("ignore:EdDSA is deprecated")
@pytest.mark.parametrize("algorithm", ["EdDSA", "Ed25519"])
async def test_an_edwards_curve_key_works_under_both_names(
    provider: Provider, algorithm: str
) -> None:
    key = OKPKey.generate_key("Ed25519", parameters={"kid": "first"})
    provider.signing_key, provider.header["alg"] = key, algorithm
    provider.published = {"keys": [key.as_dict(private=False)]}

    assert (await run(provider)).subject == "subject-1"


UNUSABLE_KEYS = [
    {"kty": "EC", "crv": "BP-256", "x": "AA", "y": "AA", "kid": "odd"},
    {"kty": "RSA", "kid": "odd"},
    {"kty": "unknown", "kid": "odd"},
    {"kid": "odd"},
    "text",
    5,
    None,
]


@pytest.mark.parametrize("odd", UNUSABLE_KEYS, ids=str)
async def test_a_key_that_cannot_be_used_does_not_stop_the_others(
    provider: Provider, odd: object
) -> None:
    provider.published = {"keys": [odd, KEY.as_dict(private=False)]}

    assert (await run(provider)).subject == "subject-1"


async def test_without_any_usable_key_the_token_is_refused(provider: Provider) -> None:
    provider.published = {"keys": UNUSABLE_KEYS}

    with pytest.raises(OidcError, match="signing keys: none that can be used"):
        await run(provider)


@pytest.mark.filterwarnings("ignore:JWS algorithm .none. is deprecated")
async def test_an_unsigned_token_is_refused(provider: Provider) -> None:
    provider.metadata["id_token_signing_alg_values_supported"] = ["none"]
    provider.header["alg"] = "none"

    with pytest.raises(OidcError, match="ID token: UnsupportedAlgorithmError"):
        await run(provider)


async def test_a_token_signed_with_a_shared_secret_is_refused(provider: Provider) -> None:
    """Also when the provider publishes that secret as a key, so that only the list of algorithms
    stands in the way."""
    secret = OctKey.import_key("a" * 32, {"kid": "first"})
    provider.metadata["id_token_signing_alg_values_supported"] = ["HS256"]
    provider.signing_key, provider.header["alg"] = secret, "HS256"
    provider.published = {"keys": [secret.as_dict(private=True)]}

    with pytest.raises(OidcError, match="ID token: UnsupportedAlgorithmError"):
        await run(provider)


async def test_a_strange_header_is_refused(
    provider: Provider, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider.nonce = "n"
    _, payload, signature = provider.id_token().split(".")
    header = base64.urlsafe_b64encode(b'{"alg":"RS256","kid":"first","crit":5}').decode()
    token = f"{header.rstrip('=')}.{payload}.{signature}"
    monkeypatch.setattr(provider, "id_token", lambda: token)

    with pytest.raises(OidcError, match="ID token: "):
        await run(provider)


# --- The claims ---


@pytest.mark.parametrize(
    ("claims", "problem"),
    [
        ({"iss": "https://evil.example"}, "InvalidClaimError for iss"),
        ({"iss": None}, "MissingClaimError for iss"),
        ({"aud": "another-client"}, "InvalidClaimError for aud"),
        ({"aud": None}, "MissingClaimError for aud"),
        ({"exp": int(time.time()) - 3600}, "ExpiredTokenError for exp"),
        ({"exp": None}, "MissingClaimError for exp"),
        ({"iat": int(time.time()) + 3600}, "InvalidClaimError for iat"),
        ({"iat": None}, "MissingClaimError for iat"),
        ({"nonce": "of another login"}, "InvalidClaimError for nonce"),
        ({"nonce": None}, "MissingClaimError for nonce"),
        ({"sub": None}, "MissingClaimError for sub"),
        ({"sub": ""}, "for sub"),
        ({"sub": 12}, "for sub"),
        ({"sub": "a\x00b"}, "subject is not a usable text"),
        ({"sub": "a\ud800b"}, "subject is not a usable text"),
        ({"sub": "s" * 256}, "too long"),
        # Made for another application, which could have passed it on.
        ({"aud": [CLIENT_ID, "another-client"]}, "several audiences and no azp"),
        ({"aud": [CLIENT_ID, "another-client"], "azp": "another-client"}, "azp is another"),
        ({"azp": "another-client"}, "azp is another client"),
    ],
)
async def test_a_wrong_claim_is_refused(
    provider: Provider, claims: dict[str, object], problem: str
) -> None:
    provider.claims = claims

    with pytest.raises(OidcError, match=problem):
        await run(provider)


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": [CLIENT_ID]},
        {"azp": CLIENT_ID},
        {"aud": [CLIENT_ID, "another-client"], "azp": CLIENT_ID},
        # A clock that is a little off.
        {"exp": int(time.time()) - 30},
        {"sub": "s" * 255},
    ],
)
async def test_an_unusual_but_valid_token_is_accepted(
    provider: Provider, claims: dict[str, object]
) -> None:
    provider.claims = claims

    assert (await run(provider)).issuer == ISSUER


async def test_an_issuer_that_does_not_fit_is_refused(
    provider: Provider, monkeypatch: pytest.MonkeyPatch
) -> None:
    issuer = "https://auth.example.com/" + "i" * 255
    monkeypatch.setattr(settings, "oidc_issuer", issuer)
    provider.metadata["issuer"] = provider.claims["iss"] = issuer

    with pytest.raises(OidcError, match="too long"):
        await run(provider)


@pytest.mark.parametrize("payload", [b"null", b"[]", b"not json"])
async def test_a_signed_payload_must_be_an_object(
    provider: Provider, monkeypatch: pytest.MonkeyPatch, payload: bytes
) -> None:
    token = jws.serialize_compact({"alg": "RS256", "kid": "first"}, payload, KEY)
    monkeypatch.setattr(provider, "id_token", lambda: token)

    with pytest.raises(OidcError, match="InvalidPayloadError"):
        await run(provider)


# --- The email address ---


@pytest.mark.parametrize("verified", [None, False, "true", "false", 1])
async def test_an_address_counts_only_when_it_is_verified(
    provider: Provider, verified: object
) -> None:
    provider.claims = {"email_verified": verified}
    provider.userinfo |= {"email": "member@example.com"}
    if verified is not None:
        provider.userinfo |= {"email_verified": verified}

    assert (await run(provider)).verified_email is None


async def test_the_address_can_come_from_userinfo(provider: Provider) -> None:
    provider.claims = {"email": None, "email_verified": None}
    provider.userinfo |= {"email": "Member@Example.com", "email_verified": True}

    assert (await run(provider)).verified_email == "member@example.com"
    (request,) = provider.asked("/userinfo")
    assert request.headers["Authorization"] == "Bearer access-1"


@pytest.mark.parametrize(
    ("claims", "userinfo"),
    [
        ({"email": None}, {"email": "victim@example.com"}),
        ({"email": None}, {"email": "victim@example.com", "email_verified": False}),
        ({"email_verified": None}, {"email_verified": True}),
    ],
)
async def test_an_address_and_its_confirmation_are_never_mixed(
    provider: Provider, claims: dict[str, object], userinfo: dict[str, object]
) -> None:
    """One of the two has the address, and the other one says that it is verified."""
    provider.claims = claims
    provider.userinfo |= userinfo

    assert (await run(provider)).verified_email is None


@pytest.mark.parametrize("email", ["not an address", "a\x00b@example.com", 5, ["a@example.com"]])
async def test_an_impossible_address_is_ignored(provider: Provider, email: object) -> None:
    provider.claims = {"email": email}

    assert (await run(provider)).verified_email is None


@pytest.mark.parametrize("info", [{"sub": "somebody-else"}, {}])
async def test_userinfo_must_be_about_the_same_person(
    provider: Provider, info: dict[str, object]
) -> None:
    provider.claims = {"email_verified": None}
    provider.userinfo = info | {"email": "victim@example.com", "email_verified": True}

    with pytest.raises(OidcError, match="another subject"):
        await run(provider)


@pytest.mark.parametrize(
    "problem", [httpx.Response(500), httpx.Response(200, json=[]), httpx.ReadTimeout("slow")]
)
async def test_a_login_goes_on_without_userinfo(
    provider: Provider, problem: httpx.Response | Exception
) -> None:
    provider.claims = {"email_verified": None}
    provider.broken["userinfo"] = problem

    assert await run(provider) == OidcIdentity(ISSUER, "subject-1", None)


async def test_a_provider_without_userinfo(provider: Provider) -> None:
    provider.claims = {"email_verified": None}
    del provider.metadata["userinfo_endpoint"]

    assert (await run(provider)).verified_email is None


# --- A provider that does not work ---


@pytest.mark.parametrize("name", [METADATA, "token", "jwks"])
@pytest.mark.parametrize(
    "problem",
    [
        httpx.ConnectError("refused"),
        httpx.ReadTimeout("slow"),
        httpx.InvalidURL("too long"),
        UnicodeEncodeError("ascii", "é", 0, 1, "a header"),
        httpx.Response(502, text="<html>"),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, json=[]),
        httpx.Response(200, json={}),
        httpx.Response(200, json={"keys": "text", "issuer": 5, "id_token": 5}),
        httpx.Response(200, json={"keys": [], "id_token": "not a token"}),
    ],
    ids=lambda problem: repr(problem)[:30],
)
async def test_a_broken_answer_is_always_an_oidc_error(
    provider: Provider, name: str, problem: httpx.Response | Exception
) -> None:
    provider.broken[name] = problem

    with pytest.raises(OidcError):
        await run(provider)


async def test_the_provider_must_be_the_configured_one(provider: Provider) -> None:
    provider.metadata["issuer"] = "https://evil.example"

    with pytest.raises(OidcError, match="something else than OIDC_ISSUER"):
        await oidc.begin("s")


@pytest.mark.parametrize("configured", [ISSUER, ISSUER.rstrip("/")])
async def test_a_slash_at_the_end_of_the_issuer_does_not_matter(
    provider: Provider, monkeypatch: pytest.MonkeyPatch, configured: str
) -> None:
    monkeypatch.setattr(settings, "oidc_issuer", configured)

    # As the provider writes it, because that is what the link of a user is found by.
    assert (await run(provider)).issuer == ISSUER
    assert str(provider.requests[0].url) == f"{ISSUER}.well-known/openid-configuration"


@pytest.mark.parametrize("name", ["authorization_endpoint", "token_endpoint", "jwks_uri"])
@pytest.mark.parametrize("url", [None, 5, "", "http://auth.example.com/x"])
async def test_an_endpoint_must_be_there_and_be_as_safe_as_the_issuer(
    provider: Provider, name: str, url: object
) -> None:
    provider.metadata[name] = url

    with pytest.raises(OidcError, match=name):
        await run(provider)


async def test_plain_http_works_for_development(
    provider: Provider, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider.metadata = {
        key: str(value).replace("https://", "http://") for key, value in provider.metadata.items()
    }
    monkeypatch.setattr(settings, "oidc_issuer", provider.metadata["issuer"])
    provider.claims = {"iss": provider.metadata["issuer"]}

    assert (await run(provider)).subject == "subject-1"


async def test_what_the_provider_writes_is_not_repeated(provider: Provider) -> None:
    provider.broken["token"] = httpx.Response(400, json={"error": "member@example.com"})

    with pytest.raises(OidcError) as refused:
        await run(provider)

    assert str(refused.value) == "token exchange: status 400, unknown error"


@pytest.mark.parametrize(
    "missing", ["app_base_url", "oidc_issuer", "oidc_client_id", "oidc_client_secret"]
)
def test_it_needs_every_setting(
    provider: Provider, monkeypatch: pytest.MonkeyPatch, missing: str
) -> None:
    assert oidc.oidc_configured()

    monkeypatch.setattr(settings, missing, "")

    assert not oidc.oidc_configured()


def test_the_redirect_address_has_no_double_slash(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "app_base_url", f"{BASE_URL}/")

    assert oidc.redirect_uri() == f"{BASE_URL}/api/v1/auth/oidc/callback"
