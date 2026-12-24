import logging
import math
import os
import re
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse
from db.timescale import init_db
from routers import assets, backtest, correlations, pairs, macro, portfolio, uploads

logger = logging.getLogger("uvicorn.error")

DEFAULT_CORS_ORIGINS = "http://localhost:5173"
# "backend" is the name the development server's proxy uses; the health check uses localhost.
LOCAL_HOSTS = ("localhost", "127.0.0.1", "backend")
# A name or IPv4 address, or "*." and a name for its subdomains.
HOST_RE = re.compile(r"(?:\*\.)?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*")
# Nobody can register a name under these, so "*." may stand directly before them.
PRIVATE_SUFFIXES = {"local", "localhost", "lan", "internal", "home.arpa"}


def _split(name: str, raw: str | None) -> list[str]:
    """Comma-separated values without "*", which would open the API to every website."""
    values = [v.strip() for v in (raw or "").split(",") if v.strip()]
    if "*" in values:
        logger.warning('%s: ignoring "*". List each allowed value instead.', name)
    return [v for v in values if v != "*"]


def parse_cors_origins(raw: str | None) -> list[str]:
    return _split("CORS_ORIGINS", raw) or [DEFAULT_CORS_ORIGINS]


def _is_usable_host(host: str) -> bool:
    """A valid name, whose "*." does not cover names that anyone can register.

    Public suffixes of several labels, such as "*.co.uk", are not recognised.
    """
    if not HOST_RE.fullmatch(host):
        return False
    parent = host.removeprefix("*.")
    return parent == host or parent in PRIVATE_SUFFIXES or "." in parent


def parse_allowed_hosts(raw: str | None) -> list[str]:
    """Host names the API answers to: the local ones plus any configured.

    A pasted address loses its scheme, port and path. What is left is checked, because
    "https://*" would allow every host, "*.com" any website, and "lens.*" stops the server
    from starting.
    """
    extra = []
    for entry in _split("ALLOWED_HOSTS", raw):
        netloc = re.split(r"[/?#]", re.sub(r"^[a-z]+://", "", entry.lower()))[0]
        host = re.sub(r":\d*$", "", netloc)
        if _is_usable_host(host):
            extra.append(host)
        else:
            logger.warning(
                "ALLOWED_HOSTS: skipping %r. Use a name, an IPv4 address or *.example.com.", entry
            )
    return list(dict.fromkeys([*LOCAL_HOSTS, *extra]))


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


app = FastAPI(title="MarketLens API", version="0.1.0", lifespan=lifespan)


def _finite(value):
    if isinstance(value, dict):
        return {k: _finite(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_finite(v) for v in value]
    return None if isinstance(value, float) and not math.isfinite(value) else value


@app.exception_handler(RequestValidationError)
async def invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
    """The usual answer, which repeats the input: a NaN there cannot be written as JSON."""
    return JSONResponse({"detail": _finite(jsonable_encoder(exc.errors()))}, status_code=422)


app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(os.getenv("CORS_ORIGINS", DEFAULT_CORS_ORIGINS)),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Added last, so it runs first. There is no login, and DNS rebinding lets another site pose
# as same-origin, past CORS and the upload header; only its Host header gives it away.
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=parse_allowed_hosts(os.getenv("ALLOWED_HOSTS")),
    www_redirect=False,
)

app.include_router(assets.router, prefix="/assets", tags=["assets"])
app.include_router(uploads.router, prefix="/assets/upload", tags=["uploads"])
app.include_router(correlations.router, prefix="/correlations", tags=["correlations"])
app.include_router(pairs.router, prefix="/pairs", tags=["pairs"])
app.include_router(portfolio.router, prefix="/portfolio", tags=["portfolio"])
app.include_router(macro.router, prefix="/macro", tags=["macro"])
app.include_router(backtest.router, prefix="/backtest", tags=["backtest"])


@app.get("/health")
async def health():
    return {"status": "ok"}
