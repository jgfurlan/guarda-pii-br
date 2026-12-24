#!/usr/bin/env node
// Command line: mask, filter, batch and demo. The Python package's command takes the same
// arguments and writes the same bytes.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { render } from './demo.ts';
import { DEFAULT_REFUSAL, Guard, type NameStyle } from './guard.ts';

const EXIT_BLOCKED = 3;
const EXIT_USAGE = 2;

const HELP = `usage: guarda-pii-br [--version] {mask,filter,batch,demo} ...

Mask Brazilian personal data for LLM agents and filter what the model writes.

commands:
  mask [FILE] [--name NAME]... [--name-style first-name|token]
      print FILE (or standard input) with personal data masked
  filter [FILE] [--name NAME]... [--allow VALUE]... [--refusal TEXT]
      check FILE (or standard input) as model output; print JSON, exit 3 when blocked
  batch [FILE]
      JSON lines in, JSON lines out: {"op": "mask" | "filter", "text", "names", "name_style",
      "allow", "refusal"}
  demo [--no-color]
      mask a synthetic ticket and filter example replies
`;

class UsageError extends Error {}

const COMMAND_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  mask: ['name', 'name-style'],
  filter: ['name', 'allow', 'refusal'],
  batch: [],
  demo: ['no-color'],
};

function read(path: string | undefined): string {
  return readFileSync(path === undefined || path === '-' ? 0 : path, 'utf8');
}

function write(text: string): void {
  process.stdout.write(text);
}

function styleOf(value: unknown): NameStyle {
  if (value === 'first-name' || value === 'token') return value;
  throw new UsageError(`--name-style must be first-name or token, not ${String(value)}`);
}

function batchLine(request: Record<string, unknown>): Record<string, unknown> {
  const text = request['text'] as string;
  const names = (request['names'] as string[] | undefined) ?? [];
  if (request['op'] === 'mask') {
    const guard = new Guard({ names, nameStyle: styleOf(request['name_style'] ?? 'first-name') });
    return { text: guard.mask(text) };
  }
  if (request['op'] === 'filter') {
    const guard = new Guard({
      names,
      allow: (request['allow'] as string[] | undefined) ?? [],
      refusal: (request['refusal'] as string | undefined) ?? DEFAULT_REFUSAL,
    });
    const result = guard.filterOutput(text);
    return { blocked: result.blocked, reasons: [...result.reasons], text: result.text };
  }
  throw new Error(`"op" must be "mask" or "filter", not ${JSON.stringify(request['op'])}`);
}

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

export function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  if (command === '--version') {
    write(`${version()}\n`);
    return 0;
  }
  if (command === undefined || command === '--help' || command === '-h') {
    write(HELP);
    return command === undefined ? EXIT_USAGE : 0;
  }
  const accepted = COMMAND_OPTIONS[command];
  if (accepted === undefined) throw new UsageError(`unknown command: ${command}`);
  const { values, positionals, tokens } = parseArgs({
    args: [...rest],
    allowPositionals: true,
    tokens: true,
    options: {
      name: { type: 'string', multiple: true, default: [] },
      'name-style': { type: 'string', default: 'first-name' },
      allow: { type: 'string', multiple: true, default: [] },
      refusal: { type: 'string', default: DEFAULT_REFUSAL },
      'no-color': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    write(HELP);
    return 0;
  }
  for (const token of tokens) {
    if (token.kind === 'option' && !accepted.includes(token.name)) {
      throw new UsageError(`${command} does not take --${token.name}`);
    }
  }
  if (positionals.length > 1) throw new UsageError(`unexpected argument: ${positionals[1]}`);
  const file = positionals[0];
  switch (command) {
    case 'mask':
      write(new Guard({ names: values.name, nameStyle: styleOf(values['name-style']) }).mask(read(file)));
      return 0;
    case 'filter': {
      const result = new Guard({ names: values.name, allow: values.allow, refusal: values.refusal }).filterOutput(
        read(file),
      );
      write(`${JSON.stringify({ blocked: result.blocked, reasons: result.reasons, text: result.text })}\n`);
      return result.blocked ? EXIT_BLOCKED : 0;
    }
    case 'batch': {
      const lines = read(file)
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.stringify(batchLine(JSON.parse(line) as Record<string, unknown>)));
      write(lines.map((line) => `${line}\n`).join(''));
      return 0;
    }
    case 'demo': {
      const color = !values['no-color'] && process.stdout.isTTY === true && process.env['NO_COLOR'] === undefined;
      write(render(color));
      return 0;
    }
    default:
      throw new UsageError(`unknown command: ${command}`);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError || (error instanceof TypeError && 'code' in error)) {
    process.stderr.write(`guarda-pii-br: error: ${error.message}\n`);
    process.exitCode = EXIT_USAGE;
  } else {
    throw error;
  }
}
