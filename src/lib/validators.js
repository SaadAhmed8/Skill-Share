// src/lib/validators.js

// NED student email regex (single source of truth)
// Lowercase and trim email before testing
export const NED_EMAIL_REGEX = /^[a-z]+[0-9]{7}@cloud\.neduet\.edu\.pk$/i;

export const NED_EMAIL_ERROR =
  'Use your NED email: your name followed by 7 digits, then @cloud.neduet.edu.pk (example: hasan4801212@cloud.neduet.edu.pk)';

export const MIN_GPA = 3.0;

export const SENSITIVE_KEYWORDS = [
  'whatsapp',
  'phone',
  'call me',
  'contact number',
  'cell',
  'paid',
  'assignment for money',
  'pay me',
  'easypaisa',
  'jazzcash',
];

// Matches phone numbers like 0300-1234567, +92 300 1234567, 03001234567, etc.
export const PHONE_NUMBER_REGEX = /(?:\+?\d[\d\s\-()]{8,}\d)/;

/**
 * Returns true if a message contains off-platform/payment keywords or a phone number.
 */
export function hasSensitiveContent(text) {
  if (!text || typeof text !== 'string') return false;
  // Cap length before regex matching to eliminate any ReDoS risk
  const bounded = text.length > 4000 ? text.slice(0, 4000) : text;
  const lower = bounded.toLowerCase();
  const hasKeyword = SENSITIVE_KEYWORDS.some((kw) => lower.includes(kw));
  const hasPhone = PHONE_NUMBER_REGEX.test(bounded);
  return hasKeyword || hasPhone;
}

/**
 * Validates that an email matches the NED student email format:
 * name + 7 digits + @cloud.neduet.edu.pk
 */
export function validateUniversityEmail(email) {
  if (!email || typeof email !== 'string' || email.length > 254) return false;
  const normalized = email.trim().toLowerCase();
  return NED_EMAIL_REGEX.test(normalized);
}

/**
 * Basic email syntax check (used on Log in to allow admin accounts created in Supabase)
 */
export function isValidEmailSyntax(email) {
  if (!email || typeof email !== 'string' || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim().toLowerCase());
}

/**
 * Validates external URLs strictly allowing only http: and https: protocols.
 * Rejects javascript:, data:, vbscript:, and malformed URLs.
 * Returns the safe href string or null if unsafe.
 */
export function getSafeExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) return null;
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Escapes PostgREST filter metacharacters (comma, parens, wildcard *, %, backslash)
 * so user search queries cannot inject extra filter clauses into .or() / .ilike().
 */
export function escapePostgrestFilter(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .trim()
    .slice(0, 100)
    .replace(/[\\,()*%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Escapes HTML special characters for safe interpolation into HTML templates/emails.
 */
export function escapeHtml(input) {
  if (input == null) return '';
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Calculate password strength (score: 0 to 3)
 * 0/1: Weak, 2: Medium, 3: Strong
 */
export function getPasswordStrength(password) {
  if (!password) return { score: 0, label: 'None', width: '0%', color: 'bg-black/10' };
  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 8 && (/[A-Z]/.test(password) || /[0-9]/.test(password))) score += 1;
  if (password.length >= 10 && /[!@#$%^&*(),.?":{}|<>]/.test(password)) score += 1;

  if (score === 1) return { score: 1, label: 'Weak', width: '33%', color: 'bg-[#B9503A]' };
  if (score === 2) return { score: 2, label: 'Medium', width: '66%', color: 'bg-[#E0A030]' };
  return { score: 3, label: 'Strong', width: '100%', color: 'bg-[#5E9680]' };
}

/**
 * The 7 digits in @cloud.neduet.edu.pk emails are not a reliable source of
 * department or batch, so this returns null and never pre-selects anything.
 */
export function guessAcademicFromEmail() {
  return null;
}
