"""Outgoing email (SMTP). Used only for password reset links."""

import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.config import settings

logger = logging.getLogger(__name__)

_SMTP_TIMEOUT_SECONDS = 15


def build_reset_message(to_address: str, link: str) -> EmailMessage:
    message = EmailMessage()
    message["Subject"] = f"Reset your {settings.APP_NAME} password"
    message["From"] = settings.SMTP_FROM
    message["To"] = to_address
    message.set_content(
        "Someone asked to reset the password for your account.\n\n"
        f"Open this link to choose a new password (it works once and expires in "
        f"{settings.PASSWORD_RESET_EXPIRE_MINUTES} minutes):\n\n{link}\n\n"
        "If you did not ask for this, ignore this email: your password stays the same."
    )
    return message


def send_password_reset_email(to_address: str, link: str) -> bool:
    """Send the reset link. Never raises and never logs the address or the link."""
    if not settings.smtp_configured:
        logger.warning("password reset requested but SMTP is not configured; no email sent")
        return False
    message = build_reset_message(to_address, link)
    try:
        context = ssl.create_default_context()
        if settings.SMTP_PORT == 465:
            server: smtplib.SMTP = smtplib.SMTP_SSL(
                settings.SMTP_HOST,
                settings.SMTP_PORT,
                timeout=_SMTP_TIMEOUT_SECONDS,
                context=context,
            )
        else:
            server = smtplib.SMTP(
                settings.SMTP_HOST, settings.SMTP_PORT, timeout=_SMTP_TIMEOUT_SECONDS
            )
        with server:
            if settings.SMTP_PORT != 465:
                server.starttls(context=context)
            if settings.SMTP_USERNAME:
                server.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
            server.send_message(message)
    except (smtplib.SMTPException, OSError) as exc:
        logger.error("password reset email failed: %s", type(exc).__name__)
        return False
    return True
