"""QR code rendering (PNG via qrcode + Pillow, SVG via segno)."""

import io
import logging
from typing import Literal

import qrcode
import segno
from PIL import Image
from qrcode.constants import ERROR_CORRECT_M

logger = logging.getLogger(__name__)

QrFormat = Literal["png", "svg"]
QR_BORDER = 2

MEDIA_TYPES: dict[str, str] = {"png": "image/png", "svg": "image/svg+xml"}


def render_png(data: str, size: int) -> bytes:
    """Render `data` as a PNG that is exactly `size` x `size` pixels."""
    qr = qrcode.QRCode(
        error_correction=ERROR_CORRECT_M, box_size=1, border=QR_BORDER
    )
    qr.add_data(data)
    qr.make(fit=True)
    total_modules = qr.modules_count + 2 * QR_BORDER
    qr.box_size = max(1, size // total_modules)
    pil_image: Image.Image = qr.make_image(fill_color="black", back_color="white").get_image()
    pil_image = pil_image.convert("RGB")
    if pil_image.size != (size, size):
        pil_image = pil_image.resize((size, size), Image.Resampling.NEAREST)
    buffer = io.BytesIO()
    pil_image.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def render_svg(data: str, size: int) -> bytes:
    """Render `data` as an SVG whose width/height are `size` px."""
    qr = segno.make(data, error="m", micro=False)
    width, _ = qr.symbol_size(scale=1, border=QR_BORDER)
    buffer = io.BytesIO()
    qr.save(
        buffer,
        kind="svg",
        scale=size / width,
        border=QR_BORDER,
        dark="#000000",
        light="#ffffff",
    )
    return buffer.getvalue()


def render_qr(data: str, fmt: QrFormat, size: int) -> tuple[bytes, str]:
    """Return (image bytes, media type) for the requested format."""
    content = render_png(data, size) if fmt == "png" else render_svg(data, size)
    return content, MEDIA_TYPES[fmt]
