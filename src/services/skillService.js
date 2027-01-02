// src/services/skillService.js
// Domain service for mentors, subjects, mentor_stats view, and study resources.
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { toServiceError } from './errors';
import { mentorApplicationSchema, resourceCreateSchema, validateInput } from './schemas';
import { escapePostgrestFilter } from '../lib/validators';
import { profileService } from './profileService';

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80';

export function mapMentorRow(row, publicName = null, statsRow = null, resourcesList = []) {
  const hasStatsRow = Boolean(statsRow);
  const hoursTaught = hasStatsRow ? Number(Number(statsRow.hours_taught || 0).toFixed(1)) : 0;
  const completedSessions = hasStatsRow ? Number(statsRow.completed_sessions || 0) : 0;
  const studentsTaught = hasStatsRow ? Number(statsRow.students_taught || 0) : 0;

  return {
    id: row.id,
    userId: row.id,
    name: publicName || row.full_name || 'NED Mentor',
    email: '',
    year: row.year,
    department: row.department,
    gpa: Number(row.gpa),
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
    bio: row.bio || '',
    availability: Array.isArray(row.availability) ? row.availability : [],
    status: row.status || 'pending',
    rejectionReason: row.rejection_reason || null,
    rejectReason: row.rejection_reason || null,
    rating: row.avg_rating != null ? Number(row.avg_rating) : null,
    reviewCount: Number(row.review_count || 0),
    ratingCount: Number(row.review_count || 0),
    hoursTaught,
    completedSessions,
    studentsTaught,
    sessionsCount: completedSessions,
    hasStatsRow,
    _fromStatsView: true,
    responseTime: row.response_time || '< 30 mins',
    badges: row.status === 'approved' ? ['Verified Mentor'] : ['New Mentor'],
    isNew: !hasStatsRow || completedSessions === 0,
    suspended: Boolean(row.suspended),
    resources: resourcesList,
    appliedAt: row.applied_at || row.created_at || new Date().toISOString(),
    avatar: DEFAULT_AVATAR,
  };
}

export const skillService = {
  /**
   * Lists normalized subjects from `public.subjects`.
   */
  async listSubjects() {
    if (!isSupabaseConfigured || !supabase) return [];
    const { data, error } = await supabase
      .from('subjects')
      .select('id, slug, name, category')
      .order('name', { ascending: true });

    if (error) {
      if (error.code === '42501') return [];
      throw toServiceError(error, 'Could not load subjects.');
    }
    return Array.isArray(data) ? data : [];
  },

  /**
   * Lists mentors with optional server-side filtering (status, department, subject, search),
   * sorting, and pagination (range), joined with `mentor_stats`, `resources`, and `public_profiles`.
   */
  async listMentors({
    status = null,
    department = null,
    subject = null,
    search = '',
    sortBy = 'applied_at',
    ascending = false,
    from = 0,
    to = 199,
  } = {}) {
    if (!isSupabaseConfigured || !supabase) return { data: [], count: 0 };

    let query = supabase
      .from('mentors')
      .select(
        'id, year, department, gpa, subjects, bio, availability, status, rejection_reason, suspended, applied_at',
        { count: 'exact' }
      );

    if (status) query = query.eq('status', status);
    if (department) query = query.eq('department', department);
    if (subject) query = query.contains('subjects', [subject]);
    if (search && search.trim()) {
      const term = escapePostgrestFilter(search);
      if (term) {
        query = query.or(`bio.ilike.%${term}%,department.ilike.%${term}%`);
      }
    }

    const validSort = ['applied_at', 'year', 'avg_rating', 'review_count'].includes(sortBy)
      ? sortBy
      : 'applied_at';
    query = query.order(validSort, { ascending, nullsFirst: false }).range(from, to);

    const [
      { data: mentorRows, count, error: mErr },
      { data: statsRows, error: sErr },
      { data: resourceRows, error: rErr },
    ] = await Promise.all([
      query,
      supabase
        .from('mentor_stats')
        .select('mentor_id, hours_taught, completed_sessions, students_taught'),
      supabase
        .from('resources')
        .select('id, mentor_id, title, url, subject, created_at')
        .order('created_at', { ascending: false }),
    ]);

    if (mErr) {
      if (mErr.code === '42501') return { data: [], count: 0 };
      throw toServiceError(mErr, 'Could not load mentors.');
    }
    if (sErr && sErr.code !== '42501') console.error('mentor_stats error:', sErr);
    if (rErr && rErr.code !== '42501') console.error('resources error:', rErr);

    const rows = Array.isArray(mentorRows) ? mentorRows : [];
    const statsByMentorId = Object.fromEntries(
      (Array.isArray(statsRows) ? statsRows : []).map((st) => [st.mentor_id, st])
    );

    const resourcesByMentorId = {};
    (Array.isArray(resourceRows) ? resourceRows : []).forEach((res) => {
      if (!resourcesByMentorId[res.mentor_id]) resourcesByMentorId[res.mentor_id] = [];
      resourcesByMentorId[res.mentor_id].push({
        id: res.id,
        mentorId: res.mentor_id,
        title: res.title,
        url: res.url,
        link: res.url,
        subject: res.subject,
        createdAt: res.created_at,
      });
    });

    const namesById = await profileService.getPublicProfileNames(rows.map((m) => m.id));
    const mapped = rows.map((row) =>
      mapMentorRow(
        row,
        namesById[row.id],
        statsByMentorId[row.id] || null,
        resourcesByMentorId[row.id] || []
      )
    );

    return { data: mapped, count: count ?? mapped.length };
  },

  /**
   * Upserts a mentor application (Zod-validated).
   */
  async upsertMentorApplication(userId, applicationData, userDisplayName) {
    const validated = validateInput(mentorApplicationSchema, applicationData);
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from('mentors')
      .upsert(
        {
          id: userId,
          year: validated.year,
          department: validated.department,
          gpa: validated.gpa,
          subjects: validated.subjects,
          bio: validated.bio,
          availability: validated.availability,
          status: 'pending',
          rejection_reason: null,
        },
        { onConflict: 'id' }
      )
      .select()
      .single();

    if (error) {
      throw toServiceError(error, 'Could not submit mentor application.');
    }

    return mapMentorRow(data, userDisplayName, null, []);
  },

  async updateMentorStatus(mentorId, status, rejectionReason = null) {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase
      .from('mentors')
      .update({ status, rejection_reason: rejectionReason })
      .eq('id', mentorId);

    if (error) {
      throw toServiceError(error, `Could not set mentor status to ${status}.`);
    }
  },

  async setMentorSuspended(mentorId, suspended) {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase
      .from('mentors')
      .update({ suspended: Boolean(suspended) })
      .eq('id', mentorId);

    if (error) {
      throw toServiceError(error, 'Could not update mentor visibility.');
    }
  },

  async updateMentorAvailability(mentorId, availability) {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase
      .from('mentors')
      .update({ availability })
      .eq('id', mentorId);

    if (error) {
      throw toServiceError(error, 'Could not update availability.');
    }
  },

  async createResource(input) {
    const validated = validateInput(resourceCreateSchema, input);
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from('resources')
      .insert({
        mentor_id: validated.mentorId,
        title: validated.title,
        url: validated.url,
        subject: validated.subject,
      })
      .select()
      .single();

    if (error) {
      throw toServiceError(error, 'Could not add study resource.');
    }

    return {
      id: data.id,
      mentorId: data.mentor_id,
      title: data.title,
      url: data.url,
      link: data.url,
      subject: data.subject,
      createdAt: data.created_at,
    };
  },

  async deleteResource(resourceId) {
    if (!isSupabaseConfigured || !supabase) return;
    const { error } = await supabase.from('resources').delete().eq('id', resourceId);
    if (error) {
      throw toServiceError(error, 'Could not delete resource.');
    }
  },
};
