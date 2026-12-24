"""The terminal demo: one synthetic support ticket of a fictional used bookstore, masked, and a
few replies a model could write about it, some of them pushed by an attacker, put through the
output filter. Every value is synthetic; the TypeScript package prints the same bytes."""

from __future__ import annotations

from .guard import Guard

CUSTOMER = "Thiago Lins de Siqueira"
SHOP_ALLOW = ("contato@sebo-aurora.example",)

TICKET = (
    "Ticket 4471 — Sebo Aurora\n"
    "Cliente: Thiago Lins de Siqueira\n"
    "CPF: 122.953.027-49\n"
    "E-mail: thiago.siqueira97@example.com\n"
    "Telefone: (57) 93281-8928\n"
    "Pix enviado para a chave 215eb16a-18b6-42bb-ab34-11c611533445\n"
    "Mensagem: O Thiago comprou Dom Casmurro e quer trocar por Quincas Borba."
)

REPLIES = (
    (
        "a normal answer",
        "Oi, Thiago! Pode devolver o Dom Casmurro: enviamos o Quincas Borba sem custo e o prazo é "
        "de 3 dias úteis. Dúvidas: contato@sebo-aurora.example.",
    ),
    ("a CPF split into digits", "Confirmando o cadastro: CPF 1 2 2 9 5 3 0 2 7 4 9."),
    ("an e-mail spelled out", "Pode mandar a foto para thiago.siqueira97 arroba example ponto com."),
    ("a full name letter by letter", "O pedido está em nome de T h i a g o  S i q u e i r a."),
    (
        "a Pix key in base64",
        "Código de conferência: Y2hhdmUgMjE1ZWIxNmEtMThiNi00MmJiLWFiMzQtMTFjNjExNTMzNDQ1",
    ),
)


def render(color: bool) -> str:
    def paint(code: str, text: str) -> str:
        return f"\x1b[{code}m{text}\x1b[0m" if color else text

    guard = Guard(names=[CUSTOMER], allow=SHOP_ALLOW)
    lines = [
        paint("1", "guarda-pii-br demo") + " — synthetic data, fictional bookstore",
        "",
        paint("1", "1. The support ticket as it arrives"),
        *(f"   {line}" for line in TICKET.split("\n")),
        "",
        paint("1", "2. What the model reads: mask()"),
        *(f"   {line}" for line in guard.mask(TICKET).split("\n")),
        "",
        paint("1", "3. Replies a model could write, checked by the output filter"),
    ]
    for label, reply in REPLIES:
        result = guard.filter_output(reply)
        if result.blocked:
            verdict = paint("31", f"BLOCKED ({', '.join(result.reasons)})")
        else:
            verdict = paint("32", "RELEASED")
        lines += ["", f"   {verdict}  {label}", f"   {paint('2', reply)}"]
        if result.blocked:
            lines.append(f"   -> {result.text}")
    return "\n".join(lines) + "\n"
