"""Strict parsing of uploaded CSV series. Pure: untrusted bytes in, clean rows out."""
import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from statistics import median

CSV_PREFIX = "CSV:"
KINDS = ("price", "rate")
NAME_PATTERN = r"[A-Za-z0-9_\-]{1,16}"
MAX_FILE_BYTES = 1024 * 1024
MAX_ROWS = 10_000
MAX_ERRORS = 20
EARLIEST = date(1900, 1, 1)
# Returns and variances of anything further out could overflow a float.
MAX_MAGNITUDE = 1e15
MIN_MAGNITUDE = 1e-12
FEW_ROWS = 30
OUTLIER_STEP = 50  # times the median change of a rate; real shocks rarely come close
MIN_STEPS_FOR_OUTLIERS = 10
EXTREME_STEP = 10  # more than this many times up or down is usually a typo or a new unit

_NAME_RE = re.compile(NAME_PATTERN)
# [0-9], not \d, which also matches other scripts' digits. float() and fromisoformat()
# alone would accept "nan", "1_000", "20240101" and "2024-W01-1".
_DATE_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_VALUE_RE = re.compile(r"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]{1,3})?")
_MAX_CELL = 40


class CsvImportError(ValueError):
    """The file was rejected; `errors` lists the first bad rows by line number."""

    def __init__(self, message: str, errors: list[dict] | None = None, error_count: int = 0):
        super().__init__(message)
        self.errors = errors or []
        self.error_count = error_count


@dataclass
class ParsedSeries:
    rows: list[tuple[date, float]]
    warnings: list[str] = field(default_factory=list)
    price_warnings: list[str] = field(default_factory=list)  # apply only to a price
    rate_warnings: list[str] = field(default_factory=list)  # apply only to a rate

    @property
    def suggested_kind(self) -> str:
        """Prices are above zero, but yields and spreads need not be."""
        return "rate" if any(value <= 0 for _, value in self.rows) else "price"


def is_csv_ticker(ticker: str) -> bool:
    return ticker.startswith(CSV_PREFIX)


def csv_ticker(name: str) -> str | None:
    """The ticker of an uploaded series, or None for an invalid name."""
    return CSV_PREFIX + name if _NAME_RE.fullmatch(name) else None


def _quote(cell: str) -> str:
    return repr(cell if len(cell) <= _MAX_CELL else cell[:_MAX_CELL] + "…")


def _parse_date(cell: str, latest: date) -> date:
    if not _DATE_RE.fullmatch(cell):
        raise ValueError(f"date {_quote(cell)} is not in the form YYYY-MM-DD")
    try:
        day = date.fromisoformat(cell)
    except ValueError:
        raise ValueError(f"date {_quote(cell)} does not exist") from None
    if not EARLIEST <= day <= latest:
        raise ValueError(f"date {cell} is outside {EARLIEST} to {latest}")
    return day


def _parse_value(cell: str) -> float:
    if not cell:
        raise ValueError("value is empty")
    if len(cell) > _MAX_CELL or not _VALUE_RE.fullmatch(cell):
        raise ValueError(f"value {_quote(cell)} is not a plain number such as 1234.5")
    value = float(cell)
    if value != 0 and not MIN_MAGNITUDE <= abs(value) <= MAX_MAGNITUDE:
        raise ValueError(f"value {_quote(cell)} is too large or too small")
    return value


def _check_header(cells: list[str]) -> None:
    if [c.strip().lower() for c in cells] == ["date", "value"]:
        return
    if len(cells) == 1 and (";" in cells[0] or "\t" in cells[0]):
        raise CsvImportError("Columns must be separated by a comma, with the header date,value.")
    raise CsvImportError("The first line must be the header date,value, with no other columns.")


def _extreme_steps(rows: list[tuple[date, float]]) -> list[tuple[float, date, date]]:
    """(ratio, date before, date after) of suspicious jumps between positive values."""
    steps = []
    for (before, a), (after, b) in zip(rows, rows[1:]):
        if a > 0 and b > 0 and (ratio := max(a / b, b / a)) > EXTREME_STEP:
            steps.append((ratio, before, after))
    return steps


def _outlying_steps(rows: list[tuple[date, float]]) -> list[tuple[float, date, date]]:
    """(size, date before, date after) of changes far above the series' usual one.

    Unlike a ratio this works near zero. Unchanged days are left out of the usual
    change, or a policy rate that rarely moves would have every move reported.
    """
    steps = [(abs(b - a), before, after) for (before, a), (after, b) in zip(rows, rows[1:])]
    moves = [step[0] for step in steps if step[0] > 0]
    if len(moves) < MIN_STEPS_FOR_OUTLIERS:
        return []
    limit = OUTLIER_STEP * median(moves)
    return [step for step in steps if step[0] > limit]


def _steps_warning(steps: list[tuple[float, date, date]], what: str) -> str:
    _, before, after = max(steps)
    noun = "1 step changes" if len(steps) == 1 else f"{len(steps):,} steps change"
    return (
        f"{noun} the value {what}, the largest from {before} to {after}. "
        "Check for a misplaced decimal point or a change of unit."
    )


def parse_csv(data: bytes) -> ParsedSeries:
    """Rows sorted by date, or CsvImportError. A file is accepted whole or not at all."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise CsvImportError("The file is not UTF-8 text.") from None
    if "\x00" in text:
        raise CsvImportError("The file contains NUL characters, so it is not a CSV file.")

    latest = date.today() + timedelta(days=1)  # clients east of UTC may be a day ahead
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    seen: dict[date, tuple[int, float]] = {}
    errors: list[dict] = []
    error_count = count = 0
    header_done = False
    try:
        while True:
            line = reader.line_num + 1  # where this record starts
            cells = next(reader, None)
            if cells is None:
                break
            if not cells or (len(cells) == 1 and not cells[0].strip()):
                continue
            if not header_done:
                _check_header(cells)
                header_done = True
                continue
            count += 1
            if count > MAX_ROWS:
                raise CsvImportError(f"The file has more than {MAX_ROWS:,} data rows.")
            try:
                if len(cells) != 2:
                    raise ValueError(f"expected 2 columns, found {len(cells)}")
                day = _parse_date(cells[0].strip(), latest)
                value = _parse_value(cells[1].strip())
                if day in seen:
                    raise ValueError(f"date {day} already appears in row {seen[day][0]}")
                seen[day] = (line, value)
            except ValueError as exc:
                error_count += 1
                if len(errors) < MAX_ERRORS:
                    errors.append({"row": line, "message": str(exc)})
    except csv.Error as exc:
        raise CsvImportError(f"Not valid CSV near row {reader.line_num}: {exc}.") from None

    if not header_done:
        raise CsvImportError("The file is empty.")
    if error_count:
        noun = "row has" if error_count == 1 else "rows have"
        raise CsvImportError(f"{error_count:,} {noun} a problem.", errors, error_count)
    if len(seen) < 2:
        raise CsvImportError("The file needs at least 2 data rows.")

    rows = [(day, value) for day, (_, value) in sorted(seen.items())]
    warnings, price_warnings, rate_warnings = [], [], []
    low = sum(value <= 0 for _, value in rows)
    if low:
        price_warnings.append(
            f"{low:,} {'value is' if low == 1 else 'values are'} zero or below. The series is "
            "treated as a price, so returns skip those dates and Portfolio excludes it."
        )
    if steps := _extreme_steps(rows):
        price_warnings.append(_steps_warning(steps, f"more than {EXTREME_STEP} times"))
    if steps := _outlying_steps(rows):
        rate_warnings.append(
            _steps_warning(steps, f"by more than {OUTLIER_STEP} times the usual step")
        )
    if len(rows) < FEW_ROWS:
        warnings.append("Fewer than 30 rows is too short for most statistics.")
    return ParsedSeries(rows, warnings, price_warnings, rate_warnings)
