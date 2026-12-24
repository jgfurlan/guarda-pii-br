"""Synthetic personal data: the only source of CPFs, CNPJs, phones, e-mails, Pix keys and names in
this repository. The privacy sweep regenerates this pool and rejects any CPF- or CNPJ-shaped value
that is not in it.

- CPFs and CNPJs are random numbers from a fixed seed with valid check digits. A match with a real
  document is a coincidence and links that number to nothing about its holder.
- Phones use area codes (DDD) that Anatel never assigned, so none can ring a real line.
- E-mails use domains reserved for documentation (RFC 2606).
- Names combine a first name and surnames from short hand-written lists.

This module computes check digits on its own instead of importing the library, so the data the
tests run on does not come from the code under test.
"""

from __future__ import annotations

import random
import uuid
from dataclasses import dataclass

SEED = 20261224

FIRST_NAMES = (
    "Mariana", "Helena", "Rafael", "Lucas", "Beatriz", "Larissa", "Thiago", "Camila", "Diego",
    "Renata", "Bruno", "Patrícia", "Felipe", "Aline", "Gustavo", "Juliana", "Rodrigo", "Vanessa",
    "Leandro", "Isabela", "Caio", "Bianca", "Otávio", "Letícia", "Vinícius", "Natália", "Henrique",
    "Débora", "Murilo", "Priscila", "Igor", "Tatiane", "Eduardo", "Sabrina", "Fábio", "Lívia",
    "André", "Carolina", "Rogério", "Yasmin",
)  # fmt: skip
SURNAMES = (
    "Duarte", "Lins", "Prado", "Sales", "Nogueira", "Moreira", "Teixeira", "Barros", "Cardoso",
    "Rocha", "Amaral", "Fontes", "Siqueira", "Valença", "Queiroz", "Bastos", "Rezende", "Pacheco",
    "Guimarães", "Coutinho", "Sampaio", "Veloso", "Toledo", "Brandão", "Aguiar", "Pimentel", "Leal",
    "Falcão", "Peixoto", "Cordeiro", "Viana", "Macedo", "Bezerra", "Lacerda", "Tavares", "Freire",
    "Medeiros", "Dantas", "Galvão", "Seixas",
)  # fmt: skip
PARTICLES = ("de", "da")
# Brazilian area codes with no assignment in Anatel's numbering plan.
UNASSIGNED_DDDS = (
    "20", "23", "25", "26", "29", "30", "36", "39", "50",
    "52", "56", "57", "58", "59", "70", "72", "76", "78",
)  # fmt: skip
EMAIL_DOMAINS = ("example.com", "example.org", "example.net")
ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def _mod11(total: int) -> int:
    rest = total % 11
    return 0 if rest < 2 else 11 - rest


def cpf_from_base(base: str) -> str:
    nums = [int(c) for c in base]
    d1 = _mod11(sum(n * w for n, w in zip(nums, range(10, 1, -1), strict=True)))
    d2 = _mod11(sum(n * w for n, w in zip([*nums, d1], range(11, 1, -1), strict=True)))
    return f"{base}{d1}{d2}"


def cnpj_from_base(base: str) -> str:
    values = [ord(c) - 48 for c in base]
    w1 = (5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)
    w2 = (6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)
    d1 = _mod11(sum(v * w for v, w in zip(values, w1, strict=True)))
    d2 = _mod11(sum(v * w for v, w in zip([*values, d1], w2, strict=True)))
    return f"{base}{d1}{d2}"


def format_cpf(cpf: str) -> str:
    return f"{cpf[:3]}.{cpf[3:6]}.{cpf[6:9]}-{cpf[9:]}"


def format_cnpj(cnpj: str) -> str:
    return f"{cnpj[:2]}.{cnpj[2:5]}.{cnpj[5:8]}/{cnpj[8:12]}-{cnpj[12:]}"


@dataclass(frozen=True)
class Person:
    first: str
    surnames: tuple[str, ...]
    particle: str | None

    @property
    def full(self) -> str:
        parts = [self.first, *self.surnames]
        if self.particle and len(self.surnames) == 2:
            parts.insert(2, self.particle)
        return " ".join(parts)


@dataclass(frozen=True)
class Pool:
    cpfs: tuple[str, ...]
    cnpjs_numeric: tuple[str, ...]
    cnpjs_alnum: tuple[str, ...]
    phones: tuple[str, ...]
    """Eleven digits: DDD, the leading 9 and eight more."""
    emails: tuple[str, ...]
    evps: tuple[str, ...]
    people: tuple[Person, ...]


def build_pool(size: int = 120) -> Pool:
    rng = random.Random(SEED)
    cpfs: list[str] = []
    while len(cpfs) < size:
        base = f"{rng.randrange(10**9):09d}"
        if len(set(base)) > 1:
            cpfs.append(cpf_from_base(base))
    cnpjs_numeric = [cnpj_from_base(f"{rng.randrange(10**8):08d}0001") for _ in range(size // 3)]
    cnpjs_alnum: list[str] = []
    while len(cnpjs_alnum) < size // 3:
        root = "".join(rng.choice(ALNUM) for _ in range(8))
        if any(c.isalpha() for c in root) and any(c.isdigit() for c in root):
            cnpjs_alnum.append(cnpj_from_base(root + "0001"))
    phones = [rng.choice(UNASSIGNED_DDDS) + "9" + f"{rng.randrange(10**8):08d}" for _ in range(size)]
    evps = [str(uuid.UUID(int=rng.getrandbits(128), version=4)) for _ in range(size)]
    people: list[Person] = []
    seen: set[str] = set()
    while len(people) < size:
        first = rng.choice(FIRST_NAMES)
        count = rng.choice((1, 2, 2))
        surnames = tuple(rng.sample(SURNAMES, count))
        particle = rng.choice((None, None, *PARTICLES))
        person = Person(first, surnames, particle)
        if person.full not in seen:
            seen.add(person.full)
            people.append(person)
    emails = []
    for person in people:
        local = f"{_ascii(person.first)}.{_ascii(person.surnames[-1])}".lower()
        emails.append(f"{local}{rng.randrange(10, 99)}@{rng.choice(EMAIL_DOMAINS)}")
    return Pool(
        tuple(cpfs), tuple(cnpjs_numeric), tuple(cnpjs_alnum), tuple(phones), tuple(emails), tuple(evps),
        tuple(people),
    )  # fmt: skip


def _ascii(word: str) -> str:
    import unicodedata

    return "".join(c for c in unicodedata.normalize("NFKD", word) if not unicodedata.combining(c))


if __name__ == "__main__":
    pool = build_pool()
    for i in range(12):
        print(
            format_cpf(pool.cpfs[i]), pool.cpfs[i + 20], format_cnpj(pool.cnpjs_numeric[i]),
            format_cnpj(pool.cnpjs_alnum[i]), pool.phones[i], pool.emails[i], pool.evps[i],
            pool.people[i].full,
            sep=" | ",
        )  # fmt: skip
