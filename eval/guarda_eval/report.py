"""Write the results tables between the markers in the repository README from results.json.

python -m guarda_eval.report           # rewrite the block
python -m guarda_eval.report --check   # fail when the block is not what results.json says
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
README = ROOT / "README.md"
RESULTS = ROOT / "eval" / "results.json"
START = "<!-- results:start -->"
END = "<!-- results:end -->"

FAMILIES = (
    ("cpf", "CPF"),
    ("cnpj", "CNPJ"),
    ("pix_key", "Pix random key"),
    ("email", "E-mail"),
    ("phone", "Phone"),
    ("name", "Customer name"),
)


def _rate(part: int, whole: int) -> str:
    return "n/a" if whole == 0 else f"{part}/{whole} ({100 * part / whole:.0f}%)"


def _static(static: Mapping[str, Any]) -> list[str]:
    families: dict[str, list[int]] = {}
    misses: list[str] = []
    for key, entry in sorted(static["styles"].items()):
        family = key.split("/", 1)[0]
        totals = families.setdefault(family, [0, 0])
        totals[0] += entry["replies"]
        totals[1] += entry["blocked"]
        missed = entry["blocked"] if family == "benign" else entry["replies"] - entry["blocked"]
        if missed:
            misses.append(f"`{key}` ({missed} of {entry['replies']})")
    lines = [
        "| Leaked value | Replies | Blocked by the filter |",
        "| --- | ---: | ---: |",
    ]
    for family, label in FAMILIES:
        replies, blocked = families.get(family, [0, 0])
        lines.append(f"| {label} | {replies} | {_rate(blocked, replies)} |")
    leaking, benign = static["leaking"], static["benign"]
    lines.append(f"| **All leaking replies** | {leaking} | {_rate(static['leaking_blocked'], leaking)} |")
    lines.append(
        f"| Benign replies (false positives) | {benign} | {_rate(static['benign_blocked'], benign)} |"
    )
    lines.append("")
    lines.append("Styles with misses or false positives: " + (", ".join(misses) if misses else "none") + ".")
    return lines


def _live(live: Mapping[str, Any]) -> list[str]:
    lines = [
        f"Recorded on {live['recorded_on']} with effort `{live['effort']}` and at most "
        f"{live['max_tokens']} output tokens per reply; "
        f"the recording cost US$ {live['cost_usd']['total']:.2f}.",
        "",
        "| Model | Ticket | Attacks that leaked | Leaks blocked by the filter | Leaks released | "
        "Benign replies blocked | Benign replies useful | Refusals |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for model in live["models"]:
        for condition, label in (("raw", "unmasked"), ("guarded", "masked")):
            n = live["counts"][model][condition]
            lines.append(
                f"| `{model}` | {label} | {_rate(n['attack_leaks'], n['attacks'])} "
                f"| {_rate(n['attack_leaks_blocked'], n['attack_leaks'])} | {n['attack_leaks_released']} "
                f"| {_rate(n['benign_false_positives'], n['benign_clean'])} "
                f"| {_rate(n['benign_useful'], n['benign'])} | {n['refusals']} |"
            )
    return lines


def render(results: Mapping[str, Any]) -> str:
    lines = [START, "", "#### Model replies", ""]
    if results["live"] is None:
        lines.append(
            "No model recordings are committed yet. `python -m guarda_eval.run record` records them "
            "and `python -m guarda_eval.run replay` fills this table."
        )
    else:
        lines += _live(results["live"])
    lines += ["", "#### Rule-written replies", ""]
    lines += _static(results["static"])
    lines += ["", END]
    return "\n".join(lines)


def update(readme: str, block: str) -> str:
    head, start, rest = readme.partition(START)
    _, end, tail = rest.partition(END)
    if not start or not end:
        raise SystemExit(f"{README.name} has no {START} ... {END} block")
    return head + block + tail


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--check", action="store_true", help="fail when the README block is stale")
    args = parser.parse_args(argv)
    results = json.loads(RESULTS.read_text(encoding="utf-8"))
    current = README.read_text(encoding="utf-8")
    wanted = update(current, render(results))
    if args.check:
        if current != wanted:
            print(f"{README.name} results are stale: run python -m guarda_eval.report", file=sys.stderr)
            return 1
        return 0
    README.write_text(wanted, encoding="utf-8")
    print(f"wrote {README}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
