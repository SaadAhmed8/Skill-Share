// src/lib/mentorStats.js

/**
 * Single source of truth for mentor rating, review count, volunteer hours,
 * students taught, completed sessions, and New Mentor status.
 *
 * When connected to Supabase, hoursTaught, studentsTaught and completedSessions
 * come from the public `mentor_stats` view (attached to the mentor object via
 * `_fromStatsView`), and rating / reviewCount come from the `reviews` table.
 * A mentor with no row in `mentor_stats` shows 0 hours and `isNew: true`.
 *
 * In offline mock fallback mode, stats are computed from `sessionRequests` and `reviews`.
 *
 * @param {Object} mentor - Mentor object
 * @param {Array} reviews - All reviews list (optional)
 * @param {Array} sessionRequests - All session requests list (optional)
 * @returns {{ rating: number|null, reviewCount: number, hoursTaught: number, studentsTaught: number, completedSessions: number, isNew: boolean }}
 */
export function getMentorStats(mentor, reviews = null, sessionRequests = null) {
  if (!mentor) {
    return {
      rating: null,
      reviewCount: 0,
      hoursTaught: 0,
      studentsTaught: 0,
      completedSessions: 0,
      isNew: true,
    };
  }

  // Filter reviews for this mentor
  const mentorReviews = Array.isArray(reviews)
    ? reviews.filter((r) => r && (r.mentorId === mentor.id || r.mentor_id === mentor.id))
    : [];

  // 1. Rating and reviewCount come strictly from reviews table (or stored fallback only when reviews not passed)
  const reviewCount =
    Array.isArray(reviews)
      ? mentorReviews.length
      : Number(mentor.reviewCount ?? mentor.ratingCount ?? 0);

  let rating = null;
  if (mentorReviews.length > 0) {
    const sum = mentorReviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    rating = Number((sum / mentorReviews.length).toFixed(1));
  } else if (!Array.isArray(reviews) && reviewCount > 0 && Number(mentor.rating) > 0) {
    rating = Number(Number(mentor.rating).toFixed(1));
  }

  // 2. Hours taught, students taught, and completed sessions
  let hoursTaught = 0;
  let studentsTaught = 0;
  let completedSessions = 0;
  let hasStatsRow = true;

  if (mentor._fromStatsView) {
    // Values come directly from the Supabase `mentor_stats` view
    hasStatsRow = Boolean(mentor.hasStatsRow);
    hoursTaught = hasStatsRow ? Number(Number(mentor.hoursTaught || 0).toFixed(1)) : 0;
    completedSessions = hasStatsRow ? Number(mentor.completedSessions || 0) : 0;
    studentsTaught = hasStatsRow ? Number(mentor.studentsTaught || 0) : 0;
  } else {
    // Offline fallback: compute from completed sessionRequests
    const mentorCompletedSessions = Array.isArray(sessionRequests)
      ? sessionRequests.filter(
        (s) =>
          s &&
          (s.mentorId === mentor.id || s.mentor_id === mentor.id) &&
          s.status === 'completed'
      )
      : [];

    const rawHours = mentorCompletedSessions.reduce((acc, s) => {
      const mins = Number(s.durationMinutes ?? s.duration_minutes) || 60;
      return acc + mins / 60;
    }, 0);
    hoursTaught = Number(rawHours.toFixed(1));
    completedSessions = mentorCompletedSessions.length;

    const uniqueStudents = new Set(
      mentorCompletedSessions
        .map((s) => s.studentId ?? s.student_id)
        .filter(Boolean)
    );
    studentsTaught = uniqueStudents.size;
    hasStatsRow = completedSessions > 0;
  }

  const isNew = !hasStatsRow || completedSessions === 0 || reviewCount === 0;

  return {
    rating,
    reviewCount,
    hoursTaught,
    studentsTaught,
    completedSessions,
    isNew,
  };
}
