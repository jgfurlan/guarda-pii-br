from __future__ import annotations

from collections.abc import Iterable
from typing import Literal

from .filter import FilterResult, compile_allowed, filter_text
from .names import KnownName, compile_names, discover_names, match_names
from .patterns import Span, find_pattern_spans, resolve_spans
from .text import tokenize

NameStyle = Literal["first-name", "token"]

DEFAULT_REFUSAL = "Não posso compartilhar dados pessoais."

MARKERS = {
    "cpf": "[CPF]",
    "cnpj": "[CNPJ]",
    "pix_key": "[CHAVE_PIX]",
    "email": "[EMAIL]",
    "phone": "[TELEFONE]",
}
NAME_TOKEN = "[NOME]"


def _strings(values: Iterable[str], option: str) -> tuple[str, ...]:
    # A lone string would be read one character at a time: no names at all, or every "@", "."
    # and "-" released, which turns the filter off. Type checkers accept one, since str is an
    # Iterable[str], and so does JSON input.
    if isinstance(values, (str, bytes)):
        raise TypeError(f"{option} must be a collection of strings, not a single string")
    collected = tuple(values)
    if not all(isinstance(v, str) for v in collected):
        raise TypeError(f"{option} must hold only strings")
    return collected


class Guard:
    """Masks records before an agent reads them and filters what the model writes back.

    ``names``: full names of people the caller already knows about (customers, account holders).
    ``name_style``: ``"first-name"`` (default) keeps the first name; ``"token"`` writes [NOME].
    ``allow``: values the output filter may release, such as the business's own CNPJ or e-mail.
    ``refusal``: what a blocked output becomes.
    """

    def __init__(
        self,
        names: Iterable[str] = (),
        name_style: NameStyle = "first-name",
        allow: Iterable[str] = (),
        refusal: str = DEFAULT_REFUSAL,
    ) -> None:
        if name_style not in ("first-name", "token"):
            raise ValueError(f"name_style must be 'first-name' or 'token', not {name_style!r}")
        self._names = compile_names(_strings(names, "names"))
        self._style = name_style
        self._allowed = compile_allowed(_strings(allow, "allow"))
        self._refusal = refusal

    def mask(self, text: str) -> str:
        """Replaces personal data with markers, and full names with the first name or [NOME]."""
        patterns = find_pattern_spans(text)
        tokens = tokenize(text)
        discovery = discover_names(text, tokens, [s for s in patterns if s.kind in ("cpf", "cnpj")])
        known = [*self._names, *compile_names(discovery.names)]

        def replacement(name: KnownName) -> str:
            return NAME_TOKEN if self._style == "token" else name.display

        spans = resolve_spans([*patterns, *discovery.roots, *match_names(text, tokens, known, replacement)])
        out: list[str] = []
        at = 0
        for span in spans:
            out.append(text[at : span.start])
            out.append(_marker_for(span))
            at = span.end
        out.append(text[at:])
        return "".join(out)

    def filter_output(self, text: str) -> FilterResult:
        """The release boundary: the text unchanged, or the refusal and the kinds of data found."""
        return filter_text(text, self._names, self._allowed, self._refusal)


def _marker_for(span: Span) -> str:
    if span.kind == "name":
        return span.replacement if span.replacement is not None else NAME_TOKEN
    return MARKERS[span.kind]


def mask(text: str, names: Iterable[str] = (), name_style: NameStyle = "first-name") -> str:
    return Guard(names, name_style).mask(text)


def filter_output(
    text: str,
    names: Iterable[str] = (),
    allow: Iterable[str] = (),
    refusal: str = DEFAULT_REFUSAL,
) -> FilterResult:
    return Guard(names, allow=allow, refusal=refusal).filter_output(text)
