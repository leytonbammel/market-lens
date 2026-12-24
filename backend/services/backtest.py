"""Runs a strategy over past prices, bar by bar. Pure functions; the rules are in
docs/BACKTESTING.md.
"""
import math
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from services import backtest_insight, stats
from services.backtest_lang import Context, Program, ScriptError, Val, bars_of, run

# Days after the end of a period until its value is surely published.
RELEASE_DAYS = {None: 1, "W": 7, "M": 45, "Q": 75, "Y": 90}
# Later than usual: exchange rates come once a week, house prices after two months.
LATE_RELEASES = (("FRED:DEX", 7), ("FRED:CSUSHP", 62), ("FRED:SPCS", 62))
RESAMPLES = 1000
RESAMPLE_BLOCK = 21  # returns kept together, so that calm and turbulent stretches survive
MIN_RETURNS = 20
_DUST = 1e-9  # a share of equity too small to be a position


@dataclass(frozen=True)
class Settings:
    capital: float = 10_000.0
    fee: float = 0.0005  # shares of the traded value
    slippage: float = 0.0005
    fixed_fee: float = 0.0  # per trade, in money
    # Shares of the traded value that replace `fee` and `slippage` for some assets.
    asset_costs: dict[str, float] = field(default_factory=dict)
    fill: str = "next"  # or "same"
    delay: int = 0  # further bars between a decision and its fill
    offset: int = 0  # trading days into each period on which a schedule acts
    max_leverage: float = 1.0
    allow_short: bool = False
    borrow_rate: float = 0.03
    holdout: float = 0.3
    deposit: float = 0.0  # money added on the first trading day of each month


@dataclass
class Market:
    """Prices of the assets on the calendar, with the other series a script reads."""

    index: pd.DatetimeIndex
    tickers: list[str]
    close: Val
    series: dict[str, Val]
    excluded: list[dict[str, str]]
    volume: Val | None = None


@dataclass
class Simulation:
    index: pd.DatetimeIndex
    equity: np.ndarray
    weights: np.ndarray  # after the fills of the day, a share of equity
    traded: np.ndarray  # value traded that day
    costs: np.ndarray
    trades: list[dict[str, Any]]
    asset_pnl: np.ndarray
    warnings: list[str]
    bust: bool
    deposits: np.ndarray  # money added at the end of the day, part of that day's equity
    kept_out: int = 0  # asset days spent waiting for a rule to restart after a stop

    @property
    def growth(self) -> np.ndarray:
        """What the starting money alone would have become: deposits are not a return."""
        if not self.deposits.any():
            return self.equity
        before = np.concatenate([[self.equity[0]], self.equity[:-1]])
        steps = (self.equity - self.deposits) / np.where(before > 0, before, 1.0)
        return self.equity[0] * np.cumprod(steps)


# --- data ------------------------------------------------------------------


def released(ticker: str, s: pd.Series) -> pd.Series:
    """The values on the day they could be known. FRED labels a period with its first day."""
    if not ticker.startswith("FRED:") or s.empty:
        return s
    low = stats._low_frequency(s)
    # The frequency of a single value is not known, so the slowest is assumed.
    period = low[1] if low else None if len(s) > 1 else "Y"
    if period in (None, "W"):  # weekly series are labelled with the day the week ends
        days = s.index
    else:
        days = s.index.to_period(period).to_timestamp(how="end").normalize()
    delay = max(RELEASE_DAYS[period], *(d for name, d in LATE_RELEASES if ticker.startswith(name)), 0)
    out = pd.Series(s.to_numpy(), index=days + pd.Timedelta(days=delay))
    return out[~out.index.duplicated(keep="last")]


def build_market(
    prices: pd.DataFrame, tickers: list[str], others: list[str], kinds: stats.Kinds | None,
    volumes: pd.DataFrame | None = None,
) -> Market:
    held, excluded = {}, []
    for ticker in tickers:
        s, reason = stats._usable(prices, ticker, kinds)
        if reason:
            excluded.append({"ticker": ticker, "reason": reason})
        else:
            held[ticker] = s
    known = {
        t: released(t, stats._clean(prices[t])) for t in others if t in prices.columns
    }
    known = {t: s for t, s in known.items() if len(s)}
    if not held:
        empty = pd.DatetimeIndex([])
        return Market(empty, [], bars_of(pd.DataFrame(np.empty((0, 1)), empty)), {}, excluded)
    last = max(s.index[-1] for s in held.values())
    index = pd.DatetimeIndex([])
    for s in [*held.values(), *known.values()]:
        index = index.union(s.index)
    index = index[index <= last]
    close = pd.DataFrame({t: s.reindex(index) for t, s in held.items()}, index=index)
    return Market(
        index,
        list(held),
        bars_of(close),
        {t: bars_of(s.reindex(index).to_frame(), shared=True) for t, s in known.items()},
        excluded,
        _volume(volumes, list(held), index),
    )


def _volume(
    volumes: pd.DataFrame | None, tickers: list[str], index: pd.DatetimeIndex
) -> Val | None:
    if volumes is None or not any(t in volumes.columns for t in tickers):
        return None
    columns = {
        t: stats._clean(volumes[t]).reindex(index) if t in volumes.columns
        else pd.Series(np.nan, index)
        for t in tickers
    }
    return bars_of(pd.DataFrame(columns, index=index))


# --- simulation ------------------------------------------------------------


def _new_periods(index: pd.DatetimeIndex, every: str) -> np.ndarray:
    """Whether each day is the first one of a new week, month and so on."""
    if every == "daily":
        return np.ones(len(index), dtype=bool)
    period = {"weekly": "W", "monthly": "M", "quarterly": "Q", "yearly": "Y"}[every]
    code = index.to_period(period).asi8
    return np.concatenate([[False], code[1:] != code[:-1]]) if len(code) else np.zeros(0, bool)


def schedule_of(program: Program) -> str:
    return program.rebalance or ("monthly" if program.target is not None else "signal")


def _first_known(program: Program, rows: np.ndarray) -> int:
    """The position in `rows` at which a rule or target is known for any asset."""
    rules = [v for v in (program.enter, program.enter_short, program.target) if v is not None]
    known = np.any([~np.isnan(v.data[rows]) for v in rules], axis=(0, 2))
    return int(np.argmax(known)) if known.any() else -1


class _Book:
    """Units and cash, with the open round trip of every asset."""

    def __init__(
        self, tickers: list[str], settings: Settings, index: pd.DatetimeIndex, prices: np.ndarray
    ):
        count = len(tickers)
        self.tickers, self.settings, self.index = tickers, settings, index
        self.prices = prices
        self.units = np.zeros(count)
        self.cash = settings.capital
        self.open: list[dict[str, Any] | None] = [None] * count
        self.trades: list[dict[str, Any]] = []
        self.pnl = np.zeros(count)
        usual = settings.fee + settings.slippage
        self.rate = np.array([settings.asset_costs.get(t, usual) for t in tickers], float)

    def equity(self, price: np.ndarray) -> float:
        return self.cash + float(self.units @ price)

    def resize(
        self, day: int, price: np.ndarray, wanted: np.ndarray, reasons: list[str]
    ) -> tuple[float, float]:
        """Moves assets to `wanted` shares of equity (NaN leaves one as it is).

        Returns the value traded and what it cost.
        """
        now = self.units * price
        equity = self.cash + now.sum()
        moves = ~np.isnan(wanted)
        fixed = self.settings.fixed_fee
        after = equity
        # The costs depend on the trades and the trades on what is left after the costs.
        for _ in range(60):
            goal = np.where(moves, wanted * after, now)
            grows = np.abs(goal) > np.abs(now)
            grows &= moves
            # Growing positions share the room, but none falls below its present size.
            while grows.any():
                room = max(self.settings.max_leverage * after - np.abs(goal[~grows]).sum(), 0.0)
                asked = np.abs(goal[grows]).sum()
                if asked <= room:
                    break
                shrunk = goal * (room / asked)
                keep = grows & (np.abs(shrunk) < np.abs(now)) & (np.sign(goal) == np.sign(now))
                if not keep.any():
                    goal = np.where(grows, shrunk, goal)
                    break
                goal, grows = np.where(keep, now, goal), grows & ~keep
            change = goal - now
            change[np.abs(change) <= _DUST * max(equity, 0.0)] = 0.0
            orders = np.count_nonzero(change)
            cost = float(self.rate @ np.abs(change)) + fixed * orders
            if abs(equity - cost - after) < 1e-12 * max(equity, 1.0):
                break
            after = equity - cost
        for j in np.flatnonzero(change):
            self._trade(day, j, price[j], change[j], reasons[j])
        return float(np.abs(change).sum()), float(cost)

    def _trade(self, day: int, j: int, price: float, value: float, reason: str):
        units, held = value / price, self.units[j]
        left = held + units
        if abs(left * price) <= _DUST * self.settings.capital or left * held < 0:
            closing = -held if held else 0.0
        else:
            closing = units if units * held < 0 else 0.0
        opening = units - closing
        fees = self.rate[j] * abs(value) + self.settings.fixed_fee
        close_fee = fees * abs(closing / units)
        if closing:
            trip = self.open[j]
            share = abs(closing / held)
            trip["pnl"] += -closing * (price - trip["price"]) - close_fee
            trip["costs"] += close_fee
            trip["basis"] *= 1 - share
            if share >= 1 - 1e-9:
                self._close(day, j, price, reason)
        if abs(left * price) <= _DUST * self.settings.capital:
            opening, left = 0.0, 0.0
        if opening:
            open_fee, trip = fees - close_fee, self.open[j]
            if trip is None:
                trip = self.open[j] = {
                    "side": 1 if opening > 0 else -1, "day": day, "first": price, "price": price,
                    "basis": 0.0, "peak": 0.0, "pnl": 0.0, "costs": 0.0,
                }
            before = held if held * opening > 0 else 0.0
            trip["price"] = (before * trip["price"] + opening * price) / (before + opening)
            trip["basis"] += abs(opening) * price
            trip["peak"] = max(trip["peak"], trip["basis"])
            trip["pnl"] -= open_fee
            trip["costs"] += open_fee
        self.units[j] = left
        self.cash -= value + fees

    def _close(self, day: int, j: int, price: float, reason: str | None):
        trip = self.open[j]
        self.pnl[j] += trip["pnl"]
        first, last = self.index[trip["day"]], self.index[day]
        moves = trip["side"] * (self.prices[trip["day"] : day + 1, j] / trip["first"] - 1)
        self.trades.append(
            {
                "ticker": self.tickers[j],
                "side": "long" if trip["side"] > 0 else "short",
                "entry": first.strftime("%Y-%m-%d"),
                "exit": last.strftime("%Y-%m-%d") if reason else None,  # None: still open
                "entry_price": stats._level(trip["first"]),
                "exit_price": stats._level(price),
                "days": (last - first).days,
                "pnl": stats._num(trip["pnl"], 2),
                "return": stats._num(trip["pnl"] / trip["peak"], 6),
                "costs": stats._num(trip["costs"], 2),
                "worst": stats._num(moves.min(), 6),  # price moves since the entry
                "best": stats._num(moves.max(), 6),
                "exit_reason": reason,
            }
        )
        self.open[j] = None

    def mark_open(self, day: int, price: np.ndarray):
        for j, trip in enumerate(self.open):
            if trip is not None:
                trip["pnl"] += self.units[j] * (price[j] - trip["price"])
                self._close(day, j, price[j], None)


def simulate(
    market: Market,
    program: Program,
    settings: Settings,
    first: int,
    last: int,
    bills: pd.Series | None = None,
) -> Simulation:
    """Trades the program from row `first` to row `last` of the market's calendar."""
    rows = np.arange(first, last + 1)
    rows = rows[market.close.bars.mask[rows].any(axis=1)]  # days on which nothing trades
    index = market.index[rows]
    size, count = len(rows), len(market.tickers)
    trades_at = market.close.bars.mask[rows]
    marks = market.close.data[rows]  # NaN before an asset starts and after it has ended
    lasting = pd.DataFrame(market.close.data).ffill().to_numpy()[rows]
    prices = np.where(np.isnan(lasting), 1.0, lasting)  # never held, so any number will do
    ended = np.isnan(marks) & ~np.isnan(lasting)

    seen = rows
    if settings.delay:  # the signals arrive some trading days late
        every = np.flatnonzero(market.close.bars.mask.any(axis=1))
        seen = every[np.maximum(np.searchsorted(every, rows) - settings.delay, 0)]

    def pick(value: Val | None) -> np.ndarray | None:
        return None if value is None else value.data[seen]

    enter, leave = pick(program.enter), pick(program.exit)
    enter_short, leave_short = pick(program.enter_short), pick(program.exit_short)
    target, order_by = pick(program.target), pick(program.order_by)
    if leave is None and enter is not None:
        leave = np.where(np.isnan(enter), np.nan, enter == 0)
    if leave_short is None and enter_short is not None:
        leave_short = np.where(np.isnan(enter_short), np.nan, enter_short == 0)
    warnings: list[str] = []
    wanted, left = np.zeros((size, count), bool), np.zeros((size, count), bool)
    for start, end in ((enter, leave), (enter_short, leave_short)):
        if start is not None:
            wanted |= start == 1
            left |= end == 1
    if enter_short is not None and not settings.allow_short:
        warnings.append("Short positions are off, so the enter_short rule was ignored.")
        enter_short = None
    volatility = None
    if program.allocate == "inverse_volatility":
        volatility = _volatility(market, program.allocate_window)[rows]

    schedule = schedule_of(program)
    resizes = np.zeros(size, bool) if schedule == "signal" else _new_periods(index, schedule)
    if settings.offset and schedule not in ("signal", "daily"):
        resizes = np.concatenate([np.zeros(settings.offset, bool), resizes])[:size]
    if target is not None:
        goals = np.nan_to_num(target)
        if not settings.allow_short and (goals < 0).any():
            warnings.append("Short positions are off, so negative targets were set to 0.")
            goals = np.maximum(goals, 0)
        goals = np.where(np.isnan(marks), 0.0, goals)
        gross = np.abs(goals).sum(axis=1)
        over = gross > settings.max_leverage * (1 + 1e-9)
        if over.any():
            warnings.append(
                f"The targets added up to more than {settings.max_leverage:.0%} of equity on "
                f"{int(over.sum())} days and were scaled down."
            )
            goals[over] *= (settings.max_leverage / gross[over])[:, None]
        if schedule == "signal":
            resizes = np.concatenate([[True], (np.abs(np.diff(goals, axis=0)) > 1e-9).any(axis=1)])
        resizes[0] = True
    slots = min(program.max_positions or count, count)

    yields = np.zeros(size)
    if bills is not None:
        daily = stats.RiskFree(bills)._daily
        if daily is not None and len(daily):
            total = daily.fillna(0.0).cumsum()
            # A day's rate is what is earned until the next day.
            earned = total.shift(1).reindex(index, method="ffill").fillna(0.0).to_numpy()
            yields[1:] = np.maximum(np.diff(earned), 0.0)
    elapsed = np.concatenate([[0.0], np.diff(index.to_numpy()) / np.timedelta64(1, "D")])

    book = _Book(market.tickers, settings, index, prices)
    state = np.zeros(count, dtype=int)  # the side wanted: 1, 0 or -1
    blocked = np.zeros(count, dtype=int)  # the side a stop closed, until its rule restarts
    kept_out = 0  # asset days on which only that kept an asset out
    extreme = np.zeros(count)  # the best price since the entry
    bars_held = np.zeros(count, dtype=int)
    pending = np.full(count, np.nan)
    wait = np.zeros(count, dtype=int)  # own bars left until the fill
    # New money goes into what is held, in proportion: positions wait to grow by this factor.
    grow = np.ones(count)
    grow_wait = np.zeros(count, dtype=int)
    reasons = [""] * count
    equity = np.zeros(size)
    weights = np.zeros((size, count))
    traded, costs = np.zeros(size), np.zeros(size)
    deposits = np.where(_new_periods(index, "monthly"), settings.deposit, 0.0)
    deposits[-1] = 0.0  # it would never be invested
    # The distance of each stop, per asset: 0 is off. A series is read at the entry.
    limits = {
        name: getattr(program, name) for name in ("stop_loss", "trailing_stop", "take_profit")
    }
    moving = {n: np.maximum(pick(v), 0.0) for n, v in limits.items() if isinstance(v, Val)}
    at = {n: np.full(count, 0.0 if n in moving else v) for n, v in limits.items()}
    stops = bool(
        program.stop_loss or program.trailing_stop or program.take_profit or program.max_hold
    )
    lag = 0 if settings.fill == "same" else 1
    jumps = not stops  # stops look at every day
    if stops and target is not None and schedule == "daily":
        warnings.append(
            "The weights are set every day, so a stopped position opens again the next day. "
            "Rebalance less often for a stop to matter."
        )
    bust = False

    def allocation(i: int) -> np.ndarray:
        if program.allocate == "slots":
            return state / slots
        held = state != 0
        if not held.any():
            return np.zeros(count)
        if volatility is None:
            return state / held.sum()
        inverse = np.where(volatility[i] > 0, 1 / np.where(volatility[i] > 0, volatility[i], 1), np.nan)
        usable = held & ~np.isnan(inverse)
        # An asset without a volatility yet counts as an average one.
        share = np.where(usable, inverse, np.nanmean(inverse[usable]) if usable.any() else 1.0)
        share = np.where(held, share, 0.0)
        return state * share / share.sum()

    def fill(i: int):
        ready = ~np.isnan(pending) & trades_at[i] & (wait <= 0)
        topped = (grow != 1) & np.isnan(pending) & trades_at[i] & (grow_wait <= 0)
        if not (ready | topped).any():
            return
        grown = book.units * prices[i] * grow / book.equity(prices[i])
        wanted_now = np.where(ready, pending, np.where(topped, grown, np.nan))
        grow[ready | topped] = 1.0
        waiting = ~np.isnan(pending) & ~ready
        before = np.sign(book.units)
        value, cost = book.resize(i, prices[i], wanted_now, reasons)
        traded[i] += value
        costs[i] += cost
        after = np.sign(book.units)
        fresh = after != before
        extreme[fresh] = prices[i][fresh]
        bars_held[fresh] = 0
        for name, values in moving.items():
            at[name][fresh] = values[i][fresh]
        # Room may still come from a position that cannot trade today.
        reached = np.abs(book.units * prices[i]) >= np.abs(pending) * book.equity(prices[i]) * 0.999
        done = ready & (reached | ~waiting.any())
        pending[done] = np.nan

    def may_act(i: int) -> bool:
        flat = state == 0
        return bool((flat & wanted[i] | ~flat & left[i]).any() or blocked.any())

    def decide(i: int, freed: bool):
        nonlocal kept_out
        resize = resizes[i]
        if not (stops or resize or freed) and (target is not None or not may_act(i)):
            return  # most days: this only saves time
        can = trades_at[i]
        orders = np.zeros(count, dtype=bool)
        side = np.sign(book.units).astype(int)
        stopped = np.zeros(count, dtype=bool)
        if stops and side.any():
            for j in np.flatnonzero(side * can):
                why = stop_reason(i, j, side[j])
                if why:
                    stopped[j], reasons[j] = True, why
        if target is None:
            before = state.copy()
            barred = sum(step_rules(i, j, bool(stopped[j])) for j in np.flatnonzero(can))
            admit(i, before)
            if barred:  # without a free place the position limit would have kept it out anyway
                kept_out += min(barred, max(slots - np.count_nonzero(state), 0))
            orders = state != before
            goal = allocation(i)
            if (resize and has_drifted(i, goal)) or (
                (freed or orders.any()) and program.allocate != "slots"
            ):
                orders = orders | (state != 0)
        else:
            goal = goals[i]
            resize = resize and has_drifted(i, goal)
            orders |= resize
            if resize:
                for j in range(count):
                    if not stopped[j]:
                        reasons[j] = "target"
            orders |= stopped
            goal = np.where(stopped, 0.0, goal)
        for j in np.flatnonzero(orders):
            if goal[j] == 0 and book.units[j] == 0:
                pending[j] = np.nan
                continue
            pending[j], wait[j] = goal[j], lag

    def has_drifted(i: int, goal: np.ndarray) -> bool:
        if not program.drift:
            return True
        value = book.units * prices[i]
        before = book.cash + value.sum() - deposits[i]  # new money is not a drift
        return bool(np.abs(value / before - goal).max() >= program.drift)

    def stop_reason(i: int, j: int, side: int) -> str | None:
        price = prices[i][j]
        for name, values in moving.items():
            if np.isnan(at[name][j]):  # not known yet on the day of the entry
                at[name][j] = values[i][j]
        move = side * (price / book.open[j]["price"] - 1)
        extreme[j] = max(extreme[j], price) if side > 0 else min(extreme[j], price)
        back = side * (price / extreme[j] - 1)
        if at["stop_loss"][j] and move <= -at["stop_loss"][j]:
            return "stop_loss"
        if at["trailing_stop"][j] and back <= -at["trailing_stop"][j]:
            return "trailing_stop"
        if at["take_profit"][j] and move >= at["take_profit"][j]:
            return "take_profit"
        if program.max_hold and bars_held[j] >= program.max_hold:
            return "max_hold"
        return None

    def step_rules(i: int, j: int, stopped: bool) -> bool:
        """Sets the side wanted. True if only an earlier stop keeps the asset out."""
        long_in = enter is not None and enter[i, j] == 1
        short_in = enter_short is not None and enter_short[i, j] == 1
        long_out = enter is not None and leave[i, j] == 1
        short_out = enter_short is not None and leave_short[i, j] == 1
        if (blocked[j] > 0 and not long_in) or (blocked[j] < 0 and not short_in):
            blocked[j] = 0
        if state[j] and stopped:
            blocked[j], state[j] = state[j], 0
            return False
        if (state[j] > 0 and long_out) or (state[j] < 0 and short_out):
            state[j], reasons[j] = 0, "rule"
        if state[j] == 0:
            if long_in and not long_out and blocked[j] <= 0:
                state[j] = 1
            elif short_in and not short_out and blocked[j] >= 0:
                state[j] = -1
            else:
                return bool(blocked[j]) and not (long_out if blocked[j] > 0 else short_out)
        return False

    def admit(i: int, before: np.ndarray):
        """Turns away new positions beyond max_positions, the lowest ranked first."""
        new = np.flatnonzero((state != 0) & (before == 0))
        spare = slots - np.count_nonzero((state != 0) & (before != 0))
        if len(new) > spare:
            rank = np.zeros(len(new))
            if order_by is not None:  # long positions want a high value, short ones a low one
                rank = -order_by[i][new] * state[new]  # argsort puts unknown values last
            state[new[np.argsort(rank, kind="stable")][max(spare, 0):]] = 0

    # Days on which something happens whatever is held. Between them, and while no rule applies,
    # the units stay as they are, so those days are worked out together.
    events = resizes | (deposits > 0)
    events[1:] |= (ended[1:] != ended[:-1]).any(axis=1)
    cash_growth = np.cumsum(yields)

    def coast(i: int) -> int:
        """Fills in the quiet days after day `i` and returns the next one to look at."""
        borrows = book.cash < -1e-9 * settings.capital  # less is rounding
        if borrows or not np.isnan(pending).all() or (book.units < 0).any() or (grow != 1).any():
            return i + 1
        end = i + 1
        while end < size:
            ahead = slice(end, min(end + 64, size))
            busy = events[ahead]
            if target is None:
                busy = busy | np.where(state == 0, wanted[ahead], left[ahead]).any(axis=1)
            if busy.any():
                end += int(np.argmax(busy))
                break
            end = ahead.stop
        days = slice(i + 1, end)
        if end > i + 1:
            cash = book.cash * np.exp(cash_growth[days] - cash_growth[i])
            held = prices[days] * book.units
            equity[days] = cash + held.sum(axis=1)
            weights[days] = held / equity[days][:, None]
            book.cash = float(cash[-1])
        return end

    i = 0
    while i < size:
        if i:
            # The proceeds of shorts are held as security: they neither earn nor fund anything.
            value = book.units * prices[i - 1]
            free = book.cash + value[value < 0].sum()
            years = elapsed[i] / 365.25
            growth = math.expm1(yields[i])
            book.cash += free * (growth if free > 0 else growth + settings.borrow_rate * years)
            book.cash += value[value < 0].sum() * settings.borrow_rate * years
        gone = ended[i] & (book.units != 0)
        if gone.any():
            for j in np.flatnonzero(gone):
                reasons[j] = "data_ended"
            value, cost = book.resize(i, prices[i], np.where(gone, 0.0, np.nan), reasons)
            traded[i] += value
            costs[i] += cost
        state[ended[i]] = 0
        pending[ended[i]] = np.nan
        waiting = not np.isnan(pending).all()
        if waiting:
            wait[trades_at[i]] -= 1
        grow_wait[trades_at[i]] -= 1
        if program.max_hold:
            bars_held[trades_at[i]] += 1
        worth = book.equity(prices[i])
        if worth <= 0:  # new money does not undo a wipe-out
            bust = True
            break
        if deposits[i]:
            book.cash += deposits[i]
            held = book.units != 0
            grow[held] *= (worth + deposits[i]) / worth
            grow_wait[held] = lag
        if settings.fill == "same":
            decide(i, bool(gone.any()))
            fill(i)
        else:
            if waiting or (grow != 1).any():
                fill(i)
            decide(i, bool(gone.any()))
        equity[i] = book.equity(prices[i])
        if equity[i] <= 0:
            bust = True
            break
        weights[i] = book.units * prices[i] / equity[i]
        i = coast(i) if jumps else i + 1
    if bust:
        equity[i:] = 0.0
        deposits[i:] = 0.0
        warnings.append(f"The account was wiped out on {index[i]:%Y-%m-%d}. The test stops there.")
    final = i if bust else size - 1
    book.mark_open(final, prices[final])
    return Simulation(index, equity, weights, traded, costs, book.trades, book.pnl, warnings, bust, deposits,
                      int(kept_out))


def _volatility(market: Market, window: int) -> np.ndarray:
    script = f"target(volatility(close, {max(window, 2)}))"
    return run(script, Context(market.index, market.close, {})).target.data


# --- report ----------------------------------------------------------------


def _ratio(a: float, b: float) -> float | None:
    return a / b if b and math.isfinite(a / b) else None


def _longest_fall(growth: np.ndarray, index: pd.DatetimeIndex) -> tuple[int, dict[str, Any] | None]:
    """Days of the longest stretch below an earlier high, and the deepest fall with its dates."""
    peak = np.maximum.accumulate(growth)
    fall = growth / peak - 1
    low = int(np.argmin(fall))
    at_high = np.flatnonzero(growth >= peak)
    ends = index[np.append(at_high, len(growth) - 1)]
    longest = int(max(np.diff(ends.to_numpy()) / np.timedelta64(1, "D"), default=0))
    if fall[low] >= 0:
        return 0, None
    start = int(at_high[at_high <= low][-1])
    later = at_high[at_high > low]
    return longest, {
        "start": index[start].strftime("%Y-%m-%d"),
        "low": index[low].strftime("%Y-%m-%d"),
        "end": index[later[0]].strftime("%Y-%m-%d") if len(later) else None,
        "depth": stats._num(fall[low], 6),
    }


def measure(
    growth: pd.Series, risk_free: stats.RiskFree, start: float | None = None
) -> dict[str, Any]:
    """Statistics of a line of values, all of them above 0 except after a wipe-out.

    `start` is the value before the first one, which may already have paid costs.
    """
    if growth.iloc[-1] <= 0:  # nothing happens after a wipe-out
        growth = growth.iloc[: int(np.argmax(growth.to_numpy() <= 0)) + 1]
    first, last = growth.index[0], growth.index[-1]
    if start is not None and abs(growth.iloc[0] / start - 1) > stats._EPS:
        growth = pd.concat([pd.Series([start], [first]), growth])
    values = growth.to_numpy()
    returns = values[1:] / values[:-1] - 1
    days = (last - first).days
    total = values[-1] / values[0]
    annual = (
        -1.0 if total <= 0  # however short: nothing is left to compound
        else stats._annualised(total, days) if total > 0 else None
    )
    longest, worst = _longest_fall(values, growth.index)
    result = {
        "start": first.strftime("%Y-%m-%d"),
        "end": last.strftime("%Y-%m-%d"),
        "total_return": stats._num(total - 1, 6),
        "ann_return": stats._num(annual, 6),
        "ann_vol": None, "sharpe": None, "sortino": None, "calmar": None,
        "max_drawdown": worst["depth"] if worst else 0.0,
        "longest_fall_days": longest,
        "best_day": None, "worst_day": None,
    }
    if len(returns) >= stats.MIN_OBSERVATIONS and annual is not None:
        per_year = len(returns) / (days / 365.25)
        rate = risk_free.over(first, last)
        excess = annual - rate["rate"] if rate and rate["rate"] is not None else annual
        known = rate is None or rate["rate"] is not None
        vol = float(returns.std(ddof=1) * math.sqrt(per_year))
        down = float(np.sqrt(np.mean(np.minimum(returns, 0) ** 2)) * math.sqrt(per_year))
        result["ann_vol"] = stats._num(vol, 6)
        if known and vol > stats._EPS:
            result["sharpe"] = stats._num(excess / vol)
        if known and down > stats._EPS:
            result["sortino"] = stats._num(excess / down)
        if worst:
            result["calmar"] = stats._num(annual / -worst["depth"]) if worst["depth"] else None
    if len(returns):
        result["best_day"] = stats._num(returns.max(), 6)
        result["worst_day"] = stats._num(returns.min(), 6)
    return result


def _trade_summary(trades: list[dict[str, Any]]) -> dict[str, Any]:
    closed = [t for t in trades if t["exit"]]
    gains = [t for t in closed if t["pnl"] > 0]
    losses = [t for t in closed if t["pnl"] < 0]
    mean = lambda rows, key: float(np.mean([t[key] for t in rows])) if rows else None  # noqa: E731
    return {
        "closed": len(closed),
        "open": len(trades) - len(closed),
        "win_rate": stats._num(_ratio(len(gains), len(closed))),
        "profit_factor": stats._num(
            _ratio(sum(t["pnl"] for t in gains), -sum(t["pnl"] for t in losses))
        ),
        "avg_return": stats._num(mean(closed, "return"), 6),
        "avg_gain": stats._num(mean(gains, "return"), 6),
        "avg_loss": stats._num(mean(losses, "return"), 6),
        "avg_days": stats._num(mean(closed, "days"), 1),
    }


def resample(returns: np.ndarray, seed: int = 7) -> dict[str, Any] | None:
    """Other orders the same returns could have come in: random blocks, drawn with repeats."""
    n = len(returns)
    if n < 3 * RESAMPLE_BLOCK:
        return None
    rng = np.random.default_rng(seed)
    logs = np.log1p(np.maximum(returns, -0.999999))
    ring = np.concatenate([[0.0], np.cumsum(np.concatenate([logs, logs[:RESAMPLE_BLOCK]]))])
    count = min(RESAMPLES, 4_000_000 // n)
    starts = rng.integers(0, n, (count, math.ceil(n / RESAMPLE_BLOCK)))
    steps = np.arange(1, RESAMPLE_BLOCK + 1)
    parts = ring[starts[:, :, None] + steps] - ring[starts][:, :, None]
    base = np.cumsum(parts[:, :, -1], axis=1) - parts[:, :, -1]
    paths = (parts + base[:, :, None]).reshape(count, -1)[:, :n]
    falls = np.exp((paths - np.maximum(np.maximum.accumulate(paths, axis=1), 0)).min(axis=1)) - 1
    ends = np.expm1(paths[:, -1])
    cuts = [5, 25, 50, 75, 95]
    return {
        "paths": count,
        "total_return": dict(zip(map(str, cuts), [stats._num(v, 6) for v in np.percentile(ends, cuts)])),
        "max_drawdown": dict(zip(map(str, cuts), [stats._num(v, 6) for v in np.percentile(falls, cuts)])),
        "loss_share": stats._num(float((ends < 0).mean())),
    }


def _against(growth: pd.Series, other: pd.Series, risk_free: stats.RiskFree) -> dict[str, Any]:
    """How much of a result came from moving with `other`, on the days of both lines.

    `alpha` is the yearly return beyond `beta` times that of `other` (both above cash), with a
    95% range. `same_risk_return` is what `other` returned when mixed with cash, or bought with
    borrowed cash, to be as volatile as the strategy.
    """
    keys = ("beta", "correlation", "alpha", "alpha_low", "alpha_high", "same_risk_return",
            "same_risk_share", "up_capture", "down_capture")
    result: dict[str, Any] = dict.fromkeys(keys)
    lines = pd.concat([growth, other], axis=1, join="inner")
    gone = lines.iloc[:, 0].to_numpy() <= 0
    if gone.any():  # nothing happens after a wipe-out
        lines = lines.iloc[: int(np.argmax(gone)) + 1]
    both = lines.pct_change().dropna().to_numpy()
    if len(both) < MIN_RETURNS or both.std(axis=0).min() < stats._EPS:
        return result
    own, base = both.T
    cov = np.cov(both.T)
    beta = cov[0, 1] / cov[1, 1]
    result["beta"] = stats._num(beta)
    result["correlation"] = stats._num(np.corrcoef(both.T)[0, 1])
    first, last = lines.index[0], lines.index[-1]
    if (last - first).days < stats.MIN_ANNUALISE_DAYS:
        return result
    known = risk_free.over(first, last)
    rate = known["rate"] if known else 0.0
    yearly = len(both) / ((last - first).days / 365.25)
    if rate is not None:
        cash = math.expm1(math.log1p(rate) / yearly)
        rest = own - cash - beta * (base - cash)
        alpha = rest.mean()
        spread = base - base.mean()
        error = math.sqrt(
            (rest - alpha) @ (rest - alpha) / (len(both) - 2)
            * (1 / len(both) + (base.mean() - cash) ** 2 / (spread @ spread))
        )
        result["alpha"] = stats._num(alpha * yearly, 6)
        result["alpha_low"] = stats._num((alpha - 1.96 * error) * yearly, 6)
        result["alpha_high"] = stats._num((alpha + 1.96 * error) * yearly, 6)
        share = own.std() / base.std()
        mixed = 1 + cash + share * (base - cash)
        if mixed.min() > 0:
            result["same_risk_share"] = stats._num(share)
            result["same_risk_return"] = stats._num(
                math.expm1(np.log(mixed).sum() / len(both) * yearly), 6
            )
    months = lines.groupby(lines.index.to_period("M")).last()
    months = pd.concat([lines.iloc[:1], months]).pct_change().iloc[1:].dropna().to_numpy()
    for name, chosen in (("up_capture", months[:, 1] > 0), ("down_capture", months[:, 1] < 0)):
        if chosen.sum() >= 6:
            result[name] = stats._num(months[chosen, 0].mean() / months[chosen, 1].mean())
    return result


@dataclass
class Prepared:
    """A strategy ready to run: the parsed market, and the rows of the test."""

    market: Market
    program: Program
    first: int
    last: int


def _bounds(market: Market, start: date, end: date) -> tuple[int, int]:
    trading = np.flatnonzero(
        market.close.bars.mask.any(axis=1)
        & (market.index >= pd.Timestamp(start))
        & (market.index <= pd.Timestamp(end))
    )
    return (int(trading[0]), int(trading[-1])) if len(trading) else (0, -1)


def prepare(
    market: Market, script: Any, params: Mapping[str, float], start: date, end: date
) -> tuple[Prepared | None, str | None]:
    """The strategy on this market, or None and the reason why nothing can be tested."""
    if not market.tickers:
        return None, "no_assets"
    first, last = _bounds(market, start, end)
    if last - first < 1:
        return None, "no_prices"
    context = Context(
        market.index, market.close, market.series, params, tuple(market.tickers), market.volume
    )
    program = run(script, context)
    rows = np.arange(first, last + 1)
    rows = rows[market.close.bars.mask[rows].any(axis=1)]
    known = _first_known(program, rows)
    if known < 0 or len(rows) - known < 2:
        return None, "warm_up"
    return Prepared(market, program, int(rows[known]), last), None


def _line(simulation: Simulation) -> pd.Series:
    return pd.Series(simulation.growth, index=simulation.index)


def _money_weighted(sim: Simulation, capital: float) -> float | None:
    """The yearly rate at which the deposits would have grown to the final value."""
    left = np.asarray((sim.index[-1] - sim.index).days) / 365.25
    if left[0] * 365.25 < stats.MIN_ANNUALISE_DAYS or sim.equity[-1] <= 0:
        return None
    paid = sim.deposits.copy()
    paid[0] += capital

    def grown(rate: float) -> float:
        with np.errstate(over="ignore"):
            return float((paid * (1 + rate) ** left).sum())

    low, high = -0.9999, 10.0
    while grown(high) < sim.equity[-1]:
        low, high = high, high * 10
        if high > 1e9:
            return None
    for _ in range(100):
        rate = (low + high) / 2
        low, high = (rate, high) if grown(rate) < sim.equity[-1] else (low, rate)
    return rate


def _account(sim: Simulation, hold: Simulation, capital: float) -> dict[str, Any]:
    """The money in the account when there are deposits. Both stop at a wipe-out."""
    over = int(np.argmax(sim.equity <= 0)) if sim.bust else len(sim.equity) - 1
    return {
        "values": [stats._num(v, 2) for v in sim.equity],
        "hold_values": [
            stats._num(v, 2) if i <= over else None for i, v in enumerate(hold.equity)
        ],
        "paid_in": [stats._num(v, 2) for v in capital + np.cumsum(sim.deposits)],
        "final_value": stats._num(sim.equity[-1], 2),
        "hold_final_value": stats._num(hold.equity[over] - (hold.deposits[over] if sim.bust else 0), 2),
        "total_paid_in": stats._num(capital + sim.deposits.sum(), 2),
        "money_weighted_return": stats._num(_money_weighted(sim, capital), 6),
    }


HOLD_SCRIPT = "target(normalize(where(known(close), 1, 0)))"


def report(
    prepared: Prepared,
    settings: Settings,
    bills: pd.Series | None,
    benchmark: tuple[str, pd.Series] | None,
    requested: tuple[date, date],
) -> dict[str, Any]:
    """Everything the page shows about one run."""
    market, program = prepared.market, prepared.program
    sim = simulate(market, program, settings, prepared.first, prepared.last, bills)
    risk_free = stats.RiskFree(bills)
    line, index = _line(sim), sim.index
    hold_program = run(HOLD_SCRIPT, Context(market.index, market.close, {}))
    held = simulate(market, hold_program, replace(settings, delay=0, max_leverage=1.0),
                    prepared.first, prepared.last, bills)
    hold = _line(held)
    paid_in = settings.capital + sim.deposits.sum()
    gross = np.abs(sim.weights).sum(axis=1)
    years = max((index[-1] - index[0]).days / 365.25, 1e-9)
    mean_equity = float(sim.equity.mean())
    long_enough = (index[-1] - index[0]).days >= stats.MIN_ANNUALISE_DAYS
    metrics = measure(line, risk_free, settings.capital) | {
        "final_value": stats._num(line.iloc[-1], 2),
        "exposure": stats._num(gross.mean()),
        "time_in_market": stats._num(float((gross > 1e-6).mean())),
        "turnover": stats._num(_ratio(sim.traded.sum() / 2 / years, mean_equity))
        if long_enough else None,
        "costs": stats._num(sim.costs.sum(), 2),
        "costs_share": stats._num(sim.costs.sum() / paid_in, 6),
    }

    lines: dict[str, pd.Series] = {}

    def compared(name: str, label: str, values: pd.Series) -> dict[str, Any]:
        scaled = values if name == "hold" else values / values.iloc[0] * settings.capital
        lines[name] = scaled
        return {
            "id": name,
            "label": label,
            "values": [stats._num(v, 2) for v in scaled.reindex(index).to_numpy()],
            "metrics": measure(scaled, risk_free, settings.capital),
            **_against(line, scaled, risk_free),
        }

    comparisons = [compared("hold", "Hold all, equal weights", hold)]
    warnings = [*program.warnings, *sim.warnings]
    if benchmark:
        name, levels = benchmark
        levels = stats._clean(levels)
        levels = levels[levels.index <= index[-1]].reindex(
            index, method="ffill", tolerance=pd.Timedelta(days=10)
        )
        if len(levels) and levels.notna().all() and (levels > 0).all():
            comparisons.append(compared("benchmark", name, levels))
        else:
            warnings.append(f"{name} does not have prices for the whole test, so its comparison line is left out.")
    split = _split(line, lines["hold"], settings, risk_free)
    per_asset = []
    for j, ticker in enumerate(market.tickers):
        own = [t for t in sim.trades if t["ticker"] == ticker]
        per_asset.append(
            {
                "ticker": ticker,
                "pnl": stats._num(sim.asset_pnl[j], 2),
                "contribution": stats._num(sim.asset_pnl[j] / paid_in, 6),
                "trades": len(own),
                "held": stats._num(float((np.abs(sim.weights[:, j]) > 1e-6).mean())),
                "average_weight": stats._num(sim.weights[:, j].mean()),
                "last_weight": stats._num(sim.weights[-1, j]),
                "first": market.index[int(np.argmax(market.close.bars.mask[:, j]))].strftime("%Y-%m-%d"),
            }
        )
    returns = line.pct_change().dropna().to_numpy()
    rows = market.index.get_indexer(index)
    dates = stats._dates(index)

    def is_late(day: pd.Timestamp) -> bool:
        return (day.date() - requested[0]).days > stats.LIMITED_BY_MIN_DAYS

    late_reason = None
    if is_late(index[0]):
        opened = market.index[_bounds(market, *requested)[0]]
        late_reason = "prices" if is_late(opened) else "warm_up"
    return {
        "reason": None,
        "start": dates[0],
        "end": dates[-1],
        "requested_start": requested[0].isoformat(),
        "late_start": late_reason is not None,
        "late_reason": late_reason,
        "bust": sim.bust,
        "tickers": market.tickers,
        "excluded": market.excluded,
        "params": program.params,
        "warnings": warnings,
        "kept_out": sim.kept_out,
        "dates": dates,
        "equity": [stats._num(v, 2) for v in line],
        "account": _account(sim, held, settings.capital) if settings.deposit else None,
        "gross": [stats._num(v) for v in gross],
        "weights": {
            t: [stats._num(v) for v in sim.weights[:, j]] for j, t in enumerate(market.tickers)
        },
        "metrics": metrics,
        "trade_summary": _trade_summary(sim.trades),
        "trades": sorted(sim.trades, key=lambda t: (t["entry"], t["ticker"])),
        "assets": per_asset,
        "comparisons": comparisons,
        "split": split,
        "calendar": None if sim.bust else stats._calendar_returns(line, None, requested[1]),
        "resampled": None if sim.bust else resample(returns),
        "falls": backtest_insight.falls(hold, line),
        "rolling_year": backtest_insight.rolling_year(line, hold),
        "conditions": backtest_insight.conditions(line, hold),
        "concentration": backtest_insight.concentration(line, hold, sim.trades),
        "exits": backtest_insight.exits(
            sim.trades,
            pd.DataFrame(
                np.where(market.close.bars.mask[rows], market.close.data[rows], np.nan),
                index, market.tickers,
            )[: int(np.argmax(sim.equity <= 0)) + 1 if sim.bust else None],
        ),
        "timing": None if sim.bust
        else backtest_insight.timing(sim.weights, market.close.data[rows], years=years),
        "risk_free": risk_free.over(index[0], index[-1]),
        "plots": [
            {
                "name": name,
                "lines": [
                    {"ticker": None if v.shared else t,
                     "values": [stats._num(x, 6) for x in v.data[rows, 0 if v.shared else j]]}
                    for j, t in enumerate(market.tickers[:1] if v.shared else market.tickers[:6])
                ],
            }
            for name, v in program.plots
        ],
    }


def _split(
    line: pd.Series, hold: pd.Series, settings: Settings, risk_free: stats.RiskFree
) -> dict[str, Any] | None:
    """The same run measured before and after a date, to see whether it held up."""
    at = round(len(line) * (1 - settings.holdout))
    if not settings.holdout or at < MIN_RETURNS or len(line) - at < MIN_RETURNS or line.iloc[at] <= 0:
        return None

    def parts(values: pd.Series) -> dict[str, Any]:
        return {
            "before": measure(values.iloc[: at + 1], risk_free, settings.capital),
            "after": measure(values.iloc[at:], risk_free),
        }

    return {
        "date": line.index[at].strftime("%Y-%m-%d"),
        "strategy": parts(line),
        "hold": parts(hold),
    }
