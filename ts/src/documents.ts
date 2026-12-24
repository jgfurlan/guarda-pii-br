// Check digits for CPF and CNPJ, including the alphanumeric CNPJ the Receita Federal
// issues from July 2026: each of the first 12 characters is worth its ASCII code minus 48
// ("0".."9" -> 0..9, "A" -> 17 ... "Z" -> 42); the two check digits stay numeric.

const CPF_LENGTH = 11;
const CNPJ_LENGTH = 14;
const CNPJ_WEIGHTS_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const CNPJ_WEIGHTS_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function mod11Digit(sum: number): number {
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

function allSame(value: string): boolean {
  return value.split('').every((c) => c === value[0]);
}

/** Digits of `value` (anything else dropped) form a CPF with valid check digits. */
export function isValidCpf(value: string): boolean {
  const digits = value.replace(/[^0-9]/g, '');
  if (digits.length !== CPF_LENGTH || allSame(digits)) return false;
  const nums = digits.split('').map(Number);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += nums[i]! * (10 - i);
  if (mod11Digit(sum) !== nums[9]) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += nums[i]! * (11 - i);
  return mod11Digit(sum) === nums[10];
}

/** Letters and digits of `value` (uppercased) form a CNPJ, numeric or alphanumeric, with valid check digits. */
export function isValidCnpj(value: string): boolean {
  const chars = value.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (chars.length !== CNPJ_LENGTH || !/^[0-9A-Z]{12}[0-9]{2}$/.test(chars) || allSame(chars)) return false;
  const values = chars.split('').map((c) => c.charCodeAt(0) - 48);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += values[i]! * CNPJ_WEIGHTS_1[i]!;
  if (mod11Digit(sum) !== values[12]) return false;
  sum = 0;
  for (let i = 0; i < 13; i++) sum += values[i]! * CNPJ_WEIGHTS_2[i]!;
  return mod11Digit(sum) === values[13];
}
