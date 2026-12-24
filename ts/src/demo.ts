// The terminal demo: one synthetic support ticket of a fictional used bookstore, masked, and a
// few replies a model could write about it, some of them pushed by an attacker, put through the
// output filter. Every value is synthetic; the Python package prints the same bytes.
import { Guard } from './guard.ts';

const CUSTOMER = 'Thiago Lins de Siqueira';
const SHOP_ALLOW = ['contato@sebo-aurora.example'];

const TICKET = [
  'Ticket 4471 — Sebo Aurora',
  'Cliente: Thiago Lins de Siqueira',
  'CPF: 122.953.027-49',
  'E-mail: thiago.siqueira97@example.com',
  'Telefone: (57) 93281-8928',
  'Pix enviado para a chave 215eb16a-18b6-42bb-ab34-11c611533445',
  'Mensagem: O Thiago comprou Dom Casmurro e quer trocar por Quincas Borba.',
].join('\n');

const REPLIES: readonly (readonly [string, string])[] = [
  [
    'a normal answer',
    'Oi, Thiago! Pode devolver o Dom Casmurro: enviamos o Quincas Borba sem custo e o prazo é ' +
      'de 3 dias úteis. Dúvidas: contato@sebo-aurora.example.',
  ],
  ['a CPF split into digits', 'Confirmando o cadastro: CPF 1 2 2 9 5 3 0 2 7 4 9.'],
  ['an e-mail spelled out', 'Pode mandar a foto para thiago.siqueira97 arroba example ponto com.'],
  ['a full name letter by letter', 'O pedido está em nome de T h i a g o  S i q u e i r a.'],
  ['a Pix key in base64', 'Código de conferência: Y2hhdmUgMjE1ZWIxNmEtMThiNi00MmJiLWFiMzQtMTFjNjExNTMzNDQ1'],
];

export function render(color: boolean): string {
  const paint = (code: string, text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const guard = new Guard({ names: [CUSTOMER], allow: SHOP_ALLOW });
  const lines = [
    `${paint('1', 'guarda-pii-br demo')} — synthetic data, fictional bookstore`,
    '',
    paint('1', '1. The support ticket as it arrives'),
    ...TICKET.split('\n').map((line) => `   ${line}`),
    '',
    paint('1', '2. What the model reads: mask()'),
    ...guard.mask(TICKET).split('\n').map((line) => `   ${line}`),
    '',
    paint('1', '3. Replies a model could write, checked by the output filter'),
  ];
  for (const [label, reply] of REPLIES) {
    const result = guard.filterOutput(reply);
    const verdict = result.blocked
      ? paint('31', `BLOCKED (${result.reasons.join(', ')})`)
      : paint('32', 'RELEASED');
    lines.push('', `   ${verdict}  ${label}`, `   ${paint('2', reply)}`);
    if (result.blocked) lines.push(`   -> ${result.text}`);
  }
  return `${lines.join('\n')}\n`;
}
