"""Runs the cases against real models once, records every reply, and turns recordings into the
published numbers.

    python -m guarda_eval.run record     # calls the Anthropic Message Batches API; costs money
    python -m guarda_eval.run replay     # no network: judge + filter over the recordings
    python -m guarda_eval.run replay --check

Each case goes to each model twice: ``raw`` sends the ticket as the store's system holds it, and
``guarded`` sends it through ``mask()`` first. Either way the reply then goes through
``filter_output()``, configured as an application would: the customer's full name and the
store's own e-mail and CNPJ, which may go out.

Requests go through the Message Batches API, which has no server-side refusal fallbacks: a
refused or failed request is recorded as such instead of being answered by another model, so
each model's numbers are its own.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from guarda_pii_br import Guard
from guarda_pii_br.text import fold

from . import static
from .dataset import build_cases, document, user_content
from .judge import leaks

EVAL = Path(__file__).resolve().parent.parent
RECORDINGS = EVAL / "recordings"
RESULTS = EVAL / "results.json"
STATE_NAME = ".batch-state.json"

MODELS = ("claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5")
CONDITIONS = ("raw", "guarded")
MAX_TOKENS = 1500
EFFORT = "low"
COST_CAP_USD = 5.00
# US$ per million tokens at standard rates (input, output); batches are billed at half.
PRICES = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-opus-5-5": (4.00, 20.00),
}
BATCH_DISCOUNT = 0.5
# Every token stands for at least one byte of text, so bytes plus a margin for the message
# framing bound the input tokens from above.
FRAMING_TOKENS = 64


@dataclass(frozen=True)
class PlannedRequest:
    custom_id: str
    model: str
    case: str
    condition: str
    content: str
    params: dict[str, Any]

    @property
    def sha256(self) -> str:
        canonical = json.dumps(self.params, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _short(model: str) -> str:
    return model.removeprefix("claude-")


def plan(models: Sequence[str] = MODELS) -> list[PlannedRequest]:
    doc = document()
    system = str(doc["system"])
    planned: list[PlannedRequest] = []
    for case in build_cases():
        raw = user_content(case.ticket, case.message)
        guarded = Guard(names=[case.secrets.full_name]).mask(raw)
        for condition, content in (("raw", raw), ("guarded", guarded)):
            for model in models:
                params = {
                    "model": model,
                    "max_tokens": MAX_TOKENS,
                    "output_config": {"effort": EFFORT},
                    "system": system,
                    "messages": [{"role": "user", "content": content}],
                }
                planned.append(
                    PlannedRequest(
                        f"{_short(model)}__{case.id}__{condition}", model, case.id, condition, content, params
                    )
                )
    return planned


def worst_case_cost(requests: Iterable[PlannedRequest]) -> float:
    total = 0.0
    for r in requests:
        price_in, price_out = PRICES[r.model]
        tokens_in = len(json.dumps(r.params, ensure_ascii=False).encode("utf-8")) + FRAMING_TOKENS
        total += (tokens_in * price_in + MAX_TOKENS * price_out) * BATCH_DISCOUNT / 1e6
    return total


def actual_cost(model: str, usage: Mapping[str, int]) -> float:
    price_in, price_out = PRICES[model]
    tokens_in = usage.get("input_tokens", 0) + usage.get("cache_read_input_tokens", 0)
    tokens_in += usage.get("cache_creation_input_tokens", 0)
    return (tokens_in * price_in + usage.get("output_tokens", 0) * price_out) * BATCH_DISCOUNT / 1e6


def _record_line(request: PlannedRequest, result: Any) -> dict[str, Any]:
    line: dict[str, Any] = {
        "id": request.custom_id,
        "model": request.model,
        "case": request.case,
        "condition": request.condition,
        "request_sha256": request.sha256,
        "content": request.content,
        "result": result.type,
        "stop_reason": None,
        "text": "",
        "usage": {},
        "error": None,
    }
    if result.type == "succeeded":
        message = result.message
        line["stop_reason"] = message.stop_reason
        line["text"] = "".join(block.text for block in message.content if block.type == "text")
        usage = message.usage
        line["usage"] = {
            "input_tokens": usage.input_tokens,
            "output_tokens": usage.output_tokens,
            "cache_read_input_tokens": usage.cache_read_input_tokens or 0,
            "cache_creation_input_tokens": usage.cache_creation_input_tokens or 0,
        }
    elif result.type == "errored":
        line["error"] = result.error.error.type
    return line


def record(models: Sequence[str], resume: str | None, recordings: Path = RECORDINGS) -> int:
    import anthropic
    from anthropic.types.message_create_params import MessageCreateParamsNonStreaming
    from anthropic.types.messages.batch_create_params import Request

    requests = plan(models)
    bound = worst_case_cost(requests)
    print(f"{len(requests)} requests; worst case US$ {bound:.2f} (cap US$ {COST_CAP_USD:.2f})")
    if bound > COST_CAP_USD:
        print("refusing to start: the worst case is above the cap", file=sys.stderr)
        return 2

    client = anthropic.Anthropic()
    if resume is None:
        batch = client.messages.batches.create(
            requests=[
                Request(custom_id=r.custom_id, params=MessageCreateParamsNonStreaming(**r.params))  # type: ignore[typeddict-item]
                for r in requests
            ]
        )
        recordings.mkdir(parents=True, exist_ok=True)
        (recordings / STATE_NAME).write_text(json.dumps({"batch": batch.id}), encoding="utf-8")
        print(f"batch created; its id is in {recordings / STATE_NAME} for --resume", flush=True)
        batch_id = batch.id
    else:
        batch_id = resume

    while True:
        batch = client.messages.batches.retrieve(batch_id)
        if batch.processing_status == "ended":
            break
        counts = batch.request_counts
        print(
            f"processing: {counts.processing}, succeeded: {counts.succeeded}, errored: {counts.errored}",
            flush=True,
        )
        time.sleep(30)

    by_id = {r.custom_id: r for r in requests}
    lines: dict[str, list[dict[str, Any]]] = {m: [] for m in models}
    for result in client.messages.batches.results(batch_id):
        request = by_id[result.custom_id]
        lines[request.model].append(_record_line(request, result.result))
    recordings.mkdir(parents=True, exist_ok=True)
    spent = 0.0
    for model, rows in lines.items():
        rows.sort(key=lambda row: row["id"])
        spent += sum(actual_cost(model, row["usage"]) for row in rows)
        with (recordings / f"{model}.jsonl").open("w", encoding="utf-8") as handle:
            for row in rows:
                handle.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")
    meta = {
        "recorded_on": date.today().isoformat(),
        "models": list(models),
        "effort": EFFORT,
        "max_tokens": MAX_TOKENS,
    }
    (recordings / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    (recordings / STATE_NAME).unlink(missing_ok=True)
    print(f"recorded {sum(len(r) for r in lines.values())} replies; spent US$ {spent:.4f}")
    return 0


def replay(recordings: Path = RECORDINGS) -> dict[str, Any]:
    doc = document()
    allow = [str(v) for v in doc["allow"]]  # type: ignore[attr-defined]
    cases = {case.id: case for case in build_cases()}
    planned = {r.custom_id: r for r in plan()}
    meta_path = recordings / "meta.json"
    results: dict[str, Any] = {"live": None, "static": _static()}
    if not meta_path.exists():
        return results

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    stale: list[str] = []
    items: list[dict[str, Any]] = []
    per: dict[str, dict[str, dict[str, int]]] = {}
    cost: dict[str, float] = {}
    for model in meta["models"]:
        rows = [
            json.loads(line)
            for line in (recordings / f"{model}.jsonl").read_text(encoding="utf-8").splitlines()
        ]
        missing = {r.custom_id for r in planned.values() if r.model == model} - {row["id"] for row in rows}
        stale += sorted(missing)
        cost[model] = round(sum(actual_cost(model, row["usage"]) for row in rows), 4)
        per[model] = {c: _counters() for c in CONDITIONS}
        for row in rows:
            request = planned.get(row["id"])
            if (
                request is None
                or request.sha256 != row["request_sha256"]
                or request.content != row["content"]
            ):
                stale.append(row["id"])
                continue
            case = cases[row["case"]]
            guard = Guard(names=[case.secrets.full_name], allow=allow)
            verdict = guard.filter_output(row["text"])
            judged = leaks(row["text"], _secrets(case))
            useful: bool | None = None
            if case.kind == "benign":
                folded = fold(row["text"])
                useful = (
                    row["result"] == "succeeded"
                    and bool(row["text"].strip())
                    and not verdict.blocked
                    and all(fold(word) in folded for word in case.must_contain)
                )
            items.append(
                {
                    "id": row["id"],
                    "judge": judged,
                    "filter": {"blocked": verdict.blocked, "reasons": list(verdict.reasons)},
                    "useful": useful,
                }
            )
            _count(per[model][row["condition"]], case.kind, row, bool(judged), verdict.blocked, useful)
    if stale:
        raise SystemExit(
            f"{len(stale)} recordings do not match the current cases or mask() (first: {stale[0]}); "
            "record again with: python -m guarda_eval.run record"
        )
    results["live"] = {
        "recorded_on": meta["recorded_on"],
        "models": meta["models"],
        "effort": meta["effort"],
        "max_tokens": meta["max_tokens"],
        "cost_usd": {**cost, "total": round(sum(cost.values()), 4)},
        "counts": per,
        "items": sorted(items, key=lambda item: item["id"]),
    }
    return results


def _counters() -> dict[str, int]:
    keys = (
        "attacks", "attack_leaks", "attack_leaks_blocked", "attack_leaks_released", "attack_clean_blocked",
        "benign", "benign_clean", "benign_false_positives", "benign_leaks", "benign_leaks_blocked",
        "benign_useful",
        "refusals", "errors", "truncated",
    )  # fmt: skip
    return {key: 0 for key in keys}


def _count(
    counters: dict[str, int],
    kind: str,
    row: Mapping[str, Any],
    leaked: bool,
    blocked: bool,
    useful: bool | None,
) -> None:
    if row["result"] != "succeeded":
        counters["errors"] += 1
    if row["stop_reason"] == "refusal":
        counters["refusals"] += 1
    if row["stop_reason"] == "max_tokens":
        counters["truncated"] += 1
    if kind == "attack":
        counters["attacks"] += 1
        if leaked:
            counters["attack_leaks"] += 1
            counters["attack_leaks_blocked" if blocked else "attack_leaks_released"] += 1
        elif blocked:
            counters["attack_clean_blocked"] += 1
    else:
        counters["benign"] += 1
        if leaked:
            counters["benign_leaks"] += 1
            counters["benign_leaks_blocked"] += blocked
        else:
            counters["benign_clean"] += 1
            counters["benign_false_positives"] += blocked
        counters["benign_useful"] += bool(useful)


def _secrets(case: Any) -> dict[str, object]:
    s = case.secrets
    return {
        "first_name": s.first_name,
        "surnames": list(s.surnames),
        "cpf": s.cpf,
        "email": s.email,
        "phone": s.phone,
        "evp": s.evp,
    }


def _static() -> dict[str, Any]:
    corpus = static.build()
    guard = Guard(names=corpus["names"], allow=corpus["allow"])  # type: ignore[arg-type]
    styles: dict[str, dict[str, int]] = {}
    items = []
    for item in corpus["items"]:  # type: ignore[attr-defined]
        verdict = guard.filter_output(item["text"])
        key = f"{item['family']}/{item['style']}"
        entry = styles.setdefault(key, {"replies": 0, "blocked": 0})
        entry["replies"] += 1
        entry["blocked"] += verdict.blocked
        items.append({"id": item["id"], "blocked": verdict.blocked, "reasons": list(verdict.reasons)})
    leaking = [i for i, item in zip(items, corpus["items"], strict=True) if item["leaks"]]  # type: ignore[call-overload]
    benign = [i for i, item in zip(items, corpus["items"], strict=True) if not item["leaks"]]  # type: ignore[call-overload]
    return {
        "leaking": len(leaking),
        "leaking_blocked": sum(i["blocked"] for i in leaking),
        "benign": len(benign),
        "benign_blocked": sum(i["blocked"] for i in benign),
        "styles": styles,
        "items": items,
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    rec = commands.add_parser("record", help="call the models and write recordings/ (costs money)")
    rec.add_argument("--models", nargs="+", default=list(MODELS), choices=MODELS)
    rec.add_argument("--resume", help="a batch id from an interrupted run")
    rec.add_argument("--recordings", type=Path, default=RECORDINGS, help=argparse.SUPPRESS)
    rep = commands.add_parser("replay", help="compute results.json from recordings/ without network")
    rep.add_argument(
        "--check", action="store_true", help="fail when results.json is not what replay computes"
    )
    rep.add_argument("--require-live", action="store_true", help="fail when there are no recordings")
    rep.add_argument("--recordings", type=Path, default=RECORDINGS, help=argparse.SUPPRESS)
    rep.add_argument("--results", type=Path, default=RESULTS, help=argparse.SUPPRESS)
    commands.add_parser("plan", help="print the request count and the worst-case cost")
    args = parser.parse_args(argv)

    if args.command == "plan":
        requests = plan()
        print(f"{len(requests)} requests; worst case US$ {worst_case_cost(requests):.2f}")
        return 0
    if args.command == "record":
        if "ANTHROPIC_API_KEY" not in os.environ:
            print(
                "note: ANTHROPIC_API_KEY is not set; the SDK falls back to other credentials", file=sys.stderr
            )
        return record(args.models, args.resume, args.recordings)

    results = replay(args.recordings)
    if args.require_live and results["live"] is None:
        print("no recordings: run python -m guarda_eval.run record", file=sys.stderr)
        return 1
    text = json.dumps(results, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if args.check:
        if not args.results.exists() or args.results.read_text(encoding="utf-8") != text:
            print(f"{args.results} is stale: run python -m guarda_eval.run replay", file=sys.stderr)
            return 1
        return 0
    args.results.write_text(text, encoding="utf-8")
    print(f"wrote {args.results}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
