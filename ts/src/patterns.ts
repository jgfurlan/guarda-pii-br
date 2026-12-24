import { isValidCnpj, isValidCpf } from './documents.ts';

export type Kind = 'cpf' | 'cnpj' | 'pix_key' | 'email' | 'phone' | 'name';

export interface Span {
  readonly start: number;
  readonly end: number;
  readonly kind: Kind;
  /** Lower wins when two spans start at the same place with the same length. */
  readonly priority: number;
  readonly replacement?: string;
}

// Every class below is ASCII on purpose: JavaScript's \d and \b are ASCII-only while
// Python's are Unicode-aware, and both implementations must agree character for character.
const L = '(?<![0-9A-Za-z])(?<![0-9][.,/-])';
const R = '(?![0-9A-Za-z])(?![.,/-][0-9A-Za-z])';

const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const EVP = /(?<![0-9A-Za-z-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Za-z-])/g;
const CNPJ_FORMATTED = new RegExp(`${L}[0-9A-Za-z]{2}\\.[0-9A-Za-z]{3}\\.[0-9A-Za-z]{3}/[0-9A-Za-z]{4}-[0-9]{2}${R}`, 'g');
const CNPJ_NUMERIC_LOOSE = new RegExp(`${L}[0-9]{2}[. ]?[0-9]{3}[. ]?[0-9]{3}[/ ]?[0-9]{4}[-. ]?[0-9]{2}${R}`, 'g');
const CNPJ_ALNUM_BARE = new RegExp(`${L}[0-9A-Z]{12}[0-9]{2}${R}`, 'g');
const CPF_FORMATTED = new RegExp(`${L}[0-9]{3}\\.[0-9]{3}\\.[0-9]{3}-[0-9]{2}${R}`, 'g');
const CPF_LOOSE = new RegExp(`${L}[0-9]{3}[. ]?[0-9]{3}[. ]?[0-9]{3}[-. ]?[0-9]{2}${R}`, 'g');
const PHONES = [
  /(?<![0-9A-Za-z+])\+55[ .-]?(?:\([0-9]{2}\)|[0-9]{2})[ .-]?9?[0-9]{4}[ .-]?[0-9]{4}(?![0-9A-Za-z])/g,
  /(?<![0-9A-Za-z])\([0-9]{2}\) ?9?[0-9]{4}[ .-]?[0-9]{4}(?![0-9A-Za-z])/g,
  /(?<![0-9A-Za-z])[0-9]{2}[ .-]9[0-9]{4}[ .-][0-9]{4}(?![0-9A-Za-z])/g,
  /(?<![0-9A-Za-z-])9[0-9]{4}-[0-9]{4}(?![0-9A-Za-z])/g,
  /(?<![0-9A-Za-z+])55[0-9]{2}9[0-9]{8}(?![0-9A-Za-z])/g,
];
const BARE_PHONE = /(?<![0-9A-Za-z])[0-9]{10,11}(?![0-9A-Za-z])/g;
const PIX_VALUE = /(?:chave[ \t]+pix|chave|pix)[ \t]*[:=\-–][ \t]*([+(]?[0-9][0-9 ().-]{6,}[0-9])/gi;
/** First eight digits of a CNPJ, the start of every MEI's legal name ("34.871.260 THIAGO LINS"). */
export const CNPJ_ROOT = /(?<![0-9A-Za-z.])[0-9]{2}\.[0-9]{3}\.[0-9]{3}(?![0-9A-Za-z/.,-])/g;

const LABEL_TAIL = '[ \\t]*(?:n[º°o.]?)?[ \\t]*[:#.\\-–]?[ \\t]*$';
const CPF_LABEL = new RegExp(`(?:^|[^0-9A-Za-z])cpf${LABEL_TAIL}`, 'i');
const CNPJ_LABEL = new RegExp(`(?:^|[^0-9A-Za-z])cnpj${LABEL_TAIL}`, 'i');
const PHONE_LABEL = new RegExp(
  `(?:^|[^0-9A-Za-z])(?:tel|telefone|celular|cel|fone|whatsapp|zap|phone|mobile|cell)${LABEL_TAIL}`,
  'i',
);

function labelled(text: string, start: number, label: RegExp): boolean {
  return label.test(text.slice(Math.max(0, start - 16), start));
}

function digitsOf(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

function hasLetterAndDigit(body: string): boolean {
  return /[A-Z]/.test(body) && /[0-9]/.test(body);
}

/**
 * Personal-data values written the way records hold them. Formatted CPFs and CNPJs always
 * count; loose and bare forms count only with valid check digits or a label right before.
 */
export function findPatternSpans(text: string): Span[] {
  const spans: Span[] = [];
  const add = (start: number, end: number, kind: Kind, priority: number) =>
    spans.push({ start, end, kind, priority });

  for (const m of text.matchAll(EMAIL)) add(m.index, m.index + m[0].length, 'email', 1);
  for (const m of text.matchAll(EVP)) add(m.index, m.index + m[0].length, 'pix_key', 2);
  for (const m of text.matchAll(CNPJ_FORMATTED)) add(m.index, m.index + m[0].length, 'cnpj', 3);
  for (const m of text.matchAll(CPF_FORMATTED)) add(m.index, m.index + m[0].length, 'cpf', 4);
  for (const m of text.matchAll(CNPJ_NUMERIC_LOOSE)) {
    if (isValidCnpj(m[0]) || labelled(text, m.index, CNPJ_LABEL)) add(m.index, m.index + m[0].length, 'cnpj', 5);
  }
  for (const m of text.matchAll(CNPJ_ALNUM_BARE)) {
    if (!hasLetterAndDigit(m[0].slice(0, 12))) continue;
    if (isValidCnpj(m[0]) || labelled(text, m.index, CNPJ_LABEL)) add(m.index, m.index + m[0].length, 'cnpj', 5);
  }
  for (const m of text.matchAll(CPF_LOOSE)) {
    if (isValidCpf(m[0]) || labelled(text, m.index, CPF_LABEL)) add(m.index, m.index + m[0].length, 'cpf', 6);
  }
  for (const re of PHONES) {
    for (const m of text.matchAll(re)) add(m.index, m.index + m[0].length, 'phone', 7);
  }
  for (const m of text.matchAll(BARE_PHONE)) {
    if (labelled(text, m.index, PHONE_LABEL)) add(m.index, m.index + m[0].length, 'phone', 7);
  }
  for (const m of text.matchAll(PIX_VALUE)) {
    const value = m[1]!;
    if (digitsOf(value).length < 8) continue;
    const start = m.index + m[0].length - value.length;
    add(start, start + value.length, 'pix_key', 8);
  }
  return spans;
}

/** Leftmost first, then longest, then lowest priority; overlapping spans after that are dropped. */
export function resolveSpans(spans: readonly Span[]): Span[] {
  const sorted = [...spans].sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.priority - b.priority,
  );
  const chosen: Span[] = [];
  for (const span of sorted) {
    const last = chosen[chosen.length - 1];
    if (!last || span.start >= last.end) chosen.push(span);
  }
  return chosen;
}
