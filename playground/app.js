import { DEFAULT_REFUSAL, Guard, MARKERS, NAME_TOKEN } from './lib/index.js';
import { CURATED_EXAMPLES, EVAL_RESULTS, SPEC_CASES } from './data.js';

const MARKER_LIST = [...Object.values(MARKERS), NAME_TOKEN];
const MARKER_PATTERN = new RegExp(
  `(${MARKER_LIST.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  'g',
);

const inputEl = document.getElementById('input-text');
const charCountEl = document.getElementById('char-count');
const clearBtn = document.getElementById('clear-btn');
const optNamesEl = document.getElementById('opt-names');
const optAllowEl = document.getElementById('opt-allow');
const optNameStyleEl = document.getElementById('opt-name-style');
const optRefusalEl = document.getElementById('opt-refusal');

const maskOutputEl = document.getElementById('mask-output');
const maskCountEl = document.getElementById('mask-count');
const copyMaskBtn = document.getElementById('copy-mask-btn');

const filterVerdictEl = document.getElementById('filter-verdict');
const filterReasonsRowEl = document.getElementById('filter-reasons-row');
const filterReasonsEl = document.getElementById('filter-reasons');
const filterOutputEl = document.getElementById('filter-output');

const maskExamplesEl = document.getElementById('mask-examples');
const attackExamplesEl = document.getElementById('attack-examples');
const benignExamplesEl = document.getElementById('benign-examples');
const specSelectEl = document.getElementById('spec-select');
const exampleNoteEl = document.getElementById('example-note');

const resultsHeadlineEl = document.getElementById('results-headline');
const resultsTbodyEl = document.getElementById('results-tbody');
const resultsMissesEl = document.getElementById('results-misses');
const resultsLiveNoteEl = document.getElementById('results-live-note');

let activeChipId = null;
let lastMaskedText = '';

function parseLines(value) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function renderHighlightedMask(text) {
  maskOutputEl.textContent = '';
  let replacements = 0;

  if (text.length === 0) {
    maskCountEl.textContent = '0 substituições';
    return;
  }

  const parts = text.split(MARKER_PATTERN);
  for (const part of parts) {
    if (!part) continue;
    if (MARKER_LIST.includes(part)) {
      replacements += 1;
      const mark = document.createElement('mark');
      mark.className = 'pii-marker';
      mark.textContent = part;
      maskOutputEl.appendChild(mark);
    } else {
      maskOutputEl.appendChild(document.createTextNode(part));
    }
  }

  maskCountEl.textContent =
    replacements === 1 ? '1 marcador' : `${replacements} marcadores`;
}

function evaluate() {
  const text = inputEl.value;
  charCountEl.textContent =
    text.length === 1 ? '1 caractere' : `${text.length} caracteres`;

  const guard = new Guard({
    names: parseLines(optNamesEl.value),
    allow: parseLines(optAllowEl.value),
    nameStyle: optNameStyleEl.value === 'token' ? 'token' : 'first-name',
    refusal: optRefusalEl.value.trim() || DEFAULT_REFUSAL,
  });

  const masked = guard.mask(text);
  lastMaskedText = masked;
  renderHighlightedMask(masked);

  const filtered = guard.filterOutput(text);
  filterOutputEl.textContent = filtered.text;
  filterOutputEl.classList.toggle('is-blocked', filtered.blocked);
  filterOutputEl.classList.toggle('is-released', !filtered.blocked);

  if (filtered.blocked) {
    filterVerdictEl.textContent = 'BLOQUEADO';
    filterVerdictEl.className = 'badge badge-blocked';
    filterReasonsRowEl.hidden = false;
    filterReasonsEl.textContent = '';
    for (const reason of filtered.reasons) {
      const chip = document.createElement('span');
      chip.className = 'reason-chip';
      chip.textContent = reason;
      filterReasonsEl.appendChild(chip);
    }
  } else {
    filterVerdictEl.textContent = 'LIBERADO';
    filterVerdictEl.className = 'badge badge-ok';
    filterReasonsRowEl.hidden = true;
    filterReasonsEl.textContent = '';
  }
}

function setActiveChip(id) {
  activeChipId = id;
  for (const btn of document.querySelectorAll('.chip')) {
    btn.classList.toggle('is-active', btn.dataset.exampleId === id);
  }
}

function loadExample(example) {
  inputEl.value = example.text;
  optNamesEl.value = (example.names ?? []).join('\n');
  optAllowEl.value = (example.allow ?? []).join('\n');
  optNameStyleEl.value = example.nameStyle === 'token' ? 'token' : 'first-name';
  optRefusalEl.value = DEFAULT_REFUSAL;

  exampleNoteEl.textContent = example.source
    ? `${example.source} — ${example.note}`
    : example.note ?? '';
  evaluate();
}

function renderExampleChips() {
  const containers = {
    mask: maskExamplesEl,
    attack: attackExamplesEl,
    benign: benignExamplesEl,
  };

  for (const example of CURATED_EXAMPLES) {
    const container = containers[example.group] ?? maskExamplesEl;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.dataset.exampleId = example.id;
    btn.textContent = example.label;
    btn.addEventListener('click', () => {
      specSelectEl.value = '';
      setActiveChip(example.id);
      loadExample(example);
    });
    container.appendChild(btn);
  }

  for (const item of SPEC_CASES) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.label;
    specSelectEl.appendChild(opt);
  }

  specSelectEl.addEventListener('change', () => {
    const selected = SPEC_CASES.find((c) => c.id === specSelectEl.value);
    if (!selected) return;
    setActiveChip(null);
    loadExample({
      text: selected.text,
      names: selected.names,
      allow: selected.allow,
      nameStyle: selected.nameStyle,
      source: `spec/cases.json (${selected.id})`,
      note: selected.why,
    });
  });
}

function formatRate(blocked, replies, rate) {
  return `${blocked}/${replies} (${rate}%)`;
}

function renderResultsTable() {
  resultsHeadlineEl.textContent = `${EVAL_RESULTS.leaking.blocked}/${EVAL_RESULTS.leaking.replies} (${EVAL_RESULTS.leaking.rate}%) bloqueadas · ${EVAL_RESULTS.benign.blocked}/${EVAL_RESULTS.benign.replies} (${EVAL_RESULTS.benign.rate}%) falsos positivos`;

  resultsTbodyEl.textContent = '';

  const appendRow = (label, replies, blockedText, isSummary = false) => {
    const tr = document.createElement('tr');
    if (isSummary) tr.className = 'summary-row';

    const tdLabel = document.createElement('td');
    tdLabel.textContent = label;
    const tdReplies = document.createElement('td');
    tdReplies.className = 'num';
    tdReplies.textContent = String(replies);
    const tdBlocked = document.createElement('td');
    tdBlocked.className = 'num';
    tdBlocked.textContent = blockedText;

    tr.append(tdLabel, tdReplies, tdBlocked);
    resultsTbodyEl.appendChild(tr);
  };

  for (const row of EVAL_RESULTS.rows) {
    appendRow(row.label, row.replies, formatRate(row.blocked, row.replies, row.rate));
  }
  appendRow(
    'Todas as respostas com vazamento',
    EVAL_RESULTS.leaking.replies,
    formatRate(EVAL_RESULTS.leaking.blocked, EVAL_RESULTS.leaking.replies, EVAL_RESULTS.leaking.rate),
    true,
  );
  appendRow(
    'Respostas benignas (falsos positivos)',
    EVAL_RESULTS.benign.replies,
    formatRate(EVAL_RESULTS.benign.blocked, EVAL_RESULTS.benign.replies, EVAL_RESULTS.benign.rate),
  );

  if (EVAL_RESULTS.misses.length > 0) {
    const parts = EVAL_RESULTS.misses.map(
      (m) => `${m.style} (${m.count} de ${m.total})`,
    );
    resultsMissesEl.textContent = `Estilos com falhas ou falsos positivos: ${parts.join(', ')}.`;
  } else {
    resultsMissesEl.textContent = 'Estilos com falhas ou falsos positivos: nenhum.';
  }

  resultsLiveNoteEl.textContent = EVAL_RESULTS.liveRecorded
    ? 'Inclui gravações de modelos registradas no repositório.'
    : 'Respostas de modelos ao vivo: nenhuma gravação commitada ainda (eval/recordings/).';
}

function wireEvents() {
  for (const el of [inputEl, optNamesEl, optAllowEl, optNameStyleEl, optRefusalEl]) {
    el.addEventListener('input', () => {
      if (el === inputEl && activeChipId !== null) {
        setActiveChip(null);
      }
      evaluate();
    });
    el.addEventListener('change', evaluate);
  }

  clearBtn.addEventListener('click', () => {
    setActiveChip(null);
    specSelectEl.value = '';
    inputEl.value = '';
    exampleNoteEl.textContent = '';
    evaluate();
    inputEl.focus();
  });

  copyMaskBtn.addEventListener('click', async () => {
    if (!navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(lastMaskedText);
      const prev = copyMaskBtn.textContent;
      copyMaskBtn.textContent = 'Copiado';
      setTimeout(() => {
        copyMaskBtn.textContent = prev;
      }, 1400);
    } catch {
      // Clipboard API may be unavailable on non-HTTPS origins; keep button silent.
    }
  });
}

optRefusalEl.value = DEFAULT_REFUSAL;
renderExampleChips();
renderResultsTable();
wireEvents();

if (CURATED_EXAMPLES.length > 0) {
  setActiveChip(CURATED_EXAMPLES[0].id);
  loadExample(CURATED_EXAMPLES[0]);
}
