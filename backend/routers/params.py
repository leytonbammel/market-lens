from fastapi import HTTPException

MAX_TICKERS = 25


def parse_tickers(raw: str) -> list[str]:
    """Split a comma-separated list, dropping blanks and repeats, keeping order."""
    tickers = list(dict.fromkeys(t.strip() for t in raw.split(",") if t.strip()))
    if len(tickers) > MAX_TICKERS:
        raise HTTPException(status_code=422, detail=f"At most {MAX_TICKERS} tickers are allowed.")
    return tickers
