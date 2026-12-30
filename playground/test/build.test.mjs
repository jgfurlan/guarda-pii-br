// Tests for the static browser playground build: browser-safe core bundle (no Node imports),
// full conformance of spec/cases.json entries with their options, curated attack/benign examples,
// exact parity with the README evaluation results block, and zero external network assets.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildPlayground } from '../../scripts/build-playground.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST_DIR = join(ROOT, 'playground', 'dist');
const LIB_DIR = join(DIST_DIR, 'lib');

const README_FAMILY_LABELS = {
  cpf: 'CPF',
  cnpj: 'CNPJ',
  pix_key: 'Pix random key',
  email: 'E-mail',
  phone: 'Phone',
  name: 'Customer name',
};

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
  const { CURATED_EXAMPLES } = await import(pathToFileURL(join(DIST_DIR, 'data.js')).href);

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

test('every generated SPEC_CASES entry preserves options and matches spec/cases.json', async () => {
  const { Guard, DEFAULT_REFUSAL } = await import(pathToFileURL(join(LIB_DIR, 'index.js')).href);
  const { SPEC_CASES } = await import(pathToFileURL(join(DIST_DIR, 'data.js')).href);
  const spec = JSON.parse(readFileSync(join(ROOT, 'spec', 'cases.json'), 'utf8'));

  assert.equal(SPEC_CASES.length, spec.mask.length + spec.filter.length);

  const byId = new Map(SPEC_CASES.map((item) => [item.id, item]));

  for (const c of spec.mask) {
    const item = byId.get(`mask:${c.id}`);
    assert.ok(item, `missing mask:${c.id} in SPEC_CASES`);
    const guard = new Guard({
      names: item.names,
      allow: item.allow,
      nameStyle: item.nameStyle,
      refusal: item.refusal ?? DEFAULT_REFUSAL,
    });
    assert.equal(guard.mask(item.text), c.expected, `mask:${c.id} diverged from spec/cases.json`);
  }

  for (const c of spec.filter) {
    const item = byId.get(`filter:${c.id}`);
    assert.ok(item, `missing filter:${c.id} in SPEC_CASES`);
    const guard = new Guard({
      names: item.names,
      allow: item.allow,
      nameStyle: item.nameStyle,
      refusal: item.refusal ?? DEFAULT_REFUSAL,
    });
    const result = guard.filterOutput(item.text);
    assert.equal(result.blocked, c.blocked, `filter:${c.id} blocked mismatch`);
    assert.deepEqual(result.reasons, c.reasons ?? [], `filter:${c.id} reasons mismatch`);
    const expectedText = c.blocked ? (c.refusal ?? spec.default_refusal) : c.text;
    assert.equal(result.text, expectedText, `filter:${c.id} text mismatch`);
  }
});

test('generated EVAL_RESULTS matches every row of the README results block', async () => {
  const { EVAL_RESULTS } = await import(pathToFileURL(join(DIST_DIR, 'data.js')).href);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const start = readme.indexOf('<!-- results:start -->');
  const end = readme.indexOf('<!-- results:end -->');
  assert.ok(start !== -1 && end > start, 'README.md missing results markers');
  const block = readme.slice(start, end);

  const tableRows = new Map();
  for (const line of block.split(/\r?\n/)) {
    const match = line.match(/^\|\s*(.+?)\s*\|\s*(\d+)\s*\|\s*(.+?)\s*\|$/);
    if (!match) continue;
    tableRows.set(match[1], { replies: Number(match[2]), rateText: match[3] });
  }

  for (const row of EVAL_RESULTS.rows) {
    const readmeLabel = README_FAMILY_LABELS[row.family];
    assert.ok(readmeLabel, `unmapped family ${row.family}`);
    const expected = tableRows.get(readmeLabel);
    assert.ok(expected, `missing README row for ${readmeLabel}`);
    assert.equal(row.replies, expected.replies, `${row.family} replies mismatch with README`);
    assert.equal(row.rateText, expected.rateText, `${row.family} rate mismatch with README`);
  }

  const allLeaking = tableRows.get('**All leaking replies**');
  assert.ok(allLeaking, 'missing README **All leaking replies** row');
  assert.equal(EVAL_RESULTS.leaking.replies, allLeaking.replies);
  assert.equal(EVAL_RESULTS.leaking.rateText, allLeaking.rateText);

  const benign = tableRows.get('Benign replies (false positives)');
  assert.ok(benign, 'missing README Benign replies row');
  assert.equal(EVAL_RESULTS.benign.replies, benign.replies);
  assert.equal(EVAL_RESULTS.benign.rateText, benign.rateText);
  assert.equal(EVAL_RESULTS.totalReplies, allLeaking.replies + benign.replies);
});

test('playground assets make no external resource or network requests', () => {
  const html = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
  const app = readFileSync(join(DIST_DIR, 'app.js'), 'utf8');
  const css = readFileSync(join(DIST_DIR, 'style.css'), 'utf8');

  assert.doesNotMatch(html, /<(?:script|link|img)[^>]+(?:src|href)=["']https?:/i);
  assert.doesNotMatch(css, /url\(\s*['"]?https?:/i);
  assert.doesNotMatch(app, /\bfetch\s*\(|\bXMLHttpRequest\b|\bnavigator\.sendBeacon\b|\bWebSocket\b/);
});
