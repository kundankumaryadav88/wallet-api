import { assertValidAmount, formatMinor } from '../src/domain/money';
import { ValidationError } from '../src/domain/errors';

describe('money', () => {
  it('accepts positive integers', () => {
    expect(() => assertValidAmount(1)).not.toThrow();
    expect(() => assertValidAmount(1050)).not.toThrow();
  });

  it('rejects zero, negatives, and non-integers', () => {
    expect(() => assertValidAmount(0)).toThrow(ValidationError);
    expect(() => assertValidAmount(-5)).toThrow(ValidationError);
    expect(() => assertValidAmount(1.5)).toThrow(ValidationError);
  });

  it('formats minor units as major units', () => {
    expect(formatMinor(1050, 'USD')).toBe('10.50 USD');
    expect(formatMinor(5, 'USD')).toBe('0.05 USD');
  });
});
