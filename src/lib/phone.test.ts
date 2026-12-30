import { describe, expect, it } from 'vitest';
import { normalizeIndianPhone, toWhatsAppDigits } from '../../shared/phone';

describe('shared/phone normalization', () => {
  it('normalizes 10-digit, 0-prefixed 11-digit, 91-prefixed 12-digit, and formatted +91 numbers', () => {
    expect(normalizeIndianPhone('9876543210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('  98765 43210  ')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('98765-43210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('(987) 654.3210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('09876543210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('09876-543210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('919876543210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('91 98765 43210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('+919876543210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('+91 9876543210')).toBe('+91 9876543210');
    expect(normalizeIndianPhone('+91-98765-43210')).toBe('+91 9876543210');
  });

  it('preserves explicit international numbers, empty strings, and unrecognized short strings', () => {
    expect(normalizeIndianPhone('')).toBe('');
    expect(normalizeIndianPhone('   ')).toBe('');
    expect(normalizeIndianPhone('+44 7700 900077')).toBe('+44 7700 900077');
    expect(normalizeIndianPhone('+1 (415) 555-0199')).toBe('+1 (415) 555-0199');
    expect(normalizeIndianPhone('+91 12345')).toBe('+91 12345');
    expect(normalizeIndianPhone('999')).toBe('999');
    expect(normalizeIndianPhone('111-EDIT')).toBe('111-EDIT');
  });

  it('produces digits-only strings without plus signs for wa.me URLs', () => {
    expect(toWhatsAppDigits('9876543210')).toBe('919876543210');
    expect(toWhatsAppDigits('09876543210')).toBe('919876543210');
    expect(toWhatsAppDigits('919876543210')).toBe('919876543210');
    expect(toWhatsAppDigits('+91 98200-11223')).toBe('919820011223');
    expect(toWhatsAppDigits('+44 7700 900077')).toBe('447700900077');
    expect(toWhatsAppDigits('')).toBe('');
  });
});
