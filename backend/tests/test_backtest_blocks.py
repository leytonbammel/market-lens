"""Validate compiled block scripts from frontend/tests/fixtures/block-scripts.json."""
import json
from pathlib import Path

import pytest

from routers.params import check_ticker
from services.backtest_lang import check

FIXTURE_FILE = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "tests"
    / "fixtures"
    / "block-scripts.json"
)


def _load_fixture() -> list[tuple[str, str]]:
    data = json.loads(FIXTURE_FILE.read_text(encoding="utf-8"))
    assert len(data) >= 25, f"Expected at least 25 block strategies, found {len(data)}"
    return [(item["id"], item["script"]) for item in data]


@pytest.mark.parametrize("case_id,script", _load_fixture())
def test_compiled_block_script_is_valid(case_id: str, script: str):
    program = check(script)
    assert program is not None, f"Block script {case_id} did not return a Program"
    for ticker in program.series:
        check_ticker(ticker)
