// src/services/reviewService.js
// Domain service for reviews, platform_feedback, and reports.
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { toServiceError, isMissingRpcError, ServiceError } from './errors';
import {
  reviewCreateSchema,
  platformFeedbackSchema,
  reportCreateSchema,
  validateInput,
} from './schemas';
import { profileService } from './profileService';
import { bookingService } from './bookingService';

export const reviewService = {
  /**
   * Lists reviews with optional server-side mentorId filter, sorting (newest/highest/lowest),
   * and range pagination.
   */
  async listReviews({ mentorId = null, sortBy = 'newest', from = 0, to = 299 } = {}) {
    if (!isSupabaseConfigured || !supabase) return { data: [], count: 0 };

    let query = supabase
      .from('reviews')
      .select('id, session_id, mentor_id, student_id, rating, comment, reviewer_name, created_at', {
        count: 'exact',
      });
    if (mentorId) query = query.eq('mentor_id', mentorId);

    if (sortBy === 'highest') {
      query = query.order('rating', { ascending: false }).order('created_at', { ascending: false });
    } else if (sortBy === 'lowest') {
      query = query.order('rating', { ascending: true }).order('created_at', { ascending: false });
    } else {
      query = query.order('created_at', { ascending: false });
    }

    const { data, count, error } = await query.range(from, to);
    if (error) {
      if (error.code === '42501') return { data: [], count: 0 };
      throw toServiceError(error, 'Could not load reviews.');
    }

    const mapped = (Array.isArray(data) ? data : []).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      mentorId: r.mentor_id,
      studentId: r.student_id,
      studentName: r.reviewer_name || 'Student',
      reviewerName: r.reviewer_name || 'Student',
      rating: Number(r.rating) || 5,
      comment: r.comment || '',
      createdAt: r.created_at,
    }));

    return { data: mapped, count: count ?? mapped.length };
  },

  /**
   * Submits a student review atomically via `submit_review_atomic` RPC
   * (trigger automatically recalculates mentor avg_rating & review_count), with fallback.
   */
  async submitReview(studentId, input) {
    const validated = validateInput(reviewCreateSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const avgRating = Number(
      (
        (validated.teachingRating +
          validated.clarityRating +
          validated.punctualityRating +
          validated.overallRating) /
        4
      ).toFixed(1)
    );
    const platformComment =
      validated.platformSuggestion || validated.comment.slice(0, 160);

    // Prefer atomic RPC
    const { data: rpcRow, error: rpcErr } = await supabase.rpc('submit_review_atomic', {
      p_session_id: validated.sessionId,
      p_teaching_rating: validated.teachingRating,
      p_clarity_rating: validated.clarityRating,
      p_punctuality_rating: validated.punctualityRating,
      p_overall_rating: validated.overallRating,
      p_comment: validated.comment,
      p_reviewer_name: validated.reviewerName,
      p_platform_rating: validated.platformRating,
      p_platform_comment: platformComment,
    });

    if (!rpcErr && rpcRow) {
      return {
        id: rpcRow.id,
        sessionId: rpcRow.session_id,
        mentorId: rpcRow.mentor_id,
        studentId: rpcRow.student_id,
        studentName: rpcRow.reviewer_name,
        reviewerName: rpcRow.reviewer_name,
        rating: Number(rpcRow.rating),
        comment: rpcRow.comment,
        createdAt: rpcRow.created_at,
      };
    }

    if (rpcErr && !isMissingRpcError(rpcErr)) {
      if (rpcErr.code === '23505') {
        throw new ServiceError('You have already submitted a review for this session.', {
          code: '23505',
          status: 409,
        });
      }
      if (rpcErr.code === '42501') {
        throw new ServiceError(
          'Review could not be published. Reviews are only allowed for your own completed sessions.',
          { code: '42501', status: 403 }
        );
      }
      throw toServiceError(rpcErr, 'Could not publish your review.');
    }

    // Fallback when rpc_functions.sql is not yet applied
    const { data: reviewRow, error: revErr } = await supabase
      .from('reviews')
      .insert({
        session_id: validated.sessionId,
        mentor_id: validated.mentorId,
        student_id: studentId,
        rating: avgRating,
        comment: validated.comment,
        reviewer_name: validated.reviewerName,
      })
      .select()
      .single();

    if (revErr) {
      if (revErr.code === '23505') {
        throw new ServiceError('You have already submitted a review for this session.', {
          code: '23505',
          status: 409,
        });
      }
      if (revErr.code === '42501') {
        throw new ServiceError(
          'Review could not be published. Reviews are only allowed for your own completed sessions.',
          { code: '42501', status: 403 }
        );
      }
      throw toServiceError(revErr, 'Could not publish your review.');
    }

    await Promise.all([
      supabase
        .from('session_requests')
        .update({ feedback_given: true })
        .eq('id', validated.sessionId),
      supabase.from('platform_feedback').insert({
        user_id: studentId,
        rating: validated.platformRating,
        comment: platformComment,
      }),
      bookingService.createNotification({
        userId: validated.mentorId,
        title: 'New Student Review Received',
        body: `${validated.reviewerName} gave you ${avgRating}★ for your recent session!`,
        link: `/mentors/${validated.mentorId}`,
      }),
    ]);

    return {
      id: reviewRow.id,
      sessionId: reviewRow.session_id,
      mentorId: reviewRow.mentor_id,
      studentId: reviewRow.student_id,
      studentName: reviewRow.reviewer_name,
      reviewerName: reviewRow.reviewer_name,
      rating: Number(reviewRow.rating),
      comment: reviewRow.comment,
      createdAt: reviewRow.created_at,
    };
  },

  async listPlatformFeedback(mentorsList = [], { from = 0, to = 199 } = {}) {
    if (!isSupabaseConfigured || !supabase) return [];
    const { data, error } = await supabase
      .from('platform_feedback')
      .select('id, user_id, rating, comment, created_at')
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      if (error.code === '42501') return [];
      throw toServiceError(error, 'Could not load platform feedback.');
    }

    const rows = Array.isArray(data) ? data : [];
    const namesById = await profileService.getPublicProfileNames(
      rows.map((r) => r.user_id).filter(Boolean)
    );
    const mentorMap = Object.fromEntries(mentorsList.map((m) => [m.id, m]));

    return rows.map((r) => {
      const mObj = mentorMap[r.user_id];
      return {
        id: r.id,
        userId: r.user_id,
        name: namesById[r.user_id] || 'NED Student',
        role: mObj ? 'Mentor' : 'Student',
        department: mObj?.department || 'NED University',
        year: mObj?.year || '',
        rating: Number(r.rating) || 5,
        comment: r.comment || '',
        date: r.created_at,
      };
    });
  },

  async createPlatformFeedback(userId, input) {
    const validated = validateInput(platformFeedbackSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from('platform_feedback')
      .insert({
        user_id: userId,
        rating: validated.rating,
        comment: validated.comment,
      })
      .select()
      .single();

    if (error) throw toServiceError(error, 'Could not submit platform feedback.');
    return data;
  },

  async listReports({ status = null, from = 0, to = 199 } = {}) {
    if (!isSupabaseConfigured || !supabase) return [];
    let query = supabase
      .from('reports')
      .select('id, reporter_id, reported_user_id, request_id, reason, details, status, created_at')
      .order('created_at', { ascending: false })
      .range(from, to);

    if (status) query = query.eq('status', status.toLowerCase());

    const { data, error } = await query;
    if (error) {
      if (error.code === '42501') return [];
      throw toServiceError(error, 'Could not load reports.');
    }

    const rows = Array.isArray(data) ? data : [];
    const ids = [];
    rows.forEach((r) => {
      if (r.reporter_id) ids.push(r.reporter_id);
      if (r.reported_user_id) ids.push(r.reported_user_id);
    });
    const namesById = await profileService.getPublicProfileNames(ids);

    return rows.map((r) => ({
      id: r.id,
      reporterId: r.reporter_id,
      reporterName: namesById[r.reporter_id] || 'NED User',
      reportedUserId: r.reported_user_id,
      reportedUserName: namesById[r.reported_user_id] || 'NED User',
      threadId: r.request_id || null,
      requestId: r.request_id || null,
      reason: r.reason,
      details: r.details,
      status: (r.status || 'open').toLowerCase() === 'resolved' ? 'Resolved' : 'Open',
      rawStatus: r.status || 'open',
      createdAt: r.created_at,
    }));
  },

  async createReport(reporterId, input) {
    const validated = validateInput(reportCreateSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from('reports')
      .insert({
        reporter_id: reporterId,
        reported_user_id: validated.reportedUserId,
        request_id: validated.requestId,
        reason: validated.reason,
        details: validated.details,
        status: 'open',
      })
      .select()
      .single();

    if (error) throw toServiceError(error, 'Could not submit report.');
    return data;
  },

  async resolveReport(reportId) {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase
      .from('reports')
      .update({ status: 'resolved' })
      .eq('id', reportId);

    if (error) throw toServiceError(error, 'Could not resolve report.');
  },
};
