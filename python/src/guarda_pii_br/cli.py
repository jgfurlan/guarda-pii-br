"""Command line: mask, filter, batch and demo. The TypeScript package's command takes the same
arguments and writes the same bytes."""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Sequence
from typing import Any

from . import __version__
from .demo import render
from .guard import DEFAULT_REFUSAL, Guard

EXIT_BLOCKED = 3


def _read(path: str | None) -> str:
    if path is None or path == "-":
        return sys.stdin.buffer.read().decode("utf-8")
    with open(path, encoding="utf-8") as handle:
        return handle.read()


def _write(text: str) -> None:
    sys.stdout.buffer.write(text.encode("utf-8"))
    sys.stdout.flush()


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="guarda-pii-br",
        description="Mask Brazilian personal data for LLM agents and filter what the model writes.",
    )
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command", required=True)

    m = commands.add_parser("mask", help="print FILE (or standard input) with personal data masked")
    m.add_argument("file", nargs="?")
    m.add_argument("--name", action="append", default=[], help="a full name to mask (repeatable)")
    m.add_argument("--name-style", choices=("first-name", "token"), default="first-name")

    f = commands.add_parser(
        "filter",
        help="check FILE (or standard input) as model output; print JSON, exit 3 when blocked",
    )
    f.add_argument("file", nargs="?")
    f.add_argument("--name", action="append", default=[], help="a full name to block (repeatable)")
    f.add_argument("--allow", action="append", default=[], help="a value that may go out (repeatable)")
    f.add_argument("--refusal", default=DEFAULT_REFUSAL, help="text that replaces a blocked output")

    b = commands.add_parser(
        "batch",
        help='JSON lines in, JSON lines out: {"op": "mask" | "filter", "text", "names", "name_style", '
        '"allow", "refusal"}',
    )
    b.add_argument("file", nargs="?")

    d = commands.add_parser("demo", help="mask a synthetic ticket and filter example replies")
    d.add_argument("--no-color", action="store_true")
    return parser


def _batch_line(request: dict[str, Any]) -> dict[str, Any]:
    op = request.get("op")
    if op == "mask":
        guard = Guard(request.get("names", ()), request.get("name_style", "first-name"))
        return {"text": guard.mask(request["text"])}
    if op == "filter":
        guard = Guard(
            request.get("names", ()),
            allow=request.get("allow", ()),
            refusal=request.get("refusal", DEFAULT_REFUSAL),
        )
        result = guard.filter_output(request["text"])
        return {"blocked": result.blocked, "reasons": list(result.reasons), "text": result.text}
    raise ValueError(f'"op" must be "mask" or "filter", not {op!r}')


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.command == "mask":
        _write(Guard(args.name, args.name_style).mask(_read(args.file)))
        return 0
    if args.command == "filter":
        result = Guard(args.name, allow=args.allow, refusal=args.refusal).filter_output(_read(args.file))
        _write(
            _json({"blocked": result.blocked, "reasons": list(result.reasons), "text": result.text}) + "\n"
        )
        return EXIT_BLOCKED if result.blocked else 0
    if args.command == "batch":
        out = [_json(_batch_line(json.loads(line))) for line in _read(args.file).splitlines() if line.strip()]
        _write("".join(f"{line}\n" for line in out))
        return 0
    color = not args.no_color and sys.stdout.isatty() and "NO_COLOR" not in os.environ
    _write(render(color))
    return 0


if __name__ == "__main__":
    sys.exit(main())
