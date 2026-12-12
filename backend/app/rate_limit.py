"""Shared slowapi limiter (separate module to avoid circular imports with main)."""

from slowapi import Limiter
from slowapi.util import get_remote_address

# Usage in a router: `@limiter.limit("10/minute")`; the endpoint must accept `request: Request`.
limiter = Limiter(key_func=get_remote_address, default_limits=[])
