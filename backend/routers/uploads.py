import asyncio

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from python_multipart.exceptions import FormParserError
from starlette.datastructures import UploadFile
from starlette.requests import ClientDisconnect

from services.cache import bump_ticker_version
from services.csv_import import (
    MAX_FILE_BYTES,
    CsvImportError,
    ParsedSeries,
    csv_ticker,
    parse_csv,
)
from services.uploads import (
    MAX_SERIES,
    TooManySeriesError,
    delete_series,
    list_series,
    replace_series,
)

MAX_BODY_BYTES = MAX_FILE_BYTES + 16 * 1024  # room for the form's own headers
PREVIEW_ROWS = 5


def require_client_header(x_requested_with: str | None = Header(None)) -> None:
    """Refuse forms posted by other sites.

    Browsers send a cross-site multipart form without asking, but a custom header needs
    a CORS preflight, which only the configured origins pass.
    """
    if not x_requested_with:
        raise HTTPException(status_code=403, detail="The X-Requested-With header is required.")


router = APIRouter()
guarded = [Depends(require_client_header)]


def _too_large() -> HTTPException:
    return HTTPException(status_code=413, detail="The file is larger than 1 MB.")


async def _read_form(request: Request) -> tuple[bytes, str]:
    """The uploaded file and the name field, without reading more than the limit.

    An UploadFile parameter would not do: FastAPI spools the whole body before the
    endpoint, or any dependency, runs.
    """
    declared = request.headers.get("content-length", "")
    if declared.isdecimal() and int(declared[:20]) > MAX_BODY_BYTES:
        raise _too_large()

    received = 0

    async def limited_receive():
        nonlocal received
        message = await request.receive()
        received += len(message.get("body", b""))
        if received > MAX_BODY_BYTES:
            raise _too_large()
        return message

    try:
        form = await Request(request.scope, limited_receive).form(max_files=1, max_fields=1)
    except (FormParserError, ClientDisconnect):
        raise HTTPException(status_code=400, detail="The upload could not be read.") from None
    try:
        file, name = form.get("file"), form.get("name")
        if not isinstance(file, UploadFile):
            raise HTTPException(status_code=422, detail="A CSV file is required.")
        data = await file.read()
    finally:
        await form.close()
    if len(data) > MAX_FILE_BYTES:
        raise _too_large()
    return data, name if isinstance(name, str) else ""


async def _parse(data: bytes) -> ParsedSeries:
    try:
        return await asyncio.to_thread(parse_csv, data)
    except CsvImportError as exc:
        raise HTTPException(
            status_code=422,
            detail={"message": str(exc), "errors": exc.errors, "error_count": exc.error_count},
        ) from None


def _summary(series: ParsedSeries) -> dict:
    return {
        "rows": len(series.rows),
        "first": series.rows[0][0].isoformat(),
        "last": series.rows[-1][0].isoformat(),
        "warnings": series.warnings,
    }


def _ticker(name: str) -> str:
    ticker = csv_ticker(name)
    if ticker is None:
        raise HTTPException(
            status_code=422,
            detail="The name must be 1 to 16 letters, digits, hyphens or underscores.",
        )
    return ticker


def _form_schema(*required: str) -> dict:
    """The body is read by hand, so the API docs need to be told about it."""
    fields = {"file": {"type": "string", "format": "binary"}, "name": {"type": "string"}}
    schema = {
        "type": "object",
        "required": list(required),
        "properties": {key: fields[key] for key in required},
    }
    return {"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": schema}}}}


@router.get("")
async def get_uploads():
    return await list_series()


@router.post("/preview", dependencies=guarded, openapi_extra=_form_schema("file"))
async def preview_upload(request: Request):
    """Check a file and show its first and last rows, storing nothing."""
    data, _ = await _read_form(request)
    series = await _parse(data)
    points = [{"date": day.isoformat(), "value": value} for day, value in series.rows]
    return {
        **_summary(series),
        "head": points[:PREVIEW_ROWS],
        "tail": points[PREVIEW_ROWS:][-PREVIEW_ROWS:],
    }


@router.post("", dependencies=guarded, openapi_extra=_form_schema("file", "name"))
async def upload_series(request: Request):
    """Store a CSV as CSV:<name>, in place of any earlier series of that name."""
    data, name = await _read_form(request)
    ticker = _ticker(name)
    series = await _parse(data)
    try:
        replaced = await replace_series(ticker, series.rows)
    except TooManySeriesError:
        raise HTTPException(
            status_code=409,
            detail=f"At most {MAX_SERIES} series can be stored. Delete one first.",
        ) from None
    await asyncio.to_thread(bump_ticker_version, ticker)  # drops cached results
    return {"ticker": ticker, **_summary(series), "replaced": replaced}


@router.delete("/{name}", dependencies=guarded)
async def delete_upload(name: str):
    ticker = _ticker(name)
    if not await delete_series(ticker):
        raise HTTPException(status_code=404, detail=f"No uploaded series is named {name}.")
    await asyncio.to_thread(bump_ticker_version, ticker)
    return {"ticker": ticker, "deleted": True}
