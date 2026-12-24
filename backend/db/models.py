from sqlalchemy import Column, String, Float, BigInteger, Date, DateTime
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


class PriceData(Base):
    __tablename__ = "price_data"

    ticker = Column(String, primary_key=True)
    ts = Column(DateTime(timezone=True), primary_key=True)
    close = Column(Float, nullable=False)
    volume = Column(BigInteger, nullable=False, default=0)


class UploadedSeries(Base):
    """Imported CSV series ("CSV:<name>"). Deliberately not a hypertable: sparse dates over a
    century would create thousands of weekly chunks and slow every other ticker down."""

    __tablename__ = "uploaded_series"

    ticker = Column(String, primary_key=True)
    ts = Column(DateTime(timezone=True), primary_key=True)
    close = Column(Float, nullable=False)
    # "price" or "rate", the same on every row of a ticker. init_db adds it to older tables.
    kind = Column(String, nullable=False, server_default="price")


class FredSeries(Base):
    """FRED's own description of a series, from which services.stats.fred_kind derives its kind."""

    __tablename__ = "fred_series"

    ticker = Column(String, primary_key=True)
    units = Column(String, nullable=False)
    frequency = Column(String, nullable=False)


class AssetQuote(Base):
    """What Yahoo quotes a ticker in, from which services.currency derives its currency.

    Yahoo can leave either out (^STOXX50E has no currency). Without a row, or with both NULL,
    the next load fetches the ticker again.
    """

    __tablename__ = "asset_quotes"

    ticker = Column(String, primary_key=True)
    currency = Column(String, nullable=True)  # as Yahoo writes it: "GBp" is pence
    instrument_type = Column(String, nullable=True)


class FetchLog(Base):
    """Coverage and recency of provider fetches; written only after successful upserts."""

    __tablename__ = "fetch_log"

    ticker = Column(String, primary_key=True)
    start = Column(Date, nullable=False)
    end = Column(Date, nullable=False)
    fetched_at = Column(DateTime(timezone=True), nullable=False)
    last_requested_at = Column(DateTime(timezone=True), nullable=False)
