export interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** Lowercase, without accents: the form every word list compares. */
  readonly norm: string;
}

const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;
const MARK_OR_FORMAT = /\p{M}|\p{Cf}/gu;
const FORMAT = /\p{Cf}/u;

export function isLetter(ch: string): boolean {
  return LETTER.test(ch);
}

/**
 * Compatibility decomposition with combining marks and invisible format characters
 * (zero-width spaces and joiners, soft hyphens, BOM) removed. Full-width digits become
 * ASCII and accents drop, so "１２２" and "Dé\u200bbora" compare as "122" and "Debora".
 */
export function clean(text: string): string {
  return text.normalize('NFKD').replace(MARK_OR_FORMAT, '');
}

export function fold(word: string): string {
  return clean(word).toLowerCase().replace(/’/g, "'");
}

export function isUpperInitial(word: string): boolean {
  const first = String.fromCodePoint(word.codePointAt(0)!);
  return first.toUpperCase() === first && first.toLowerCase() !== first;
}

export function capitalize(word: string): string {
  const first = String.fromCodePoint(word.codePointAt(0)!);
  return first.toUpperCase() + word.slice(first.length).toLowerCase();
}

/**
 * Words: runs of letters (combining marks kept with their letter), joined across a single
 * apostrophe or hyphen that sits between two letters ("D'Ávila", "Ana-Clara", "e-mail") and
 * across an invisible format character, such as a zero-width space or soft hyphen, between two.
 */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    if (!LETTER.test(ch)) {
      i += ch.length;
      continue;
    }
    const start = i;
    let j = i + ch.length;
    while (j < n) {
      const c = String.fromCodePoint(text.codePointAt(j)!);
      if (LETTER.test(c) || MARK.test(c)) {
        j += c.length;
        continue;
      }
      if ((c === "'" || c === '’' || c === '-' || FORMAT.test(c)) && j + c.length < n) {
        const next = String.fromCodePoint(text.codePointAt(j + c.length)!);
        if (LETTER.test(next)) {
          j += c.length;
          continue;
        }
      }
      break;
    }
    const word = text.slice(start, j);
    tokens.push({ start, end: j, text: word, norm: fold(word) });
    i = j;
  }
  return tokens;
}
