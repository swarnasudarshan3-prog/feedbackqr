"""Application settings loaded from environment variables / .env."""

import logging
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

logger = logging.getLogger(__name__)

_PLACEHOLDER_MARKERS = (
    "change-me",
    "changeme",
    "your-secret",
    "secret-key",
    "placeholder",
    "example",
)
# An ANTHROPIC_API_KEY containing one of these is a template value copied from an example file,
# not a real key: treat it as "not configured" so customer text is never sent with a bogus key.
_API_KEY_PLACEHOLDER_MARKERS = (
    "your-",
    "your_",
    "change-me",
    "changeme",
    "placeholder",
    "example",
    "xxxx",
    "<",
    "...",
)
_MIN_SECRET_LENGTH = 32
_LENIENT_ENVIRONMENTS = ("development", "test")


def _is_real_credential(value: str) -> bool:
    """True for a non-empty value that is not an obvious template placeholder."""
    lowered = value.strip().lower()
    return bool(lowered) and not any(marker in lowered for marker in _API_KEY_PLACEHOLDER_MARKERS)


class Settings(BaseSettings):
    """Typed settings. Secrets come only from the environment, never from code."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        # never echo input (it contains SECRET_KEY) in validation errors
        hide_input_in_errors=True,
    )

    APP_NAME: str = "FeedbackQR"
    # development | test | production. Anything but development/test enforces a strong SECRET_KEY.
    ENVIRONMENT: str = "development"
    DATABASE_URL: str
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    # auto = Secure cookie unless ENVIRONMENT is development/test (plain-http local dev).
    REFRESH_COOKIE_SECURE: Literal["auto", "true", "false"] = "auto"
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    FRONTEND_URL: str = "http://localhost:3000"
    # Accepts a JSON list or a comma-separated string in the environment.
    ALLOWED_ORIGINS: Annotated[list[str], NoDecode] = ["http://localhost:3000"]
    ANTHROPIC_API_KEY: str = ""
    SENTIMENT_MODEL: str = "claude-haiku-5-5"
    # Max model calls per owner per UTC day (cost control). Must be >= 1: there is no "unlimited".
    ANALYSIS_DAILY_CAP_PER_USER: int = Field(default=500, ge=1)
    # Password reset: link lifetime, and the SMTP server used to email it. Leave SMTP_HOST or
    # SMTP_FROM empty to disable sending (the endpoint still answers the same generic 202).
    PASSWORD_RESET_EXPIRE_MINUTES: int = Field(default=30, ge=5, le=1440)
    SMTP_HOST: str = ""
    SMTP_PORT: int = Field(default=587, ge=1, le=65535)  # 587 = STARTTLS, 465 = implicit TLS
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def _parse_origins(cls, value: object) -> object:
        if isinstance(value, str):
            raw = value.strip()
            if raw.startswith("["):
                import json

                return json.loads(raw)
            return [item.strip() for item in raw.split(",") if item.strip()]
        return value

    @field_validator("ALLOWED_ORIGINS")
    @classmethod
    def _no_wildcard_origin(cls, value: list[str]) -> list[str]:
        # Credentialed CORS (the refresh cookie) must never be opened to every origin.
        if any(item.strip() == "*" for item in value):
            raise ValueError("ALLOWED_ORIGINS must list explicit origins, never '*'")
        return value

    @property
    def refresh_cookie_secure(self) -> bool:
        """Whether the refresh cookie carries the Secure flag."""
        if self.REFRESH_COOKIE_SECURE == "auto":
            return self.ENVIRONMENT.strip().lower() not in _LENIENT_ENVIRONMENTS
        return self.REFRESH_COOKIE_SECURE == "true"

    @property
    def anthropic_key_configured(self) -> bool:
        """True only for a non-empty key that is not an obvious template placeholder."""
        return _is_real_credential(self.ANTHROPIC_API_KEY)

    @property
    def google_oauth_configured(self) -> bool:
        """True only when BOTH Google credentials are set and neither is a template placeholder."""
        return _is_real_credential(self.GOOGLE_CLIENT_ID) and _is_real_credential(
            self.GOOGLE_CLIENT_SECRET
        )

    @property
    def smtp_configured(self) -> bool:
        """True only when a real SMTP host and sender address are set."""
        return _is_real_credential(self.SMTP_HOST) and _is_real_credential(self.SMTP_FROM)

    @model_validator(mode="after")
    def _check_secret_key(self) -> "Settings":
        lowered = self.SECRET_KEY.lower()
        weak = len(self.SECRET_KEY) < _MIN_SECRET_LENGTH or any(
            marker in lowered for marker in _PLACEHOLDER_MARKERS
        )
        if not weak:
            return self
        message = (
            f"SECRET_KEY is a placeholder or shorter than {_MIN_SECRET_LENGTH} characters; "
            'generate one with: python -c "import secrets; print(secrets.token_urlsafe(48))"'
        )
        if self.ENVIRONMENT.strip().lower() in _LENIENT_ENVIRONMENTS:
            logger.warning("%s (tolerated because ENVIRONMENT=%s)", message, self.ENVIRONMENT)
            return self
        raise ValueError(message)


settings = Settings()  # type: ignore[call-arg]
