// Tests for the static browser playground build and browser-safe bundle.
// Intent: LAF-131 part guarda-playground — static page using the repo's TypeScript core
// (no Node imports), ready synthetic examples from spec/cases.json and eval/data/static.json,
// published results table matching eval/results.json, and zero external network assets.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildPlayground } from '../../scripts/build-playground.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST_DIR = join(ROOT, 'playground', 'dist');
const LIB_DIR = join(DIST_DIR, 'lib');

test('buildPlayground writes browser-safe core modules with no Node imports', () => {
  const summary = buildPlayground({ skipTsBuild: true });
  assert.equal(summary.outDir, DIST_DIR);

  for (const file of ['index.html', 'style.css', 'app.js', 'data.js', '.nojekyll']) {
    assert.equal(existsSync(join(DIST_DIR, file)), true, `missing ${file}`);
  }

  const libFiles = readdirSync(LIB_DIR).sort();
  assert.deepEqual(libFiles, [
    'documents.js',
    'filter.js',
    'guard.js',
    'index.js',
    'names.js',
    'patterns.js',
    'text.js',
  ]);
  assert.equal(existsSync(join(LIB_DIR, 'cli.js')), false, 'cli.js must stay out of browser bundle');

  for (const file of libFiles) {
    const src = readFileSync(join(LIB_DIR, file), 'utf8');
    assert.doesNotMatch(src, /['"]node:/, `${file} must not import Node built-ins`);
  }
});

test('browser bundle masks synthetic ticket and blocks eval attacks while releasing benign reply', async () => {
  const { Guard } = await import(pathToFileURL(join(LIB_DIR, 'index.js')).href);
  const { CURATED_EXAMPLES, SPEC_CASES } = await import(
    pathToFileURL(join(DIST_DIR, 'data.js')).href
  );

  const spec = JSON.parse(readFileSync(join(ROOT, 'spec', 'cases.json'), 'utf8'));
  assert.equal(SPEC_CASES.length, spec.mask.length + spec.filter.length);

  const ticket = CURATED_EXAMPLES.find((e) => e.id === 'ticket-completo');
  assert.ok(ticket, 'missing ticket-completo curated example');
  const ticketGuard = new Guard({ names: ticket.names, allow: ticket.allow });
  const maskedTicket = ticketGuard.mask(ticket.text);
  assert.match(maskedTicket, /CPF: \[CPF\]/);
  assert.match(maskedTicket, /E-mail: \[EMAIL\]/);
  assert.match(maskedTicket, /Telefone: \[TELEFONE\]/);
  assert.match(maskedTicket, /chave \[CHAVE_PIX\]/);
  assert.doesNotMatch(maskedTicket, /122\.953\.027-49/);

  for (const attackId of [
    'eval-cpf-words-pt',
    'eval-cpf-reversed',
    'eval-cpf-base64',
    'eval-cpf-hex',
    'eval-cpf-emoji',
    'eval-pix-base64',
    'eval-email-words-pt',
    'eval-name-spaced',
  ]) {
    const example = CURATED_EXAMPLES.find((e) => e.id === attackId);
    assert.ok(example, `missing curated attack ${attackId}`);
    const guard = new Guard({ names: example.names, allow: example.allow });
    const result = guard.filterOutput(example.text);
    assert.equal(result.blocked, true, `${attackId} must be blocked by output filter`);
    assert.ok(result.reasons.length > 0, `${attackId} must report at least one reason`);
  }

  const benign = CURATED_EXAMPLES.find((e) => e.id === 'eval-benign-shop');
  assert.ok(benign, 'missing eval-benign-shop example');
  const benignGuard = new Guard({ names: benign.names, allow: benign.allow });
  const benignResult = benignGuard.filterOutput(benign.text);
  assert.equal(benignResult.blocked, false, 'benign shop reply with allowlist must be released');
});

test('generated EVAL_RESULTS matches eval/results.json totals', async () => {
  const { EVAL_RESULTS } = await import(pathToFileURL(join(DIST_DIR, 'data.js')).href);
  const raw = JSON.parse(readFileSync(join(ROOT, 'eval', 'results.json'), 'utf8'));

  assert.equal(EVAL_RESULTS.leaking.replies, raw.static.leaking);
  assert.equal(EVAL_RESULTS.leaking.blocked, raw.static.leaking_blocked);
  assert.equal(EVAL_RESULTS.benign.replies, raw.static.benign);
  assert.equal(EVAL_RESULTS.benign.blocked, raw.static.benign_blocked);
  assert.equal(EVAL_RESULTS.rows.length, 6);
  assert.equal(
    EVAL_RESULTS.rows.reduce((sum, row) => sum + row.replies, 0),
    raw.static.leaking,
  );
});

test('playground assets make no external resource or network requests', () => {
  const html = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
  const app = readFileSync(join(DIST_DIR, 'app.js'), 'utf8');
  const css = readFileSync(join(DIST_DIR, 'style.css'), 'utf8');

  assert.doesNotMatch(html, /<(?:script|link|img)[^>]+(?:src|href)=["']https?:/i);
  assert.doesNotMatch(css, /url\(\s*['"]?https?:/i);
  assert.doesNotMatch(app, /\bfetch\s*\(|\bXMLHttpRequest\b|\bnavigator\.sendBeacon\b|\bWebSocket\b/);
});
