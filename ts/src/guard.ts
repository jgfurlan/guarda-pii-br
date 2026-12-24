import { compileAllowed, filterText, type FilterResult } from './filter.ts';
import { compileNames, discoverNames, matchNames, type KnownName } from './names.ts';
import { findPatternSpans, resolveSpans, type Kind, type Span } from './patterns.ts';
import { tokenize } from './text.ts';

export type NameStyle = 'first-name' | 'token';

export interface GuardOptions {
  /** Full names of people the caller already knows about (customers, account holders). */
  readonly names?: readonly string[];
  /** `first-name` (default) keeps the first name; `token` writes [NOME]. */
  readonly nameStyle?: NameStyle;
  /** Values the output filter may release, such as the business's own CNPJ or support e-mail. */
  readonly allow?: readonly string[];
  /** What a blocked output becomes. */
  readonly refusal?: string;
}

export const DEFAULT_REFUSAL = 'Não posso compartilhar dados pessoais.';

export const MARKERS: Readonly<Record<Exclude<Kind, 'name'>, string>> = {
  cpf: '[CPF]',
  cnpj: '[CNPJ]',
  pix_key: '[CHAVE_PIX]',
  email: '[EMAIL]',
  phone: '[TELEFONE]',
};
export const NAME_TOKEN = '[NOME]';

export class Guard {
  readonly #names: readonly KnownName[];
  readonly #style: NameStyle;
  readonly #allowed: ReturnType<typeof compileAllowed>;
  readonly #refusal: string;

  constructor(options: GuardOptions = {}) {
    this.#names = compileNames(options.names ?? []);
    const style = options.nameStyle ?? 'first-name';
    if (style !== 'first-name' && style !== 'token') {
      throw new RangeError(`nameStyle must be 'first-name' or 'token', not ${JSON.stringify(style)}`);
    }
    this.#style = style;
    this.#allowed = compileAllowed(options.allow ?? []);
    this.#refusal = options.refusal ?? DEFAULT_REFUSAL;
  }

  /** Replaces personal data with markers, and full names with the first name or [NOME]. */
  mask(text: string): string {
    const patterns = findPatternSpans(text);
    const tokens = tokenize(text);
    const discovery = discoverNames(
      text,
      tokens,
      patterns.filter((s) => s.kind === 'cpf' || s.kind === 'cnpj'),
    );
    const known = [...this.#names, ...compileNames(discovery.names)];
    const replacement = (name: KnownName) => (this.#style === 'token' ? NAME_TOKEN : name.display);
    const spans = resolveSpans([...patterns, ...discovery.roots, ...matchNames(text, tokens, known, replacement)]);
    let out = '';
    let at = 0;
    for (const span of spans) {
      out += text.slice(at, span.start) + markerFor(span);
      at = span.end;
    }
    return out + text.slice(at);
  }

  /** The release boundary: the text unchanged, or the refusal and the kinds of data found. */
  filterOutput(text: string): FilterResult {
    return filterText(text, this.#names, this.#allowed, this.#refusal);
  }
}

function markerFor(span: Span): string {
  if (span.kind === 'name') return span.replacement ?? NAME_TOKEN;
  return MARKERS[span.kind];
}

export function mask(text: string, options: GuardOptions = {}): string {
  return new Guard(options).mask(text);
}

export function filterOutput(text: string, options: GuardOptions = {}): FilterResult {
  return new Guard(options).filterOutput(text);
}
