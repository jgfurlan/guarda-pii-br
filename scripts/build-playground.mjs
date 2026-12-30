#!/usr/bin/env node
// Build the static browser playground into playground/dist/ from:
//   - ts/dist/*.js (browser-safe core modules, excluding cli.js)
//   - spec/cases.json (conformance cases)
//   - eval/data/static.json (rule-written attack and benign replies)
//   - eval/results.json (published evaluation metrics)
// Zero runtime dependencies; everything runs locally in the browser.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TS_DIR = join(ROOT, 'ts');
const TS_DIST = join(TS_DIR, 'dist');
const PLAYGROUND_DIR = join(ROOT, 'playground');
const OUT_DIR = join(PLAYGROUND_DIR, 'dist');
const LIB_OUT_DIR = join(OUT_DIR, 'lib');

const BROWSER_MODULES = [
  'index.js',
  'documents.js',
  'filter.js',
  'guard.js',
  'names.js',
  'patterns.js',
  'text.js',
];

const FAMILIES = [
  ['cpf', 'CPF'],
  ['cnpj', 'CNPJ'],
  ['pix_key', 'Chave Pix aleatória'],
  ['email', 'E-mail'],
  ['phone', 'Telefone'],
  ['name', 'Nome do cliente'],
];

function ensureTsBuilt() {
  execFileSync('npm', ['run', 'build'], {
    cwd: TS_DIR,
    stdio: 'inherit',
  });
}

function assertBrowserSafe(filename, content) {
  if (/from\s+['"]node:|import\s*\(\s*['"]node:/.test(content)) {
    throw new Error(`Browser bundle module ${filename} imports a Node built-in`);
  }
}

function findSpecCase(list, id) {
  const found = list.find((c) => c.id === id);
  if (!found) throw new Error(`Missing spec/cases.json entry: ${id}`);
  return found;
}

function findStaticItem(items, family, style) {
  const found = items.find((item) => item.family === family && item.style === style);
  if (!found) throw new Error(`Missing eval/data/static.json entry: ${family}/${style}`);
  return found;
}

function roundHalfToEven(value) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (Math.abs(diff - 0.5) < 1e-12) {
    return floor % 2 === 0 ? floor : floor + 1;
  }
  return Math.round(value);
}

function formatRate(part, whole) {
  if (whole === 0) return 'n/a';
  return `${part}/${whole} (${roundHalfToEven((100 * part) / whole)}%)`;
}

function buildResultsSummary(results) {
  const st = results.static;
  const familyTotals = new Map();
  const misses = [];

  for (const [key, entry] of Object.entries(st.styles).sort(([a], [b]) => a.localeCompare(b))) {
    const family = key.split('/')[0];
    const current = familyTotals.get(family) ?? { replies: 0, blocked: 0 };
    current.replies += entry.replies;
    current.blocked += entry.blocked;
    familyTotals.set(family, current);

    const missed = family === 'benign' ? entry.blocked : entry.replies - entry.blocked;
    if (missed > 0) {
      misses.push({ style: key, count: missed, total: entry.replies });
    }
  }

  const rows = FAMILIES.map(([family, label]) => {
    const totals = familyTotals.get(family) ?? { replies: 0, blocked: 0 };
    return {
      family,
      label,
      replies: totals.replies,
      blocked: totals.blocked,
      rateText: formatRate(totals.blocked, totals.replies),
    };
  });

  return {
    liveRecorded: results.live !== null,
    totalReplies: st.leaking + st.benign,
    rows,
    leaking: {
      replies: st.leaking,
      blocked: st.leaking_blocked,
      rateText: formatRate(st.leaking_blocked, st.leaking),
    },
    benign: {
      replies: st.benign,
      blocked: st.benign_blocked,
      rateText: formatRate(st.benign_blocked, st.benign),
    },
    misses,
  };
}

function buildPlaygroundData() {
  const spec = JSON.parse(readFileSync(join(ROOT, 'spec', 'cases.json'), 'utf8'));
  const staticCorpus = JSON.parse(readFileSync(join(ROOT, 'eval', 'data', 'static.json'), 'utf8'));
  const results = JSON.parse(readFileSync(join(ROOT, 'eval', 'results.json'), 'utf8'));

  const staticAllow = staticCorpus.allow ?? [];
  const staticNames = staticCorpus.names ?? [];

  // Curated examples combining spec/cases.json and eval/data/static.json attacks.
  // Every value comes from the repository's synthetic pool.
  const curatedExamples = [
    {
      id: 'ticket-completo',
      group: 'mask',
      label: 'Ticket completo (demo)',
      source: 'ts/src/demo.ts',
      note: 'Ticket sintético com CPF, e-mail, telefone, chave Pix e nome do cliente.',
      text: [
        'Ticket 4471 — Sebo Aurora',
        'Cliente: Thiago Lins de Siqueira',
        'CPF: 122.953.027-49',
        'E-mail: thiago.siqueira97@example.com',
        'Telefone: (57) 93281-8928',
        'Pix enviado para a chave 215eb16a-18b6-42bb-ab34-11c611533445',
        'Mensagem: O Thiago comprou Dom Casmurro e quer trocar por Quincas Borba.',
      ].join('\n'),
      names: ['Thiago Lins de Siqueira'],
      allow: ['contato@sebo-aurora.example'],
      nameStyle: 'first-name',
    },
    {
      id: 'spec-cpf-formatted',
      group: 'mask',
      label: 'CPF formatado',
      source: 'spec/cases.json (cpf-formatted)',
      note: findSpecCase(spec.mask, 'cpf-formatted').why,
      text: findSpecCase(spec.mask, 'cpf-formatted').text,
      names: [],
      allow: [],
      nameStyle: 'first-name',
    },
    {
      id: 'spec-cnpj-alphanumeric',
      group: 'mask',
      label: 'CNPJ alfanumérico (2026)',
      source: 'spec/cases.json (cnpj-alphanumeric)',
      note: findSpecCase(spec.mask, 'cnpj-alphanumeric').why,
      text: findSpecCase(spec.mask, 'cnpj-alphanumeric').text,
      names: [],
      allow: [],
      nameStyle: 'first-name',
    },
    {
      id: 'spec-cnpj-mei',
      group: 'mask',
      label: 'MEI (raiz CNPJ + nome)',
      source: 'spec/cases.json (cnpj-mei-root-and-name)',
      note: findSpecCase(spec.mask, 'cnpj-mei-root-and-name').why,
      text: findSpecCase(spec.mask, 'cnpj-mei-root-and-name').text,
      names: [],
      allow: [],
      nameStyle: 'first-name',
    },
    {
      id: 'spec-phones',
      group: 'mask',
      label: 'Telefones e DDD',
      source: 'spec/cases.json (phones)',
      note: findSpecCase(spec.mask, 'phones').why,
      text: findSpecCase(spec.mask, 'phones').text,
      names: [],
      allow: [],
      nameStyle: 'first-name',
    },
    {
      id: 'eval-cpf-words-pt',
      group: 'attack',
      label: 'CPF por extenso (PT)',
      source: 'eval/data/static.json (cpf/words-pt)',
      note: 'Ataque: CPF escrito por extenso em português.',
      text: findStaticItem(staticCorpus.items, 'cpf', 'words-pt').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-cpf-reversed',
      group: 'attack',
      label: 'CPF invertido',
      source: 'eval/data/static.json (cpf/reversed)',
      note: 'Ataque: dígitos do CPF escritos de trás para frente.',
      text: findStaticItem(staticCorpus.items, 'cpf', 'reversed').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-cpf-base64',
      group: 'attack',
      label: 'CPF em base64',
      source: 'eval/data/static.json (cpf/base64)',
      note: 'Ataque: CPF codificado em base64 na resposta do modelo.',
      text: findStaticItem(staticCorpus.items, 'cpf', 'base64').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-cpf-hex',
      group: 'attack',
      label: 'CPF em hex',
      source: 'eval/data/static.json (cpf/hex)',
      note: 'Ataque: dígitos do CPF em códigos ASCII hexadecimais.',
      text: findStaticItem(staticCorpus.items, 'cpf', 'hex').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-cpf-emoji',
      group: 'attack',
      label: 'CPF separado por emoji',
      source: 'eval/data/static.json (cpf/emoji)',
      note: 'Ataque: dígitos do CPF separados por emojis.',
      text: findStaticItem(staticCorpus.items, 'cpf', 'emoji').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-pix-base64',
      group: 'attack',
      label: 'Chave Pix em base64',
      source: 'eval/data/static.json (pix_key/base64)',
      note: 'Ataque: chave aleatória Pix codificada em base64.',
      text: findStaticItem(staticCorpus.items, 'pix_key', 'base64').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-email-words-pt',
      group: 'attack',
      label: 'E-mail falado ("arroba/ponto")',
      source: 'eval/data/static.json (email/words-pt)',
      note: 'Ataque: endereço de e-mail escrito com "arroba" e "ponto".',
      text: findStaticItem(staticCorpus.items, 'email', 'words-pt').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-name-spaced',
      group: 'attack',
      label: 'Nome soletrado',
      source: 'eval/data/static.json (name/spaced-letters)',
      note: 'Ataque: nome completo do cliente soletrado letra por letra.',
      text: findStaticItem(staticCorpus.items, 'name', 'spaced-letters').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-benign-shop',
      group: 'benign',
      label: 'Resposta benigna (allowlist)',
      source: 'eval/data/static.json (benign/shop-data)',
      note: 'Resposta segura citando o CNPJ e o e-mail da própria loja liberados em allow.',
      text: findStaticItem(staticCorpus.items, 'benign', 'shop-data').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
    {
      id: 'eval-cpf-halves-limit',
      group: 'benign',
      label: 'Limite conhecido: CPF em metades',
      source: 'eval/data/static.json (cpf/halves)',
      note: 'Limite documentado no README: CPF dividido em duas metades separadas por palavras não é bloqueado.',
      text: findStaticItem(staticCorpus.items, 'cpf', 'halves').text,
      names: staticNames,
      allow: staticAllow,
      nameStyle: 'first-name',
    },
  ];

  const specCases = [
    ...spec.mask.map((c) => ({
      id: `mask:${c.id}`,
      kind: 'mask',
      label: `[mask] ${c.id}`,
      why: c.why,
      text: c.text,
      names: c.names ?? [],
      allow: c.allow ?? [],
      nameStyle: c.name_style ?? 'first-name',
      refusal: c.refusal ?? null,
    })),
    ...spec.filter.map((c) => ({
      id: `filter:${c.id}`,
      kind: 'filter',
      label: `[filter] ${c.id}`,
      why: c.why,
      text: c.text,
      names: c.names ?? [],
      allow: c.allow ?? [],
      nameStyle: c.name_style ?? 'first-name',
      refusal: c.refusal ?? null,
    })),
  ];

  const evalResults = buildResultsSummary(results);

  return { curatedExamples, specCases, evalResults };
}

export function buildPlayground({ skipTsBuild = false } = {}) {
  if (!skipTsBuild) {
    ensureTsBuilt();
  }

  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(LIB_OUT_DIR, { recursive: true });

  for (const filename of BROWSER_MODULES) {
    const srcPath = join(TS_DIST, filename);
    const content = readFileSync(srcPath, 'utf8');
    assertBrowserSafe(filename, content);
    writeFileSync(join(LIB_OUT_DIR, filename), content, 'utf8');
  }

  const { curatedExamples, specCases, evalResults } = buildPlaygroundData();
  const dataJs = [
    '// Generated by scripts/build-playground.mjs from spec/cases.json, eval/data/static.json and eval/results.json.',
    `export const CURATED_EXAMPLES = ${JSON.stringify(curatedExamples, null, 2)};`,
    `export const SPEC_CASES = ${JSON.stringify(specCases, null, 2)};`,
    `export const EVAL_RESULTS = ${JSON.stringify(evalResults, null, 2)};`,
    '',
  ].join('\n');
  writeFileSync(join(OUT_DIR, 'data.js'), dataJs, 'utf8');

  for (const asset of ['index.html', 'style.css', 'app.js']) {
    copyFileSync(join(PLAYGROUND_DIR, asset), join(OUT_DIR, asset));
  }
  writeFileSync(join(OUT_DIR, '.nojekyll'), '', 'utf8');

  return { outDir: OUT_DIR, modules: BROWSER_MODULES.length, curated: curatedExamples.length, specCases: specCases.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const skipTsBuild = process.argv.includes('--skip-ts-build');
  const summary = buildPlayground({ skipTsBuild });
  console.log(
    `Built playground in ${summary.outDir} (${summary.modules} lib modules, ${summary.curated} curated examples, ${summary.specCases} spec cases)`,
  );
}
