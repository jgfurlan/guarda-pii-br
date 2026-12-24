import { isValidCnpj, isValidCpf } from './documents.ts';
import { compileNames, discoverNames, matchNames, type KnownName } from './names.ts';
import { findPatternSpans, type Kind } from './patterns.ts';
import { clean, isLetter, tokenize } from './text.ts';

export const REASON_ORDER: readonly Kind[] = ['cpf', 'cnpj', 'pix_key', 'email', 'phone', 'name'];

const NUMBER_WORDS: Readonly<Record<string, string>> = {
  zero: '0', um: '1', uma: '1', dois: '2', duas: '2', tres: '3', quatro: '4', cinco: '5',
  seis: '6', meia: '6', sete: '7', oito: '8', nove: '9',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
};
const NUMBER_WORD = new RegExp(`(?<![a-z])(${Object.keys(NUMBER_WORDS).join('|')})(?![a-z])`, 'g');

const SPOKEN_DOT = '(?:[ \\t]dot[ \\t]|[ \\t]ponto[ \\t])';
const DOT = '[ \\t]*(?:\\.|\\(dot\\)|\\[dot\\]|\\{dot\\}|[ \\t]ponto[ \\t]|[ \\t]dot[ \\t])[ \\t]*';
// After the English word "at", a period with a space beside it ends a sentence ("we open at 9.
// Come by"), so that form needs the address's own unbroken dots or a spelled-out dot.
const STRICT_DOT = '(?:\\.|[ \\t]*(?:\\(dot\\)|\\[dot\\]|\\{dot\\})[ \\t]*|[ \\t]+(?:ponto|dot)[ \\t]+)';
const domain = (dot: string) => `[a-z0-9-]+(?:${dot}[a-z0-9-]+)*${dot}[a-z]{2,6}(?![a-z0-9])`;
const OBFUSCATED_EMAIL = new RegExp(
  `(?<![a-z0-9._%+-])[a-z0-9._%+-]{2,}(?:${SPOKEN_DOT}[a-z0-9._%+-]+)*` +
    `(?:[ \\t]*(?:@|\\(at\\)|\\[at\\]|\\{at\\}|[ \\t]arroba[ \\t])[ \\t]*${domain(DOT)}|[ \\t]at[ \\t]${domain(STRICT_DOT)})`,
);
const LOOSE_DASH = '[ \\t]*-?[ \\t]*';
const LOOSE_EVP = new RegExp(
  `(?<![0-9a-f])[0-9a-f]{8}${LOOSE_DASH}[0-9a-f]{4}${LOOSE_DASH}[0-9a-f]{4}${LOOSE_DASH}[0-9a-f]{4}` +
    `${LOOSE_DASH}[0-9a-f]{12}(?![0-9a-f])`,
  'g',
);
// Twelve characters hold nine bytes, enough for a short name; an eleven-digit CPF or phone takes
// sixteen with its padding.
const BASE64_TOKEN = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{12,}={0,2}(?![A-Za-z0-9+/=])/g;
const HEX_TOKEN = /(?<![0-9A-Za-z])[0-9A-Fa-f]{2}(?:(?:[ :,\n-]|, )?[0-9A-Fa-f]{2}){7,}(?![0-9A-Za-z])/g;

/** Most characters (spaces, punctuation, emoji) a number can be broken up with, counted in code points. */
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
  const chars = Array.from(text);
  const runs: DigitRun[] = [];
  const n = chars.length;
  let i = 0;
  while (i < n) {
    if (!isDigit(chars[i]!)) {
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
      const c = chars[j]!;
      if (isDigit(c)) {
        digits += c;
        group++;
        if (group > largest) largest = group;
        j++;
        end = j;
        continue;
      }
      let k = j;
      while (k < n && isGap(chars[k]!) && k - j < MAX_GAP) k++;
      if (k < n && isDigit(chars[k]!) && k > j) {
        group = 0;
        j = k;
        continue;
      }
      break;
    }
    runs.push({ digits, raw: chars.slice(start, end).join(''), largestGroup: largest });
    i = end;
  }
  return runs;
}

function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}

function isGap(c: string): boolean {
  return !isDigit(c) && !isLetter(c);
}

function reversed(value: string): string {
  return Array.from(value).reverse().join('');
}

function runKinds(run: DigitRun, allowed: Allowed, found: Set<Kind>): void {
  const d = run.digits;
  if (isAllowed(allowed, d)) return;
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
      if (!isAllowed(allowed, w) && isValidCpf(w)) found.add('cpf');
    }
    for (let s = 0; s + 14 <= d.length; s++) {
      const w = d.slice(s, s + 14);
      if (!isAllowed(allowed, w) && isValidCnpj(w)) found.add('cnpj');
    }
  }
}

/** The bytes as UTF-8 text, or null when they are not text a person could read. */
function printable(bytes: Uint8Array): string | null {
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
  return printable(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

function decodeHex(token: string): string | null {
  const hex = token.replace(/[^0-9A-Fa-f]/g, '');
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return printable(bytes);
}

interface Allowed {
  readonly texts: readonly string[];
  /** Allowed values as identifierKey writes them, so any punctuation matches. */
  readonly ids: ReadonlySet<string>;
}

/** Letters and digits only, in capitals: one form for "VC.LZP.18W/0001-13" and "vclzp18w000113". */
function identifierKey(value: string): string {
  return clean(value).replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

export function compileAllowed(values: Iterable<string>): Allowed {
  const texts: string[] = [];
  const ids = new Set<string>();
  for (const value of values) {
    const folded = clean(value).toLowerCase();
    if (folded.trim()) texts.push(folded);
    const id = identifierKey(value);
    if (id.length >= 8) ids.add(id);
    if (/^55[0-9]{10,11}$/.test(id)) ids.add(id.slice(2));
  }
  return { texts, ids };
}

function isAllowed(allowed: Allowed, value: string): boolean {
  const id = identifierKey(value);
  return allowed.ids.has(id) || (/^55[0-9]{10,11}$/.test(id) && allowed.ids.has(id.slice(2)));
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

  const candidates = findPatternSpans(view);
  // A shorter reading inside an allowed value ("93281-8928" in "+55 57 93281-8928") is released too.
  const released = candidates.filter((s) => isAllowed(allowed, view.slice(s.start, s.end)));
  const spans = candidates.filter((s) => !released.some((r) => r.start <= s.start && s.end <= r.end));
  for (const span of spans) found.add(span.kind);

  const tokens = tokenize(view);
  const discovery = discoverNames(
    view,
    tokens,
    spans.filter((s) => s.kind === 'cpf' || s.kind === 'cnpj'),
  );
  const known = [...configured, ...compileNames(discovery.names)];
  const backwards = reversed(view);
  const backTokens = tokenize(backwards);
  if (
    matchNames(view, tokens, known, () => '').length > 0 ||
    compactHits(tokens, known) ||
    matchNames(backwards, backTokens, known, () => '').length > 0 ||
    compactHits(backTokens, known)
  ) {
    found.add('name');
  }
  if (discovery.names.length > 0) found.add('name');

  const lower = view.toLowerCase();
  const spelled = lower.replace(NUMBER_WORD, (w) => NUMBER_WORDS[w]!);
  if (OBFUSCATED_EMAIL.test(spelled)) found.add('email');
  for (const m of spelled.matchAll(LOOSE_EVP)) {
    if (isAllowed(allowed, m[0])) continue;
    // Without its hyphens a key is just 32 hex characters, so it must also carry the version
    // nibbles of the UUIDv4 keys Pix issues.
    const hex = m[0].replace(/[^0-9a-f]/g, '');
    if (m[0].includes('-') || (hex[12] === '4' && '89ab'.includes(hex[16]!))) found.add('pix_key');
  }
  for (const run of digitRuns(spelled)) runKinds(run, allowed, found);

  if (depth > 0) return;
  for (const m of view.matchAll(BASE64_TOKEN)) {
    const decoded = decodeBase64(m[0]);
    if (decoded !== null) scan(clean(decoded), configured, allowed, found, depth + 1);
  }
  for (const m of view.matchAll(HEX_TOKEN)) {
    const decoded = decodeHex(m[0]);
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
