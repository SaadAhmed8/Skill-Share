// src/services/profileService.js
// Domain service for user profiles & public_profiles view.
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { toServiceError } from './errors';
import { profileUpdateSchema, validateInput } from './schemas';

export const profileService = {
  /**
   * Loads the authenticated user's own profile + optional mentor row in parallel.
   */
  async getProfileWithMentor(userId) {
    if (!isSupabaseConfigured || !supabase || !userId) {
      return { profile: null, mentorRow: null };
    }

    const [{ data: profile, error: pErr }, { data: mentorRow, error: mErr }] =
      await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, email, phone, role, department, year, avatar_url')
          .eq('id', userId)
          .maybeSingle(),
        supabase
          .from('mentors')
          .select('id, year, department, gpa, subjects, bio, availability, status, rejection_reason, suspended, applied_at')
          .eq('id', userId)
          .maybeSingle(),
      ]);

    if (pErr && pErr.code !== '42501') {
      throw toServiceError(pErr, 'Could not load user profile.');
    }
    if (mErr && mErr.code !== '42501') {
      throw toServiceError(mErr, 'Could not load mentor profile.');
    }

    return { profile: profile || null, mentorRow: mentorRow || null };
  },

  /**
   * Updates the authenticated user's own profile fields (Zod-validated).
   */
  async updateMyProfile(userId, updates) {
    const validated = validateInput(profileUpdateSchema, updates);
    if (!isSupabaseConfigured || !supabase) return validated;

    const { data, error } = await supabase
      .from('profiles')
      .update(validated)
      .eq('id', userId)
      .select()
      .single();

    if (error) {
      throw toServiceError(error, 'Could not update profile.');
    }
    return data;
  },

  /**
   * Resolves public display names for a list of user IDs via `public_profiles` view (never `profiles`).
   * @param {string[]} userIds
   * @returns {Promise<Record<string, string>>}
   */
  async getPublicProfileNames(userIds = []) {
    const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
    if (!isSupabaseConfigured || !supabase || uniqueIds.length === 0) {
      return {};
    }

    const { data, error } = await supabase
      .from('public_profiles')
      .select('id, full_name')
      .in('id', uniqueIds);

    if (error || !Array.isArray(data)) {
      if (error && error.code !== '42501') {
        console.error('Failed to fetch public_profiles:', error);
      }
      return {};
    }

    return Object.fromEntries(data.map((p) => [p.id, p.full_name]));
  },

  /**
   * Lists all public_profiles (used by Admin stats for total user count).
   */
  async listPublicProfiles({ from = 0, to = 999 } = {}) {
    if (!isSupabaseConfigured || !supabase) return { data: [], count: 0 };

    const { data, count, error } = await supabase
      .from('public_profiles')
      .select('id, full_name', { count: 'exact' })
      .range(from, to);

    if (error) {
      if (error.code === '42501') return { data: [], count: 0 };
      throw toServiceError(error, 'Could not load users.');
    }

    return { data: Array.isArray(data) ? data : [], count: count ?? 0 };
  },
};
