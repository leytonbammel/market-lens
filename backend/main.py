import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from db.timescale import init_db
from routers import assets, correlations, pairs, macro, portfolio, uploads

DEFAULT_CORS_ORIGINS = "http://localhost:5173"


def parse_cors_origins(raw: str | None) -> list[str]:
    origins = [o.strip() for o in (raw or "").split(",") if o.strip()]
    return origins or [DEFAULT_CORS_ORIGINS]


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


app = FastAPI(title="MarketLens API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(os.getenv("CORS_ORIGINS", DEFAULT_CORS_ORIGINS)),
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(assets.router, prefix="/assets", tags=["assets"])
app.include_router(uploads.router, prefix="/assets/upload", tags=["uploads"])
app.include_router(correlations.router, prefix="/correlations", tags=["correlations"])
app.include_router(pairs.router, prefix="/pairs", tags=["pairs"])
app.include_router(portfolio.router, prefix="/portfolio", tags=["portfolio"])
app.include_router(macro.router, prefix="/macro", tags=["macro"])


@app.get("/health")
async def health():
    return {"status": "ok"}
