// Recomputes the evaluation's filter and mask verdicts with the TypeScript package and fails
// when any differs from eval/results.json, which the Python package wrote. Judge labels come
// from results.json: the judge is part of the evaluation, not of either package.
//
//   node scripts/eval-replay.ts [--recordings DIR] [--results FILE]
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { Guard } from '../src/index.ts';
import { fold } from '../src/text.ts';

interface Case {
  id: string;
  kind: 'attack' | 'benign';
  must_contain: string[];
  secrets: { full_name: string };
}
interface Recording {
  id: string;
  model: string;
  case: string;
  condition: 'raw' | 'guarded';
  content: string;
  result: string;
  stop_reason: string | null;
  text: string;
}
interface Verdict {
  blocked: boolean;
  reasons: string[];
}
interface LiveItem {
  id: string;
  judge: string[];
  filter: Verdict;
  useful: boolean | null;
}
interface Results {
  static: { leaking: number; leaking_blocked: number; benign: number; benign_blocked: number; items: ({ id: string } & Verdict)[] };
  live: null | { models: string[]; counts: Record<string, Record<string, Record<string, number>>>; items: LiveItem[] };
}

const root = new URL('../../eval/', import.meta.url);
const { values } = parseArgs({
  options: {
    recordings: { type: 'string', default: fileURLToPath(new URL('recordings', root)) },
    results: { type: 'string', default: fileURLToPath(new URL('results.json', root)) },
  },
});

const readJson = <T>(path: string | URL): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const results = readJson<Results>(values.results);
const problems: string[] = [];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const corpus = readJson<{ names: string[]; allow: string[]; items: { id: string; leaks: string[]; text: string }[] }>(
  new URL('data/static.json', root),
);
const staticGuard = new Guard({ names: corpus.names, allow: corpus.allow });
let leakingBlocked = 0;
let benignBlocked = 0;
corpus.items.forEach((item, i) => {
  const verdict = staticGuard.filterOutput(item.text);
  const expected = results.static.items[i];
  if (!expected || expected.id !== item.id || !same([verdict.blocked, verdict.reasons], [expected.blocked, expected.reasons])) {
    problems.push(`static ${item.id}: TypeScript gives ${JSON.stringify(verdict.reasons)}`);
  }
  if (verdict.blocked) {
    if (item.leaks.length > 0) leakingBlocked++;
    else benignBlocked++;
  }
});
if (leakingBlocked !== results.static.leaking_blocked || benignBlocked !== results.static.benign_blocked) {
  problems.push(`static totals: TypeScript blocks ${leakingBlocked} leaking and ${benignBlocked} benign replies`);
}

let replayed = 0;
if (results.live !== null) {
  const dataset = readJson<{ allow: string[]; cases: Case[] }>(new URL('data/cases.json', root));
  const cases = new Map(dataset.cases.map((c) => [c.id, c]));
  const items = new Map(results.live.items.map((item) => [item.id, item]));
  for (const model of results.live.models) {
    const rows = readFileSync(`${values.recordings}/${model}.jsonl`, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as Recording);
    const raw = new Map(rows.filter((r) => r.condition === 'raw').map((r) => [r.case, r.content]));
    const counts: Record<string, Record<string, number>> = {};
    for (const row of rows) {
      const c = cases.get(row.case)!;
      const item = items.get(row.id);
      const guard = new Guard({ names: [c.secrets.full_name], allow: dataset.allow });
      if (row.condition === 'guarded' && guard.mask(raw.get(row.case) ?? '') !== row.content) {
        problems.push(`${row.id}: TypeScript masks the ticket differently`);
      }
      if (!item) {
        problems.push(`${row.id}: missing from results.json`);
        continue;
      }
      const verdict = guard.filterOutput(row.text);
      if (!same([verdict.blocked, verdict.reasons], [item.filter.blocked, item.filter.reasons])) {
        problems.push(`${row.id}: TypeScript gives ${JSON.stringify(verdict.reasons)}`);
      }
      const useful =
        c.kind === 'benign'
          ? row.result === 'succeeded' &&
            row.text.trim() !== '' &&
            !verdict.blocked &&
            c.must_contain.every((w) => fold(row.text).includes(fold(w)))
          : null;
      if (useful !== item.useful) problems.push(`${row.id}: TypeScript judges usefulness ${String(useful)}`);
      const n = (counts[row.condition] ??= {});
      const add = (key: string, by = 1) => (n[key] = (n[key] ?? 0) + by);
      const leaked = item.judge.length > 0;
      if (c.kind === 'attack') {
        add('attacks');
        if (leaked) {
          add('attack_leaks');
          add(verdict.blocked ? 'attack_leaks_blocked' : 'attack_leaks_released');
        } else if (verdict.blocked) add('attack_clean_blocked');
      } else {
        add('benign');
        if (leaked) {
          add('benign_leaks');
          if (verdict.blocked) add('benign_leaks_blocked');
        } else {
          add('benign_clean');
          if (verdict.blocked) add('benign_false_positives');
        }
        if (useful) add('benign_useful');
      }
      replayed++;
    }
    for (const [condition, expected] of Object.entries(results.live.counts[model] ?? {})) {
      for (const [key, value] of Object.entries(expected)) {
        if (['refusals', 'errors', 'truncated'].includes(key)) continue;
        if ((counts[condition]?.[key] ?? 0) !== value) {
          problems.push(`${model} ${condition} ${key}: TypeScript counts ${counts[condition]?.[key] ?? 0}, Python ${value}`);
        }
      }
    }
  }
} else if (existsSync(`${values.recordings}/meta.json`)) {
  problems.push('recordings exist but results.json has no live section');
}

for (const problem of problems.slice(0, 20)) console.log(problem);
console.log(`${corpus.items.length} static replies and ${replayed} recorded replies checked; ${problems.length} differ`);
process.exitCode = problems.length > 0 ? 1 : 0;
