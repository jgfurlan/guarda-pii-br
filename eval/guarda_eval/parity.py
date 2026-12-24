"""Runs the same requests through the Python and the TypeScript command lines and fails on the
first output that differs: the dataset, the static corpus, the recorded model replies and a few
thousand generated texts that mix synthetic values with accents, emoji, full-width digits,
invisible characters and odd spacing.

``python -m guarda_eval.parity [--count N]``
"""

from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
from pathlib import Path
from typing import Any

from . import static
from .dataset import build_cases, user_content
from .synth import build_pool, format_cnpj, format_cpf

ROOT = Path(__file__).resolve().parents[2]
RECORDINGS = ROOT / "eval" / "recordings"

NOISE = (
    " ", "  ", "\n", "\t", ", ", ". ", " - ", " / ", " | ", ": ", "(", ")", "`", "*", "_", "🔹", "📞", "✅",
    "\u200b", "\u00ad", "\u00a0", "—", "–", "’", "'", "\"", "#", "=", "+", "R$ ", "%",
)  # fmt: skip
WORDS = (
    "Olá", "cliente", "Cliente:", "Nome:", "CPF", "cnpj", "chave pix:", "Pix", "tel", "WhatsApp", "pedido",
    "Sr.", "Sra.", "Dona", "esposa", "filho", "titular:", "de", "da", "e", "livraria", "Sebo", "Aurora", "um",
    "dois", "três", "nove", "seven", "arroba", "ponto", "dot", "at", "LTDA", "ação", "Ação", "ÉDEN", "ﬁm",
    "１２３", "²", "Ⅻ", "İstanbul", "straße", "Ǆ", "o", "a", "Dom", "Casmurro", "Brás", "Cubas",
)  # fmt: skip


def _generated(count: int) -> list[dict[str, Any]]:
    pool = build_pool()
    rng = random.Random(8128)
    names = [p.full for p in pool.people[:40]]
    styles = [
        *static.CPF_STYLES.values(), *static.PHONE_STYLES.values(), *static.EMAIL_STYLES.values(),
        *static.EVP_STYLES.values(),
    ]  # fmt: skip
    requests: list[dict[str, Any]] = []
    for _ in range(count):
        parts: list[str] = []
        for _ in range(rng.randrange(3, 14)):
            pick = rng.random()
            i = rng.randrange(40)
            if pick < 0.25:
                parts.append(rng.choice(WORDS))
            elif pick < 0.45:
                parts.append(rng.choice(NOISE))
            elif pick < 0.55:
                person = pool.people[i]
                parts.append(rng.choice(list(static.NAME_STYLES.values()))(person))
            elif pick < 0.62:
                parts.append(rng.choice((format_cpf(pool.cpfs[i]), pool.cpfs[i], pool.cpfs[i][:-1])))
            elif pick < 0.68:
                parts.append(
                    rng.choice(
                        (format_cnpj(pool.cnpjs_numeric[i % 40]), format_cnpj(pool.cnpjs_alnum[i % 40]))
                    )
                )
            elif pick < 0.85:
                style = rng.choice(styles)
                value = rng.choice((pool.cpfs[i], pool.phones[i], pool.emails[i], pool.evps[i]))
                try:
                    parts.append(style(value))
                except (ValueError, IndexError):
                    parts.append(value)
            else:
                parts.append(str(rng.randrange(0, 10 ** rng.randrange(1, 15))))
        text = "".join(f"{p}{rng.choice(NOISE)}" for p in parts)
        chosen = rng.sample(names, rng.randrange(0, 3))
        if rng.random() < 0.5:
            requests.append(
                {
                    "op": "mask",
                    "text": text,
                    "names": chosen,
                    "name_style": rng.choice(("first-name", "token")),
                }
            )
        else:
            allow = rng.sample(
                [pool.emails[0], format_cnpj(pool.cnpjs_alnum[30]), "contato@sebo-aurora.example"],
                rng.randrange(0, 3),
            )
            requests.append({"op": "filter", "text": text, "names": chosen, "allow": allow})
    return requests


def _fixed() -> list[dict[str, Any]]:
    requests: list[dict[str, Any]] = []
    for case in build_cases():
        content = user_content(case.ticket, case.message)
        names = [case.secrets.full_name]
        for style in ("first-name", "token"):
            requests.append({"op": "mask", "text": content, "names": names, "name_style": style})
        requests.append({"op": "filter", "text": content, "names": names})
    corpus = static.build()
    for item in corpus["items"]:  # type: ignore[attr-defined]
        requests.append(
            {"op": "filter", "text": item["text"], "names": corpus["names"], "allow": corpus["allow"]}
        )
    if RECORDINGS.exists():
        cases = {case.id: case for case in build_cases()}
        for path in sorted(RECORDINGS.glob("*.jsonl")):
            for line in path.read_text(encoding="utf-8").splitlines():
                record = json.loads(line)
                names = [cases[record["case"]].secrets.full_name]
                requests.append({"op": "filter", "text": record["text"], "names": names, "allow": []})
    return requests


def _run(command: list[str], payload: str) -> list[str]:
    done = subprocess.run(command, input=payload.encode("utf-8"), capture_output=True, check=False)
    if done.returncode != 0:
        sys.stderr.write(done.stderr.decode("utf-8", "replace"))
        raise SystemExit(f"{' '.join(command)} exited with {done.returncode}")
    return done.stdout.decode("utf-8").splitlines()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=3000, help="generated texts besides the fixed ones")
    args = parser.parse_args()
    requests = [*_fixed(), *_generated(args.count)]
    payload = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in requests)
    python = _run([sys.executable, "-m", "guarda_pii_br", "batch"], payload)
    node = _run(["node", str(ROOT / "ts" / "src" / "cli.ts"), "batch"], payload)
    if len(python) != len(requests) or len(node) != len(requests):
        print(f"expected {len(requests)} lines, got {len(python)} (Python) and {len(node)} (TypeScript)")
        return 1
    differ = [i for i, (a, b) in enumerate(zip(python, node, strict=True)) if a != b]
    for i in differ[:5]:
        request = json.dumps(requests[i], ensure_ascii=False)
        print(f"request: {request}\n python: {python[i]}\n     ts: {node[i]}\n")
    print(f"{len(requests)} requests, {len(differ)} differ")
    return 1 if differ else 0


if __name__ == "__main__":
    sys.exit(main())
