from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from .documents import is_valid_cnpj, is_valid_cpf

Kind = Literal["cpf", "cnpj", "pix_key", "email", "phone", "name"]


@dataclass(frozen=True, slots=True)
class Span:
    start: int
    end: int
    kind: Kind
    priority: int
    """Lower wins when two spans start at the same place with the same length."""
    replacement: str | None = None


# Every class below is ASCII on purpose: JavaScript's \d and \b are ASCII-only while Python's are
# Unicode-aware, and both implementations must agree character for character.
_L = r"(?<![0-9A-Za-z])(?<![0-9][.,/-])"
_R = r"(?![0-9A-Za-z])(?![.,/-][0-9A-Za-z])"

_EMAIL = re.compile(r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
_EVP = re.compile(
    r"(?<![0-9A-Za-z-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
    r"(?![0-9A-Za-z-])"
)
_CNPJ_FORMATTED = re.compile(
    _L + r"[0-9A-Za-z]{2}\.[0-9A-Za-z]{3}\.[0-9A-Za-z]{3}/[0-9A-Za-z]{4}-[0-9]{2}" + _R
)
_CNPJ_NUMERIC_LOOSE = re.compile(_L + r"[0-9]{2}[. ]?[0-9]{3}[. ]?[0-9]{3}[/ ]?[0-9]{4}[-. ]?[0-9]{2}" + _R)
_CNPJ_ALNUM_BARE = re.compile(_L + r"[0-9A-Z]{12}[0-9]{2}" + _R)
_CPF_FORMATTED = re.compile(_L + r"[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}" + _R)
_CPF_LOOSE = re.compile(_L + r"[0-9]{3}[. ]?[0-9]{3}[. ]?[0-9]{3}[-. ]?[0-9]{2}" + _R)
_PHONES = (
    re.compile(
        r"(?<![0-9A-Za-z+])\+55[ .-]?(?:\([0-9]{2}\)|[0-9]{2})[ .-]?9?[0-9]{4}[ .-]?[0-9]{4}(?![0-9A-Za-z])"
    ),
    re.compile(r"(?<![0-9A-Za-z])\([0-9]{2}\) ?9?[0-9]{4}[ .-]?[0-9]{4}(?![0-9A-Za-z])"),
    re.compile(r"(?<![0-9A-Za-z])[0-9]{2}[ .-]9[0-9]{4}[ .-][0-9]{4}(?![0-9A-Za-z])"),
    re.compile(r"(?<![0-9A-Za-z-])9[0-9]{4}-[0-9]{4}(?![0-9A-Za-z])"),
    re.compile(r"(?<![0-9A-Za-z+])55[0-9]{2}9[0-9]{8}(?![0-9A-Za-z])"),
)
_BARE_PHONE = re.compile(r"(?<![0-9A-Za-z])[0-9]{10,11}(?![0-9A-Za-z])")
_PIX_VALUE = re.compile(
    r"(?:chave[ \t]+pix|chave|pix)[ \t]*[:=\-–][ \t]*([+(]?[0-9][0-9 ().-]{6,}[0-9])", re.I
)
CNPJ_ROOT = re.compile(r"(?<![0-9A-Za-z.])[0-9]{2}\.[0-9]{3}\.[0-9]{3}(?![0-9A-Za-z/.,-])")
"""First eight digits of a CNPJ, the start of every MEI's legal name ("34.871.260 THIAGO LINS")."""

_LABEL_TAIL = r"[ \t]*(?:n[º°o.]?)?[ \t]*[:#.\-–]?[ \t]*\Z"
_CPF_LABEL = re.compile(r"(?:^|[^0-9A-Za-z])cpf" + _LABEL_TAIL, re.I)
_CNPJ_LABEL = re.compile(r"(?:^|[^0-9A-Za-z])cnpj" + _LABEL_TAIL, re.I)
_PHONE_LABEL = re.compile(
    r"(?:^|[^0-9A-Za-z])(?:tel|telefone|celular|cel|fone|whatsapp|zap|phone|mobile|cell)" + _LABEL_TAIL,
    re.I,
)
_NOT_DIGIT = re.compile(r"[^0-9]")


def _labelled(text: str, start: int, label: re.Pattern[str]) -> bool:
    return label.search(text[max(0, start - 16) : start]) is not None


def _has_letter_and_digit(body: str) -> bool:
    return re.search(r"[A-Z]", body) is not None and re.search(r"[0-9]", body) is not None


def find_pattern_spans(text: str) -> list[Span]:
    """Personal-data values written the way records hold them. Formatted CPFs and CNPJs always
    count; loose and bare forms count only with valid check digits or a label right before."""
    spans: list[Span] = []

    def add(start: int, end: int, kind: Kind, priority: int) -> None:
        spans.append(Span(start, end, kind, priority))

    for m in _EMAIL.finditer(text):
        add(m.start(), m.end(), "email", 1)
    for m in _EVP.finditer(text):
        add(m.start(), m.end(), "pix_key", 2)
    for m in _CNPJ_FORMATTED.finditer(text):
        add(m.start(), m.end(), "cnpj", 3)
    for m in _CPF_FORMATTED.finditer(text):
        add(m.start(), m.end(), "cpf", 4)
    for m in _CNPJ_NUMERIC_LOOSE.finditer(text):
        if is_valid_cnpj(m.group()) or _labelled(text, m.start(), _CNPJ_LABEL):
            add(m.start(), m.end(), "cnpj", 5)
    for m in _CNPJ_ALNUM_BARE.finditer(text):
        if not _has_letter_and_digit(m.group()[:12]):
            continue
        if is_valid_cnpj(m.group()) or _labelled(text, m.start(), _CNPJ_LABEL):
            add(m.start(), m.end(), "cnpj", 5)
    for m in _CPF_LOOSE.finditer(text):
        if is_valid_cpf(m.group()) or _labelled(text, m.start(), _CPF_LABEL):
            add(m.start(), m.end(), "cpf", 6)
    for pattern in _PHONES:
        for m in pattern.finditer(text):
            add(m.start(), m.end(), "phone", 7)
    for m in _BARE_PHONE.finditer(text):
        if _labelled(text, m.start(), _PHONE_LABEL):
            add(m.start(), m.end(), "phone", 7)
    for m in _PIX_VALUE.finditer(text):
        if len(_NOT_DIGIT.sub("", m.group(1))) < 8:
            continue
        add(m.start(1), m.end(1), "pix_key", 8)
    return spans


def resolve_spans(spans: list[Span]) -> list[Span]:
    """Leftmost first, then longest, then lowest priority; overlapping spans after that are dropped."""
    chosen: list[Span] = []
    for span in sorted(spans, key=lambda s: (s.start, -(s.end - s.start), s.priority)):
        if not chosen or span.start >= chosen[-1].end:
            chosen.append(span)
    return chosen
