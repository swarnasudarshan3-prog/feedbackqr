"""JWT hardening: pinned algorithm, required/validated claims, signature integrity."""

import base64
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pytest
from fastapi.testclient import TestClient

from app.auth.jwt import (
    ACCESS,
    JWT_AUDIENCE,
    JWT_ISSUER,
    REFRESH,
    create_access_token,
    create_refresh_token,
    decode_token,
)
from app.config import settings
from app.exceptions import UnauthorizedError
from tests.conftest import API

ME = f"{API}/auth/me"
KEY = settings.SECRET_KEY


def claims(**over: Any) -> dict[str, Any]:
    now = datetime.now(UTC)
    base: dict[str, Any] = {
        "sub": "1",
        "type": ACCESS,
        "iat": now,
        "exp": now + timedelta(minutes=5),
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
    }
    base.update(over)
    return {k: v for k, v in base.items() if v is not None}


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def forge(header: dict[str, Any], payload: dict[str, Any], signature: bytes = b"") -> str:
    def default(o: Any) -> int:
        return int(o.timestamp())

    h = b64(json.dumps(header).encode())
    p = b64(json.dumps(payload, default=default).encode())
    return f"{h}.{p}.{b64(signature)}"


def test_roundtrip_has_iss_aud_iat_exp() -> None:
    payload = decode_token(create_access_token(7), ACCESS)
    assert payload["sub"] == "7"
    assert payload["iss"] == "feedbackqr" and payload["aud"] == "feedbackqr-api"
    assert payload["iat"] and payload["exp"]


def test_refresh_tokens_carry_unique_jti() -> None:
    a, _ = create_refresh_token(1)
    b, _ = create_refresh_token(1)
    ja = decode_token(a, REFRESH)["jti"]
    jb = decode_token(b, REFRESH)["jti"]
    assert ja and jb and ja != jb and len(ja) == 32


def test_alg_none_rejected() -> None:
    token = forge({"alg": "none", "typ": "JWT"}, claims())
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


@pytest.mark.filterwarnings("ignore::jwt.warnings.InsecureKeyLengthWarning")
def test_hs512_rejected_even_with_correct_key() -> None:
    token = jwt.encode(claims(), KEY, algorithm="HS512")
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


def test_rs256_header_forgery_rejected() -> None:
    # Classic key-confusion attempt: RS256 header, signature garbage.
    token = forge({"alg": "RS256", "typ": "JWT"}, claims(), signature=b"x" * 64)
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


@pytest.mark.parametrize("missing", ["exp", "sub", "iat"])
def test_missing_required_claim_rejected(missing: str) -> None:
    token = jwt.encode(claims(**{missing: None}), KEY, algorithm="HS256")
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


@pytest.mark.parametrize("claim", ["iss", "aud"])
def test_missing_iss_or_aud_rejected(claim: str) -> None:
    token = jwt.encode(claims(**{claim: None}), KEY, algorithm="HS256")
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


def test_wrong_issuer_rejected() -> None:
    token = jwt.encode(claims(iss="someone-else"), KEY, algorithm="HS256")
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


def test_wrong_audience_rejected() -> None:
    token = jwt.encode(claims(aud="other-api"), KEY, algorithm="HS256")
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


def test_expired_rejected() -> None:
    now = datetime.now(UTC)
    token = jwt.encode(
        claims(iat=now - timedelta(hours=1), exp=now - timedelta(seconds=1)), KEY, algorithm="HS256"
    )
    with pytest.raises(UnauthorizedError):
        decode_token(token, ACCESS)


def test_tampered_signature_rejected() -> None:
    token = create_access_token(1)
    head, body, sig = token.split(".")
    flipped = ("A" if sig[0] != "A" else "B") + sig[1:]
    with pytest.raises(UnauthorizedError):
        decode_token(f"{head}.{body}.{flipped}", ACCESS)


def test_tampered_payload_rejected() -> None:
    token = create_access_token(1)
    head, _, sig = token.split(".")
    evil = b64(json.dumps(claims(sub="999"), default=lambda o: int(o.timestamp())).encode())
    with pytest.raises(UnauthorizedError):
        decode_token(f"{head}.{evil}.{sig}", ACCESS)


def test_wrong_type_rejected() -> None:
    with pytest.raises(UnauthorizedError):
        decode_token(create_access_token(1), REFRESH)


def test_external_response_unchanged_for_bad_tokens(client: TestClient) -> None:
    bad = forge({"alg": "none", "typ": "JWT"}, claims())
    r = client.get(ME, headers={"Authorization": f"Bearer {bad}"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"
    assert r.headers["www-authenticate"] == "Bearer"
