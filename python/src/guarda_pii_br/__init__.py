"""Brazilian personal-data guard for LLM agents: mask records going in, filter output going out."""

from .documents import is_valid_cnpj, is_valid_cpf
from .filter import REASON_ORDER, FilterResult
from .guard import DEFAULT_REFUSAL, MARKERS, NAME_TOKEN, Guard, NameStyle, filter_output, mask

__all__ = [
    "DEFAULT_REFUSAL",
    "MARKERS",
    "NAME_TOKEN",
    "REASON_ORDER",
    "FilterResult",
    "Guard",
    "NameStyle",
    "filter_output",
    "is_valid_cnpj",
    "is_valid_cpf",
    "mask",
]

__version__ = "0.1.0"
