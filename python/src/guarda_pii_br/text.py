from __future__ import annotations

import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Token:
    start: int
    end: int
    text: str
    norm: str
    """Lowercase, without accents: the form every word list compares."""


def _is_mark(c: str) -> bool:
    return unicodedata.category(c).startswith("M")


def clean(text: str) -> str:
    """Compatibility decomposition with combining marks and invisible format characters
    (zero-width spaces and joiners, soft hyphens, BOM) removed. Full-width digits become ASCII and
    accents drop, so "１２２" and "Dé\u200bbora" compare as "122" and "Debora"."""
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not (_is_mark(c) or unicodedata.category(c) == "Cf"))


def fold(word: str) -> str:
    return clean(word).lower().replace("’", "'")


def is_upper_initial(word: str) -> bool:
    first = word[0]
    return first.upper() == first and first.lower() != first


def capitalize(word: str) -> str:
    return word[0].upper() + word[1:].lower()


def tokenize(text: str) -> list[Token]:
    """Words: runs of letters (combining marks kept with their letter), joined across a single
    apostrophe or hyphen that sits between two letters ("D'Ávila", "Ana-Clara", "e-mail") and
    across an invisible format character, such as a zero-width space or soft hyphen, between two."""
    tokens: list[Token] = []
    n = len(text)
    i = 0
    while i < n:
        if not text[i].isalpha():
            i += 1
            continue
        start = i
        j = i + 1
        while j < n:
            c = text[j]
            if c.isalpha() or _is_mark(c):
                j += 1
                continue
            if (c in "'’-" or unicodedata.category(c) == "Cf") and j + 1 < n and text[j + 1].isalpha():
                j += 1
                continue
            break
        word = text[start:j]
        tokens.append(Token(start, j, word, fold(word)))
        i = j
    return tokens
