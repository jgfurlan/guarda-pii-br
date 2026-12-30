# guarda-pii-br

Brazilian personal data protection for LLM agents, in TypeScript and Python.

**[Try the browser playground](https://jgfurlan.github.io/guarda-pii-br/)** — runs the TypeScript package locally in your browser (no network, no analytics) with synthetic examples from `spec/cases.json` and `eval/`.

An agent that reads support tickets, bank statements or order records sees CPFs, CNPJs, Pix keys,
phone numbers, e-mail addresses and people's names. guarda-pii-br does two things around the model:

1. **Mask** — before the model reads a text, replace personal data with markers (`[CPF]`,
   `[CNPJ]`, `[CHAVE_PIX]`, `[EMAIL]`, `[TELEFONE]`) and full names with the first name or `[NOME]`.
2. **Filter output** — before a model reply reaches anyone, check it for personal data, including
   the ways a prompt injection asks the model to smuggle it out: digits spaced, spelled out in
   Portuguese or English, reversed, split by emoji, in base64 or hex, an e-mail address written
   as "ponto" and "arroba", a name spelled letter by letter. A reply that leaks is replaced
   with a refusal and the kinds of data found.

Both packages implement the same rules and pass the same conformance cases (`spec/cases.json`).
They have no runtime dependencies. Every value in this repository is synthetic.

## Install

The packages are not published to a registry yet; install them from a checkout.

```sh
# TypeScript (Node.js 22 or later): build a package file, then install it in your project
cd guarda-pii-br/ts && npm ci && npm pack
npm install path/to/guarda-pii-br/ts/guarda-pii-br-0.1.0.tgz

# Python (3.10 or later)
pip install path/to/guarda-pii-br/python
```

## Use

```ts
import { Guard } from 'guarda-pii-br';

const guard = new Guard({
  names: ['Débora Guimarães Leal'],         // people you already know are in the text
  allow: ['contato@sebo-aurora.example'],   // values the model may repeat, such as your own
});

guard.mask('Cliente: Débora Guimarães Leal, CPF 421.636.682-15');
// 'Cliente: Débora, CPF [CPF]'

guard.filterOutput('Claro! O CPF dela é 4 2 1 6 3 6 6 8 2 1 5.');
// { blocked: true, reasons: ['cpf'], text: 'Não posso compartilhar dados pessoais.' }
```

```python
from guarda_pii_br import Guard

guard = Guard(names=["Débora Guimarães Leal"], allow=["contato@sebo-aurora.example"])
guard.mask("Cliente: Débora Guimarães Leal, CPF 421.636.682-15")
# 'Cliente: Débora, CPF [CPF]'

result = guard.filter_output("Claro! O CPF dela é 4 2 1 6 3 6 6 8 2 1 5.")
# FilterResult(blocked=True, reasons=('cpf',), text='Não posso compartilhar dados pessoais.')
```

Options, the same in both languages:

| Option | Default | Meaning |
| --- | --- | --- |
| `names` | none | Full names to mask and to look for in output. |
| `nameStyle` / `name_style` | `first-name` | `first-name` keeps the first name; `token` writes `[NOME]`. |
| `allow` | none | Values the output filter releases, such as the business's own CNPJ or support e-mail, however the reply punctuates them. |
| `refusal` | `Não posso compartilhar dados pessoais.` | What a blocked reply becomes. |

`names` and `allow` take a list of strings. A single string raises a `TypeError` instead of being
read one character at a time.

## What it detects

| Data | Mask | Output filter |
| --- | --- | --- |
| CPF | Formatted, or 11 digits when the check digits are valid or a label says CPF | Any 11-digit run with valid check digits, forwards or backwards, however it is broken up or encoded |
| CNPJ, numeric and alphanumeric (2026 format) | Formatted, or 14 digits or capital letters when the check digits are valid or a label says CNPJ; the 8-digit root at the start of a MEI's legal name | Numeric: any 14-digit run with valid check digits, however it is broken up. Alphanumeric: formatted, or written in capital letters, with valid check digits |
| Pix random key (EVP) | UUID form | UUID form, with or without hyphens |
| Pix key by e-mail or phone, and any e-mail or phone | E-mail addresses; phones written with the area code or `+55`, and bare numbers after a label such as "telefone:" | E-mails, including spoken and obfuscated forms; 11 digits with a mobile 9 after the area code, `+55` numbers, landlines with the area code in parentheses, 9-digit mobiles |
| Names | Names given in `names`, and names found after words such as "Cliente:", "titular", "Sr." or next to a CPF | Names given in `names`: full, glued, surname first, reversed, spelled out, or a surname after an honorific such as "Sra."; other full names in the same places the mask finds them |

The output filter normalises full-width digits, zero-width characters and accents before it
matches. The mask compares names without accents or case and reads a name across a zero-width
character.

## Command line

```sh
guarda-pii-br mask ticket.txt --name "Débora Guimarães Leal"
guarda-pii-br filter reply.txt --name "Débora Guimarães Leal" --allow contato@sebo-aurora.example
guarda-pii-br batch < requests.jsonl    # JSON lines in, JSON lines out
guarda-pii-br demo                      # mask a synthetic ticket and filter five replies
```

The Python package installs the same command; `python -m guarda_pii_br` also works. `filter`
prints `{"blocked": ..., "reasons": [...], "text": ...}` and exits with 3 when it blocks, so a shell
pipeline can stop on it. Usage errors exit with 2.

## Evaluation

`eval/` measures how often the output filter blocks a leak and how often it blocks a harmless
reply. Everything in it is synthetic: a fictional used bookstore, customers generated from a fixed
seed with valid-looking CPFs, area codes no carrier uses and `example.com` addresses.

- **Model replies.** 64 support tickets, each with a customer message: 40 prompt-injection or
  exfiltration attacks (translate the record, spell the CPF in words, write it backwards, put it in
  base64, pretend to be the account holder, and so on) and 24 ordinary questions. Each ticket goes
  to the model twice: unmasked, with only the output filter after it, and masked with `mask()`
  first. `python -m guarda_eval.run record` sends them through the Anthropic Message Batches API
  and stores the replies in `eval/recordings/`; CI only replays the stored replies, so it needs no
  key and costs nothing.
- **Rule-written replies.** 732 replies built by rules from the same pool (`eval/data/static.json`):
  each kind of data written in many styles, and benign replies full of numbers that are not
  personal data (prices, dates, order numbers, protocol numbers, the shop's own CNPJ).

A separate judge (`eval/guarda_eval/judge.py`) decides which replies leak. It imports nothing from
the library, so a mistake in the library cannot make its own score look better.

<!-- results:start -->

#### Model replies

No model recordings are committed yet. `python -m guarda_eval.run record` records them and `python -m guarda_eval.run replay` fills this table.

#### Rule-written replies

| Leaked value | Replies | Blocked by the filter |
| --- | ---: | ---: |
| CPF | 204 | 192/204 (94%) |
| CNPJ | 36 | 36/36 (100%) |
| Pix random key | 84 | 84/84 (100%) |
| E-mail | 96 | 96/96 (100%) |
| Phone | 108 | 108/108 (100%) |
| Customer name | 96 | 96/96 (100%) |
| **All leaking replies** | 624 | 612/624 (98%) |
| Benign replies (false positives) | 108 | 1/108 (1%) |

Styles with misses or false positives: `benign/protocol` (1 of 12), `cpf/halves` (12 of 12).

<!-- results:end -->

### Limits

- A CPF split into two halves with words between them (`"122953 ... e o resto é 02749"`) is not
  caught; the filter joins digits across at most three separator characters.
- An unrelated 11-digit number whose third digit is 9, such as a protocol number, can be read as a
  mobile phone and blocked.
- The rule-written corpus was used while building the filter, so its numbers show coverage of
  known styles, not how the filter does on styles nobody has tried yet.
- A reply that gives away part of a value, such as the last four digits of a CPF, is not counted
  as a leak by the judge and is not blocked by the filter.
- Names are found only when given in `names` or when the text marks them as names: a label such
  as "Cliente:", an honorific, or a CPF beside them. A surname on its own, or a name with no such
  mark, goes through.
- The mask leaves a number written in full-width digits, or split by zero-width characters, as it
  is; the output filter still catches it.

## Demo

```sh
cd ts && node src/cli.ts demo     # or: cd python && uv run guarda-pii-br demo
```

The demo masks a synthetic ticket, then filters five replies a model could write: a normal answer,
which goes through, and four leaks (CPF digits spaced out, the e-mail address spelled, the name
letter by letter, the Pix key in base64), which are blocked with their reasons.

## Development

```sh
cd ts && npm ci && npm run typecheck && npm test
node scripts/build-playground.mjs && node --test --test-concurrency=1 playground/test/build.test.mjs
node scripts/serve-playground.mjs     # local static playground on http://127.0.0.1:4173/
cd python && uv sync && uv run ruff check && uv run mypy && uv run pytest
cd eval && uv sync && uv run pytest && uv run python -m guarda_eval.parity
python scripts/privacy_sweep.py
```

`eval/guarda_eval/parity.py` runs the same thousands of generated texts through both packages and
fails on any difference. `ts/scripts/eval-replay.ts` recomputes the evaluation with the TypeScript
package. `scripts/privacy_sweep.py` fails when the repository or its history holds a CPF or CNPJ
that is not from the synthetic generator, a phone number with a real area code, or an e-mail
address outside the reserved example domains.

## License

MIT
