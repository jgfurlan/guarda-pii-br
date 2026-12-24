import { CNPJ_ROOT, type Span } from './patterns.ts';
import { capitalize, isUpperInitial, tokenize, type Token } from './text.ts';

export interface KnownName {
  readonly first: string;
  readonly later: readonly string[];
  /** What a full-name occurrence becomes in first-name style. */
  readonly display: string;
}

export const PARTICLES: ReadonlySet<string> = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

export const HONORIFICS: ReadonlySet<string> = new Set([
  'sr', 'sra', 'srta', 'senhor', 'senhora', 'dr', 'dra', 'doutor', 'doutora', 'dona',
  'mr', 'mrs', 'ms', 'miss',
]);

/** Words that, right before a run of capitalised words, say the run is a person's name. */
const TRIGGER_WORDS: ReadonlySet<string> = new Set([
  'nome', 'cliente', 'titular', 'favorecido', 'favorecida', 'pagador', 'pagadora',
  'recebedor', 'recebedora', 'destinatario', 'destinataria', 'beneficiario', 'beneficiaria',
  'remetente', 'comprador', 'compradora', 'responsavel',
  'marido', 'esposa', 'esposo', 'filho', 'filha', 'mae', 'pai', 'irmao', 'irma',
  'name', 'customer', 'payee', 'payer', 'holder', 'recipient', 'sender', 'buyer',
  'husband', 'wife', 'son', 'daughter', 'mother', 'father', 'brother', 'sister',
  ...HONORIFICS,
]);

const TRIGGER_PAIRS: ReadonlySet<string> = new Set([
  'nome completo', 'full name', 'pix para', 'pix de', 'transferencia para', 'transferencia de',
  'ted para', 'ted de', 'enviado para', 'recebido de', 'pago para', 'paid to', 'sent to',
]);

/** Words that end a name: field labels and document words that follow names in records. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  'cpf', 'cnpj', 'rg', 'pix', 'chave', 'email', 'e-mail', 'tel', 'telefone', 'celular', 'cel',
  'fone', 'whatsapp', 'conta', 'agencia', 'banco', 'pedido', 'ticket', 'data', 'valor', 'cep',
  'endereco', 'nascimento', 'mensagem', 'notas', 'nota', 'assunto', 'fiscal', 'numero',
  'documento', 'cadastro', 'dados', 'comprovante', 'recibo', 'boleto', 'fatura', 'status',
  'phone', 'order', 'address', 'message', 'notes', 'subject', 'date',
  // Words that open a record line or a reply right before a name ("Pagamento de Camila Nogueira,
  // CPF …", "Olá Camila Nogueira"): read back from a CPF, the name would otherwise start at them.
  'pagamento', 'pago', 'paga', 'recebido', 'recebida', 'enviado', 'enviada', 'transferencia',
  'deposito', 'reembolso', 'estorno', 'compra', 'venda', 'retirada', 'entrega', 'devolucao', 'troca',
  'hoje', 'ontem', 'amanha', 'ola', 'oi', 'prezado', 'prezada', 'obrigado', 'obrigada',
  'payment', 'paid', 'sent', 'received', 'refund', 'hi', 'hello', 'dear', 'thanks', 'today', 'yesterday',
]);

/** A run holding one of these is a business or an institution, not a person. */
const BUSINESS_WORDS: ReadonlySet<string> = new Set([
  'ltda', 'me', 'sa', 'eireli', 'epp', 'cia', 'mei', 'inc', 'llc', 'ltd', 'co',
  'livraria', 'editora', 'sebo', 'loja', 'lojas', 'comercio', 'comercial', 'distribuidora',
  'pagamentos', 'payments', 'servicos', 'solucoes', 'tecnologia', 'transportes', 'correios',
  'mercado', 'supermercado', 'farmacia', 'drogaria', 'restaurante', 'padaria', 'posto', 'hotel',
  'escola', 'colegio', 'universidade', 'faculdade', 'instituto', 'associacao', 'fundacao',
  'governo', 'prefeitura', 'secretaria', 'ministerio', 'receita', 'federal', 'nacional', 'brasil',
  'store', 'shop', 'books', 'press', 'company', 'group', 'grupo', 'holding', 'participacoes',
  'empreendimentos', 'industria', 'sistemas', 'digital', 'online', 'express', 'center', 'centro',
  'atendimento', 'suporte', 'support', 'team', 'equipe', 'bank',
]);

const WORD_GAP = /^[ \t]{1,2}$/;
const SEQUENCE_GAP = /^(?:[ \t]{1,2}|\.[ \t])$/;
// A period after a label or a full-word honorific usually ends the sentence ("o cliente. Dom
// Casmurro chegou"), and a comma after "Senhora" may sit in a list of book titles, so only the
// short honorifics take a period and the full-word ones take spaces alone.
const TRIGGER_GAP = /^[ \t]*[:,\-–—]?[ \t]*$/;
const ABBREVIATED_HONORIFIC_GAP = /^\.?[ \t]{1,2}$/;
const ABBREVIATED_HONORIFICS: ReadonlySet<string> = new Set(['sr', 'sra', 'srta', 'dr', 'dra', 'mr', 'mrs', 'ms']);
const DOC_BEFORE_GAP = /^[ \t]*[,(\-–—:]?[ \t]*$/;
const DOC_AFTER_GAP = /^[ \t]*[,)\-–—:]?[ \t]*$/;
const HONORIFIC_TAIL = /^(?:\((?:a|o|as|os)\))?\.?[ \t]{1,2}/;
const SURNAME_FIRST_GAP = /^,?[ \t]{1,2}$/;
const MAX_CORE = 5;

export function compileName(full: string): KnownName | null {
  const tokens = tokenize(full);
  const first = tokens[0];
  if (!first || PARTICLES.has(first.norm)) return null;
  const core = tokens.map((t) => t.norm).filter((w) => !PARTICLES.has(w));
  if (core.length < 2) return null;
  return { first: core[0]!, later: core.slice(1), display: capitalize(first.text) };
}

export function compileNames(names: Iterable<string>): KnownName[] {
  const seen = new Set<string>();
  const out: KnownName[] = [];
  for (const name of names) {
    const known = compileName(name);
    if (!known) continue;
    const key = [known.first, ...known.later].join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(known);
  }
  return out;
}

function nameWord(t: Token): boolean {
  return isUpperInitial(t.text) && t.norm.length >= 2 && !STOP_WORDS.has(t.norm) && !TRIGGER_WORDS.has(t.norm);
}

function accept(tokens: readonly Token[], from: number, to: number, text: string): string | null {
  const core = tokens.slice(from, to + 1).filter((t) => !PARTICLES.has(t.norm));
  if (core.length < 2 || core.some((t) => BUSINESS_WORDS.has(t.norm))) return null;
  return text.slice(tokens[from]!.start, tokens[to]!.end);
}

function captureForward(text: string, tokens: readonly Token[], k: number): string | null {
  const head = tokens[k];
  if (!head || !nameWord(head)) return null;
  let core = 0;
  let last = k;
  for (let i = k; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (i > k && !WORD_GAP.test(text.slice(tokens[i - 1]!.end, t.start))) break;
    if (PARTICLES.has(t.norm)) continue;
    if (!nameWord(t)) break;
    core++;
    last = i;
    if (core === MAX_CORE) break;
  }
  return accept(tokens, k, last, text);
}

function captureBackward(text: string, tokens: readonly Token[], k: number): string | null {
  const tail = tokens[k];
  if (!tail || !nameWord(tail)) return null;
  let core = 0;
  let first = k;
  for (let i = k; i >= 0; i--) {
    const t = tokens[i]!;
    if (i < k && !WORD_GAP.test(text.slice(t.end, tokens[i + 1]!.start))) break;
    if (PARTICLES.has(t.norm)) continue;
    if (!nameWord(t)) break;
    core++;
    first = i;
    if (core === MAX_CORE) break;
  }
  return accept(tokens, first, k, text);
}

function firstTokenAtOrAfter(tokens: readonly Token[], offset: number): number {
  return tokens.findIndex((t) => t.start >= offset);
}

function lastTokenBefore(tokens: readonly Token[], offset: number): number {
  let found = -1;
  for (let i = 0; i < tokens.length && tokens[i]!.end <= offset; i++) found = i;
  return found;
}

export interface Discovery {
  readonly names: string[];
  /** CNPJ roots confirmed by the MEI name that follows them. */
  readonly roots: Span[];
}

/**
 * Full names the shape of the text gives away: a run of capitalised words after a field
 * label, a relationship word or an honorific, or right before or after a CPF or CNPJ.
 */
export function discoverNames(text: string, tokens: readonly Token[], documents: readonly Span[]): Discovery {
  const names: string[] = [];
  const roots: Span[] = [];
  const push = (name: string | null) => {
    if (name) names.push(name);
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    let end = i;
    const next = tokens[i + 1];
    if (next && WORD_GAP.test(text.slice(t.end, next.start)) && TRIGGER_PAIRS.has(`${t.norm} ${next.norm}`)) {
      end = i + 1;
    } else if (!TRIGGER_WORDS.has(t.norm)) {
      continue;
    }
    const after = tokens[end + 1];
    if (!after) continue;
    const gap = text.slice(tokens[end]!.end, after.start);
    if (gap.length > 4 || !gapAfterTrigger(tokens[end]!.norm).test(gap)) continue;
    push(captureForward(text, tokens, end + 1));
  }

  const anchors: { start: number; end: number }[] = [...documents];
  for (const t of tokens) if (t.norm === 'cpf' || t.norm === 'cnpj') anchors.push(t);
  for (const anchor of anchors) {
    const before = lastTokenBefore(tokens, anchor.start);
    if (before >= 0) {
      const gap = text.slice(tokens[before]!.end, anchor.start);
      if (gap.length >= 1 && gap.length <= 4 && DOC_BEFORE_GAP.test(gap)) push(captureBackward(text, tokens, before));
    }
    const after = firstTokenAtOrAfter(tokens, anchor.end);
    if (after >= 0) {
      const gap = text.slice(anchor.end, tokens[after]!.start);
      if (gap.length >= 1 && gap.length <= 4 && DOC_AFTER_GAP.test(gap)) push(captureForward(text, tokens, after));
    }
  }

  for (const m of text.matchAll(CNPJ_ROOT)) {
    const end = m.index + m[0].length;
    const after = firstTokenAtOrAfter(tokens, end);
    if (after < 0) continue;
    const gap = text.slice(end, tokens[after]!.start);
    if (!/^[ \t]{1,2}$/.test(gap)) continue;
    const name = captureForward(text, tokens, after);
    if (!name) continue;
    names.push(name);
    roots.push({ start: m.index, end, kind: 'cnpj', priority: 9 });
  }
  return { names, roots };
}

function gapAfterTrigger(word: string): RegExp {
  if (ABBREVIATED_HONORIFICS.has(word)) return ABBREVIATED_HONORIFIC_GAP;
  if (HONORIFICS.has(word)) return WORD_GAP;
  return TRIGGER_GAP;
}

function splitsInto(rest: string, later: readonly string[], from: number, matched: boolean): boolean {
  if (rest === '') return matched;
  for (let m = from; m < later.length; m++) {
    const word = later[m]!;
    if (rest.startsWith(word) && splitsInto(rest.slice(word.length), later, m + 1, true)) return true;
  }
  for (const particle of PARTICLES) {
    if (rest.startsWith(particle) && splitsInto(rest.slice(particle.length), later, from, matched)) return true;
  }
  return false;
}

/**
 * The index of the last later word in the run of words right after `anchor`, read in order from
 * `later[pointer]` with particles skipped and initials allowed, or -1 when the run holds none.
 */
function laterRunEnd(text: string, tokens: readonly Token[], anchor: number, later: readonly string[], pointer: number): number {
  let lastMatched = -1;
  for (let j = anchor + 1; j < tokens.length; j++) {
    const tj = tokens[j]!;
    if (!SEQUENCE_GAP.test(text.slice(tokens[j - 1]!.end, tj.start))) break;
    if (PARTICLES.has(tj.norm)) continue;
    const word = later.indexOf(tj.norm, pointer);
    if (word >= 0) {
      pointer = word + 1;
      lastMatched = j;
      continue;
    }
    if (tj.norm.length === 1) {
      let initial = -1;
      for (let m = pointer; m < later.length; m++) {
        if (later[m]!.startsWith(tj.norm)) {
          initial = m;
          break;
        }
      }
      if (initial >= 0) {
        pointer = initial + 1;
        continue;
      }
    }
    break;
  }
  return lastMatched;
}

/**
 * The first later word of the run that ends at token `at`, reading back over later words and
 * particles ("Lins de Siqueira, Thiago").
 */
function laterRunStart(text: string, tokens: readonly Token[], at: number, later: readonly string[]): number {
  let start = at;
  for (let b = at - 1; b >= 0; b--) {
    const tb = tokens[b]!;
    if (!WORD_GAP.test(text.slice(tb.end, tokens[b + 1]!.start))) break;
    if (PARTICLES.has(tb.norm)) continue;
    if (!later.includes(tb.norm)) break;
    start = b;
  }
  return start;
}

/**
 * Where a known name shows more than its first name: the first name followed by any of its
 * later words in order (middle words and particles may be skipped, initials allowed), the
 * words glued together ("MARIANADUARTELINS"), later words before the first name ("Duarte
 * Lins, Mariana"), or an honorific before later words ("Sra. Lins", "Sr(a). Duarte Lins").
 */
export function matchNames(
  text: string,
  tokens: readonly Token[],
  known: readonly KnownName[],
  replacement: (name: KnownName) => string,
): Span[] {
  const spans: Span[] = [];
  const add = (start: number, end: number, name: KnownName) =>
    spans.push({ start, end, kind: 'name', priority: 10, replacement: replacement(name) });

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const next = tokens[i + 1];
    const tail = HONORIFICS.has(t.norm) ? HONORIFIC_TAIL.exec(text.slice(t.end, t.end + 8)) : null;
    const titled = tail ? [i + 1, i + 2].find((k) => tokens[k]?.start === t.end + tail[0].length) : undefined;
    for (const name of known) {
      const word = titled === undefined ? -1 : name.later.indexOf(tokens[titled]!.norm);
      if (titled !== undefined && word >= 0) {
        const last = laterRunEnd(text, tokens, titled, name.later, word + 1);
        add(tokens[titled]!.start, tokens[last >= 0 ? last : titled]!.end, name);
      }
      if (next && name.later.includes(t.norm) && next.norm === name.first && SURNAME_FIRST_GAP.test(text.slice(t.end, next.start))) {
        const last = laterRunEnd(text, tokens, i + 1, name.later, 0);
        add(tokens[laterRunStart(text, tokens, i, name.later)]!.start, tokens[last >= 0 ? last : i + 1]!.end, name);
      }
      if (t.norm.length > name.first.length && t.norm.startsWith(name.first)) {
        const rest = t.norm.slice(name.first.length);
        if (splitsInto(rest, name.later, 0, false)) add(t.start, t.end, name);
      }
      if (t.norm !== name.first) continue;
      const last = laterRunEnd(text, tokens, i, name.later, 0);
      if (last >= 0) add(t.start, tokens[last]!.end, name);
    }
  }
  return spans;
}
