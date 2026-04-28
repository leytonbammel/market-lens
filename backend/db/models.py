from sqlalchemy import Column, String, Float, BigInteger, DateTime
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


class PriceData(Base):
    __tablename__ = "price_data"

    ticker = Column(String, primary_key=True)
    ts = Column(DateTime(timezone=True), primary_key=True)
    close = Column(Float, nullable=False)
    volume = Column(BigInteger, nullable=False, default=0)
