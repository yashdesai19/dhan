// Numeric keypad rules for amount entry (spec §14).
import { MINUS, formatAmountInput } from './format';

/** Keypad rules (spec §14): max 9 digits, 2 decimals; ⌫ on one digit returns 0. */
export function pressKey(amount: string, key: string): string {
  if (key === 'del') return amount.length > 1 ? amount.slice(0, -1) : '0';
  if (key === '.') return amount.includes('.') ? amount : `${amount}.`;
  const [, dec] = amount.split('.');
  if (dec !== undefined && dec.length >= 2) return amount;
  if (amount.replace('.', '').length >= 9) return amount;
  return amount === '0' ? key : amount + key;
}

/**
 * An amount typed or pasted into a text field, in the form the keypad makes: digits, one point and
 * up to two decimals. Some phone keyboards only have a comma for decimals. The commas that group
 * digits are never last, so a last one is that.
 */
export function cleanAmount(text: string): string {
  const typed = text.includes('.') ? text : text.replace(/,$/, '.');
  const [int = '', ...rest] = typed.replace(/[^\d.]/g, '').split('.');
  const whole = int.replace(/^0+(?=\d)/, '').slice(0, 9);
  return rest.length ? `${whole || '0'}.${rest.join('').slice(0, 2)}` : whole;
}

/**
 * What a rupee text field shows while an amount is typed: "₹1,250.50", or nothing when it is empty.
 * `signed` keeps a minus in front, for a balance below zero.
 */
export function rupeeText(typed: string | number, signed = false): string {
  const text = typeof typed === 'number' ? String(Math.round(typed * 100) / 100) : typed;
  const amount = cleanAmount(text);
  const minus = signed && /^[^\d]*[-−]/.test(text) ? MINUS : '';
  return amount ? `${minus}₹${formatAmountInput(amount)}` : minus;
}

/** The number in a field filled by rupeeText. */
export function rupeeValue(text: string): number {
  const value = Number(cleanAmount(text));
  return text.startsWith(MINUS) ? -value : value;
}

export function amountValue(amount: string): number {
  const n = Number(amount);
  return Number.isFinite(n) ? n : 0;
}
