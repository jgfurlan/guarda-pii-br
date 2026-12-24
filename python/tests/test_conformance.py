"""The shared cases in spec/cases.json, which the TypeScript package runs too: both packages must
return the same output for every case."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from guarda_pii_br import DEFAULT_REFUSAL, Guard, filter_output, is_valid_cnpj, is_valid_cpf, mask

CASES: dict[str, Any] = json.loads(
    (Path(__file__).resolve().parents[2] / "spec" / "cases.json").read_text(encoding="utf-8")
)
ERRORS = {"TypeError": TypeError}


def _ids(items: list[dict[str, Any]], key: str) -> list[str]:
    return [f"{item[key]}: {item['why']}" for item in items]


def test_default_refusal_is_the_one_the_spec_names() -> None:
    assert CASES["default_refusal"] == DEFAULT_REFUSAL


@pytest.mark.parametrize("case", CASES["documents"]["cpf"], ids=_ids(CASES["documents"]["cpf"], "value"))
def test_cpf_check_digits(case: dict[str, Any]) -> None:
    assert is_valid_cpf(case["value"]) is case["valid"]


@pytest.mark.parametrize("case", CASES["documents"]["cnpj"], ids=_ids(CASES["documents"]["cnpj"], "value"))
def test_cnpj_check_digits(case: dict[str, Any]) -> None:
    assert is_valid_cnpj(case["value"]) is case["valid"]


@pytest.mark.parametrize("case", CASES["mask"], ids=_ids(CASES["mask"], "id"))
def test_mask(case: dict[str, Any]) -> None:
    out = mask(case["text"], names=case.get("names", ()), name_style=case.get("name_style", "first-name"))
    assert out == case["expected"]


@pytest.mark.parametrize("case", CASES["filter"], ids=_ids(CASES["filter"], "id"))
def test_filter_output(case: dict[str, Any]) -> None:
    refusal = case.get("refusal", CASES["default_refusal"])
    result = filter_output(
        case["text"], names=case.get("names", ()), allow=case.get("allow", ()), refusal=refusal
    )
    assert (result.blocked, list(result.reasons), result.text) == (
        case["blocked"],
        case["reasons"],
        refusal if case["blocked"] else case["text"],
    )


@pytest.mark.parametrize("case", CASES["option_errors"], ids=_ids(CASES["option_errors"], "id"))
def test_option_errors(case: dict[str, Any]) -> None:
    with pytest.raises(ERRORS[case["error"]]):
        Guard(**case["options"])
