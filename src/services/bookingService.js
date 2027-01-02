// src/services/bookingService.js
// Domain service for session_requests, messages, notifications, and get_contact RPC.
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { hasSensitiveContent } from '../lib/validators';
import { generatePlatformMeetingLink } from '../lib/utils';
import { toServiceError, isMissingRpcError } from './errors';
import {
  sessionRequestSchema,
  sessionAcceptSchema,
  sessionRescheduleSchema,
  sessionCancelSchema,
  messageCreateSchema,
  validateInput,
} from './schemas';
import { profileService } from './profileService';

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80';

export function inferNotificationType(title = '', body = '') {
  const text = `${title} ${body}`.toLowerCase();
  if (text.includes('accepted') || text.includes('confirmed')) return 'session_accepted';
  if (text.includes('message from')) return 'new_message';
  if (text.includes('feedback') || text.includes('review')) return 'feedback_due';
  if (text.includes('approved')) return 'mentor_approved';
  if (text.includes('requested') || text.includes('request')) return 'session_requested';
  return 'info';
}

export function mapSessionRow(row, namesById = {}, existingMessages = []) {
  const cancelledByName = row.cancelled_by
    ? namesById[row.cancelled_by] || row.cancelled_by
    : null;
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: namesById[row.student_id] || 'NED Student',
    studentEmail: null,
    studentPhone: null,
    studentAvatar: DEFAULT_AVATAR,
    mentorId: row.mentor_id,
    mentorName: namesById[row.mentor_id] || 'NED Mentor',
    mentorEmail: null,
    mentorPhone: null,
    mentorAvatar: DEFAULT_AVATAR,
    subject: row.subject,
    preferredSlot: row.preferred_slot,
    description: row.description,
    status: row.status,
    confirmedTime: row.confirmed_time,
    durationMinutes: Number(row.duration_minutes) || 60,
    meetingLink: row.meeting_link,
    isGroupSession: Boolean(row.is_group_session),
    cancelledBy: cancelledByName,
    cancelledById: row.cancelled_by || null,
    cancelReason: row.cancel_reason,
    feedbackGiven: Boolean(row.feedback_given),
    completedAt: row.completed_at || null,
    createdAt: row.created_at,
    messages: existingMessages,
  };
}

export function mapMessageRow(row, namesById = {}) {
  return {
    id: row.id,
    requestId: row.request_id,
    senderId: row.sender_id,
    senderName: namesById[row.sender_id] || 'User',
    text: row.body,
    body: row.body,
    flagged: Boolean(row.flagged),
    isSystem: Boolean(row.is_system),
    createdAt: row.created_at,
  };
}

export function mapNotificationRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    message: row.body,
    body: row.body,
    type: row.type || inferNotificationType(row.title, row.body),
    link: row.link || '/sessions',
    read: Boolean(row.read),
    createdAt: row.created_at,
  };
}

export const bookingService = {
  /**
   * Lists session_requests with optional server-side status filter and pagination.
   */
  async listSessions({ status = null, from = 0, to = 199, prevMessagesById = {} } = {}) {
    if (!isSupabaseConfigured || !supabase) return { data: [], count: 0 };

    let query = supabase
      .from('session_requests')
      .select(
        'id, student_id, mentor_id, subject, preferred_slot, description, status, confirmed_time, duration_minutes, meeting_link, cancelled_by, cancel_reason, feedback_given, created_at',
        { count: 'exact' }
      )
      .order('created_at', { ascending: false })
      .range(from, to);

    if (status) query = query.eq('status', status);

    const { data, count, error } = await query;
    if (error) {
      if (error.code === '42501') return { data: [], count: 0 };
      throw toServiceError(error, 'Could not load sessions.');
    }

    const rows = Array.isArray(data) ? data : [];
    const participantIds = [];
    rows.forEach((r) => {
      if (r.student_id) participantIds.push(r.student_id);
      if (r.mentor_id) participantIds.push(r.mentor_id);
      if (r.cancelled_by) participantIds.push(r.cancelled_by);
    });

    const namesById = await profileService.getPublicProfileNames(participantIds);
    const mapped = rows.map((row) =>
      mapSessionRow(row, namesById, prevMessagesById[row.id] || [])
    );

    return { data: mapped, count: count ?? mapped.length };
  },

  /**
   * Lists public completed sessions from `mentor_public_sessions` view.
   */
  async listMentorPublicSessions({ mentorId = null, from = 0, to = 299 } = {}) {
    if (!isSupabaseConfigured || !supabase) return [];
    let query = supabase
      .from('mentor_public_sessions')
      .select('id, mentor_id, subject, duration_minutes, confirmed_time')
      .order('confirmed_time', { ascending: false })
      .range(from, to);

    if (mentorId) query = query.eq('mentor_id', mentorId);

    const { data, error } = await query;
    if (error) {
      if (error.code === '42501') return [];
      throw toServiceError(error, 'Could not load session history.');
    }

    return (Array.isArray(data) ? data : []).map((r) => ({
      id: r.id,
      mentorId: r.mentor_id,
      subject: r.subject,
      durationMinutes: Number(r.duration_minutes) || 60,
      confirmedTime: r.confirmed_time,
      createdAt: r.confirmed_time,
      status: 'completed',
    }));
  },

  /**
   * Creates a session request atomically via `book_session_slot` RPC (with graceful fallback).
   */
  async createSession(studentId, input) {
    const validated = validateInput(sessionRequestSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const isFlagged = hasSensitiveContent(validated.description);

    // Prefer atomic RPC (prevents race conditions & duplicate pending requests)
    const { data: rpcData, error: rpcError } = await supabase.rpc('book_session_slot', {
      p_mentor_id: validated.mentorId,
      p_subject: validated.subject,
      p_preferred_slot: validated.preferredSlot,
      p_description: validated.description,
      p_duration_minutes: validated.durationMinutes,
      p_is_group_session: validated.isGroupSession,
      p_flagged: isFlagged,
    });

    if (!rpcError && rpcData) {
      return rpcData;
    }

    if (rpcError && !isMissingRpcError(rpcError)) {
      throw toServiceError(rpcError, 'Could not submit session request.');
    }

    // Fallback when rpc_functions.sql has not been applied yet
    const { data: dupRows } = await supabase
      .from('session_requests')
      .select('id')
      .eq('student_id', studentId)
      .eq('mentor_id', validated.mentorId)
      .eq('subject', validated.subject)
      .eq('preferred_slot', validated.preferredSlot)
      .eq('status', 'requested')
      .limit(1);

    if (Array.isArray(dupRows) && dupRows.length > 0) {
      throw toServiceError(
        {
          code: 'P0001',
          message: `You already have an active request for ${validated.preferredSlot} (${validated.subject}). Check 'My Sessions' to view status.`,
        },
        'Duplicate request.'
      );
    }

    const { data, error } = await supabase
      .from('session_requests')
      .insert({
        student_id: studentId,
        mentor_id: validated.mentorId,
        subject: validated.subject,
        preferred_slot: validated.preferredSlot,
        description: validated.description,
        status: 'requested',
        duration_minutes: validated.durationMinutes,
      })
      .select()
      .single();

    if (error) {
      throw toServiceError(error, 'Could not submit session request.');
    }

    await supabase.from('messages').insert({
      request_id: data.id,
      sender_id: studentId,
      body: validated.description,
      flagged: isFlagged,
      is_system: false,
    });

    await bookingService.createNotification({
      userId: validated.mentorId,
      title: 'New Session Request',
      body: `A student requested a ${validated.durationMinutes}m session on ${validated.subject}.`,
      link: '/sessions',
    });

    return data;
  },

  /**
   * Accepts a session request atomically via `accept_session_atomic` RPC
   * (prevents overlapping double-booking), with fallback.
   */
  async acceptSession(actorId, studentId, input) {
    const validated = validateInput(sessionAcceptSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const meetingLink = validated.meetingLink || generatePlatformMeetingLink();
    const noteFlagged = hasSensitiveContent(validated.note);

    const { data: rpcData, error: rpcError } = await supabase.rpc('accept_session_atomic', {
      p_request_id: validated.requestId,
      p_confirmed_time: validated.confirmedTime,
      p_duration_minutes: validated.durationMinutes,
      p_meeting_link: meetingLink,
      p_note: validated.note || null,
      p_note_flagged: noteFlagged,
    });

    if (!rpcError && rpcData) {
      return rpcData;
    }

    if (rpcError && !isMissingRpcError(rpcError)) {
      throw toServiceError(rpcError, 'Could not accept session request.');
    }

    // Fallback when rpc_functions.sql is not yet applied
    const { data, error } = await supabase
      .from('session_requests')
      .update({
        status: 'accepted',
        confirmed_time: validated.confirmedTime,
        duration_minutes: validated.durationMinutes,
        meeting_link: meetingLink,
      })
      .eq('id', validated.requestId)
      .select()
      .single();

    if (error) {
      throw toServiceError(error, 'Could not accept session request.');
    }

    const systemBody = `Session confirmed for ${new Date(validated.confirmedTime).toLocaleString()} (${validated.durationMinutes} mins). Meeting link: ${meetingLink}`;
    const msgs = [
      {
        request_id: validated.requestId,
        sender_id: actorId,
        body: systemBody,
        flagged: false,
        is_system: true,
      },
    ];
    if (validated.note) {
      msgs.push({
        request_id: validated.requestId,
        sender_id: actorId,
        body: validated.note,
        flagged: noteFlagged,
        is_system: false,
      });
    }
    await supabase.from('messages').insert(msgs);

    if (studentId) {
      await bookingService.createNotification({
        userId: studentId,
        title: 'Session Accepted!',
        body: 'Your mentor accepted the session. Meeting link generated.',
        link: '/sessions',
      });
    }

    return data;
  },

  async rescheduleSession(actorId, actorName, notifyTargetId, input) {
    const validated = validateInput(sessionRescheduleSchema, input);
    if (!isSupabaseConfigured || !supabase) return;

    const { error } = await supabase
      .from('session_requests')
      .update({ confirmed_time: validated.newTime })
      .eq('id', validated.requestId);

    if (error) throw toServiceError(error, 'Could not reschedule session.');

    await supabase.from('messages').insert({
      request_id: validated.requestId,
      sender_id: actorId,
      body: `Session rescheduled by ${actorName} to ${new Date(validated.newTime).toLocaleString()}. Reason: ${validated.reason}`,
      flagged: false,
      is_system: true,
    });

    if (notifyTargetId) {
      await bookingService.createNotification({
        userId: notifyTargetId,
        title: 'Session Rescheduled',
        body: `${actorName} rescheduled the session: ${validated.reason}`,
        link: '/sessions',
      });
    }
  },

  async cancelOrDeclineSession(actorId, actorName, notifyTargetId, input, isDecline = false) {
    const validated = validateInput(sessionCancelSchema, input);
    if (!isSupabaseConfigured || !supabase) return;

    const { error } = await supabase
      .from('session_requests')
      .update({
        status: 'cancelled',
        cancelled_by: actorId,
        cancel_reason: validated.reason,
      })
      .eq('id', validated.requestId);

    if (error) {
      throw toServiceError(
        error,
        isDecline ? 'Could not decline session request.' : 'Could not cancel session.'
      );
    }

    await supabase.from('messages').insert({
      request_id: validated.requestId,
      sender_id: actorId,
      body: isDecline
        ? `Request declined by mentor: ${validated.reason}`
        : `Session cancelled by ${actorName}: ${validated.reason}`,
      flagged: false,
      is_system: true,
    });

    if (notifyTargetId) {
      await bookingService.createNotification({
        userId: notifyTargetId,
        title: isDecline ? 'Session Request Declined' : 'Session Cancelled',
        body: isDecline
          ? `Your request was declined: ${validated.reason}`
          : `${actorName} cancelled the session: ${validated.reason}`,
        link: '/sessions',
      });
    }
  },

  async completeSession(actorId, studentId, requestId) {
    if (!isSupabaseConfigured || !supabase) return;

    const { error } = await supabase
      .from('session_requests')
      .update({ status: 'completed' })
      .eq('id', requestId);

    if (error) throw toServiceError(error, 'Could not mark session as completed.');

    await supabase.from('messages').insert({
      request_id: requestId,
      sender_id: actorId,
      body: 'Session marked as completed. Both student and mentor are eligible to submit feedback.',
      flagged: false,
      is_system: true,
    });

    if (studentId) {
      await bookingService.createNotification({
        userId: studentId,
        title: 'Session Completed: Leave Feedback',
        body: 'Your session has finished. Please rate your mentor and share feedback!',
        link: '/sessions',
      });
    }
  },

  async getContact(requestId) {
    if (!isSupabaseConfigured || !supabase || !requestId) return null;
    const { data, error } = await supabase.rpc('get_contact', {
      p_request_id: requestId,
    });
    if (error) {
      console.error('get_contact RPC error:', error);
      return null;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || (!row.email && !row.phone)) return null;
    return { email: row.email || null, phone: row.phone || null };
  },

  async listMessages(requestId, { from = 0, to = 199 } = {}) {
    if (!isSupabaseConfigured || !supabase || !requestId) return [];
    const { data, error } = await supabase
      .from('messages')
      .select('id, request_id, sender_id, body, flagged, is_system, created_at')
      .eq('request_id', requestId)
      .order('created_at', { ascending: true })
      .range(from, to);

    if (error) throw toServiceError(error, 'Could not load messages.');
    const rows = Array.isArray(data) ? data : [];
    const namesById = await profileService.getPublicProfileNames(
      rows.map((r) => r.sender_id).filter(Boolean)
    );
    return rows.map((row) => mapMessageRow(row, namesById));
  },

  async listFlaggedMessages(sessionsList = [], { from = 0, to = 199 } = {}) {
    if (!isSupabaseConfigured || !supabase) return [];
    const { data, error } = await supabase
      .from('messages')
      .select('id, request_id, sender_id, body, flagged, is_system, created_at')
      .eq('flagged', true)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      if (error.code === '42501') return [];
      throw toServiceError(error, 'Could not load flagged messages.');
    }

    const rows = Array.isArray(data) ? data : [];
    const namesById = await profileService.getPublicProfileNames(
      rows.map((r) => r.sender_id).filter(Boolean)
    );
    const sessById = Object.fromEntries(sessionsList.map((s) => [s.id, s]));

    return rows.map((r) => {
      const sess = sessById[r.request_id];
      return {
        id: r.id,
        sessionId: r.request_id,
        requestId: r.request_id,
        subject: sess?.subject || 'Session Thread',
        studentName: sess?.studentName || '',
        mentorName: sess?.mentorName || '',
        senderId: r.sender_id,
        senderName: namesById[r.sender_id] || 'User',
        text: r.body,
        body: r.body,
        flagged: true,
        createdAt: r.created_at,
      };
    });
  },

  async sendMessage(senderId, senderName, input) {
    const validated = validateInput(messageCreateSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const isFlagged = validated.flagged || hasSensitiveContent(validated.body);
    const { data, error } = await supabase
      .from('messages')
      .insert({
        request_id: validated.requestId,
        sender_id: senderId,
        body: validated.body,
        flagged: isFlagged,
        is_system: validated.isSystem,
      })
      .select()
      .single();

    if (error) throw toServiceError(error, 'Could not send message.');
    return mapMessageRow(data, { [senderId]: senderName });
  },

  async listNotifications(userId, { from = 0, to = 99 } = {}) {
    if (!isSupabaseConfigured || !supabase || !userId) return [];
    const { data, error } = await supabase
      .from('notifications')
      .select('id, user_id, title, body, link, read, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      if (error.code === '42501') return [];
      throw toServiceError(error, 'Could not load notifications.');
    }
    return (Array.isArray(data) ? data : []).map(mapNotificationRow);
  },

  async createNotification({ userId, title, body, link = '/sessions' }) {
    if (!isSupabaseConfigured || !supabase || !userId) return null;
    const { data, error } = await supabase
      .from('notifications')
      .insert({ user_id: userId, title, body: body || '', link, read: false })
      .select()
      .maybeSingle();

    if (error) {
      console.error('Failed to insert notification:', error);
      return null;
    }
    return data ? mapNotificationRow(data) : null;
  },

  async markAllNotificationsRead(userId) {
    if (!isSupabaseConfigured || !supabase || !userId) return;
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('user_id', userId)
      .eq('read', false);

    if (error) throw toServiceError(error, 'Could not update notifications.');
  },
};
