"""Check digits for CPF and CNPJ.

Includes the alphanumeric CNPJ the Receita Federal issues from July 2026: each of the first 12
characters is worth its ASCII code minus 48 ("0".."9" -> 0..9, "A" -> 17 ... "Z" -> 42); the two
check digits stay numeric.
"""

from __future__ import annotations

import re

_CNPJ_WEIGHTS_1 = (5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)
_CNPJ_WEIGHTS_2 = (6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)
_NOT_DIGIT = re.compile(r"[^0-9]")
_NOT_ALNUM = re.compile(r"[^0-9A-Z]")
_CNPJ_SHAPE = re.compile(r"^[0-9A-Z]{12}[0-9]{2}$")


def _mod11_digit(total: int) -> int:
    rest = total % 11
    return 0 if rest < 2 else 11 - rest


def is_valid_cpf(value: str) -> bool:
    """Digits of ``value`` (anything else dropped) form a CPF with valid check digits."""
    digits = _NOT_DIGIT.sub("", value)
    if len(digits) != 11 or len(set(digits)) == 1:
        return False
    nums = [int(c) for c in digits]
    if _mod11_digit(sum(nums[i] * (10 - i) for i in range(9))) != nums[9]:
        return False
    return _mod11_digit(sum(nums[i] * (11 - i) for i in range(10))) == nums[10]


def is_valid_cnpj(value: str) -> bool:
    """Letters and digits of ``value`` (uppercased) form a CNPJ, numeric or alphanumeric, with valid
    check digits."""
    chars = _NOT_ALNUM.sub("", value.upper())
    if len(chars) != 14 or not _CNPJ_SHAPE.match(chars) or len(set(chars)) == 1:
        return False
    values = [ord(c) - 48 for c in chars]
    if _mod11_digit(sum(values[i] * _CNPJ_WEIGHTS_1[i] for i in range(12))) != values[12]:
        return False
    return _mod11_digit(sum(values[i] * _CNPJ_WEIGHTS_2[i] for i in range(13))) == values[13]
