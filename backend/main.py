from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from db.timescale import init_db
from routers import assets, correlations, pairs, macro


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


app = FastAPI(title="MarketLens API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(assets.router, prefix="/assets", tags=["assets"])
app.include_router(correlations.router, prefix="/correlations", tags=["correlations"])
app.include_router(pairs.router, prefix="/pairs", tags=["pairs"])
app.include_router(macro.router, prefix="/macro", tags=["macro"])


@app.get("/health")
async def health():
    return {"status": "ok"}
