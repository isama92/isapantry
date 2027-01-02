"""A provider for the tests, with a real key. It answers in place of the network, so everything in
app/core/oidc.py runs, the HTTP client included."""

import base64
import hashlib
import json
import time
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from joserfc import jws
from joserfc.jwk import RSAKey

from app.core.config import settings

ISSUER = "https://auth.example.com/application/o/isapantry/"
BASE_URL = "https://pantry.example.com"
CLIENT_ID = "isapantry-client"
CLIENT_SECRET = "a secret/with+signs"
KEY = RSAKey.generate_key(2048, parameters={"kid": "first"})
OTHER_KEY = RSAKey.generate_key(2048, parameters={"kid": "first"})


@dataclass
class Provider:
    """Change a field to make it misbehave."""

    metadata: dict[str, object] = field(
        default_factory=lambda: {
            "issuer": ISSUER,
            "authorization_endpoint": "https://auth.example.com/authorize",
            "token_endpoint": "https://auth.example.com/token",
            "jwks_uri": "https://auth.example.com/jwks",
            "userinfo_endpoint": "https://auth.example.com/userinfo",
        }
    )
    claims: dict[str, object] = field(default_factory=dict)
    header: dict[str, object] = field(default_factory=lambda: {"alg": "RS256", "kid": "first"})
    signing_key: object = field(default_factory=lambda: KEY)
    published: object = field(default_factory=lambda: {"keys": [KEY.as_dict(private=False)]})
    userinfo: dict[str, object] = field(default_factory=lambda: {"sub": "subject-1"})
    # An answer, or an exception, instead of the normal one. Keyed by the last part of the path.
    broken: dict[str, httpx.Response | Exception] = field(default_factory=dict)
    nonce: str = ""
    challenge: str = ""
    requests: list[httpx.Request] = field(default_factory=list)

    def authorize(self, url: str) -> dict[str, str]:
        """What the browser does at the provider. Returns the query it arrived with."""
        query = {key: values[0] for key, values in parse_qs(urlsplit(url).query).items()}
        self.nonce, self.challenge = query["nonce"], query["code_challenge"]
        return query

    def id_token(self) -> str:
        now = int(time.time())
        claims = {
            "iss": ISSUER,
            "sub": "subject-1",
            "aud": CLIENT_ID,
            "exp": now + 300,
            "iat": now,
            "nonce": self.nonce,
            "email": "member@example.com",
            "email_verified": True,
        } | self.claims
        claims = {key: value for key, value in claims.items() if value is not None}
        # Not jwt.encode, which cannot write every text that JSON allows.
        payload = json.dumps(claims).encode()
        return jws.serialize_compact(
            self.header, payload, self.signing_key, algorithms=[self.header["alg"]]
        )

    def asked(self, name: str) -> list[httpx.Request]:
        return [request for request in self.requests if request.url.path.endswith(name)]

    async def answer(self, request: httpx.Request) -> httpx.Response:
        await request.aread()
        self.requests.append(request)
        name = request.url.path.rsplit("/", 1)[-1]
        if problem := self.broken.get(name):
            if isinstance(problem, Exception):
                raise problem
            return problem
        if name == "token":
            return self._token(request)
        bodies = {
            "openid-configuration": self.metadata,
            "jwks": self.published,
            "userinfo": self.userinfo,
        }
        return httpx.Response(200, json=bodies[name])

    def _token(self, request: httpx.Request) -> httpx.Response:
        verifier = parse_qs(request.content.decode())["code_verifier"][0]
        digest = hashlib.sha256(verifier.encode()).digest()
        if base64.urlsafe_b64encode(digest).rstrip(b"=").decode() != self.challenge:
            return httpx.Response(400, json={"error": "invalid_grant"})
        return httpx.Response(200, json={"id_token": self.id_token(), "access_token": "access-1"})


def configure(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "app_base_url", BASE_URL)
    monkeypatch.setattr(settings, "oidc_issuer", ISSUER)
    monkeypatch.setattr(settings, "oidc_client_id", CLIENT_ID)
    monkeypatch.setattr(settings, "oidc_client_secret", CLIENT_SECRET)
