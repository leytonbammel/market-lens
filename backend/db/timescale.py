import os
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy import text
from db.models import Base

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+asyncpg://marketlens:marketlens@localhost:5432/marketlens",
)

engine = create_async_engine(DATABASE_URL, echo=False, pool_pre_ping=True)
AsyncSessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


INIT_DB_LOCK_KEY = 619420183

# The default of one week makes the first load of five years create 262 chunks, which takes
# seconds, and every later write and read visit them all.
CREATE_HYPERTABLE_SQL = (
    "SELECT create_hypertable('price_data', 'ts', "
    "chunk_time_interval => INTERVAL '1 year', "
    "if_not_exists => TRUE, migrate_data => TRUE);"
)

# create_hypertable leaves an existing hypertable as it is, so databases from before the one-year
# interval need this. It applies to new chunks only: chunks that exist keep their size.
SET_CHUNK_INTERVAL_SQL = "SELECT set_chunk_time_interval('price_data', INTERVAL '1 year');"


async def init_db():
    async with engine.begin() as conn:
        await conn.execute(text(f"SELECT pg_advisory_xact_lock({INIT_DB_LOCK_KEY})"))
        await conn.run_sync(Base.metadata.create_all)
        # create_all never alters a table that exists: databases from before `kind` need this.
        await conn.execute(
            text(
                "ALTER TABLE uploaded_series ADD COLUMN IF NOT EXISTS kind "
                "VARCHAR NOT NULL DEFAULT 'price'"
            )
        )

    try:
        async with engine.begin() as conn:
            await conn.execute(text(f"SELECT pg_advisory_xact_lock({INIT_DB_LOCK_KEY})"))
            await conn.execute(text(CREATE_HYPERTABLE_SQL))
            await conn.execute(text(SET_CHUNK_INTERVAL_SQL))
    except Exception:
        # TimescaleDB extension not available or already a hypertable
        pass
