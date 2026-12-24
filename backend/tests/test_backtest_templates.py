"""Validate every strategy template in frontend/src/utils/backtest/templates.ts."""
import re
from pathlib import Path

import pytest

from services.backtest_lang import check

TEMPLATES_FILE = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "src"
    / "utils"
    / "backtest"
    / "templates.ts"
)

_SCRIPT_BLOCK_RE = re.compile(
    r"id:\s*'([^']+)'[\s\S]*?script:\s*`([^`]*)`",
    re.MULTILINE,
)


def _extract_templates() -> list[tuple[str, str]]:
    text = TEMPLATES_FILE.read_text(encoding="utf-8")
    matches = _SCRIPT_BLOCK_RE.findall(text)
    assert len(matches) >= 10, f"Expected at least 10 templates, found {len(matches)}"
    for tid, script in matches:
        assert "${" not in script, f"Template {tid} must not use template interpolation"
    return matches


@pytest.mark.parametrize("template_id,script", _extract_templates())
def test_backtest_template_script_is_valid(template_id: str, script: str):
    program = check(script)
    assert program is not None
    assert len(program.params) >= 1, f"Template {template_id} should declare at least one param()"
