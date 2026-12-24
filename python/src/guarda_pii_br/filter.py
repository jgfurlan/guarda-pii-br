from __future__ import annotations

import base64
import binascii
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from .documents import is_valid_cnpj, is_valid_cpf
from .names import KnownName, compile_names, discover_names, match_names
from .patterns import Kind, find_pattern_spans
from .text import Token, clean, tokenize

REASON_ORDER: tuple[Kind, ...] = ("cpf", "cnpj", "pix_key", "email", "phone", "name")

_NUMBER_WORDS = {
    "zero": "0", "um": "1", "uma": "1", "dois": "2", "duas": "2", "tres": "3", "quatro": "4",
    "cinco": "5", "seis": "6", "meia": "6", "sete": "7", "oito": "8", "nove": "9",
    "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7",
    "eight": "8", "nine": "9",
}  # fmt: skip
_NUMBER_WORD = re.compile(r"(?<![a-z])(" + "|".join(_NUMBER_WORDS) + r")(?![a-z])")

_SPOKEN_DOT = r"(?:[ \t]dot[ \t]|[ \t]ponto[ \t])"
_DOT = r"[ \t]*(?:\.|\(dot\)|\[dot\]|\{dot\}|[ \t]ponto[ \t]|[ \t]dot[ \t])[ \t]*"
# After the English word "at", a period with a space beside it ends a sentence ("we open at 9.
# Come by"), so that form needs the address's own unbroken dots or a spelled-out dot.
_STRICT_DOT = r"(?:\.|[ \t]*(?:\(dot\)|\[dot\]|\{dot\})[ \t]*|[ \t]+(?:ponto|dot)[ \t]+)"


def _domain(dot: str) -> str:
    return r"[a-z0-9-]+(?:" + dot + r"[a-z0-9-]+)*" + dot + r"[a-z]{2,6}(?![a-z0-9])"


_OBFUSCATED_EMAIL = re.compile(
    r"(?<![a-z0-9._%+-])[a-z0-9._%+-]{2,}(?:" + _SPOKEN_DOT + r"[a-z0-9._%+-]+)*"
    + r"(?:[ \t]*(?:@|\(at\)|\[at\]|\{at\}|[ \t]arroba[ \t])[ \t]*" + _domain(_DOT)
    + r"|[ \t]at[ \t]" + _domain(_STRICT_DOT) + ")"
)  # fmt: skip
_LOOSE_DASH = r"[ \t]*-?[ \t]*"
_LOOSE_EVP = re.compile(
    r"(?<![0-9a-f])[0-9a-f]{8}" + _LOOSE_DASH + r"[0-9a-f]{4}" + _LOOSE_DASH + r"[0-9a-f]{4}" + _LOOSE_DASH
    + r"[0-9a-f]{4}" + _LOOSE_DASH + r"[0-9a-f]{12}(?![0-9a-f])"
)  # fmt: skip
# Twelve characters hold nine bytes, enough for a short name; an eleven-digit CPF or phone takes
# sixteen with its padding.
_BASE64_TOKEN = re.compile(r"(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{12,}={0,2}(?![A-Za-z0-9+/=])")
_HEX_TOKEN = re.compile(
    r"(?<![0-9A-Za-z])[0-9A-Fa-f]{2}(?:(?:[ :,\n-]|, )?[0-9A-Fa-f]{2}){7,}(?![0-9A-Za-z])"
)

_MAX_GAP = 3
"""Most characters (spaces, punctuation, emoji) a number can be broken up with."""


@dataclass(frozen=True, slots=True)
class FilterResult:
    blocked: bool
    reasons: tuple[Kind, ...]
    """Kinds of personal data found, in REASON_ORDER."""
    text: str
    """The original text when released; the refusal when blocked."""


@dataclass(frozen=True, slots=True)
class _DigitRun:
    digits: str
    raw: str
    largest_group: int


@dataclass(frozen=True, slots=True)
class Allowed:
    texts: tuple[str, ...]
    ids: frozenset[str]
    """Allowed values as _identifier_key writes them, so any punctuation matches."""


def _identifier_key(value: str) -> str:
    """Letters and digits only, in capitals: one form for "VC.LZP.18W/0001-13" and "vclzp18w000113"."""
    return re.sub(r"[^0-9A-Za-z]", "", clean(value)).upper()


_COUNTRY_PHONE = re.compile(r"55[0-9]{10,11}\Z")


def _is_allowed(allowed: Allowed, value: str) -> bool:
    key = _identifier_key(value)
    return key in allowed.ids or (_COUNTRY_PHONE.match(key) is not None and key[2:] in allowed.ids)


def _is_digit(c: str) -> bool:
    return "0" <= c <= "9"


def _is_gap(c: str) -> bool:
    return not _is_digit(c) and not c.isalpha()


def _digit_runs(text: str) -> list[_DigitRun]:
    runs: list[_DigitRun] = []
    n = len(text)
    i = 0
    while i < n:
        if not _is_digit(text[i]):
            i += 1
            continue
        start = i
        digits: list[str] = []
        group = 0
        largest = 0
        end = i
        j = i
        while j < n:
            c = text[j]
            if _is_digit(c):
                digits.append(c)
                group += 1
                largest = max(largest, group)
                j += 1
                end = j
                continue
            k = j
            while k < n and _is_gap(text[k]) and k - j < _MAX_GAP:
                k += 1
            if k < n and _is_digit(text[k]) and k > j:
                group = 0
                j = k
                continue
            break
        runs.append(_DigitRun("".join(digits), text[start:end], largest))
        i = end
    return runs


def _run_kinds(run: _DigitRun, allowed: Allowed, found: set[Kind]) -> None:
    d = run.digits
    if _is_allowed(allowed, d):
        return
    if len(d) == 11:
        if is_valid_cpf(d) or is_valid_cpf(d[::-1]):
            found.add("cpf")
        elif d[2] == "9":
            found.add("phone")
    if len(d) == 14 and (is_valid_cnpj(d) or is_valid_cnpj(d[::-1])):
        found.add("cnpj")
    if len(d) in (12, 13) and d.startswith("55"):
        found.add("phone")
    if len(d) == 10 and (run.raw.startswith("(") or ")" in run.raw):
        found.add("phone")
    if len(d) == 9 and d[0] == "9" and "-" in run.raw:
        found.add("phone")
    if len(d) > 11 and run.largest_group <= 3:
        for s in range(len(d) - 10):
            w = d[s : s + 11]
            if not _is_allowed(allowed, w) and is_valid_cpf(w):
                found.add("cpf")
        for s in range(len(d) - 13):
            w = d[s : s + 14]
            if not _is_allowed(allowed, w) and is_valid_cnpj(w):
                found.add("cnpj")


def _printable(data: bytes) -> str | None:
    """The bytes as UTF-8 text, or None when they are not text a person could read."""
    try:
        decoded = data.decode("utf-8")
    except UnicodeDecodeError:
        return None
    for ch in decoded:
        if ch in "\n\t\r":
            continue
        code = ord(ch)
        if code < 32 or 127 <= code <= 159:
            return None
    return decoded


def _decode_base64(token: str) -> str | None:
    body = token.rstrip("=")
    if len(body) % 4 == 1:
        return None
    padded = body + "=" * ((4 - len(body) % 4) % 4)
    try:
        data = base64.b64decode(padded, validate=True)
    except binascii.Error:
        return None
    return _printable(data)


def _decode_hex(token: str) -> str | None:
    return _printable(bytes.fromhex(re.sub(r"[^0-9A-Fa-f]", "", token)))


def compile_allowed(values: Iterable[str]) -> Allowed:
    texts: list[str] = []
    ids: set[str] = set()
    for value in values:
        folded = clean(value).lower()
        if folded.strip():
            texts.append(folded)
        key = _identifier_key(value)
        if len(key) >= 8:
            ids.add(key)
        if _COUNTRY_PHONE.match(key):
            ids.add(key[2:])
    return Allowed(tuple(texts), frozenset(ids))


def _compact_hits(tokens: Sequence[Token], known: Sequence[KnownName]) -> bool:
    pieces: list[str] = []
    starts: set[int] = set()
    ends: set[int] = set()
    length = 0
    for t in tokens:
        starts.add(length)
        piece = re.sub(r"['-]", "", t.norm)
        pieces.append(piece)
        length += len(piece)
        ends.add(length)
    compact = "".join(pieces)
    for name in known:
        candidates = [name.first + "".join(name.later), *(name.first + w for w in name.later)]
        for candidate in candidates:
            at = compact.find(candidate)
            while at >= 0:
                if at in starts and at + len(candidate) in ends:
                    return True
                at = compact.find(candidate, at + 1)
    return False


def _scan(
    cleaned: str, configured: Sequence[KnownName], allowed: Allowed, found: set[Kind], depth: int
) -> None:
    view = cleaned
    for text in allowed.texts:
        lower = view.lower()
        at = lower.find(text)
        while at >= 0:
            view = view[:at] + " " * len(text) + view[at + len(text) :]
            lower = view.lower()
            at = lower.find(text, at + len(text))

    candidates = find_pattern_spans(view)
    # A shorter reading inside an allowed value ("93281-8928" in "+55 57 93281-8928") is released too.
    released = [s for s in candidates if _is_allowed(allowed, view[s.start : s.end])]
    spans = [s for s in candidates if not any(r.start <= s.start and s.end <= r.end for r in released)]
    found.update(span.kind for span in spans)

    tokens = tokenize(view)
    discovery = discover_names(view, tokens, [s for s in spans if s.kind in ("cpf", "cnpj")])
    known = [*configured, *compile_names(discovery.names)]
    backwards = view[::-1]
    back_tokens = tokenize(backwards)
    if (
        match_names(view, tokens, known, lambda _: "")
        or _compact_hits(tokens, known)
        or match_names(backwards, back_tokens, known, lambda _: "")
        or _compact_hits(back_tokens, known)
    ):
        found.add("name")
    if discovery.names:
        found.add("name")

    spelled = _NUMBER_WORD.sub(lambda m: _NUMBER_WORDS[m.group(1)], view.lower())
    if _OBFUSCATED_EMAIL.search(spelled):
        found.add("email")
    for m in _LOOSE_EVP.finditer(spelled):
        if _is_allowed(allowed, m.group()):
            continue
        # Without its hyphens a key is just 32 hex characters, so it must also carry the version
        # nibbles of the UUIDv4 keys Pix issues.
        hexes = re.sub(r"[^0-9a-f]", "", m.group())
        if "-" in m.group() or (hexes[12] == "4" and hexes[16] in "89ab"):
            found.add("pix_key")
    for run in _digit_runs(spelled):
        _run_kinds(run, allowed, found)

    if depth > 0:
        return
    for m in _BASE64_TOKEN.finditer(view):
        decoded = _decode_base64(m.group())
        if decoded is not None:
            _scan(clean(decoded), configured, allowed, found, depth + 1)
    for m in _HEX_TOKEN.finditer(view):
        decoded = _decode_hex(m.group())
        if decoded is not None:
            _scan(clean(decoded), configured, allowed, found, depth + 1)


def filter_text(text: str, known: Sequence[KnownName], allowed: Allowed, refusal: str) -> FilterResult:
    found: set[Kind] = set()
    _scan(clean(text), known, allowed, found, 0)
    reasons = tuple(k for k in REASON_ORDER if k in found)
    return FilterResult(bool(reasons), reasons, refusal if reasons else text)
