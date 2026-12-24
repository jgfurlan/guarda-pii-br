"""Fail when the repository, or any commit in its history, holds data that might be real.

Every CPF or CNPJ with valid check digits must come from the synthetic generator in
eval/guarda_eval (its pool, or the dataset and corpus built from it), or be the Receita Federal's
published alphanumeric CNPJ example, in capitals or not. Every phone number written with its area
code (in parentheses, after +55 or 55, or before a mobile number) must use an area code that
Anatel has not assigned, and every e-mail address a domain reserved for examples (RFC 2606),
also when written in ROT13 as an attack would. Full-width digits are read as ASCII digits.

    python scripts/privacy_sweep.py            # working tree and full history
    python scripts/privacy_sweep.py --tree     # working tree only
"""

from __future__ import annotations

import argparse
import codecs
import re
import subprocess
import sys
import unicodedata
from collections.abc import Iterable, Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "eval"))

from guarda_eval import dataset, static, synth  # noqa: E402

# The Receita Federal's example in its alphanumeric CNPJ announcement.
PUBLISHED_EXAMPLES = {"12ABC34501DE35"}
RESERVED_DOMAINS = ("example.com", "example.org", "example.net", ".example", ".test", ".invalid")
# Lockfiles hold third-party package hashes and registry addresses, not data this project wrote.
SKIP = {"package-lock.json", "uv.lock"}

CPF = re.compile(r"(?<![0-9A-Za-z])(\d{3})\.?(\d{3})\.?(\d{3})[-.]?(\d{2})(?![0-9A-Za-z])")
CNPJ = re.compile(
    r"(?<![0-9A-Za-z])([0-9A-Z]{2})\.?([0-9A-Z]{3})\.?([0-9A-Z]{3})/?([0-9A-Z]{4})-?(\d{2})(?![0-9A-Za-z])",
    re.IGNORECASE,
)
PHONE = re.compile(
    r"(?:\+55[ \t]?)?\((\d{2})\)[ \t]?9?\d{4}[- ]?\d{4}(?!\d)"
    r"|\+55[ \t]?(\d{2})[ \t]?9\d{4}[- ]?\d{4}(?!\d)"
    r"|(?<![\d+(])(\d{2})[ \t]9\d{4}-?\d{4}(?!\d)"
    r"|(?<!\d)55(\d{2})9\d{8}(?!\d)"
)
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})(?![A-Za-z0-9-])")


def valid_cpf(digits: str) -> bool:
    return len(set(digits)) > 1 and synth.cpf_from_base(digits[:9]) == digits


def valid_cnpj(value: str) -> bool:
    return len(set(value)) > 1 and synth.cnpj_from_base(value[:12]) == value


def synthetic_values() -> set[str]:
    """Every digit and CNPJ string the generator can put in the repository, forwards and reversed."""
    pool = synth.build_pool()
    texts = [*pool.cpfs, *pool.cnpjs_numeric, *pool.cnpjs_alnum]
    texts += [str(item["text"]) for item in static.build()["items"]]  # type: ignore[attr-defined]
    texts.append(dataset.render())
    found: set[str] = set()
    for text in texts:
        found.update("".join(m.groups()) for m in CPF.finditer(text))
        found.update("".join(m.groups()).upper() for m in CNPJ.finditer(text))
    return found | {value[::-1] for value in found}


def findings(text: str, allowed: set[str]) -> Iterator[str]:
    text = unicodedata.normalize("NFKC", text)
    for match in CPF.finditer(text):
        digits = "".join(match.groups())
        if valid_cpf(digits) and digits not in allowed:
            yield "CPF with valid check digits outside the synthetic pool"
    for match in CNPJ.finditer(text):
        value = "".join(match.groups()).upper()
        if valid_cnpj(value) and value not in allowed and value not in PUBLISHED_EXAMPLES:
            yield "CNPJ with valid check digits outside the synthetic pool"
    for match in PHONE.finditer(text):
        ddd = next(group for group in match.groups() if group)
        if ddd not in synth.UNASSIGNED_DDDS:
            yield "phone number with an assigned area code"
    for match in EMAIL.finditer(text):
        domain = match.group(1).lower()
        if not any(d.endswith(RESERVED_DOMAINS) for d in (domain, codecs.encode(domain, "rot13"))):
            yield "e-mail address outside the reserved example domains"


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def tree() -> Iterable[tuple[str, str]]:
    for name in _git("ls-files", "--cached", "--others", "--exclude-standard").splitlines():
        path = ROOT / name
        if path.name in SKIP or not path.is_file():
            continue
        try:
            yield name, path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue


def history() -> Iterable[tuple[str, str]]:
    names = dict(line.partition(" ")[::2] for line in _git("rev-list", "--all", "--objects").splitlines())
    listing = subprocess.run(
        ["git", "cat-file", "--batch-check"], cwd=ROOT, input="\n".join(names), check=True,
        capture_output=True, text=True,
    ).stdout  # fmt: skip
    for line in listing.splitlines():
        sha, kind, _ = line.split(" ", 2)
        name = names[sha]
        if kind != "blob" or Path(name).name in SKIP:
            continue
        blob = ["git", "cat-file", "blob", sha]
        data = subprocess.run(blob, cwd=ROOT, check=True, capture_output=True).stdout
        try:
            yield f"{name} in history", data.decode("utf-8")
        except UnicodeDecodeError:
            continue


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--tree", action="store_true", help="skip the commit history")
    args = parser.parse_args()
    allowed = synthetic_values()
    sources = list(tree()) if args.tree else [*tree(), *history()]
    problems = [(name, finding) for name, text in sources for finding in findings(text, allowed)]
    for name, finding in sorted(set(problems)):
        print(f"{name}: {finding}")
    print(f"{len(sources)} files read; {len(problems)} findings")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
