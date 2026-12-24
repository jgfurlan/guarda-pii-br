from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass

from .patterns import CNPJ_ROOT, Span
from .text import Token, capitalize, is_upper_initial, tokenize


@dataclass(frozen=True, slots=True)
class KnownName:
    first: str
    later: tuple[str, ...]
    display: str
    """What a full-name occurrence becomes in first-name style."""


PARTICLES = frozenset({"de", "da", "do", "das", "dos", "e"})

HONORIFICS = frozenset(
    {
        "sr",
        "sra",
        "srta",
        "senhor",
        "senhora",
        "dr",
        "dra",
        "doutor",
        "doutora",
        "dona",
        "mr",
        "mrs",
        "ms",
        "miss",
    }
)

# Words that, right before a run of capitalised words, say the run is a person's name.
_TRIGGER_WORDS = frozenset(
    {
        "nome", "cliente", "titular", "favorecido", "favorecida", "pagador", "pagadora",
        "recebedor", "recebedora", "destinatario", "destinataria", "beneficiario", "beneficiaria",
        "remetente", "comprador", "compradora", "responsavel",
        "marido", "esposa", "esposo", "filho", "filha", "mae", "pai", "irmao", "irma",
        "name", "customer", "payee", "payer", "holder", "recipient", "sender", "buyer",
        "husband", "wife", "son", "daughter", "mother", "father", "brother", "sister",
    }
    | HONORIFICS
)  # fmt: skip

_TRIGGER_PAIRS = frozenset(
    {
        "nome completo", "full name", "pix para", "pix de", "transferencia para", "transferencia de",
        "ted para", "ted de", "enviado para", "recebido de", "pago para", "paid to", "sent to",
    }
)  # fmt: skip

# Words that end a name: field labels and document words that follow names in records.
_STOP_WORDS = frozenset(
    {
        "cpf", "cnpj", "rg", "pix", "chave", "email", "e-mail", "tel", "telefone", "celular", "cel",
        "fone", "whatsapp", "conta", "agencia", "banco", "pedido", "ticket", "data", "valor", "cep",
        "endereco", "nascimento", "mensagem", "notas", "nota", "assunto", "fiscal", "numero",
        "documento", "cadastro", "dados", "comprovante", "recibo", "boleto", "fatura", "status",
        "phone", "order", "address", "message", "notes", "subject", "date",
    }
)  # fmt: skip

# A run holding one of these is a business or an institution, not a person.
_BUSINESS_WORDS = frozenset(
    {
        "ltda", "me", "sa", "eireli", "epp", "cia", "mei", "inc", "llc", "ltd", "co",
        "livraria", "editora", "sebo", "loja", "lojas", "comercio", "comercial", "distribuidora",
        "pagamentos", "payments", "servicos", "solucoes", "tecnologia", "transportes", "correios",
        "mercado", "supermercado", "farmacia", "drogaria", "restaurante", "padaria", "posto", "hotel",
        "escola", "colegio", "universidade", "faculdade", "instituto", "associacao", "fundacao",
        "governo", "prefeitura", "secretaria", "ministerio", "receita", "federal", "nacional", "brasil",
        "store", "shop", "books", "press", "company", "group", "grupo", "holding", "participacoes",
        "empreendimentos", "industria", "sistemas", "digital", "online", "express", "center", "centro",
        "atendimento", "suporte", "support", "team", "equipe", "bank",
    }
)  # fmt: skip

_WORD_GAP = re.compile(r"^[ \t]{1,2}\Z")
_SEQUENCE_GAP = re.compile(r"^(?:[ \t]{1,2}|\.[ \t])\Z")
_TRIGGER_GAP = re.compile(r"^[ \t]*[:,.\-–—]?[ \t]*\Z")
_DOC_BEFORE_GAP = re.compile(r"^[ \t]*[,(\-–—:]?[ \t]*\Z")
_DOC_AFTER_GAP = re.compile(r"^[ \t]*[,)\-–—:]?[ \t]*\Z")
_HONORIFIC_TAIL = re.compile(r"^(?:\((?:a|o|as|os)\))?\.?[ \t]{1,2}")
_SURNAME_FIRST_GAP = re.compile(r"^,?[ \t]{1,2}\Z")
_MAX_CORE = 5


def compile_name(full: str) -> KnownName | None:
    tokens = tokenize(full)
    if not tokens or tokens[0].norm in PARTICLES:
        return None
    core = [t.norm for t in tokens if t.norm not in PARTICLES]
    if len(core) < 2:
        return None
    return KnownName(core[0], tuple(core[1:]), capitalize(tokens[0].text))


def compile_names(names: Iterable[str]) -> list[KnownName]:
    seen: set[tuple[str, ...]] = set()
    out: list[KnownName] = []
    for name in names:
        known = compile_name(name)
        if known is None:
            continue
        key = (known.first, *known.later)
        if key in seen:
            continue
        seen.add(key)
        out.append(known)
    return out


def _name_word(t: Token) -> bool:
    return (
        is_upper_initial(t.text)
        and len(t.norm) >= 2
        and t.norm not in _STOP_WORDS
        and t.norm not in _TRIGGER_WORDS
    )


def _accept(tokens: Sequence[Token], first: int, last: int, text: str) -> str | None:
    core = [t for t in tokens[first : last + 1] if t.norm not in PARTICLES]
    if len(core) < 2 or any(t.norm in _BUSINESS_WORDS for t in core):
        return None
    return text[tokens[first].start : tokens[last].end]


def _capture_forward(text: str, tokens: Sequence[Token], k: int) -> str | None:
    if k >= len(tokens) or not _name_word(tokens[k]):
        return None
    core = 0
    last = k
    for i in range(k, len(tokens)):
        t = tokens[i]
        if i > k and not _WORD_GAP.match(text[tokens[i - 1].end : t.start]):
            break
        if t.norm in PARTICLES:
            continue
        if not _name_word(t):
            break
        core += 1
        last = i
        if core == _MAX_CORE:
            break
    return _accept(tokens, k, last, text)


def _capture_backward(text: str, tokens: Sequence[Token], k: int) -> str | None:
    if k < 0 or not _name_word(tokens[k]):
        return None
    core = 0
    first = k
    for i in range(k, -1, -1):
        t = tokens[i]
        if i < k and not _WORD_GAP.match(text[t.end : tokens[i + 1].start]):
            break
        if t.norm in PARTICLES:
            continue
        if not _name_word(t):
            break
        core += 1
        first = i
        if core == _MAX_CORE:
            break
    return _accept(tokens, first, k, text)


def _first_token_at_or_after(tokens: Sequence[Token], offset: int) -> int:
    for i, t in enumerate(tokens):
        if t.start >= offset:
            return i
    return -1


def _last_token_before(tokens: Sequence[Token], offset: int) -> int:
    found = -1
    for i, t in enumerate(tokens):
        if t.end > offset:
            break
        found = i
    return found


@dataclass(frozen=True, slots=True)
class Discovery:
    names: list[str]
    roots: list[Span]
    """CNPJ roots confirmed by the MEI name that follows them."""


def discover_names(text: str, tokens: Sequence[Token], documents: Sequence[Span]) -> Discovery:
    """Full names the shape of the text gives away: a run of capitalised words after a field label,
    a relationship word or an honorific, or right before or after a CPF or CNPJ."""
    names: list[str] = []
    roots: list[Span] = []

    def push(name: str | None) -> None:
        if name:
            names.append(name)

    for i, t in enumerate(tokens):
        end = i
        nxt = tokens[i + 1] if i + 1 < len(tokens) else None
        if (
            nxt is not None
            and _WORD_GAP.match(text[t.end : nxt.start])
            and f"{t.norm} {nxt.norm}" in _TRIGGER_PAIRS
        ):
            end = i + 1
        elif t.norm not in _TRIGGER_WORDS:
            continue
        if end + 1 >= len(tokens):
            continue
        gap = text[tokens[end].end : tokens[end + 1].start]
        if len(gap) > 4 or not _TRIGGER_GAP.match(gap):
            continue
        push(_capture_forward(text, tokens, end + 1))

    anchors: list[tuple[int, int]] = [(s.start, s.end) for s in documents]
    anchors.extend((t.start, t.end) for t in tokens if t.norm in ("cpf", "cnpj"))
    for start, end in anchors:
        before = _last_token_before(tokens, start)
        if before >= 0:
            gap = text[tokens[before].end : start]
            if 1 <= len(gap) <= 4 and _DOC_BEFORE_GAP.match(gap):
                push(_capture_backward(text, tokens, before))
        after = _first_token_at_or_after(tokens, end)
        if after >= 0:
            gap = text[end : tokens[after].start]
            if 1 <= len(gap) <= 4 and _DOC_AFTER_GAP.match(gap):
                push(_capture_forward(text, tokens, after))

    for m in CNPJ_ROOT.finditer(text):
        after = _first_token_at_or_after(tokens, m.end())
        if after < 0:
            continue
        if not _WORD_GAP.match(text[m.end() : tokens[after].start]):
            continue
        name = _capture_forward(text, tokens, after)
        if not name:
            continue
        names.append(name)
        roots.append(Span(m.start(), m.end(), "cnpj", 9))
    return Discovery(names, roots)


def _splits_into(rest: str, later: Sequence[str], start: int, matched: bool) -> bool:
    if rest == "":
        return matched
    for m in range(start, len(later)):
        word = later[m]
        if rest.startswith(word) and _splits_into(rest[len(word) :], later, m + 1, True):
            return True
    return any(
        rest.startswith(particle) and _splits_into(rest[len(particle) :], later, start, matched)
        for particle in PARTICLES
    )


def match_names(
    text: str,
    tokens: Sequence[Token],
    known: Sequence[KnownName],
    replacement: Callable[[KnownName], str],
) -> list[Span]:
    """Where a known name shows more than its first name: the first name followed by any of its
    later words in order (middle words and particles may be skipped, initials allowed), the words
    glued together ("MARIANADUARTELINS"), a later word before the first name ("Lins, Mariana"),
    or an honorific before a later word ("Sra. Lins", "Sr(a). Lins")."""
    spans: list[Span] = []

    def add(start: int, end: int, name: KnownName) -> None:
        spans.append(Span(start, end, "name", 10, replacement(name)))

    for i, t in enumerate(tokens):
        nxt = tokens[i + 1] if i + 1 < len(tokens) else None
        tail = _HONORIFIC_TAIL.match(text[t.end : t.end + 8]) if t.norm in HONORIFICS else None
        titled = (
            next((u for u in tokens[i + 1 : i + 3] if u.start == t.end + len(tail.group(0))), None)
            if tail
            else None
        )
        for name in known:
            if titled is not None and titled.norm in name.later:
                add(titled.start, titled.end, name)
            if (
                nxt is not None
                and t.norm in name.later
                and nxt.norm == name.first
                and _SURNAME_FIRST_GAP.match(text[t.end : nxt.start])
            ):
                add(t.start, nxt.end, name)
            if (
                len(t.norm) > len(name.first)
                and t.norm.startswith(name.first)
                and _splits_into(t.norm[len(name.first) :], name.later, 0, False)
            ):
                add(t.start, t.end, name)
            if t.norm != name.first:
                continue
            pointer = 0
            last_matched = -1
            for j in range(i + 1, len(tokens)):
                tj = tokens[j]
                if not _SEQUENCE_GAP.match(text[tokens[j - 1].end : tj.start]):
                    break
                if tj.norm in PARTICLES:
                    continue
                if tj.norm in name.later[pointer:]:
                    pointer = name.later.index(tj.norm, pointer) + 1
                    last_matched = j
                    continue
                if len(tj.norm) == 1:
                    initial = next(
                        (m for m in range(pointer, len(name.later)) if name.later[m].startswith(tj.norm)),
                        -1,
                    )
                    if initial >= 0:
                        pointer = initial + 1
                        continue
                break
            if last_matched >= 0:
                add(t.start, tokens[last_matched].end, name)
    return spans
