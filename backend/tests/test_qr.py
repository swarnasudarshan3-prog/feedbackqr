"""QR endpoint and qr_service."""

import io
import re

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.models import Form
from app.services import form_service, qr_service
from tests.conftest import API


def url(form: Form) -> str:
    return f"{API}/forms/{form.id}/qr"


def test_png_default_512(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    r = client.get(url(form), headers=headers)
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/png"
    assert r.headers["cache-control"] == "private, max-age=60"
    assert r.content.startswith(b"\x89PNG")
    img = Image.open(io.BytesIO(r.content))
    assert img.size == (512, 512)


@pytest.mark.parametrize("size", [128, 300, 777, 1024])
def test_png_exact_size(client: TestClient, form: Form, headers: dict[str, str], size: int) -> None:
    r = client.get(url(form), params={"size": size}, headers=headers)
    assert Image.open(io.BytesIO(r.content)).size == (size, size)


def test_png_encodes_public_url(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    r = client.get(url(form), headers=headers)
    expected = qr_service.render_png(form_service.public_form_url(form.slug), 512)
    assert r.content == expected
    # a different slug must render a different code
    assert r.content != qr_service.render_png("http://localhost:3000/f/other", 512)


def test_svg(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    r = client.get(url(form), params={"format": "svg", "size": 256}, headers=headers)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("image/svg+xml")
    text = r.text
    assert "<svg" in text
    match = re.search(r'width="([\d.]+)"', text)
    assert match is not None and round(float(match.group(1))) == 256


@pytest.mark.parametrize(
    "params",
    [{"size": 127}, {"size": 1025}, {"size": "big"}, {"format": "gif"}, {"format": "PNG"}],
)
def test_qr_validation(
    client: TestClient, form: Form, headers: dict[str, str], params: dict[str, object]
) -> None:
    r = client.get(url(form), params=params, headers=headers)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_qr_requires_auth_and_ownership(
    client: TestClient, form: Form, other_headers: dict[str, str]
) -> None:
    assert client.get(url(form)).status_code == 401
    assert client.get(url(form), headers=other_headers).status_code == 404


def test_qr_service_media_types() -> None:
    data, media = qr_service.render_qr("https://example.com", "png", 200)
    assert media == "image/png" and data[:4] == b"\x89PNG"
    data, media = qr_service.render_qr("https://example.com", "svg", 200)
    assert media == "image/svg+xml" and b"<svg" in data


def test_qr_service_long_payload_still_exact_size() -> None:
    data = qr_service.render_png("https://example.com/" + "x" * 300, 128)
    assert Image.open(io.BytesIO(data)).size == (128, 128)
