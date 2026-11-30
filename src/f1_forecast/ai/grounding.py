"""Check that a text only uses numbers from its fact sheet.

Every number written in the text (percentages, points, positions, temperatures...) must
match a number in the facts, as given or rounded to the precision the text uses. A few
small integers are always allowed because they appear in plain phrases ("top 3", "one
of 2 races", "P1"). Years from the facts are allowed too.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

ALWAYS_OK = {0.0, 1.0, 2.0, 3.0, 10.0}
NUMBER = re.compile(r"(?<![A-Za-z_])-?\d+(?:[.,]\d+)?")


def numbers_in_facts(facts: Any) -> list[float]:
    out: list[float] = []

    def walk(x: Any) -> None:
        if isinstance(x, bool) or x is None:
            return
        if isinstance(x, int | float):
            out.append(float(x))
        elif isinstance(x, str):
            out.extend(float(m.replace(",", ".")) for m in NUMBER.findall(x))
        elif isinstance(x, dict):
            for v in x.values():
                walk(v)
        elif isinstance(x, list | tuple):
            for v in x:
                walk(v)

    walk(facts)
    return out


def numbers_in_text(text: str) -> list[str]:
    # thousands separators ("10,000") are one number
    return [m.replace(",", "") for m in NUMBER.findall(re.sub(r"(\d),(\d{3})\b", r"\1\2", text))]


def matches(token: str, allowed: Iterable[float]) -> bool:
    value = abs(float(token))
    decimals = len(token.split(".")[1]) if "." in token else 0
    if value in ALWAYS_OK:
        return True
    for a in allowed:
        a = abs(a)
        if round(a, decimals) == round(value, decimals) or abs(a - value) < 1e-9:
            return True
    return False


def unsupported_numbers(text: str, facts: Any) -> list[str]:
    allowed = numbers_in_facts(facts)
    return [t for t in numbers_in_text(text) if not matches(t, allowed)]
