import { ValidationError } from './errors';

/**
 * Money is represented as an integer number of **minor units** (e.g. cents) — never a
 * floating-point number. Floats can't represent values like 0.10 exactly, so using them
 * for money leads to rounding errors that silently lose or create fractions of a cent.
 */
export function assertValidAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new ValidationError('amount must be a positive integer in minor units (e.g. cents)');
  }
}

/** Format minor units as a human-readable major-unit string, e.g. 1050 -> "10.50 USD". */
export function formatMinor(amount: number, currency: string): string {
  const major = (amount / 100).toFixed(2);
  return `${major} ${currency}`;
}
