// supabase/functions/send-status-notification/index.ts
// Edge Function for secure server-side status notifications (in-app + optional email via RESEND_API_KEY).
// Uses server-only secrets (SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY) that are NEVER exposed to the browser.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  UUID_REGEX,
  escapeHtml,
  handleCorsPreflight,
  jsonResponse,
  readJsonWithLimit,
} from '../_shared/cors.ts';

const MAX_PAYLOAD_BYTES = 16_384;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const callerRateWindow = new Map<string, number[]>();

interface NotificationPayload {
  recipientId: string;
  requestId?: string;
  title: string;
  body: string;
  type?: string;
  link?: string;
  sendEmail?: boolean;
}

function checkRateLimit(callerId: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (callerRateWindow.get(callerId) || []).filter((ts) => ts >= cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    callerRateWindow.set(callerId, recent);
    return false;
  }
  recent.push(now);
  callerRateWindow.set(callerId, recent);
  return true;
}

function sanitizeInternalLink(rawLink: unknown): string {
  const trimmed = String(rawLink || '/sessions').trim().slice(0, 200);
  // Only allow safe internal SPA paths starting with a single slash
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/sessions';
  }
  return trimmed;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse({ error: 'Server environment is misconfigured.' }, 500, req);
    }

    // 1. Verify caller JWT using the user-scoped client
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header.' }, 401, req);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user: caller },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !caller) {
      return jsonResponse({ error: 'Invalid or expired session.' }, 401, req);
    }

    // 2. Enforce server-side rate limiting per authenticated caller
    if (!checkRateLimit(caller.id)) {
      return jsonResponse(
        { error: 'Too many notification requests. Please wait a few minutes.' },
        429,
        req
      );
    }

    // 3. Parse & validate bounded request body (max 16 KB)
    const parsed = await readJsonWithLimit<NotificationPayload>(req, MAX_PAYLOAD_BYTES);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, parsed.status, req);
    }
    const payload = parsed.data;

    const recipientId = String(payload?.recipientId || '').trim();
    const requestId = String(payload?.requestId || '').trim();
    const title = String(payload?.title || '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, 140);
    const body = String(payload?.body || '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, 500);
    const type = String(payload?.type || 'info').trim().slice(0, 40);
    const link = sanitizeInternalLink(payload?.link);

    if (!UUID_REGEX.test(recipientId) || !title) {
      return jsonResponse({ error: 'Valid recipientId and title are required.' }, 400, req);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // 4. Authorize caller: must be admin OR an active participant of the referenced session request
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', caller.id)
      .maybeSingle();

    const isAdmin = callerProfile?.role === 'admin';
    if (!isAdmin) {
      if (!UUID_REGEX.test(requestId)) {
        return jsonResponse(
          { error: 'A valid session requestId is required to notify another user.' },
          403,
          req
        );
      }

      const { data: sessionRow } = await adminClient
        .from('session_requests')
        .select('student_id, mentor_id')
        .eq('id', requestId)
        .maybeSingle();

      const isParticipantPair =
        sessionRow &&
        ((sessionRow.student_id === caller.id && sessionRow.mentor_id === recipientId) ||
          (sessionRow.mentor_id === caller.id && sessionRow.student_id === recipientId));

      if (!isParticipantPair) {
        return jsonResponse(
          { error: 'You are not authorized to notify this recipient for this session.' },
          403,
          req
        );
      }
    }

    // 5. Replay / burst protection: reject identical duplicate notifications within 60 seconds
    const replayWindowStart = new Date(Date.now() - 60 * 1000).toISOString();
    const { count: duplicateCount } = await adminClient
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', recipientId)
      .eq('title', title)
      .eq('body', body)
      .gte('created_at', replayWindowStart);

    if ((duplicateCount ?? 0) > 0) {
      return jsonResponse({ error: 'Duplicate notification suppressed.' }, 409, req);
    }

    // 6. Write notification via server-only admin client
    const { data: notif, error: insertError } = await adminClient
      .from('notifications')
      .insert({
        user_id: recipientId,
        title,
        body,
        type,
        link,
        read: false,
      })
      .select()
      .single();

    if (insertError) {
      console.error('[send-status-notification] insert failed:', insertError.message);
      return jsonResponse({ error: 'Unable to create notification.' }, 400, req);
    }

    // 7. Optional transactional email dispatch if RESEND_API_KEY secret is configured
    let emailSent = false;
    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    const fromEmail =
      Deno.env.get('NOTIFICATION_FROM_EMAIL') || 'Skill Share <notifications@skillshare.local>';

    if (payload.sendEmail && resendApiKey) {
      const { data: recipientProfile } = await adminClient
        .from('profiles')
        .select('email, full_name')
        .eq('id', recipientId)
        .maybeSingle();

      if (recipientProfile?.email) {
        const safeName = escapeHtml(recipientProfile.full_name || 'Student');
        const safeBody = escapeHtml(body);
        const safeSubject = title.replace(/[\r\n]+/g, ' ').slice(0, 140);

        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            from: fromEmail,
            to: [recipientProfile.email],
            subject: `[Skill Share] ${safeSubject}`,
            html: `<p>Hi ${safeName},</p><p>${safeBody}</p>`,
          }),
        });
        emailSent = emailRes.ok;
      }
    }

    return jsonResponse({ ok: true, notification: notif, emailSent }, 200, req);
  } catch (err) {
    console.error('[send-status-notification] unexpected error:', err);
    return jsonResponse({ error: 'Unable to process notification request.' }, 500, req);
  }
});
