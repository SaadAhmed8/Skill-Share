// src/types/database.js
// Data models and enum constants matching supabase/schema.sql.
// Uses JSDoc @typedef annotations for full TypeScript/IDE type checking in JS files
// without altering any existing frontend components or runtime behavior.

/**
 * @readonly
 * @enum {string}
 */
export const USER_ROLES = Object.freeze({
  STUDENT: 'student',
  MENTOR: 'mentor',
  ADMIN: 'admin',
});

/**
 * @readonly
 * @enum {string}
 */
export const MENTOR_STATUSES = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

/**
 * @readonly
 * @enum {string}
 */
export const SESSION_STATUSES = Object.freeze({
  REQUESTED: 'requested',
  ACCEPTED: 'accepted',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

/**
 * @readonly
 * @enum {string}
 */
export const REPORT_STATUSES = Object.freeze({
  OPEN: 'open',
  RESOLVED: 'resolved',
});

/**
 * @typedef {'student' | 'mentor' | 'admin'} UserRole
 * @typedef {'pending' | 'approved' | 'rejected'} MentorStatus
 * @typedef {'requested' | 'accepted' | 'completed' | 'cancelled'} SessionStatus
 * @typedef {'open' | 'resolved'} ReportStatus
 */

/**
 * Row in `public.profiles`
 * @typedef {Object} ProfileRow
 * @property {string} id - UUID referencing auth.users.id
 * @property {string} full_name
 * @property {string} email
 * @property {string | null} phone
 * @property {UserRole} role
 * @property {string | null} department
 * @property {number | null} year
 * @property {string | null} avatar_url
 * @property {string} created_at
 * @property {string} updated_at
 */

/**
 * Row in `public.public_profiles` view
 * @typedef {Object} PublicProfileRow
 * @property {string} id
 * @property {string} full_name
 */

/**
 * Row in `public.subjects`
 * @typedef {Object} SubjectRow
 * @property {string} id
 * @property {string} slug
 * @property {string} name
 * @property {string} category
 * @property {string} created_at
 */

/**
 * Row in `public.mentors`
 * @typedef {Object} MentorRow
 * @property {string} id - UUID referencing public.profiles.id
 * @property {number} year
 * @property {string} department
 * @property {number} gpa
 * @property {string[]} subjects
 * @property {string} bio
 * @property {string[]} availability
 * @property {MentorStatus} status
 * @property {string | null} rejection_reason
 * @property {boolean} suspended
 * @property {string} response_time
 * @property {string} applied_at
 * @property {string} created_at
 * @property {string} updated_at
 */

/**
 * Row in `public.mentor_stats` view
 * @typedef {Object} MentorStatsRow
 * @property {string} mentor_id
 * @property {number} hours_taught
 * @property {number} completed_sessions
 * @property {number} students_taught
 */

/**
 * Row in `public.mentor_public_sessions` view
 * @typedef {Object} MentorPublicSessionRow
 * @property {string} id
 * @property {string} mentor_id
 * @property {string} subject
 * @property {number} duration_minutes
 * @property {string | null} confirmed_time
 */

/**
 * Row in `public.resources`
 * @typedef {Object} ResourceRow
 * @property {string} id
 * @property {string} mentor_id
 * @property {string} title
 * @property {string} url
 * @property {string} subject
 * @property {string} created_at
 * @property {string} updated_at
 */

/**
 * Row in `public.session_requests`
 * @typedef {Object} SessionRequestRow
 * @property {string} id
 * @property {string} student_id
 * @property {string} mentor_id
 * @property {string} subject
 * @property {string} preferred_slot
 * @property {string} description
 * @property {SessionStatus} status
 * @property {string | null} confirmed_time
 * @property {number} duration_minutes
 * @property {string | null} meeting_link
 * @property {boolean} is_group_session
 * @property {string | null} cancelled_by
 * @property {string | null} cancel_reason
 * @property {boolean} feedback_given
 * @property {string | null} completed_at
 * @property {string} created_at
 * @property {string} updated_at
 */

/**
 * Row in `public.messages`
 * @typedef {Object} MessageRow
 * @property {string} id
 * @property {string} request_id
 * @property {string} sender_id
 * @property {string} body
 * @property {boolean} flagged
 * @property {boolean} is_system
 * @property {string} created_at
 */

/**
 * Row in `public.reviews`
 * @typedef {Object} ReviewRow
 * @property {string} id
 * @property {string} session_id
 * @property {string} mentor_id
 * @property {string} student_id
 * @property {number | null} teaching_rating
 * @property {number | null} clarity_rating
 * @property {number | null} punctuality_rating
 * @property {number | null} overall_rating
 * @property {number} rating
 * @property {string} comment
 * @property {string} reviewer_name
 * @property {string} created_at
 */

/**
 * Row in `public.mentor_feedbacks`
 * @typedef {Object} MentorFeedbackRow
 * @property {string} id
 * @property {string} session_id
 * @property {string} mentor_id
 * @property {number} student_experience_rating
 * @property {string | null} student_note
 * @property {string} created_at
 */

/**
 * Row in `public.platform_feedback`
 * @typedef {Object} PlatformFeedbackRow
 * @property {string} id
 * @property {string} user_id
 * @property {number} rating
 * @property {string} comment
 * @property {string} created_at
 */

/**
 * Row in `public.reports`
 * @typedef {Object} ReportRow
 * @property {string} id
 * @property {string} reporter_id
 * @property {string} reported_user_id
 * @property {string | null} request_id
 * @property {string} reason
 * @property {string} details
 * @property {ReportStatus} status
 * @property {string | null} action_taken
 * @property {string} created_at
 * @property {string} updated_at
 */

/**
 * Row in `public.notifications`
 * @typedef {Object} NotificationRow
 * @property {string} id
 * @property {string} user_id
 * @property {string} title
 * @property {string} body
 * @property {string} type
 * @property {string} link
 * @property {boolean} read
 * @property {string} created_at
 */

/**
 * Row in `public.help_articles`
 * @typedef {Object} HelpArticleRow
 * @property {string} id
 * @property {string} slug
 * @property {string} title
 * @property {string[]} keywords
 * @property {string} answer
 * @property {Array<{ label: string, path: string }>} actions
 * @property {number} sort_order
 * @property {boolean} is_active
 * @property {string} created_at
 * @property {string} updated_at
 */

/**
 * Return shape of `public.get_contact(p_request_id)` RPC
 * @typedef {Object} ContactDetails
 * @property {string | null} email
 * @property {string | null} phone
 */
