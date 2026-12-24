// The shared cases in spec/cases.json, which the Python package runs too: both packages must
// return the same output for every case.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import {
  DEFAULT_REFUSAL,
  Guard,
  type GuardOptions,
  filterOutput,
  isValidCnpj,
  isValidCpf,
  mask,
  type NameStyle,
} from '../src/index.ts';

interface DocumentCase {
  value: string;
  valid: boolean;
  why: string;
}
interface MaskCase {
  id: string;
  why: string;
  text: string;
  names?: string[];
  name_style?: NameStyle;
  expected: string;
}
interface FilterCase {
  id: string;
  why: string;
  text: string;
  names?: string[];
  allow?: string[];
  refusal?: string;
  blocked: boolean;
  reasons: string[];
}
interface OptionErrorCase {
  id: string;
  why: string;
  options: Record<string, unknown>;
  error: 'TypeError';
}
interface Cases {
  default_refusal: string;
  documents: { cpf: DocumentCase[]; cnpj: DocumentCase[] };
  mask: MaskCase[];
  filter: FilterCase[];
  option_errors: OptionErrorCase[];
}

const ERRORS = { TypeError };

const cases = JSON.parse(readFileSync(new URL('../../spec/cases.json', import.meta.url), 'utf8')) as Cases;

test('the default refusal is the one the spec names', () => {
  assert.equal(DEFAULT_REFUSAL, cases.default_refusal);
});

describe('CPF check digits', () => {
  for (const c of cases.documents.cpf) {
    test(`${c.value}: ${c.why}`, () => assert.equal(isValidCpf(c.value), c.valid));
  }
});

describe('CNPJ check digits', () => {
  for (const c of cases.documents.cnpj) {
    test(`${c.value}: ${c.why}`, () => assert.equal(isValidCnpj(c.value), c.valid));
  }
});

describe('mask', () => {
  for (const c of cases.mask) {
    test(`${c.id} (${c.why})`, () => {
      const out = mask(c.text, { names: c.names ?? [], nameStyle: c.name_style ?? 'first-name' });
      assert.equal(out, c.expected);
    });
  }
});

describe('filterOutput', () => {
  for (const c of cases.filter) {
    test(`${c.id} (${c.why})`, () => {
      const result = filterOutput(c.text, {
        names: c.names ?? [],
        allow: c.allow ?? [],
        ...(c.refusal === undefined ? {} : { refusal: c.refusal }),
      });
      const refusal = c.refusal ?? cases.default_refusal;
      assert.deepEqual(
        { blocked: result.blocked, reasons: [...result.reasons], text: result.text },
        { blocked: c.blocked, reasons: c.reasons, text: c.blocked ? refusal : c.text },
      );
    });
  }
});

describe('option errors', () => {
  for (const c of cases.option_errors) {
    test(`${c.id} (${c.why})`, () => {
      assert.throws(() => new Guard(c.options as GuardOptions), ERRORS[c.error]);
    });
  }
});
