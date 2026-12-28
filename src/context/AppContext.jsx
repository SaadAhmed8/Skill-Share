// src/context/AppContext.jsx
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  initialUsers,
  initialMentors,
  initialSessionRequests,
  initialReports,
  initialNotifications,
  initialPlatformFeedback,
} from '../data/mockData';
import { generateSeedData } from '../data/seedReviews';
import { validateUniversityEmail, NED_EMAIL_ERROR, hasSensitiveContent } from '../lib/validators';
import { generatePlatformMeetingLink } from '../lib/utils';
import { getMentorStats as computeMentorStats } from '../lib/mentorStats';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { toast } from 'sonner';

const AppContext = createContext(null);

const DATA_VERSION = 'v5_khadija_mentor_account';
const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80';

async function fetchPublicProfileNames(userIds = []) {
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
}

function inferNotificationType(title = '', body = '') {
  const text = `${title} ${body}`.toLowerCase();
  if (text.includes('accepted') || text.includes('confirmed')) return 'session_accepted';
  if (text.includes('message from')) return 'new_message';
  if (text.includes('feedback') || text.includes('review')) return 'feedback_due';
  if (text.includes('approved')) return 'mentor_approved';
  if (text.includes('requested') || text.includes('request')) return 'session_requested';
  return 'info';
}

function formatReviewerName(fullName) {
  const cleaned = (fullName || '').trim();
  if (!cleaned) return 'Student';
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

function mapSupabaseMentor(row, publicName = null, statsRow = null, resourcesList = []) {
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
    rating: null,
    reviewCount: 0,
    ratingCount: 0,
    hoursTaught,
    completedSessions,
    studentsTaught,
    sessionsCount: completedSessions,
    hasStatsRow,
    _fromStatsView: true,
    responseTime: '< 30 mins',
    badges: row.status === 'approved' ? ['Verified Mentor'] : ['New Mentor'],
    isNew: !hasStatsRow || completedSessions === 0,
    suspended: Boolean(row.suspended),
    resources: resourcesList,
    appliedAt: row.applied_at || row.created_at || new Date().toISOString(),
    avatar: DEFAULT_AVATAR,
  };
}

function mapSupabaseSession(row, namesById = {}, existingMessages = []) {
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
    cancelledBy: cancelledByName,
    cancelledById: row.cancelled_by || null,
    cancelReason: row.cancel_reason,
    feedbackGiven: Boolean(row.feedback_given),
    createdAt: row.created_at,
    messages: existingMessages,
  };
}

function mapSupabaseMessage(row, namesById = {}) {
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

function mapSupabaseNotification(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    message: row.body,
    body: row.body,
    type: inferNotificationType(row.title, row.body),
    link: row.link || '/sessions',
    read: Boolean(row.read),
    createdAt: row.created_at,
  };
}

const STORAGE_KEYS = {
  DATA_VERSION: 'skillshare_data_version',
  CURRENT_USER: 'skillshare_current_user',
  USERS: 'skillshare_users',
  MENTORS: 'skillshare_mentors',
  SESSION_REQUESTS: 'skillshare_session_requests',
  REVIEWS: 'skillshare_reviews',
  REPORTS: 'skillshare_reports',
  NOTIFICATIONS: 'skillshare_notifications',
  MENTOR_FEEDBACK: 'skillshare_mentor_feedback',
  PLATFORM_FEEDBACK: 'skillshare_platform_feedback',
};

// Generate seeded reviews & completed session records deterministically
const seedData = generateSeedData(initialMentors);

// Helper to seed or merge
function getInitialReviews() {
  const saved = localStorage.getItem(STORAGE_KEYS.REVIEWS);
  const seedIds = new Set(seedData.reviews.map((r) => r.id));
  if (saved) {
    try {
      const existing = JSON.parse(saved);
      const userCustom = existing.filter((r) => !seedIds.has(r.id) && !r.id.startsWith('rev-'));
      return [...seedData.reviews, ...userCustom];
    } catch (e) { }
  }
  return seedData.reviews;
}

function getInitialSessionRequests() {
  const savedVersion = localStorage.getItem(STORAGE_KEYS.DATA_VERSION);
  const saved = localStorage.getItem(STORAGE_KEYS.SESSION_REQUESTS);
  if (savedVersion !== DATA_VERSION) {
    let existing = [];
    if (saved) {
      try {
        existing = JSON.parse(saved);
      } catch (e) { }
    }
    const seedIds = new Set(seedData.completedSessions.map((s) => s.id));
    const baseInitialIds = new Set(initialSessionRequests.map((s) => s.id));
    const userCustom = existing.filter((s) => !seedIds.has(s.id) && !baseInitialIds.has(s.id));
    const merged = [...initialSessionRequests, ...seedData.completedSessions, ...userCustom];
    localStorage.setItem(STORAGE_KEYS.SESSION_REQUESTS, JSON.stringify(merged));
    return merged;
  }
  return saved ? JSON.parse(saved) : [...initialSessionRequests, ...seedData.completedSessions];
}

function getInitialPlatformFeedback() {
  const savedVersion = localStorage.getItem(STORAGE_KEYS.DATA_VERSION);
  const saved = localStorage.getItem(STORAGE_KEYS.PLATFORM_FEEDBACK);
  if (savedVersion !== DATA_VERSION) {
    let existing = [];
    if (saved) {
      try {
        existing = JSON.parse(saved);
      } catch (e) { }
    }
    const seedIds = new Set(initialPlatformFeedback.map((pf) => pf.id));
    const userCustom = existing.filter((pf) => !seedIds.has(pf.id));
    const merged = [...initialPlatformFeedback, ...userCustom];
    localStorage.setItem(STORAGE_KEYS.PLATFORM_FEEDBACK, JSON.stringify(merged));
    return merged;
  }
  return saved ? JSON.parse(saved) : initialPlatformFeedback;
}

export function AppProvider({ children }) {
  // Auth loading state (false immediately if Supabase env vars are missing)
  const [authLoading, setAuthLoading] = useState(Boolean(isSupabaseConfigured && supabase));
  const [authTimedOut, setAuthTimedOut] = useState(false);
  const [authUser, setAuthUser] = useState(null);
  const [mentorsLoading, setMentorsLoading] = useState(false);

  // Current user state (Supabase auth when configured; localStorage fallback when offline)
  const [currentUser, setCurrentUser] = useState(() => {
    if (isSupabaseConfigured) return null;
    const saved = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error('Failed to parse current user from storage', e);
      }
    }
    return initialUsers[1]; // Zainab Fatima (Student) offline fallback
  });

  const [users, setUsers] = useState(() => {
    if (isSupabaseConfigured) return [];
    const savedVersion = localStorage.getItem(STORAGE_KEYS.DATA_VERSION);
    const saved = localStorage.getItem(STORAGE_KEYS.USERS);
    if (savedVersion !== DATA_VERSION) {
      let existing = [];
      if (saved) {
        try {
          existing = JSON.parse(saved);
        } catch (e) { }
      }
      const initialIds = new Set(initialUsers.map((u) => u.id));
      const userAdded = existing.filter((u) => !initialIds.has(u.id));
      const merged = [...initialUsers, ...userAdded];
      localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(merged));
      return merged;
    }
    return saved ? JSON.parse(saved) : initialUsers;
  });

  const [mentors, setMentors] = useState(() => {
    if (isSupabaseConfigured) return [];
    const savedVersion = localStorage.getItem(STORAGE_KEYS.DATA_VERSION);
    const saved = localStorage.getItem(STORAGE_KEYS.MENTORS);
    if (savedVersion !== DATA_VERSION) {
      let existing = [];
      if (saved) {
        try {
          existing = JSON.parse(saved);
        } catch (e) { }
      }
      const initialIds = new Set(initialMentors.map((m) => m.id));
      const userAdded = existing.filter((m) => !initialIds.has(m.id));
      const merged = [...initialMentors, ...userAdded];
      localStorage.setItem(STORAGE_KEYS.MENTORS, JSON.stringify(merged));
      return merged;
    }
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) { }
    }
    return initialMentors;
  });

  const [sessionRequests, setSessionRequests] = useState(() => {
    if (isSupabaseConfigured) return [];
    return getInitialSessionRequests();
  });

  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState(null);

  const [reviews, setReviews] = useState(() => {
    if (isSupabaseConfigured) return [];
    return getInitialReviews();
  });

  const [reports, setReports] = useState(() => {
    if (isSupabaseConfigured) return [];
    const saved = localStorage.getItem(STORAGE_KEYS.REPORTS);
    return saved ? JSON.parse(saved) : initialReports;
  });

  const [notifications, setNotifications] = useState(() => {
    if (isSupabaseConfigured) return [];
    const saved = localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
    return saved ? JSON.parse(saved) : initialNotifications;
  });

  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState(null);
  const [contactCache, setContactCache] = useState({});
  const [mentorPublicSessions, setMentorPublicSessions] = useState([]);
  const [flaggedMessagesList, setFlaggedMessagesList] = useState([]);

  const [mentorFeedbacks, setMentorFeedbacks] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.MENTOR_FEEDBACK);
    return saved ? JSON.parse(saved) : [];
  });

  const [platformFeedback, setPlatformFeedback] = useState(() => {
    if (isSupabaseConfigured) return [];
    return getInitialPlatformFeedback();
  });

  // Refs for latest state so stable useCallback functions never recreate on state updates
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const mentorsRef = useRef(mentors);
  mentorsRef.current = mentors;
  const sessionRequestsRef = useRef(sessionRequests);
  sessionRequestsRef.current = sessionRequests;
  const usersRef = useRef(users);
  usersRef.current = users;

  // Fetch mentors from Supabase; join mentor_stats view, resources table, and public_profiles
  const fetchMentors = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return [];
    setMentorsLoading(true);
    try {
      const [
        { data: mentorRows, error: mErr },
        { data: statsRows, error: sErr },
        { data: resourceRows, error: rErr },
      ] = await Promise.all([
        supabase.from('mentors').select('*'),
        supabase
          .from('mentor_stats')
          .select('mentor_id, hours_taught, completed_sessions, students_taught'),
        supabase
          .from('resources')
          .select('*')
          .order('created_at', { ascending: false }),
      ]);

      if (mErr || !Array.isArray(mentorRows)) {
        if (mErr && mErr.code !== '42501') {
          console.error('Failed to load mentors from Supabase:', mErr);
        }
        return [];
      }

      if (sErr && sErr.code !== '42501') {
        console.error('Failed to load mentor_stats view:', sErr);
      }
      if (rErr && rErr.code !== '42501') {
        console.error('Failed to load resources:', rErr);
      }

      const statsByMentorId = Object.fromEntries(
        (Array.isArray(statsRows) ? statsRows : []).map((st) => [st.mentor_id, st])
      );

      const resourcesByMentorId = {};
      (Array.isArray(resourceRows) ? resourceRows : []).forEach((res) => {
        if (!resourcesByMentorId[res.mentor_id]) {
          resourcesByMentorId[res.mentor_id] = [];
        }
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

      const ids = mentorRows.map((m) => m.id);
      const namesById = await fetchPublicProfileNames(ids);
      const mapped = mentorRows.map((row) =>
        mapSupabaseMentor(
          row,
          namesById[row.id],
          statsByMentorId[row.id] || null,
          resourcesByMentorId[row.id] || []
        )
      );
      setMentors(mapped);
      return mapped;
    } catch (err) {
      console.error('Unexpected error loading mentors:', err);
      return [];
    } finally {
      setMentorsLoading(false);
    }
  }, []);

  // Fetch public session history from mentor_public_sessions view
  const fetchMentorPublicSessions = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('mentor_public_sessions')
        .select('id, mentor_id, subject, duration_minutes, confirmed_time')
        .order('confirmed_time', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          console.error('Failed to load mentor_public_sessions:', error);
        }
        return [];
      }

      const mapped = (Array.isArray(data) ? data : []).map((r) => ({
        id: r.id,
        mentorId: r.mentor_id,
        subject: r.subject,
        durationMinutes: Number(r.duration_minutes) || 60,
        confirmedTime: r.confirmed_time,
        createdAt: r.confirmed_time,
        status: 'completed',
      }));
      setMentorPublicSessions(mapped);
      return mapped;
    } catch (err) {
      console.error('Unexpected error loading mentor_public_sessions:', err);
      return [];
    }
  }, []);

  // Fetch reviews from Supabase
  const fetchReviews = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          console.error('Failed to load reviews:', error);
        }
        return [];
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
      setReviews(mapped);
      return mapped;
    } catch (err) {
      console.error('Unexpected error loading reviews:', err);
      return [];
    }
  }, []);

  // Fetch platform_feedback from Supabase; resolve names from public_profiles
  const fetchPlatformFeedback = useCallback(async (mentorRowsOverride = null) => {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('platform_feedback')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          console.error('Failed to load platform_feedback:', error);
        }
        return [];
      }

      const rows = Array.isArray(data) ? data : [];
      const userIds = rows.map((r) => r.user_id).filter(Boolean);
      const namesById = await fetchPublicProfileNames(userIds);

      const mentorList = mentorRowsOverride || mentorsRef.current;
      const mentorMap = Object.fromEntries(mentorList.map((m) => [m.id, m]));

      const mapped = rows.map((r) => {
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
      setPlatformFeedback(mapped);
      return mapped;
    } catch (err) {
      console.error('Unexpected error loading platform_feedback:', err);
      return [];
    }
  }, []);

  // Fetch reports from Supabase (admin sees all via RLS); resolve names from public_profiles
  const fetchReports = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('reports')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          console.error('Failed to load reports:', error);
        }
        return [];
      }

      const rows = Array.isArray(data) ? data : [];
      const ids = [];
      rows.forEach((r) => {
        if (r.reporter_id) ids.push(r.reporter_id);
        if (r.reported_user_id) ids.push(r.reported_user_id);
      });
      const namesById = await fetchPublicProfileNames(ids);

      const mapped = rows.map((r) => ({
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
      setReports(mapped);
      return mapped;
    } catch (err) {
      console.error('Unexpected error loading reports:', err);
      return [];
    }
  }, []);

  // Fetch flagged messages from Supabase (admin only, RLS enforces it)
  const fetchFlaggedMessages = useCallback(async (sessionsOverride = null) => {
    if (!isSupabaseConfigured || !supabase) return [];
    try {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('flagged', true)
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          console.error('Failed to load flagged messages:', error);
        }
        return [];
      }

      const rows = Array.isArray(data) ? data : [];
      const senderIds = rows.map((r) => r.sender_id).filter(Boolean);
      const namesById = await fetchPublicProfileNames(senderIds);

      const sessList = sessionsOverride || sessionRequestsRef.current;
      const sessById = Object.fromEntries(sessList.map((s) => [s.id, s]));

      const mapped = rows.map((r) => {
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
      setFlaggedMessagesList(mapped);
      return mapped;
    } catch (err) {
      console.error('Unexpected error loading flagged messages:', err);
      return [];
    }
  }, []);

  // Fetch session_requests from Supabase; resolve other users' names from public_profiles
  const fetchSessions = useCallback(async ({ silent = false } = {}) => {
    if (!isSupabaseConfigured || !supabase) return [];
    if (!silent) {
      setSessionsLoading(true);
      setSessionsError(null);
    }

    try {
      const { data, error } = await supabase
        .from('session_requests')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          const msg = error.message || 'Could not load sessions.';
          setSessionsError(msg);
          if (!silent) toast.error(msg);
        }
        return [];
      }

      const rows = Array.isArray(data) ? data : [];
      const participantIds = [];
      rows.forEach((r) => {
        if (r.student_id) participantIds.push(r.student_id);
        if (r.mentor_id) participantIds.push(r.mentor_id);
        if (r.cancelled_by) participantIds.push(r.cancelled_by);
      });

      const namesById = await fetchPublicProfileNames(participantIds);

      let mapped = [];
      setSessionRequests((prev) => {
        const prevMessagesById = Object.fromEntries(
          prev.map((s) => [s.id, s.messages || []])
        );
        mapped = rows.map((row) =>
          mapSupabaseSession(row, namesById, prevMessagesById[row.id] || [])
        );
        return mapped;
      });
      setSessionsError(null);
      return mapped;
    } catch (err) {
      const msg = err?.message || 'Failed to load sessions.';
      setSessionsError(msg);
      if (!silent) toast.error(msg);
      return [];
    } finally {
      if (!silent) setSessionsLoading(false);
    }
  }, []);

  // Fetch own notifications from Supabase
  const fetchNotifications = useCallback(async (userIdOverride = null, { silent = true } = {}) => {
    if (!isSupabaseConfigured || !supabase) return [];
    const uid = userIdOverride || currentUserRef.current?.id;
    if (!uid) return [];

    if (!silent) {
      setNotificationsLoading(true);
      setNotificationsError(null);
    }

    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code !== '42501') {
          const msg = error.message || 'Could not load notifications.';
          setNotificationsError(msg);
          if (!silent) toast.error(msg);
        }
        return [];
      }

      const mapped = (Array.isArray(data) ? data : []).map(mapSupabaseNotification);
      setNotifications(mapped);
      setNotificationsError(null);
      return mapped;
    } catch (err) {
      const msg = err?.message || 'Could not load notifications.';
      setNotificationsError(msg);
      if (!silent) toast.error(msg);
      return [];
    } finally {
      if (!silent) setNotificationsLoading(false);
    }
  }, []);

  // Unlock contact details via RPC get_contact ONLY for accepted or completed sessions
  const getContact = useCallback(async (requestId) => {
    if (!requestId) return null;

    if (!isSupabaseConfigured || !supabase) {
      const sess = sessionRequestsRef.current.find((s) => s.id === requestId);
      if (!sess || (sess.status !== 'accepted' && sess.status !== 'completed')) {
        return null;
      }
      const isMentorView = currentUserRef.current?.id === sess.mentorId;
      return {
        email: isMentorView ? sess.studentEmail : sess.mentorEmail,
        phone: isMentorView ? sess.studentPhone : sess.mentorPhone,
      };
    }

    try {
      const { data, error } = await supabase.rpc('get_contact', {
        p_request_id: requestId,
      });

      if (error) {
        console.error('get_contact RPC failed:', error);
        return null;
      }

      const row = Array.isArray(data) ? data[0] : data;
      if (!row || (!row.email && !row.phone)) {
        return null;
      }

      const contact = {
        email: row.email || null,
        phone: row.phone || null,
      };
      setContactCache((prev) => ({ ...prev, [requestId]: contact }));
      return contact;
    } catch (err) {
      console.error('Unexpected get_contact error:', err);
      return null;
    }
  }, []);

  // Load authenticated user's profile, mentor row, and all tables ONCE per user
  const hydrateUserFromSupabase = useCallback(async (supaUser) => {
    if (!supaUser || !supabase) {
      setCurrentUser(null);
      return null;
    }

    const [{ data: profile }, { data: mentorRow }] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, email, role')
        .eq('id', supaUser.id)
        .maybeSingle(),
      supabase
        .from('mentors')
        .select('*')
        .eq('id', supaUser.id)
        .maybeSingle(),
    ]);

    const profileRole = profile?.role || 'student';
    const mentorStatus = mentorRow?.status || null;
    const rejectionReason = mentorRow?.rejection_reason || null;

    const effectiveRole =
      profileRole === 'admin'
        ? 'admin'
        : mentorStatus === 'approved'
          ? 'mentor'
          : profileRole;

    const displayName =
      profile?.full_name ||
      supaUser.user_metadata?.full_name ||
      (supaUser.email ? supaUser.email.split('@')[0] : 'NED Student');

    const hydratedUser = {
      id: supaUser.id,
      name: displayName,
      full_name: displayName,
      email: profile?.email || supaUser.email || '',
      role: effectiveRole,
      profileRole,
      mentorStatus,
      rejectionReason,
      rejectReason: rejectionReason,
      avatar: DEFAULT_AVATAR,
    };

    setCurrentUser(hydratedUser);

    // Fetch each table once in parallel (one query per table, never one per mentor)
    const [loadedMentors, loadedSessions] = await Promise.all([
      fetchMentors(),
      fetchSessions({ silent: true }),
      fetchMentorPublicSessions(),
      fetchReviews(),
      fetchNotifications(supaUser.id, { silent: true }),
    ]);

    await fetchPlatformFeedback(loadedMentors);

    if (effectiveRole === 'admin') {
      const [{ data: publicProfiles }] = await Promise.all([
        supabase.from('public_profiles').select('id, full_name'),
        fetchReports(),
        fetchFlaggedMessages(loadedSessions),
      ]);
      if (Array.isArray(publicProfiles)) {
        setUsers(
          publicProfiles.map((p) => ({
            id: p.id,
            name: p.full_name || 'NED User',
            email: '',
            role: 'student',
            avatar: DEFAULT_AVATAR,
          }))
        );
      }
    }

    return hydratedUser;
  }, [
    fetchMentors,
    fetchSessions,
    fetchMentorPublicSessions,
    fetchReviews,
    fetchNotifications,
    fetchPlatformFeedback,
    fetchReports,
    fetchFlaggedMessages,
  ]);

  // Effect 1: Restore Supabase session ONCE on mount + 10s safety timeout + auth subscription
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthLoading(false);
      return;
    }

    let mounted = true;
    const safetyTimer = setTimeout(() => {
      if (mounted) {
        setAuthTimedOut(true);
        setAuthLoading(false);
      }
    }, 10000);

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        if (!mounted) return;
        setAuthUser(session?.user || null);
        if (!session?.user) {
          setCurrentUser(null);
          setAuthLoading(false);
        }
      })
      .catch((err) => {
        console.error('Failed to restore Supabase session:', err);
        if (mounted) setAuthLoading(false);
      })
      .finally(() => {
        clearTimeout(safetyTimer);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT' || !session?.user) {
        setAuthUser(null);
        setCurrentUser(null);
        setMentors([]);
        setUsers([]);
        setSessionRequests([]);
        setReviews([]);
        setReports([]);
        setPlatformFeedback([]);
        setMentorPublicSessions([]);
        setFlaggedMessagesList([]);
        setNotifications([]);
        setContactCache({});
        setAuthTimedOut(false);
        setAuthLoading(false);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setAuthUser(session.user);
        setAuthTimedOut(false);
      }
    });

    return () => {
      mounted = false;
      clearTimeout(safetyTimer);
      subscription?.unsubscribe();
    };
  }, []);

  // Effect 2: Load user profile & database tables ONCE per signed-in user id
  const authUserId = authUser?.id || null;
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const hydratedUserIdRef = useRef(null);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;
    if (!authUserId) {
      hydratedUserIdRef.current = null;
      return;
    }
    if (hydratedUserIdRef.current === authUserId) {
      setAuthLoading(false);
      return;
    }
    hydratedUserIdRef.current = authUserId;

    let cancelled = false;
    const safetyTimer = setTimeout(() => {
      if (!cancelled) {
        setAuthTimedOut(true);
        setAuthLoading(false);
      }
    }, 10000);

    hydrateUserFromSupabase(authUserRef.current)
      .catch((err) => {
        console.error('Failed to load user data from Supabase:', err);
        hydratedUserIdRef.current = null;
      })
      .finally(() => {
        clearTimeout(safetyTimer);
        if (!cancelled) {
          setAuthLoading(false);
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(safetyTimer);
    };
  }, [authUserId, hydrateUserFromSupabase]);

  // Mark data version updated in storage
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.DATA_VERSION, DATA_VERSION);
  }, []);

  // Save offline-fallback changes to localStorage (skip auth/mentors/sessions/notifications when Supabase is active)
  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (currentUser) {
      localStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(currentUser));
    } else {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    }
  }, [currentUser]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));
  }, [users]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.MENTORS, JSON.stringify(mentors));
  }, [mentors]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.SESSION_REQUESTS, JSON.stringify(sessionRequests));
  }, [sessionRequests]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.REVIEWS, JSON.stringify(reviews));
  }, [reviews]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(reports));
  }, [reports]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifications));
  }, [notifications]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.MENTOR_FEEDBACK, JSON.stringify(mentorFeedbacks));
  }, [mentorFeedbacks]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEYS.PLATFORM_FEEDBACK, JSON.stringify(platformFeedback));
  }, [platformFeedback]);

  // Auth: Log in
  const logIn = async (email, password) => {
    const cleanEmail = (email || '').trim().toLowerCase();

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (error) {
        throw new Error(error.message || 'Invalid email or password.');
      }

      hydratedUserIdRef.current = data.user.id;
      setAuthUser(data.user);
      const hydrated = await hydrateUserFromSupabase(data.user);
      setAuthLoading(false);
      return hydrated;
    }

    // Offline mock fallback
    const found = users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!found) {
      throw new Error('No user found with this university email.');
    }
    setCurrentUser(found);
    return found;
  };

  // Auth: Sign up (supports signUp(fullName, email, password) or signUp({ name/fullName, email, password }))
  const signUp = async (fullNameOrObj, emailArg, passwordArg) => {
    const { fullName, email, password } =
      typeof fullNameOrObj === 'object' && fullNameOrObj !== null
        ? {
          fullName: fullNameOrObj.fullName || fullNameOrObj.name,
          email: fullNameOrObj.email,
          password: fullNameOrObj.password,
        }
        : { fullName: fullNameOrObj, email: emailArg, password: passwordArg };

    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!cleanName) {
      throw new Error('Please enter your full name.');
    }

    if (!validateUniversityEmail(cleanEmail)) {
      throw new Error(NED_EMAIL_ERROR);
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: { full_name: cleanName },
        },
      });

      if (error) {
        throw new Error(error.message || 'Could not create account.');
      }

      // Supabase returns empty identities array when email is already registered and confirmation is on
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new Error('An account with this email already exists.');
      }

      const authUser = data?.user;
      if (!authUser) {
        throw new Error('Sign up did not return a user record.');
      }

      // Insert into profiles table (ignore 23505 if a DB trigger already created the row)
      const { error: profileError } = await supabase
        .from('profiles')
        .insert({
          id: authUser.id,
          full_name: cleanName,
          email: cleanEmail,
          role: 'student',
        });

      if (profileError && profileError.code !== '23505') {
        throw new Error(profileError.message || 'Could not save user profile.');
      }

      if (data.session) {
        hydratedUserIdRef.current = authUser.id;
        setAuthUser(authUser);
        const hydrated = await hydrateUserFromSupabase(authUser);
        setAuthLoading(false);
        return hydrated;
      }

      return {
        id: authUser.id,
        name: cleanName,
        full_name: cleanName,
        email: cleanEmail,
        role: 'student',
        mentorStatus: null,
        rejectionReason: null,
        requiresEmailConfirmation: true,
      };
    }

    // Offline mock fallback
    const existing = users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (existing) {
      throw new Error('An account with this university email already exists.');
    }

    const newUser = {
      id: `u-${Date.now()}`,
      name: cleanName,
      full_name: cleanName,
      email: cleanEmail,
      role: 'student',
      mentorStatus: null,
      rejectionReason: null,
      avatar: DEFAULT_AVATAR,
    };

    setUsers((prev) => [...prev, newUser]);
    setCurrentUser(newUser);
    return newUser;
  };

  const loginAs = (userId) => {
    if (isSupabaseConfigured) return;
    const found = users.find((u) => u.id === userId);
    if (found) {
      setCurrentUser(found);
    }
  };

  const logout = async () => {
    if (isSupabaseConfigured && supabase) {
      hydratedUserIdRef.current = null;
      setAuthUser(null);
      await supabase.auth.signOut();
      setCurrentUser(null);
      setMentors([]);
      setUsers([]);
      setSessionRequests([]);
      setReviews([]);
      setReports([]);
      setPlatformFeedback([]);
      setMentorPublicSessions([]);
      setFlaggedMessagesList([]);
      setNotifications([]);
      setContactCache({});
      return;
    }
    setCurrentUser(null);
  };

  const logOut = logout;

  // Mentors query helpers: Excludes suspended mentors per Phase 5 Rule
  const getApprovedMentors = () => {
    return mentors.filter((m) => m.status === 'approved' && !m.suspended);
  };

  const getAllApprovedMentors = () => {
    return mentors.filter((m) => m.status === 'approved');
  };

  const getMentorById = (mentorId) => {
    return mentors.find((m) => m.id === mentorId) || null;
  };

  const getMentorReviews = (mentorId) => {
    return reviews.filter((r) => r.mentorId === mentorId);
  };

  const getMentorStats = (mentorOrId) => {
    const mentorObj =
      typeof mentorOrId === 'object' && mentorOrId !== null
        ? mentorOrId
        : mentors.find((m) => m.id === mentorOrId);
    return computeMentorStats(mentorObj, reviews, sessionRequests);
  };

  const getMentorSessions = (mentorId) => {
    if (isSupabaseConfigured) {
      return mentorPublicSessions.filter((s) => s.mentorId === mentorId);
    }
    return sessionRequests.filter(
      (s) => s.mentorId === mentorId && s.status === 'completed'
    );
  };

  const getMentorStatusForUser = (userId) => {
    if (!userId) return null;
    const mentorRecord = mentors.find(
      (m) => m.id === userId || m.userId === userId || (currentUser?.id === userId && m.email === currentUser?.email)
    );
    if (mentorRecord) return mentorRecord.status;
    if (currentUser?.id === userId && currentUser.mentorStatus) {
      return currentUser.mentorStatus;
    }
    return null;
  };

  const getMentorForUser = (userId) => {
    if (!userId) return null;
    return (
      mentors.find(
        (m) => m.id === userId || m.userId === userId || (currentUser?.id === userId && m.email === currentUser?.email)
      ) || null
    );
  };

  // Mentor apply & approval
  const applyAsMentor = async (applicationData) => {
    if (!currentUser) throw new Error('Must be logged in to apply as a mentor.');

    if (isSupabaseConfigured && supabase) {
      const payload = {
        id: currentUser.id,
        year: parseInt(applicationData.year, 10),
        department: applicationData.department,
        gpa: parseFloat(applicationData.gpa),
        subjects: applicationData.subjects,
        bio: applicationData.bio,
        availability: applicationData.availability,
        status: 'pending',
        rejection_reason: null,
      };

      const { data, error } = await supabase
        .from('mentors')
        .upsert(payload, { onConflict: 'id' })
        .select()
        .single();

      if (error) {
        throw new Error(error.message || 'Could not submit mentor application.');
      }

      const mapped = mapSupabaseMentor(data, currentUser.name);

      setCurrentUser((prev) =>
        prev
          ? {
            ...prev,
            mentorStatus: 'pending',
            rejectionReason: null,
            rejectReason: null,
          }
          : prev
      );

      await fetchMentors();
      return mapped;
    }

    // Offline mock fallback
    const existingIndex = mentors.findIndex(
      (m) => m.userId === currentUser.id || m.email === currentUser.email
    );

    const newMentorObj = {
      id: existingIndex >= 0 ? mentors[existingIndex].id : `m-${Date.now()}`,
      userId: currentUser.id,
      name: currentUser.name,
      email: currentUser.email,
      rating: null,
      reviewCount: 0,
      ratingCount: 0,
      hoursTaught: 0,
      sessionsCount: 0,
      responseTime: "< 30 mins",
      badges: ["New Mentor"],
      isNew: true,
      status: 'pending',
      rejectionReason: null,
      rejectReason: null,
      appliedAt: new Date().toISOString(),
      avatar: currentUser.avatar || DEFAULT_AVATAR,
      suspended: false,
      resources: [],
      ...applicationData,
    };

    if (existingIndex >= 0) {
      setMentors((prev) => {
        const copy = [...prev];
        copy[existingIndex] = newMentorObj;
        return copy;
      });
    } else {
      setMentors((prev) => [newMentorObj, ...prev]);
    }

    return newMentorObj;
  };

  const resetMentorApplication = (mentorId) => {
    if (isSupabaseConfigured) return;
    setMentors((prev) => prev.filter((m) => m.id !== mentorId && m.userId !== currentUser?.id));
  };

  const approveMentor = async (mentorId) => {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('mentors')
        .update({ status: 'approved', rejection_reason: null })
        .eq('id', mentorId);

      if (error) {
        throw new Error(error.message || 'Failed to approve mentor application.');
      }

      await fetchMentors();

      addNotification({
        userId: mentorId,
        title: 'Mentor Application Approved!',
        message: 'Congratulations! Your mentor profile has been approved and is now live.',
        type: 'mentor_approved',
        link: '/dashboard',
      });
      return;
    }

    // Offline mock fallback
    let applicantUserId = null;
    setMentors((prev) =>
      prev.map((m) => {
        if (m.id === mentorId) {
          applicantUserId = m.userId;
          return { ...m, status: 'approved', rejectionReason: null, rejectReason: null };
        }
        return m;
      })
    );

    setUsers((prev) =>
      prev.map((u) => {
        const isMatched = mentors.some((m) => m.id === mentorId && (m.userId === u.id || m.email === u.email));
        return isMatched ? { ...u, role: 'mentor' } : u;
      })
    );

    if (applicantUserId) {
      addNotification({
        userId: applicantUserId,
        title: 'Mentor Application Approved!',
        message: 'Congratulations! Your mentor profile has been approved and is now live.',
        type: 'mentor_approved',
        link: '/dashboard',
      });
    }
  };

  const rejectMentor = async (mentorId, reason = '') => {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('mentors')
        .update({ status: 'rejected', rejection_reason: reason })
        .eq('id', mentorId);

      if (error) {
        throw new Error(error.message || 'Failed to reject mentor application.');
      }

      await fetchMentors();

      addNotification({
        userId: mentorId,
        title: 'Application Update',
        message: `Your mentor application was not approved: ${reason}`,
        type: 'mentor_rejected',
        link: '/become-a-mentor',
      });
      return;
    }

    // Offline mock fallback
    let applicantUserId = null;
    setMentors((prev) =>
      prev.map((m) => {
        if (m.id === mentorId) {
          applicantUserId = m.userId;
          return { ...m, status: 'rejected', rejectionReason: reason, rejectReason: reason };
        }
        return m;
      })
    );

    if (applicantUserId) {
      addNotification({
        userId: applicantUserId,
        title: 'Application Update',
        message: `Your mentor application was not approved: ${reason}`,
        type: 'mentor_rejected',
        link: '/become-a-mentor',
      });
    }
  };

  // Phase 5: Suspend/Unsuspend mentor toggle
  const suspendMentor = async (mentorId, suspended) => {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('mentors')
        .update({ suspended })
        .eq('id', mentorId);
      if (error) {
        toast.error(error.message || 'Could not update mentor visibility.');
        return;
      }
    }
    setMentors((prev) =>
      prev.map((m) => (m.id === mentorId ? { ...m, suspended } : m))
    );
  };

  // Phase 5: Update mentor weekly availability
  const updateAvailability = async (mentorId, newAvailability) => {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('mentors')
        .update({ availability: newAvailability })
        .eq('id', mentorId);
      if (error) {
        console.error('Failed to update availability in Supabase:', error);
      }
    }
    setMentors((prev) =>
      prev.map((m) => (m.id === mentorId ? { ...m, availability: newAvailability } : m))
    );
  };

  // Phase 5: Study Resources (Add & Delete) backed by Supabase `resources` table
  const addResource = async (mentorId, { title, link, url, subject }) => {
    const cleanUrl = (url || link || '').trim();
    const cleanTitle = (title || '').trim();

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('resources')
        .insert({
          mentor_id: mentorId,
          title: cleanTitle,
          url: cleanUrl,
          subject,
        })
        .select()
        .single();

      if (error) {
        toast.error(error.message || 'Could not add study resource.');
        throw new Error(error.message || 'Could not add study resource.');
      }

      const mapped = {
        id: data.id,
        mentorId: data.mentor_id,
        title: data.title,
        url: data.url,
        link: data.url,
        subject: data.subject,
        createdAt: data.created_at,
      };

      setMentors((prev) =>
        prev.map((m) =>
          m.id === mentorId
            ? { ...m, resources: [mapped, ...(m.resources || [])] }
            : m
        )
      );
      return mapped;
    }

    const newRes = {
      id: `res-${Date.now()}`,
      title: cleanTitle,
      link: cleanUrl,
      url: cleanUrl,
      subject,
      createdAt: new Date().toISOString(),
    };

    setMentors((prev) =>
      prev.map((m) => {
        if (m.id === mentorId) {
          return {
            ...m,
            resources: [...(m.resources || []), newRes],
          };
        }
        return m;
      })
    );
    return newRes;
  };

  const deleteResource = async (mentorId, resourceId) => {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('resources')
        .delete()
        .eq('id', resourceId);

      if (error) {
        toast.error(error.message || 'Could not delete resource.');
        throw new Error(error.message || 'Could not delete resource.');
      }
    }

    setMentors((prev) =>
      prev.map((m) => {
        if (m.id === mentorId) {
          return {
            ...m,
            resources: (m.resources || []).filter((r) => r.id !== resourceId),
          };
        }
        return m;
      })
    );
  };

  // Notifications Helper (inserts into Supabase notifications table when configured)
  const addNotification = async ({ userId, title, message, body, type = 'info', link = '/sessions' }) => {
    const content = body ?? message ?? '';

    if (isSupabaseConfigured && supabase) {
      if (!userId) return null;
      try {
        const { data, error } = await supabase
          .from('notifications')
          .insert({
            user_id: userId,
            title,
            body: content,
            link,
            read: false,
          })
          .select()
          .maybeSingle();

        if (error) {
          console.error('Failed to insert notification:', error);
          return null;
        }

        const mapped = data
          ? mapSupabaseNotification(data)
          : {
            id: `notif-${Date.now()}`,
            userId,
            title,
            message: content,
            body: content,
            type: type || inferNotificationType(title, content),
            link,
            createdAt: new Date().toISOString(),
            read: false,
          };

        if (userId === currentUser?.id) {
          setNotifications((prev) => [mapped, ...prev]);
        }
        return mapped;
      } catch (err) {
        console.error('Unexpected error adding notification:', err);
        return null;
      }
    }

    // Offline mock fallback
    const newNotif = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      userId,
      title,
      message: content,
      body: content,
      type,
      link,
      createdAt: new Date().toISOString(),
      read: false,
    };
    setNotifications((prev) => [newNotif, ...prev]);
    return newNotif;
  };

  const markNotificationsRead = async () => {
    if (!currentUser) return;

    setNotifications((prev) =>
      prev.map((n) => (n.userId === currentUser.id ? { ...n, read: true } : n))
    );

    if (isSupabaseConfigured && supabase) {
      try {
        const { error } = await supabase
          .from('notifications')
          .update({ read: true })
          .eq('user_id', currentUser.id)
          .eq('read', false);

        if (error) {
          console.error('Failed to mark notifications read:', error);
          toast.error('Could not update notification status.');
        }
      } catch (err) {
        console.error('Unexpected error marking notifications read:', err);
      }
    }
  };

  // User Sessions query: student sees own requests, mentor sees received
  const getUserSessions = (userId) => {
    if (!userId) return [];
    const userMentor = mentors.find(
      (m) => m.id === userId || m.userId === userId || (currentUser?.id === userId && m.email && m.email === currentUser?.email)
    );
    const mentorId = userMentor?.id;

    return sessionRequests.filter(
      (s) => s.studentId === userId || s.mentorId === userId || (mentorId && s.mentorId === mentorId)
    );
  };

  // Session Management Actions
  const createSessionRequest = async (requestData) => {
    if (!currentUser) throw new Error('Must be logged in to request a session.');

    const mentorObj = mentors.find((m) => m.id === requestData.mentorId);

    if (
      currentUser.id === requestData.mentorId ||
      currentUser.id === mentorObj?.userId ||
      (mentorObj?.email && currentUser.email === mentorObj.email)
    ) {
      throw new Error(
        'You cannot request a session with yourself. Please log in with a student account to test session booking.'
      );
    }

    // Duplicate pending request check (same student, mentor, subject, preferredSlot, status='requested')
    const duplicateLocal = sessionRequests.find(
      (req) =>
        req.studentId === currentUser.id &&
        req.mentorId === requestData.mentorId &&
        req.subject === requestData.subject &&
        req.preferredSlot === requestData.preferredSlot &&
        req.status === 'requested'
    );

    if (duplicateLocal) {
      throw new Error(
        `You already have an active request for ${requestData.preferredSlot} (${requestData.subject}). Check 'My Sessions' to view status.`
      );
    }

    const duration = Math.max(60, parseInt(requestData.durationMinutes, 10) || 60);

    if (isSupabaseConfigured && supabase) {
      // Also check Supabase directly for duplicate pending request
      const { data: dupRows } = await supabase
        .from('session_requests')
        .select('id')
        .eq('student_id', currentUser.id)
        .eq('mentor_id', requestData.mentorId)
        .eq('subject', requestData.subject)
        .eq('preferred_slot', requestData.preferredSlot)
        .eq('status', 'requested')
        .limit(1);

      if (Array.isArray(dupRows) && dupRows.length > 0) {
        throw new Error(
          `You already have an active request for ${requestData.preferredSlot} (${requestData.subject}). Check 'My Sessions' to view status.`
        );
      }

      const { data, error } = await supabase
        .from('session_requests')
        .insert({
          student_id: currentUser.id,
          mentor_id: requestData.mentorId,
          subject: requestData.subject,
          preferred_slot: requestData.preferredSlot,
          description: requestData.description,
          status: 'requested',
          duration_minutes: duration,
        })
        .select()
        .single();

      if (error) {
        throw new Error(error.message || 'Could not submit session request.');
      }

      // Seed initial description as the first thread message
      if (requestData.description?.trim()) {
        const { error: msgErr } = await supabase.from('messages').insert({
          request_id: data.id,
          sender_id: currentUser.id,
          body: requestData.description.trim(),
          flagged: hasSensitiveContent(requestData.description),
          is_system: false,
        });
        if (msgErr) {
          console.error('Failed to insert initial session message:', msgErr);
        }
      }

      await addNotification({
        userId: requestData.mentorId,
        title: 'New Session Request',
        body: `${currentUser.name} requested a ${duration}m session on ${requestData.subject}.`,
        type: 'session_requested',
        link: '/sessions',
      });

      await fetchSessions({ silent: true });

      return mapSupabaseSession(
        data,
        {
          [currentUser.id]: currentUser.name,
          [requestData.mentorId]: mentorObj?.name || requestData.mentorName || 'NED Mentor',
        },
        []
      );
    }

    // Offline mock fallback
    const initialMsg = {
      id: `msg-${Date.now()}`,
      senderId: currentUser.id,
      senderName: currentUser.name,
      text: requestData.description,
      flagged: hasSensitiveContent(requestData.description),
      createdAt: new Date().toISOString(),
    };

    const newRequest = {
      id: `r-${Date.now()}`,
      studentId: currentUser.id,
      studentName: currentUser.name || 'Junior Student',
      studentEmail: currentUser.email,
      studentPhone: currentUser.phone || null,
      studentAvatar: currentUser.avatar,
      mentorId: requestData.mentorId,
      mentorName: mentorObj?.name || requestData.mentorName || 'Senior Mentor',
      mentorEmail: mentorObj?.email,
      mentorPhone: mentorObj?.phone || null,
      mentorAvatar: mentorObj?.avatar,
      subject: requestData.subject,
      preferredSlot: requestData.preferredSlot,
      description: requestData.description,
      status: 'requested',
      confirmedTime: null,
      durationMinutes: duration,
      meetingLink: null,
      isGroupSession: !!requestData.isGroupSession,
      createdAt: new Date().toISOString(),
      feedbackGiven: false,
      messages: [initialMsg],
    };

    setSessionRequests((prev) => [newRequest, ...prev]);

    if (mentorObj?.userId) {
      addNotification({
        userId: mentorObj.userId,
        title: 'New Session Request',
        message: `${currentUser.name} requested a ${duration}m session on ${requestData.subject}.`,
        type: 'session_requested',
        link: '/sessions',
      });
    }

    return newRequest;
  };

  // Supports both acceptRequest(id, { confirmedTime, durationMinutes, note, meetingLink })
  // and acceptRequest(id, meetingLink, confirmedTime, durationMinutes, note)
  const acceptRequest = async (
    requestId,
    optionsOrMeetLink,
    timeArg,
    durationArg,
    noteArg
  ) => {
    const isObj = typeof optionsOrMeetLink === 'object' && optionsOrMeetLink !== null;
    const confirmedTime = isObj ? optionsOrMeetLink.confirmedTime : timeArg;
    const durationMinutes = Math.max(
      60,
      parseInt(isObj ? optionsOrMeetLink.durationMinutes : durationArg, 10) || 60
    );
    const note = isObj ? optionsOrMeetLink.note || '' : noteArg || '';
    const meetingLink =
      (isObj ? optionsOrMeetLink.meetingLink : optionsOrMeetLink) ||
      generatePlatformMeetingLink();

    const formattedTime = confirmedTime
      ? new Date(confirmedTime).toLocaleString()
      : 'Scheduled time';
    const systemBody = `Session confirmed for ${formattedTime} (${durationMinutes} mins). Meeting link: ${meetingLink}`;

    const targetReq = sessionRequests.find((r) => r.id === requestId);

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('session_requests')
        .update({
          status: 'accepted',
          confirmed_time: confirmedTime,
          duration_minutes: durationMinutes,
          meeting_link: meetingLink,
        })
        .eq('id', requestId);

      if (error) {
        toast.error(error.message || 'Could not accept session request.');
        throw new Error(error.message || 'Could not accept session request.');
      }

      const messagesToInsert = [
        {
          request_id: requestId,
          sender_id: currentUser.id,
          body: systemBody,
          flagged: false,
          is_system: true,
        },
      ];
      if (note && note.trim()) {
        messagesToInsert.push({
          request_id: requestId,
          sender_id: currentUser.id,
          body: note.trim(),
          flagged: hasSensitiveContent(note),
          is_system: false,
        });
      }

      const { error: msgErr } = await supabase.from('messages').insert(messagesToInsert);
      if (msgErr) {
        console.error('Failed to insert confirmation system message:', msgErr);
      }

      if (targetReq?.studentId) {
        await addNotification({
          userId: targetReq.studentId,
          title: 'Session Accepted!',
          body: 'Your mentor accepted the session. Meeting link generated.',
          type: 'session_accepted',
          link: '/sessions',
        });
      }

      await fetchSessions({ silent: true });
      return;
    }

    // Offline mock fallback
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: systemBody,
      createdAt: new Date().toISOString(),
    };

    let studentTargetId = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          studentTargetId = req.studentId;
          const updatedMessages = [...(req.messages || []), systemMsg];
          if (note && note.trim()) {
            updatedMessages.push({
              id: `msg-note-${Date.now()}`,
              senderId: currentUser.id,
              senderName: currentUser.name,
              text: note.trim(),
              flagged: hasSensitiveContent(note),
              createdAt: new Date().toISOString(),
            });
          }
          return {
            ...req,
            status: 'accepted',
            confirmedTime,
            durationMinutes,
            meetingLink,
            messages: updatedMessages,
          };
        }
        return req;
      })
    );

    if (studentTargetId) {
      addNotification({
        userId: studentTargetId,
        title: 'Session Accepted!',
        message: 'Your mentor accepted the session. Meeting link generated.',
        type: 'session_accepted',
        link: '/sessions',
      });
    }
  };

  const declineRequest = async (requestId, reasonOrObj) => {
    const reason =
      typeof reasonOrObj === 'object' && reasonOrObj !== null
        ? reasonOrObj.reason || ''
        : reasonOrObj || '';
    const systemBody = `Request declined by mentor: ${reason}`;
    const targetReq = sessionRequests.find((r) => r.id === requestId);

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('session_requests')
        .update({
          status: 'cancelled',
          cancelled_by: currentUser.id,
          cancel_reason: reason,
        })
        .eq('id', requestId);

      if (error) {
        toast.error(error.message || 'Could not decline session request.');
        throw new Error(error.message || 'Could not decline session request.');
      }

      await supabase.from('messages').insert({
        request_id: requestId,
        sender_id: currentUser.id,
        body: systemBody,
        flagged: false,
        is_system: true,
      });

      if (targetReq?.studentId) {
        await addNotification({
          userId: targetReq.studentId,
          title: 'Session Request Declined',
          body: `Your request was declined: ${reason}`,
          type: 'session_declined',
          link: '/sessions',
        });
      }

      await fetchSessions({ silent: true });
      return;
    }

    // Offline mock fallback
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: systemBody,
      createdAt: new Date().toISOString(),
    };

    let studentTargetId = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          studentTargetId = req.studentId;
          return {
            ...req,
            status: 'cancelled',
            cancelledBy: currentUser.name,
            cancelReason: reason,
            messages: [...(req.messages || []), systemMsg],
          };
        }
        return req;
      })
    );

    if (studentTargetId) {
      addNotification({
        userId: studentTargetId,
        title: 'Session Request Declined',
        message: `Your request was declined: ${reason}`,
        type: 'session_declined',
        link: '/sessions',
      });
    }
  };

  const rescheduleSession = async (requestId, timeOrObj, reasonArg) => {
    const isObj = typeof timeOrObj === 'object' && timeOrObj !== null;
    const newTime = isObj ? timeOrObj.newTime : timeOrObj;
    const reason = isObj ? timeOrObj.reason || '' : reasonArg || '';
    const systemBody = `Session rescheduled by ${currentUser.name} to ${new Date(newTime).toLocaleString()}. Reason: ${reason}`;
    const targetReq = sessionRequests.find((r) => r.id === requestId);

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('session_requests')
        .update({ confirmed_time: newTime })
        .eq('id', requestId);

      if (error) {
        toast.error(error.message || 'Could not reschedule session.');
        throw new Error(error.message || 'Could not reschedule session.');
      }

      await supabase.from('messages').insert({
        request_id: requestId,
        sender_id: currentUser.id,
        body: systemBody,
        flagged: false,
        is_system: true,
      });

      const notifyTargetId = targetReq
        ? targetReq.studentId === currentUser.id
          ? targetReq.mentorId
          : targetReq.studentId
        : null;

      if (notifyTargetId) {
        await addNotification({
          userId: notifyTargetId,
          title: 'Session Rescheduled',
          body: `${currentUser.name} rescheduled the session: ${reason}`,
          type: 'session_rescheduled',
          link: '/sessions',
        });
      }

      await fetchSessions({ silent: true });
      return;
    }

    // Offline mock fallback
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: systemBody,
      createdAt: new Date().toISOString(),
    };

    let notifyTargetId = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          notifyTargetId = req.studentId === currentUser.id ? req.mentorId : req.studentId;
          return {
            ...req,
            confirmedTime: newTime,
            messages: [...(req.messages || []), systemMsg],
          };
        }
        return req;
      })
    );

    if (notifyTargetId) {
      addNotification({
        userId: notifyTargetId,
        title: 'Session Rescheduled',
        message: `${currentUser.name} rescheduled the session: ${reason}`,
        type: 'session_rescheduled',
        link: '/sessions',
      });
    }
  };

  const cancelSession = async (requestId, reasonOrObj) => {
    const reason =
      typeof reasonOrObj === 'object' && reasonOrObj !== null
        ? reasonOrObj.reason || ''
        : reasonOrObj || '';
    const systemBody = `Session cancelled by ${currentUser.name}: ${reason}`;
    const targetReq = sessionRequests.find((r) => r.id === requestId);

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('session_requests')
        .update({
          status: 'cancelled',
          cancelled_by: currentUser.id,
          cancel_reason: reason,
        })
        .eq('id', requestId);

      if (error) {
        toast.error(error.message || 'Could not cancel session.');
        throw new Error(error.message || 'Could not cancel session.');
      }

      await supabase.from('messages').insert({
        request_id: requestId,
        sender_id: currentUser.id,
        body: systemBody,
        flagged: false,
        is_system: true,
      });

      const notifyTargetId = targetReq
        ? targetReq.studentId === currentUser.id
          ? targetReq.mentorId
          : targetReq.studentId
        : null;

      if (notifyTargetId) {
        await addNotification({
          userId: notifyTargetId,
          title: 'Session Cancelled',
          body: `${currentUser.name} cancelled the session: ${reason}`,
          type: 'session_cancelled',
          link: '/sessions',
        });
      }

      await fetchSessions({ silent: true });
      return;
    }

    // Offline mock fallback
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: systemBody,
      createdAt: new Date().toISOString(),
    };

    let notifyTargetId = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          notifyTargetId = req.studentId === currentUser.id ? req.mentorId : req.studentId;
          return {
            ...req,
            status: 'cancelled',
            cancelledBy: currentUser.name,
            cancelReason: reason,
            messages: [...(req.messages || []), systemMsg],
          };
        }
        return req;
      })
    );

    if (notifyTargetId) {
      addNotification({
        userId: notifyTargetId,
        title: 'Session Cancelled',
        message: `${currentUser.name} cancelled the session: ${reason}`,
        type: 'session_cancelled',
        link: '/sessions',
      });
    }
  };

  const completeSession = async (requestId) => {
    const targetReq = sessionRequests.find((r) => r.id === requestId);

    if (targetReq && currentUser && targetReq.mentorId !== currentUser.id && currentUser.role !== 'mentor') {
      const msg = 'Only the mentor can mark a session as completed.';
      toast.error(msg);
      throw new Error(msg);
    }

    const systemBody =
      'Session marked as completed. Both student and mentor are eligible to submit feedback.';

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('session_requests')
        .update({ status: 'completed' })
        .eq('id', requestId);

      if (error) {
        toast.error(error.message || 'Could not mark session as completed.');
        throw new Error(error.message || 'Could not mark session as completed.');
      }

      await supabase.from('messages').insert({
        request_id: requestId,
        sender_id: currentUser.id,
        body: systemBody,
        flagged: false,
        is_system: true,
      });

      if (targetReq?.studentId) {
        await addNotification({
          userId: targetReq.studentId,
          title: 'Session Completed: Leave Feedback',
          body: 'Your session has finished. Please rate your mentor and share feedback!',
          type: 'feedback_due',
          link: '/sessions',
        });
      }

      await Promise.all([
        fetchSessions({ silent: true }),
        fetchMentors(),
        fetchMentorPublicSessions(),
      ]);
      toast.success('Session marked as completed. Volunteer hours updated.');
      return;
    }

    // Offline mock fallback
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: systemBody,
      createdAt: new Date().toISOString(),
    };

    let studentIdToNotify = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          studentIdToNotify = req.studentId;
          return {
            ...req,
            status: 'completed',
            completedAt: new Date().toISOString(),
            messages: [...(req.messages || []), systemMsg],
          };
        }
        return req;
      })
    );

    if (studentIdToNotify) {
      addNotification({
        userId: studentIdToNotify,
        title: 'Session Completed: Leave Feedback',
        message: 'Your session has finished. Please rate your mentor and share feedback!',
        type: 'feedback_due',
        link: '/sessions',
      });
    }
  };

  // Messages: Load thread for a session request
  const getThread = useCallback(
    async (requestId, { silent = false } = {}) => {
      if (!requestId) return [];

      if (!isSupabaseConfigured || !supabase) {
        const sess = sessionRequestsRef.current.find((s) => s.id === requestId);
        return sess?.messages || [];
      }

      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('request_id', requestId)
          .order('created_at', { ascending: true });

        if (error) {
          if (!silent) {
            toast.error(error.message || 'Could not load messages.');
          }
          throw new Error(error.message || 'Could not load messages.');
        }

        const rows = Array.isArray(data) ? data : [];
        const senderIds = rows.map((r) => r.sender_id).filter(Boolean);
        const namesById = await fetchPublicProfileNames(senderIds);
        const mapped = rows.map((row) => mapSupabaseMessage(row, namesById));

        setSessionRequests((prev) =>
          prev.map((req) => (req.id === requestId ? { ...req, messages: mapped } : req))
        );

        return mapped;
      } catch (err) {
        if (!silent) {
          console.error('Failed to load thread:', err);
        }
        throw err;
      }
    },
    []
  );

  // Messages: Send a message with client-side keyword + phone number detection
  const sendMessage = async (requestId, { text, body, flagged = false }) => {
    const content = (text ?? body ?? '').trim();
    if (!content || !currentUser) return null;

    const isFlagged = Boolean(flagged) || hasSensitiveContent(content);
    const targetReq = sessionRequests.find((r) => r.id === requestId);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('messages')
        .insert({
          request_id: requestId,
          sender_id: currentUser.id,
          body: content,
          flagged: isFlagged,
          is_system: false,
        })
        .select()
        .single();

      if (error) {
        toast.error(error.message || 'Could not send message.');
        throw new Error(error.message || 'Could not send message.');
      }

      const mapped = mapSupabaseMessage(data, { [currentUser.id]: currentUser.name });

      setSessionRequests((prev) =>
        prev.map((req) =>
          req.id === requestId
            ? { ...req, messages: [...(req.messages || []), mapped] }
            : req
        )
      );

      const targetUserId = targetReq
        ? targetReq.studentId === currentUser.id
          ? targetReq.mentorId
          : targetReq.studentId
        : null;

      if (targetUserId) {
        await addNotification({
          userId: targetUserId,
          title: `Message from ${currentUser.name.split(' ')[0]}`,
          body: content.slice(0, 80),
          type: 'new_message',
          link: '/sessions',
        });
      }

      return mapped;
    }

    // Offline mock fallback
    const newMsg = {
      id: `msg-${Date.now()}`,
      senderId: currentUser.id,
      senderName: currentUser.name,
      text: content,
      body: content,
      flagged: isFlagged,
      createdAt: new Date().toISOString(),
    };

    let targetUserId = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          targetUserId = req.studentId === currentUser.id ? req.mentorId : req.studentId;
          return {
            ...req,
            messages: [...(req.messages || []), newMsg],
          };
        }
        return req;
      })
    );

    if (targetUserId) {
      addNotification({
        userId: targetUserId,
        title: `Message from ${currentUser.name.split(' ')[0]}`,
        message: content.slice(0, 80),
        type: 'new_message',
        link: '/sessions',
      });
    }

    return newMsg;
  };

  const submitStudentFeedback = async (
    sessionIdOrData,
    optionalData = {}
  ) => {
    // Support either submitStudentFeedback(sessionId, data) or submitStudentFeedback({ sessionId, ... })
    const payload =
      typeof sessionIdOrData === 'object' && sessionIdOrData !== null
        ? sessionIdOrData
        : { sessionId: sessionIdOrData, ...optionalData };

    const {
      sessionId,
      teachingRating = 5,
      clarityRating = 5,
      punctualityRating = 5,
      overallRating = 5,
      comment = '',
      platformRating = 5,
      platformSuggestion = '',
    } = payload;

    if (!sessionId) {
      throw new Error('Session ID is required to submit feedback.');
    }

    const sess = sessionRequests.find((s) => s.id === sessionId);
    const mentorId = payload.mentorId || sess?.mentorId;
    if (!mentorId) {
      throw new Error('Mentor ID could not be identified for this session.');
    }

    if (sess && sess.feedbackGiven) {
      throw new Error('You have already submitted a review for this session.');
    }

    const avgRating = Number(
      ((teachingRating + clarityRating + punctualityRating + overallRating) / 4).toFixed(1)
    );
    const reviewerName = formatReviewerName(currentUser?.name || sess?.studentName || 'Student');
    const cleanComment = (comment || '').trim();
    const cleanPlatformComment =
      (platformSuggestion && platformSuggestion.trim().length > 0)
        ? platformSuggestion.trim()
        : cleanComment.slice(0, 160) || 'Helpful and structured peer session.';

    if (isSupabaseConfigured && supabase) {
      if (!currentUser) {
        throw new Error('You must be signed in to submit a review.');
      }

      // 1. Insert review row (RLS enforces student owns this completed session; session_id is unique)
      const { data: reviewRow, error: revErr } = await supabase
        .from('reviews')
        .insert({
          session_id: sessionId,
          mentor_id: mentorId,
          student_id: currentUser.id,
          rating: avgRating,
          comment: cleanComment,
          reviewer_name: reviewerName,
        })
        .select()
        .single();

      if (revErr) {
        if (revErr.code === '23505') {
          throw new Error('You have already submitted a review for this session.');
        }
        if (revErr.code === '42501') {
          throw new Error(
            'Review could not be published. Reviews are only allowed for your own completed sessions.'
          );
        }
        throw new Error(revErr.message || 'Could not publish your review. Please try again.');
      }

      // 2. Mark session_requests.feedback_given = true
      const { error: sessErr } = await supabase
        .from('session_requests')
        .update({ feedback_given: true })
        .eq('id', sessionId);

      if (sessErr) {
        console.error('Failed to update feedback_given on session_requests:', sessErr);
      }

      // 3. Insert platform part into platform_feedback
      const { error: pfErr } = await supabase.from('platform_feedback').insert({
        user_id: currentUser.id,
        rating: Number(platformRating) || 5,
        comment: cleanPlatformComment,
      });

      if (pfErr) {
        console.error('Failed to insert platform_feedback:', pfErr);
      }

      // 4. Notify mentor
      await addNotification({
        userId: mentorId,
        title: 'New Student Review Received',
        body: `${reviewerName} gave you ${avgRating}★ for your recent session!`,
        type: 'feedback_received',
        link: `/mentors/${mentorId}`,
      });

      const mappedReview = {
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

      // Update local state immediately and refresh from DB
      setReviews((prev) => [mappedReview, ...prev.filter((r) => r.id !== mappedReview.id)]);
      setSessionRequests((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, feedbackGiven: true } : s))
      );

      await Promise.all([
        fetchReviews(),
        fetchPlatformFeedback(),
        fetchSessions({ silent: true }),
      ]);

      return mappedReview;
    }

    // Offline mock fallback
    const newReview = {
      id: `v-${Date.now()}`,
      sessionId,
      mentorId,
      studentId: currentUser?.id || sess?.studentId || 'anonymous-student',
      studentName: reviewerName,
      reviewerName,
      rating: avgRating,
      comment: cleanComment,
      platformRating,
      platformSuggestion: (platformSuggestion || '').trim(),
      createdAt: new Date().toISOString(),
    };

    // 1. Append review
    setReviews((prev) => [newReview, ...prev]);

    // 2. Mark session feedbackGiven
    setSessionRequests((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, feedbackGiven: true } : s))
    );

    // 3. Update mentor object rating, reviewCount, ratingCount, isNew
    setMentors((prev) =>
      prev.map((m) => {
        if (m.id === mentorId) {
          const prevCount = m.reviewCount ?? m.ratingCount ?? 0;
          const nextCount = prevCount + 1;
          const currentTotal = (m.rating || 0) * prevCount;
          const newAvg = Number(((currentTotal + avgRating) / nextCount).toFixed(1));
          return {
            ...m,
            rating: newAvg,
            reviewCount: nextCount,
            ratingCount: nextCount,
            isNew: false,
          };
        }
        return m;
      })
    );

    // 4. Append to platform feedback
    const studentUser = currentUser || { name: sess?.studentName || 'Student', department: 'Computer Science', year: 1 };
    const newPlatformEntry = {
      id: `pf-${Date.now()}`,
      name: studentUser.name,
      role: 'Student',
      department: studentUser.department || 'Undergraduate',
      year: studentUser.year || 1,
      rating: Number(platformRating) || 5,
      comment: cleanPlatformComment,
      date: new Date().toISOString(),
    };
    setPlatformFeedback((prev) => [newPlatformEntry, ...prev]);

    // 5. Notify mentor
    const mentorObj = mentors.find((m) => m.id === mentorId);
    if (mentorObj?.userId) {
      addNotification({
        userId: mentorObj.userId,
        title: 'New Student Review Received',
        message: `${reviewerName} gave you ${avgRating}★ for your recent session!`,
        type: 'feedback_received',
        link: `/mentors/${mentorId}`,
      });
    }

    return newReview;
  };

  const submitMentorFeedback = async (
    sessionIdOrData,
    optionalData = {}
  ) => {
    const payload =
      typeof sessionIdOrData === 'object' && sessionIdOrData !== null
        ? sessionIdOrData
        : { sessionId: sessionIdOrData, ...optionalData };

    const {
      sessionId,
      studentExperienceRating = 5,
      studentNote = '',
      platformRating = 5,
      platformSuggestion = '',
    } = payload;

    const cleanComment =
      platformSuggestion && platformSuggestion.trim().length > 0
        ? platformSuggestion.trim()
        : 'Great experience hosting and coordinating through Skill Share.';

    if (isSupabaseConfigured && supabase && currentUser) {
      const { error: pfErr } = await supabase.from('platform_feedback').insert({
        user_id: currentUser.id,
        rating: Number(platformRating) || 5,
        comment: cleanComment,
      });

      if (pfErr) {
        throw new Error(pfErr.message || 'Could not submit feedback.');
      }

      if (sessionId) {
        await supabase
          .from('session_requests')
          .update({ feedback_given: true })
          .eq('id', sessionId);
        setSessionRequests((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, feedbackGiven: true } : s))
        );
      }

      await fetchPlatformFeedback();
      return { sessionId, platformRating, comment: cleanComment };
    }

    const feedback = {
      id: `mf-${Date.now()}`,
      sessionId,
      mentorId: currentUser?.id,
      studentExperienceRating,
      studentNote: (studentNote || '').trim(),
      platformRating,
      platformSuggestion: (platformSuggestion || '').trim(),
      createdAt: new Date().toISOString(),
    };

    setMentorFeedbacks((prev) => [...prev, feedback]);

    if (sessionId) {
      setSessionRequests((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, feedbackGiven: true } : s))
      );
    }

    if (platformSuggestion || platformRating) {
      const mentorUser = currentUser || { name: 'Senior Mentor', department: 'Engineering', year: 4 };
      const newPlatformEntry = {
        id: `pf-${Date.now()}`,
        name: mentorUser.name,
        role: 'Mentor',
        department: mentorUser.department || 'Engineering',
        year: mentorUser.year || 4,
        rating: Number(platformRating) || 5,
        comment: cleanComment,
        date: new Date().toISOString(),
      };
      setPlatformFeedback((prev) => [newPlatformEntry, ...prev]);
    }

    return feedback;
  };

  const reportMentor = async (reportData) => {
    if (isSupabaseConfigured && supabase) {
      if (!currentUser) {
        throw new Error('You must be signed in to submit a report.');
      }
      const reportedUserId = reportData.reportedUserId || reportData.mentorId;
      const requestId = reportData.requestId || reportData.threadId || null;

      const { data, error } = await supabase
        .from('reports')
        .insert({
          reporter_id: currentUser.id,
          reported_user_id: reportedUserId,
          request_id: requestId,
          reason: reportData.reason,
          details: reportData.details,
          status: 'open',
        })
        .select()
        .single();

      if (error) {
        throw new Error(error.message || 'Could not submit report.');
      }

      if (currentUser.role === 'admin') {
        await fetchReports();
      }
      return data;
    }

    const newReport = {
      id: `rep-${Date.now()}`,
      reporterId: currentUser?.id || 'anonymous-student',
      reporterName: currentUser?.name || 'Student',
      status: 'Open',
      actionTaken: '',
      createdAt: new Date().toISOString(),
      ...reportData,
    };
    setReports((prev) => [newReport, ...prev]);
    return newReport;
  };

  // Phase 5 Admin Resolve Report
  const resolveReport = async (reportId, actionTaken = 'Resolved by admin') => {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('reports')
        .update({ status: 'resolved' })
        .eq('id', reportId);

      if (error) {
        toast.error(error.message || 'Could not resolve report.');
        throw new Error(error.message || 'Could not resolve report.');
      }

      await fetchReports();
      return;
    }

    setReports((prev) =>
      prev.map((r) =>
        r.id === reportId ? { ...r, status: 'Resolved', actionTaken } : r
      )
    );
  };

  // Phase 5: Query Flagged Messages (from Supabase `messages` where flagged=true for admin)
  const getFlaggedMessages = () => {
    if (isSupabaseConfigured) {
      return flaggedMessagesList;
    }
    const flagged = [];
    sessionRequests.forEach((sess) => {
      (sess.messages || []).forEach((msg) => {
        if (msg.flagged) {
          flagged.push({
            sessionId: sess.id,
            subject: sess.subject,
            studentName: sess.studentName,
            mentorName: sess.mentorName,
            ...msg,
          });
        }
      });
    });
    return flagged;
  };

  // Phase 5: Automatic Session Flags for Session Log auditing (supports session object or ID)
  const getSessionFlags = (sessOrId) => {
    const sess =
      typeof sessOrId === 'object' && sessOrId !== null
        ? sessOrId
        : sessionRequests.find((s) => s.id === sessOrId);
    if (!sess) return [];

    const flags = [];
    // 1. Completed session with no feedback after 3 days
    if (sess.status === 'completed' && !sess.feedbackGiven) {
      const completedTime = new Date(sess.completedAt || sess.confirmedTime || sess.createdAt).getTime();
      const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
      if (Date.now() - completedTime > threeDaysMs) {
        flags.push('No feedback after 3+ days');
      }
    }

    // 2. Mentor with 3+ requests but 0 completed sessions
    const mentorSessions = sessionRequests.filter((s) => s.mentorId === sess.mentorId);
    const mentorCompleted = mentorSessions.filter((s) => s.status === 'completed');
    if (mentorSessions.length >= 3 && mentorCompleted.length === 0) {
      flags.push('Mentor has 3+ requests & 0 completed');
    }

    // 3. Mentor with more than 2 cancellations
    const mentorCancelled = mentorSessions.filter(
      (s) => s.status === 'cancelled' && (s.cancelledById === sess.mentorId || s.cancelledBy === sess.mentorName)
    );
    if (mentorCancelled.length > 2) {
      flags.push('High mentor cancellations (>2)');
    }

    return flags;
  };

  // Phase 5: Community Demand by Subject Computation
  const getDemandBySubject = () => {
    const counts = {};
    sessionRequests.forEach((s) => {
      counts[s.subject] = (counts[s.subject] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([subject, count]) => ({ subject, count }))
      .sort((a, b) => b.count - a.count);
  };

  // Sessions per week (last 8 weeks) computed from session_requests
  const getSessionsPerWeek = () => {
    const now = new Date();
    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      const start = new Date(now);
      start.setDate(now.getDate() - (i + 1) * 7);
      const end = new Date(now);
      end.setDate(now.getDate() - i * 7);
      const count = sessionRequests.filter((s) => {
        const t = new Date(s.confirmedTime || s.createdAt).getTime();
        return t >= start.getTime() && t < end.getTime();
      }).length;
      weeks.push({
        label: end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        count,
      });
    }
    return weeks;
  };

  // Platform feedback helpers
  const getPlatformFeedbackStats = () => {
    const count = platformFeedback.length;
    let avg = 0;
    if (count > 0) {
      const sum = platformFeedback.reduce((acc, f) => acc + (Number(f.rating) || 0), 0);
      avg = Number((sum / count).toFixed(1));
    }
    return {
      count,
      rating: avg,
    };
  };

  // Dynamic Statistics (memoized)
  const stats = useMemo(() => {
    const totalVolunteerHours = mentors.reduce((acc, m) => {
      const ms = computeMentorStats(m, reviews, sessionRequests);
      return acc + ms.hoursTaught;
    }, 0);
    const totalCompletedSessions = sessionRequests.filter((s) => s.status === 'completed').length;

    return {
      totalUsers: users.length,
      approvedMentors: mentors.filter((m) => m.status === 'approved' && !m.suspended).length,
      pendingMentors: mentors.filter((m) => m.status === 'pending').length,
      totalSessions: totalCompletedSessions,
      completedSessions: totalCompletedSessions,
      totalVolunteerHours,
      totalHours: totalVolunteerHours,
      openReports: reports.filter((r) => r.status === 'Open').length,
    };
  }, [mentors, reviews, sessionRequests, users.length, reports]);

  const contextValue = useMemo(
    () => ({
      authLoading,
      authTimedOut,
      mentorsLoading,
      isSupabaseConfigured,
      refreshMentors: fetchMentors,
      fetchSessions,
      fetchNotifications,
      sessionsLoading,
      sessionsError,
      notificationsLoading,
      notificationsError,
      contactCache,
      getContact,
      getThread,
      currentUser,
      setCurrentUser,
      users,
      mentors,
      sessionRequests,
      reviews,
      reports,
      notifications,
      mentorFeedbacks,
      platformFeedback,
      getPlatformFeedbackStats,
      stats,
      loginAs,
      logIn,
      signUp,
      logout,
      logOut,
      getApprovedMentors,
      getAllApprovedMentors,
      getMentorById,
      getMentorReviews,
      getMentorSessions,
      getMentorStats,
      getMentorStatusForUser,
      getMentorForUser,
      applyAsMentor,
      resetMentorApplication,
      approveMentor,
      rejectMentor,
      suspendMentor,
      updateAvailability,
      addResource,
      deleteResource,
      getUserSessions,
      createSessionRequest,
      acceptRequest,
      declineRequest,
      rescheduleSession,
      cancelSession,
      completeSession,
      sendMessage,
      submitStudentFeedback,
      submitMentorFeedback,
      reportMentor,
      resolveReport,
      getFlaggedMessages,
      getSessionFlags,
      getDemandBySubject,
      getSessionsPerWeek,
      addNotification,
      markNotificationsRead,
    }),
    [
      authLoading,
      authTimedOut,
      mentorsLoading,
      fetchMentors,
      fetchSessions,
      fetchNotifications,
      sessionsLoading,
      sessionsError,
      notificationsLoading,
      notificationsError,
      contactCache,
      getContact,
      getThread,
      currentUser,
      users,
      mentors,
      sessionRequests,
      reviews,
      reports,
      notifications,
      mentorFeedbacks,
      platformFeedback,
      stats,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
