import asyncio
import hashlib
import json
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from routers.correlations import cached, price_key
from routers.params import MAX_TICKERS, check_base, check_ticker
from services import backtest_run
from services.backtest import Settings
from services.backtest_blocks import to_blocks
from services.backtest_checks import MAX_COMBINATIONS
from services.backtest_lang import MAX_SCRIPT_CHARS, Program, ScriptError, check

router = APIRouter()

Name = Annotated[str, AfterValidator(check_ticker)]
Number = Annotated[float, Field(allow_inf_nan=False)]
Script = Annotated[str, Field(max_length=MAX_SCRIPT_CHARS)]
Params = Annotated[dict[str, Number], Field(max_length=20)]


class Assumptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    capital: float = Field(10_000, ge=100, le=1e12, allow_inf_nan=False)
    fee: float = Field(0.0005, ge=0, le=0.05, description="Share of the traded value")
    slippage: float = Field(0.0005, ge=0, le=0.05, description="Share of the traded value")
    fixed_fee: float = Field(0, ge=0, le=1e6, description="Money per trade")
    asset_costs: dict[Name, Annotated[float, Field(ge=0, le=0.1, allow_inf_nan=False)]] = Field(
        {}, max_length=MAX_TICKERS,
        description="Shares of the traded value that replace fee and slippage for some assets",
    )
    fill: Literal["next", "same"] = "next"
    max_leverage: float = Field(1, ge=0.1, le=5)
    allow_short: bool = False
    borrow_rate: float = Field(0.03, ge=0, le=1, description="Yearly, on loans and shorts")
    deposit: float = Field(0, ge=0, le=1e9, description="Money added each month")
    holdout: float = Field(0.3, ge=0, le=0.8, description="Last share of the test, shown apart")


class CheckRequest(BaseModel):
    script: Script
    params: Params = {}


class BacktestRequest(CheckRequest):
    model_config = ConfigDict(extra="forbid")

    tickers: list[Name] = Field(min_length=1, max_length=MAX_TICKERS)
    start: date
    end: date
    settings: Assumptions = Assumptions()
    benchmark: Name | None = None
    base: Annotated[str | None, AfterValidator(check_base)] = None
    rf: Literal["tbill"] | None = None


class SweepRequest(BacktestRequest):
    grid: dict[str, Annotated[list[Number], Field(min_length=1, max_length=50)]] = Field(
        min_length=1, max_length=2
    )


def _checked(request: CheckRequest) -> Program:
    program = check(request.script, request.params)
    for ticker in program.series:
        try:
            check_ticker(ticker)
        except ValueError as exc:
            raise ScriptError(str(exc)) from None
    return program


@router.post("/check")
def check_script(request: CheckRequest) -> dict[str, Any]:
    """Whether a script can run, its parameters, and the data it needs. Runs nothing."""
    try:
        program = _checked(request)
    except ScriptError as error:
        return {"ok": False, "error": error.as_dict()}
    return {
        "ok": True,
        "error": None,
        "params": program.params,
        "series": program.series,
        "lookback_days": program.lookback_days,
        "style": "target" if program.target is not None else "rules",
        "uses_short": program.enter_short is not None,
    }


async def _run(mode: str, request: BacktestRequest) -> dict[str, Any]:
    if request.end <= request.start:
        raise HTTPException(status_code=422, detail="The end must be after the start.")
    tickers = list(dict.fromkeys(request.tickers))
    grid = getattr(request, "grid", {})
    try:
        program = await asyncio.to_thread(_checked, request)
        names = {p["name"] for p in program.params}
        for name in [*request.params, *grid]:
            if name not in names:
                raise ScriptError(f'The script has no parameter "{name[:60]}".')
        if grid:
            program = await asyncio.to_thread(
                backtest_run.widest, request.script, request.params, grid
            )
        everything = list(
            dict.fromkeys([*tickers, *program.series, *filter(None, [request.benchmark])])
        )
        # Bump the version when the shape of a result or the meaning of a script changes.
        body = json.dumps(request.model_dump(mode="json"), sort_keys=True)
        digest = hashlib.sha256(body.encode()).hexdigest()[:32]
        versions = await price_key(everything, request.base, request.rf)
        key = f"backtest:v11:{mode}:{digest}:{versions}:{date.today()}"
        return await cached(
            key,
            lambda: backtest_run.execute(
                mode, tickers, request.script, request.params,
                Settings(**request.settings.model_dump()), request.start, request.end,
                request.benchmark, grid, request.base, request.rf, program,
            ),
        )
    except ScriptError as error:
        return backtest_run.problem(error)


@router.post("/blocks")
def script_to_blocks(request: CheckRequest) -> dict[str, Any]:
    """The script as blocks of the strategy builder, or the reason why blocks cannot say it.

    Two scripts with the same `mark` ask for the same. Compile the blocks and compare the marks
    before using them. `plots`: the script draws lines, which blocks leave out.
    """
    try:
        _checked(request)
        return {"ok": True, "error": None, **to_blocks(request.script, request.params)}
    except ScriptError as error:
        return {"ok": False, "error": error.as_dict()}


@router.post("")
async def run_backtest(request: BacktestRequest):
    return await _run("run", request)


@router.post("/sweep")
async def sweep_parameters(request: SweepRequest):
    """Every combination of up to two parameters, with a walk-forward test."""
    size = 1
    for values in request.grid.values():
        size *= len(values)
    if size > MAX_COMBINATIONS:
        raise HTTPException(
            status_code=422, detail=f"At most {MAX_COMBINATIONS} combinations; this is {size}."
        )
    return await _run("sweep", request)


@router.post("/stress")
async def stress_strategy(request: BacktestRequest):
    """The same test with other costs, delays, periods and assets."""
    return await _run("stress", request)
