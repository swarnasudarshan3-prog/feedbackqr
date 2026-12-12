"""FastAPI application entrypoint."""

import logging

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from app.config import settings
from app.exceptions import rate_limit_handler, register_exception_handlers
from app.rate_limit import limiter
from app.routers import analytics, auth, forms, public, responses, sentiment

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title=settings.APP_NAME, version="1.0.0")
app.state.limiter = limiter
register_exception_handlers(app)
app.add_exception_handler(RateLimitExceeded, rate_limit_handler)

app.add_middleware(SlowAPIMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    # Explicit list (a "*" wildcard is not honoured for credentialed requests by browsers).
    allow_headers=["Authorization", "Content-Type", "Accept", "X-Requested-With"],
)

# Module routers are registered here (pre-wired by the orchestrator, one line per module).
# Each module owns its routers/<name>.py file and must NOT edit this block.
# Routes are copied at include time, so this must stay BEFORE app.include_router(api_router).
api_router = APIRouter(prefix="/api/v1")
api_router.include_router(auth.router)
api_router.include_router(forms.router)
api_router.include_router(public.router)
api_router.include_router(responses.router)
api_router.include_router(sentiment.router)
api_router.include_router(analytics.router)
app.include_router(api_router)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "healthy"}
