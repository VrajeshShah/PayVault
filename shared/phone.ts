const PHONE_SEPARATOR_RE = /[\s().-]/g;
const PLUS_INDIAN_RE = /^\+91(\d{10})$/;
const DIGITS_ONLY_RE = /^\d+$/;

export function normalizeIndianPhone(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return '';
  }
  const compact = trimmed.replace(PHONE_SEPARATOR_RE, '');
  if (trimmed.startsWith('+')) {
    const match = PLUS_INDIAN_RE.exec(compact);
    return match ? `+91 ${match[1]}` : trimmed;
  }
  if (!DIGITS_ONLY_RE.test(compact)) {
    return trimmed;
  }
  if (compact.length === 10) {
    return `+91 ${compact}`;
  }
  if (compact.length === 11 && compact.startsWith('0')) {
    return `+91 ${compact.slice(1)}`;
  }
  if (compact.length === 12 && compact.startsWith('91')) {
    return `+91 ${compact.slice(2)}`;
  }
  return trimmed;
}

export function toWhatsAppDigits(input: string): string {
  return normalizeIndianPhone(input).replace(/[^\d]/g, '');
}
