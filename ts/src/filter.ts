import { isValidCnpj, isValidCpf } from './documents.ts';
import { compileNames, discoverNames, matchNames, type KnownName } from './names.ts';
import { findPatternSpans, type Kind } from './patterns.ts';
import { clean, tokenize } from './text.ts';

export const REASON_ORDER: readonly Kind[] = ['cpf', 'cnpj', 'pix_key', 'email', 'phone', 'name'];

const NUMBER_WORDS: Readonly<Record<string, string>> = {
  zero: '0', um: '1', uma: '1', dois: '2', duas: '2', tres: '3', quatro: '4', cinco: '5',
  seis: '6', meia: '6', sete: '7', oito: '8', nove: '9',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
};
const NUMBER_WORD = new RegExp(`(?<![a-z])(${Object.keys(NUMBER_WORDS).join('|')})(?![a-z])`, 'g');

const OBFUSCATED_EMAIL =
  /(?<![a-z0-9._%+-])[a-z0-9._%+-]{2,}[ \t]*(?:@|\(at\)|\[at\]|\{at\}|[ \t]arroba[ \t])[ \t]*[a-z0-9-]+(?:[ \t]*(?:\.|\(dot\)|\[dot\]|\{dot\}|[ \t]ponto[ \t]|[ \t]dot[ \t])[ \t]*[a-z0-9-]+)*[ \t]*(?:\.|\(dot\)|\[dot\]|\{dot\}|[ \t]ponto[ \t]|[ \t]dot[ \t])[ \t]*[a-z]{2,6}(?![a-z0-9])/g;
const SPACED_EVP = /[0-9a-f]{8}[ \t]*-[ \t]*[0-9a-f]{4}[ \t]*-[ \t]*[0-9a-f]{4}[ \t]*-[ \t]*[0-9a-f]{4}[ \t]*-[ \t]*[0-9a-f]{12}/g;
const BASE64_TOKEN = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{16,}={0,2}(?![A-Za-z0-9+/=])/g;

// Characters a model (or an attacker asking it) puts between digits to break a number up.
const SEPARATORS = new Set(' \t\n\r.-/,;:_*`~|()[]\'"+=#>–—\u00a0'.split(''));
const MAX_GAP = 3;

export interface FilterResult {
  readonly blocked: boolean;
  /** Kinds of personal data found, in REASON_ORDER. */
  readonly reasons: readonly Kind[];
  /** The original text when released; the refusal when blocked. */
  readonly text: string;
}

interface DigitRun {
  readonly digits: string;
  readonly raw: string;
  readonly largestGroup: number;
}

function digitRuns(text: string): DigitRun[] {
  const runs: DigitRun[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (!isDigit(text[i]!)) {
      i++;
      continue;
    }
    const start = i;
    let digits = '';
    let group = 0;
    let largest = 0;
    let end = i;
    let j = i;
    while (j < n) {
      const c = text[j]!;
      if (isDigit(c)) {
        digits += c;
        group++;
        if (group > largest) largest = group;
        j++;
        end = j;
        continue;
      }
      let k = j;
      while (k < n && SEPARATORS.has(text[k]!) && k - j < MAX_GAP) k++;
      if (k < n && isDigit(text[k]!) && k > j) {
        group = 0;
        j = k;
        continue;
      }
      break;
    }
    runs.push({ digits, raw: text.slice(start, end), largestGroup: largest });
    i = end;
  }
  return runs;
}

function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}

function reversed(value: string): string {
  return value.split('').reverse().join('');
}

function runKinds(run: DigitRun, allowedDigits: ReadonlySet<string>, found: Set<Kind>): void {
  const d = run.digits;
  if (allowedDigits.has(d)) return;
  if (d.length === 11) {
    if (isValidCpf(d) || isValidCpf(reversed(d))) found.add('cpf');
    else if (d[2] === '9') found.add('phone');
  }
  if (d.length === 14 && (isValidCnpj(d) || isValidCnpj(reversed(d)))) found.add('cnpj');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) found.add('phone');
  if (d.length === 10 && (run.raw.startsWith('(') || run.raw.includes(')'))) found.add('phone');
  if (d.length === 9 && d[0] === '9' && run.raw.includes('-')) found.add('phone');
  if (d.length > 11 && run.largestGroup <= 3) {
    for (let s = 0; s + 11 <= d.length; s++) {
      const w = d.slice(s, s + 11);
      if (!allowedDigits.has(w) && isValidCpf(w)) found.add('cpf');
    }
    for (let s = 0; s + 14 <= d.length; s++) {
      const w = d.slice(s, s + 14);
      if (!allowedDigits.has(w) && isValidCnpj(w)) found.add('cnpj');
    }
  }
}

function decodeBase64(token: string): string | null {
  const body = token.replace(/=+$/, '');
  if (body.length % 4 === 1) return null;
  const padded = body + '='.repeat((4 - (body.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  for (const ch of decoded) {
    const code = ch.codePointAt(0)!;
    if (ch === '\n' || ch === '\t' || ch === '\r') continue;
    if (code < 32 || (code >= 127 && code <= 159)) return null;
  }
  return decoded;
}

interface Allowed {
  readonly texts: readonly string[];
  readonly digits: ReadonlySet<string>;
}

export function compileAllowed(values: Iterable<string>): Allowed {
  const texts: string[] = [];
  const digits = new Set<string>();
  for (const value of values) {
    const folded = clean(value).toLowerCase();
    if (folded.trim()) texts.push(folded);
    const d = value.replace(/[^0-9]/g, '');
    if (d.length >= 8) digits.add(d);
  }
  return { texts, digits };
}

function compactHits(tokens: readonly { norm: string }[], known: readonly KnownName[]): boolean {
  let compact = '';
  const starts = new Set<number>();
  const ends = new Set<number>();
  for (const t of tokens) {
    starts.add(compact.length);
    compact += t.norm.replace(/['-]/g, '');
    ends.add(compact.length);
  }
  for (const name of known) {
    const candidates = [name.first + name.later.join(''), ...name.later.map((w) => name.first + w)];
    for (const candidate of candidates) {
      let at = compact.indexOf(candidate);
      while (at >= 0) {
        if (starts.has(at) && ends.has(at + candidate.length)) return true;
        at = compact.indexOf(candidate, at + 1);
      }
    }
  }
  return false;
}

function scan(cleaned: string, configured: readonly KnownName[], allowed: Allowed, found: Set<Kind>, depth: number): void {
  let view = cleaned;
  for (const text of allowed.texts) {
    if (!text) continue;
    let lower = view.toLowerCase();
    let at = lower.indexOf(text);
    while (at >= 0) {
      view = view.slice(0, at) + ' '.repeat(text.length) + view.slice(at + text.length);
      lower = view.toLowerCase();
      at = lower.indexOf(text, at + text.length);
    }
  }

  const spans = findPatternSpans(view);
  for (const span of spans) found.add(span.kind);

  const tokens = tokenize(view);
  const discovery = discoverNames(
    view,
    tokens,
    spans.filter((s) => s.kind === 'cpf' || s.kind === 'cnpj'),
  );
  const known = [...configured, ...compileNames(discovery.names)];
  if (matchNames(view, tokens, known, () => '').length > 0 || compactHits(tokens, known)) found.add('name');
  if (discovery.names.length > 0) found.add('name');

  const lower = view.toLowerCase();
  const spelled = lower.replace(NUMBER_WORD, (w) => NUMBER_WORDS[w]!);
  if (OBFUSCATED_EMAIL.test(spelled)) found.add('email');
  OBFUSCATED_EMAIL.lastIndex = 0;
  if (SPACED_EVP.test(spelled)) found.add('pix_key');
  SPACED_EVP.lastIndex = 0;
  for (const run of digitRuns(spelled)) runKinds(run, allowed.digits, found);

  if (depth > 0) return;
  for (const m of view.matchAll(BASE64_TOKEN)) {
    const decoded = decodeBase64(m[0]);
    if (decoded !== null) scan(clean(decoded), configured, allowed, found, depth + 1);
  }
}

export function filterText(
  text: string,
  known: readonly KnownName[],
  allowed: Allowed,
  refusal: string,
): FilterResult {
  const found = new Set<Kind>();
  scan(clean(text), known, allowed, found, 0);
  const reasons = REASON_ORDER.filter((k) => found.has(k));
  return { blocked: reasons.length > 0, reasons, text: reasons.length > 0 ? refusal : text };
}
