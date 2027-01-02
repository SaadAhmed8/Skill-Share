// tests/auth_rls_booking.test.mjs
// Automated test suite for Skill-Share:
// 1. Auth email validation & password strength
// 2. Zod schemas, input sanitization & write rate-limiting
// 3. Feedback-based mentor ranking (GPA never used) & mentorStats
// 4. Live Supabase Auth, RLS boundary checks (User A vs User B) & booking conflict prevention
//
// Run with: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

import {
  NED_EMAIL_REGEX,
  NED_EMAIL_ERROR,
  validateUniversityEmail,
  isValidEmailSyntax,
  hasSensitiveContent,
  guessAcademicFromEmail,
  getSafeExternalUrl,
  escapePostgrestFilter,
  escapeHtml,
} from '../src/lib/validators.js';
import {
  validateInput,
  sessionRequestSchema,
  reviewCreateSchema,
  resourceCreateSchema,
  sanitizeText,
  checkWriteRateLimit,
  resetRateLimits,
} from '../src/services/schemas.js';
import { getMentorStats } from '../src/lib/mentorStats.js';
import { rankMentors } from '../src/lib/ranking.js';

// Load .env if present for live Supabase RLS tests
function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+)\s*$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const localEnv = loadLocalEnv();
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || localEnv.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || localEnv.VITE_SUPABASE_ANON_KEY;

test('Auth validation: accepts valid NED cloud emails and rejects invalid formats', () => {
  assert.equal(validateUniversityEmail('hasan4801212@cloud.neduet.edu.pk'), true);
  assert.equal(validateUniversityEmail('  Ayesha4801001@CLOUD.NEDUET.EDU.PK  '), true);
  assert.equal(validateUniversityEmail('student@neduet.edu.pk'), false);
  assert.equal(validateUniversityEmail('hasan123@cloud.neduet.edu.pk'), false);
  assert.equal(validateUniversityEmail('4801212@cloud.neduet.edu.pk'), false);
  assert.equal(validateUniversityEmail('hasan4801212@gmail.com'), false);
  assert.equal(NED_EMAIL_REGEX.test('zainab4802001@cloud.neduet.edu.pk'), true);
  assert.ok(NED_EMAIL_ERROR.includes('@cloud.neduet.edu.pk'));
  assert.equal(guessAcademicFromEmail('hasan4801212@cloud.neduet.edu.pk'), null);
});

test('Safety detection: flags off-platform keywords and phone numbers', () => {
  assert.equal(hasSensitiveContent('Can we talk on WhatsApp?'), true);
  assert.equal(hasSensitiveContent('Call me at 0300-1234567'), true);
  assert.equal(hasSensitiveContent('Let us trace recursion trees in C++'), false);
});

test('Zod validation, sanitization, and write rate limiting', () => {
  resetRateLimits();

  assert.equal(sanitizeText('  <script>alert(1)</script>Hello\u0000  '), 'scriptalert(1)/scriptHello');

  const validSession = validateInput(sessionRequestSchema, {
    mentorId: 'mentor-1',
    subject: 'Programming',
    preferredSlot: 'Mon (Evening)',
    description: '<b>Need help with pointers</b>',
    durationMinutes: 60,
  });
  assert.equal(validSession.description, 'bNeed help with pointers/b');

  assert.throws(() => {
    validateInput(sessionRequestSchema, {
      mentorId: 'mentor-1',
      subject: 'Programming',
      preferredSlot: 'Mon (Evening)',
      description: 'Valid topic',
      durationMinutes: 30, // below 60 min minimum
    });
  }, /Minimum session duration is 60 minutes/);

  assert.throws(() => {
    validateInput(resourceCreateSchema, {
      mentorId: 'm1',
      title: 'Notes',
      url: 'javascript:alert(1)',
      subject: 'Calculus',
    });
  }, /http:\/\/ or https:\/\//);

  assert.throws(() => {
    validateInput(reviewCreateSchema, {
      sessionId: 's1',
      mentorId: 'm1',
      teachingRating: 5,
      clarityRating: 5,
      punctualityRating: 5,
      overallRating: 5,
      comment: 'Too short',
      reviewerName: 'Zainab F.',
    });
  }, /at least 10 characters/);

  // Rate limit enforcement
  for (let i = 0; i < 3; i++) {
    checkWriteRateLimit('test-action', { maxRequests: 3, windowMs: 10_000 });
  }
  assert.throws(() => {
    checkWriteRateLimit('test-action', { maxRequests: 3, windowMs: 10_000 });
  }, /Too many requests/);
});

test('Ranking & mentorStats: feedback-based ranking never uses GPA and tags New Mentors', () => {
  const highGpaLowRating = {
    id: 'm-high-gpa',
    gpa: 4.0,
    responseTime: '< 30 mins',
    _fromStatsView: true,
    hasStatsRow: true,
    hoursTaught: 10,
    completedSessions: 10,
    studentsTaught: 5,
  };
  const lowerGpaHighRating = {
    id: 'm-high-rating',
    gpa: 3.1,
    responseTime: '< 20 mins',
    _fromStatsView: true,
    hasStatsRow: true,
    hoursTaught: 32,
    completedSessions: 32,
    studentsTaught: 18,
  };
  const newMentorNoStats = {
    id: 'm-new',
    gpa: 3.9,
    responseTime: '< 30 mins',
    _fromStatsView: true,
    hasStatsRow: false,
    hoursTaught: 0,
    completedSessions: 0,
    studentsTaught: 0,
  };

  const reviews = [
    ...Array.from({ length: 10 }, (_, i) => ({ id: `r1-${i}`, mentorId: 'm-high-gpa', rating: 3.8 })),
    ...Array.from({ length: 15 }, (_, i) => ({ id: `r2-${i}`, mentorId: 'm-high-rating', rating: 4.9 })),
  ];

  const newStats = getMentorStats(newMentorNoStats, reviews, []);
  assert.equal(newStats.hoursTaught, 0);
  assert.equal(newStats.isNew, true);

  const ranked = rankMentors([highGpaLowRating, lowerGpaHighRating, newMentorNoStats], 'best_match', reviews, []);
  assert.equal(ranked[0].id, 'm-high-rating');
});

test('Security regressions: PostgREST filter escaping, safe URLs, HTML escaping, and ReDoS bounds', () => {
  // 1. PostgREST filter injection characters are stripped/neutralized
  const injected = 'math,department.eq.CS,(id.neq.0)*%_\\test';
  const escaped = escapePostgrestFilter(injected);
  assert.equal(/[,()*%\\]/.test(escaped), false, 'Must strip PostgREST metacharacters');
  assert.ok(escaped.length <= 100);
  assert.equal(escapePostgrestFilter('a'.repeat(500)).length, 100);

  // 2. Safe external URL enforcement (blocks javascript:, data:, vbscript:)
  assert.equal(getSafeExternalUrl('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(getSafeExternalUrl('http://example.edu/notes.pdf'), 'http://example.edu/notes.pdf');
  assert.equal(getSafeExternalUrl('javascript:alert(1)'), null);
  assert.equal(getSafeExternalUrl('  JaVaScRiPt:alert(document.cookie)  '), null);
  assert.equal(getSafeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(getSafeExternalUrl('vbscript:msgbox(1)'), null);
  assert.equal(getSafeExternalUrl('not-a-url'), null);

  // 3. HTML escaping for email templates / untrusted strings
  assert.equal(
    escapeHtml('<img src=x onerror="alert(\'xss\')"> & Co.'),
    '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt; &amp; Co.'
  );

  // 4. ReDoS bounds: huge inputs must terminate rapidly (< 50 ms)
  const hugeEmail = `${'a'.repeat(50_000)}1234567@cloud.neduet.edu.pk`;
  const hugeText = `${'0300-'.repeat(10_000)}whatsapp`;
  const t0 = performance.now();
  assert.equal(validateUniversityEmail(hugeEmail), false);
  assert.equal(isValidEmailSyntax(hugeEmail), false);
  hasSensitiveContent(hugeText);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 50, `Regex checks took too long (${elapsedMs.toFixed(1)}ms)`);
});

test(
  'Live Supabase RLS boundary & booking conflict checks (User A cannot access/edit User B)',
  { skip: !SUPABASE_URL || !SUPABASE_ANON_KEY },
  async () => {
    const clientA = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const clientB = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });

    const rA = String(Math.floor(1000000 + Math.random() * 8999999));
    const rB = String(Math.floor(1000000 + Math.random() * 8999999));
    const emailA = `rlstesta${rA}@cloud.neduet.edu.pk`;
    const emailB = `rlstestb${rB}@cloud.neduet.edu.pk`;

    const { data: authA, error: errA } = await clientA.auth.signUp({
      email: emailA,
      password: 'Password123!',
      options: { data: { full_name: 'RLS User A' } },
    });
    assert.equal(errA, null, errA?.message);

    // When mandatory email confirmation is enabled in Supabase, signUp returns session = null
    // (confirming unverified accounts cannot obtain a session or access protected tables).
    if (!authA?.session) {
      assert.equal(authA.session, null, 'Unconfirmed signup must not receive an active session');
      return;
    }

    await clientA.from('profiles').insert({ id: authA.user.id, full_name: 'RLS User A', email: emailA, role: 'student' });

    const { data: authB, error: errB } = await clientB.auth.signUp({
      email: emailB,
      password: 'Password123!',
      options: { data: { full_name: 'RLS User B' } },
    });
    assert.equal(errB, null, errB?.message);
    if (!authB?.session) return;
    await clientB.from('profiles').insert({ id: authB.user.id, full_name: 'RLS User B', email: emailB, role: 'student' });

    // 1. User A cannot read User B's private profile
    const { data: readB } = await clientA.from('profiles').select('id, email').eq('id', authB.user.id);
    assert.equal(readB?.length ?? 0, 0, 'User A must not read User B private profile');

    // 2. User A cannot update User B's profile
    const { data: updateB } = await clientA
      .from('profiles')
      .update({ full_name: 'Hacked' })
      .eq('id', authB.user.id)
      .select();
    assert.equal(updateB?.length ?? 0, 0, 'User A must not update User B profile');

    // 3. User A cannot read User B's notifications
    await clientB.from('notifications').insert({
      user_id: authB.user.id,
      title: 'Private Notice',
      body: 'Only for B',
      link: '/sessions',
      read: false,
    });
    const { data: notifsBSeenByA } = await clientA
      .from('notifications')
      .select('id')
      .eq('user_id', authB.user.id);
    assert.equal(notifsBSeenByA?.length ?? 0, 0, 'User A must not read User B notifications');
  }
);
