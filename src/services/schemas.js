// src/services/schemas.js
// Zod schemas for client- and schema-level input validation before hitting Supabase.
import { z } from 'zod';
import { ServiceError } from './errors.js';
import { getSafeExternalUrl } from '../lib/validators.js';

export const profileUpdateSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  department: z.string().trim().min(2).max(100).nullable().optional(),
  year: z.coerce.number().int().min(1).max(5).nullable().optional(),
});

export const mentorApplicationSchema = z.object({
  year: z.coerce.number().int().min(1, 'Select a valid year.').max(5),
  department: z.string().trim().min(2, 'Department is required.').max(100),
  gpa: z.coerce
    .number()
    .min(3.0, 'Minimum 3.0 CGPA is required to apply as a mentor.')
    .max(4.0, 'CGPA cannot exceed 4.0.'),
  subjects: z
    .array(z.string().trim().min(1))
    .min(1, 'Select at least 1 subject.')
    .max(5, 'You can choose up to 5 subjects.'),
  bio: z
    .string()
    .trim()
    .min(20, 'Bio must be at least 20 characters.')
    .max(500, 'Bio must be 500 characters or less.'),
  availability: z
    .array(z.string().trim().min(1))
    .min(1, 'Select at least 1 weekly availability slot.'),
});

export const resourceCreateSchema = z.object({
  mentorId: z.string().min(1, 'Mentor ID is required.'),
  title: z.string().trim().min(2, 'Title must be at least 2 characters.').max(200),
  url: z
    .string()
    .trim()
    .max(2048, 'Resource URL is too long.')
    .refine(
      (val) => Boolean(getSafeExternalUrl(val)),
      'Resource URL must be a valid http:// or https:// link.'
    ),
  subject: z.string().trim().min(2, 'Subject is required.').max(100),
});

export const sessionRequestSchema = z.object({
  mentorId: z.string().min(1, 'Mentor ID is required.'),
  subject: z.string().trim().min(2, 'Subject is required.').max(100),
  preferredSlot: z.string().trim().min(2, 'Preferred slot is required.').max(120),
  description: z
    .string()
    .trim()
    .min(1, 'Please describe what topic you need help with.')
    .max(500, 'Description must be 500 characters or less.'),
  durationMinutes: z.coerce
    .number()
    .int()
    .min(60, 'Minimum session duration is 60 minutes.')
    .max(240, 'Maximum session duration is 240 minutes.')
    .default(60),
  isGroupSession: z.boolean().optional().default(false),
});

export const sessionAcceptSchema = z.object({
  requestId: z.string().min(1, 'Session request ID is required.'),
  confirmedTime: z.string().min(1, 'Confirmed date and time is required.'),
  durationMinutes: z.coerce.number().int().min(60).max(240).default(60),
  meetingLink: z
    .string()
    .trim()
    .max(2048, 'Meeting link is too long.')
    .refine(
      (val) => Boolean(getSafeExternalUrl(val)),
      'Meeting link must be a valid http:// or https:// URL.'
    )
    .optional(),
  note: z.string().trim().max(500).optional().default(''),
});

export const sessionRescheduleSchema = z.object({
  requestId: z.string().min(1),
  newTime: z.string().min(1, 'New date and time is required.'),
  reason: z.string().trim().min(5, 'Please provide a brief reason.').max(500),
});

export const sessionCancelSchema = z.object({
  requestId: z.string().min(1),
  reason: z.string().trim().min(5, 'Please provide a brief reason.').max(500),
});

export const messageCreateSchema = z.object({
  requestId: z.string().min(1, 'Session thread ID is required.'),
  body: z.string().trim().min(1, 'Message cannot be empty.').max(2000, 'Message is too long.'),
  flagged: z.boolean().optional().default(false),
  isSystem: z.boolean().optional().default(false),
});

export const reviewCreateSchema = z.object({
  sessionId: z.string().min(1, 'Session ID is required.'),
  mentorId: z.string().min(1, 'Mentor ID is required.'),
  teachingRating: z.coerce.number().int().min(1).max(5),
  clarityRating: z.coerce.number().int().min(1).max(5),
  punctualityRating: z.coerce.number().int().min(1).max(5),
  overallRating: z.coerce.number().int().min(1).max(5),
  comment: z
    .string()
    .trim()
    .min(10, 'Written review must be at least 10 characters.')
    .max(500, 'Written review must be 500 characters or less.'),
  reviewerName: z.string().trim().min(1).max(80),
  platformRating: z.coerce.number().int().min(1).max(5).default(5),
  platformSuggestion: z.string().trim().max(500).optional().default(''),
});

export const reportCreateSchema = z.object({
  reportedUserId: z.string().min(1, 'Reported user ID is required.'),
  requestId: z.string().nullable().optional().default(null),
  reason: z.string().trim().min(3, 'Please select a reason.').max(150),
  details: z.string().trim().min(3, 'Please provide brief details.').max(1000),
});

export const platformFeedbackSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(1, 'Feedback comment is required.').max(500),
});

/**
 * Strips ASCII control characters and angle brackets to harden user-supplied text.
 */
export function sanitizeText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim();
}

function deepSanitize(input) {
  if (typeof input === 'string') return sanitizeText(input);
  if (Array.isArray(input)) return input.map(deepSanitize);
  if (input && typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = deepSanitize(v);
    }
    return out;
  }
  return input;
}

const rateBuckets = new Map();

/**
 * Lightweight client-side sliding-window rate limiter for write actions.
 */
export function checkWriteRateLimit(actionKey, { maxRequests = 12, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const timestamps = (rateBuckets.get(actionKey) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    throw new ServiceError('Too many requests in a short time. Please wait a moment and try again.', {
      code: 'RATE_LIMITED',
      status: 429,
    });
  }
  timestamps.push(now);
  rateBuckets.set(actionKey, timestamps);
}

export function resetRateLimits() {
  rateBuckets.clear();
}

/**
 * Sanitizes and validates input against a Zod schema, throwing a standardized ServiceError on failure.
 * @template T
 * @param {import('zod').ZodSchema<T>} schema
 * @param {unknown} data
 * @param {string} [rateLimitKey]
 * @returns {T}
 */
export function validateInput(schema, data, rateLimitKey = '') {
  if (rateLimitKey) {
    checkWriteRateLimit(rateLimitKey);
  }
  const sanitized = deepSanitize(data);
  const result = schema.safeParse(sanitized);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new ServiceError(firstIssue?.message || 'Invalid input.', {
      code: 'VALIDATION_ERROR',
      status: 422,
      cause: result.error,
    });
  }
  return result.data;
}
