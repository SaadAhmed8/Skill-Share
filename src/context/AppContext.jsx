// src/context/AppContext.jsx
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  initialUsers,
  initialMentors,
  initialSessionRequests,
  initialReports,
  initialNotifications,
  initialPlatformFeedback,
} from '../data/mockData';
import { generateSeedData } from '../data/seedReviews';
import { validateUniversityEmail, NED_EMAIL_ERROR } from '../lib/validators';
import { generatePlatformMeetingLink } from '../lib/utils';
import { getMentorStats as computeMentorStats } from '../lib/mentorStats';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

const AppContext = createContext(null);

const DATA_VERSION = 'v5_khadija_mentor_account';
const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80';

function mapSupabaseMentor(row, profileOverride = null) {
  const joinedProfile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  const profile = profileOverride || joinedProfile || {};
  return {
    id: row.id,
    userId: row.id,
    name: profile.full_name || row.full_name || 'NED Mentor',
    email: profile.email || row.email || '',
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
    hoursTaught: 0,
    sessionsCount: 0,
    responseTime: '< 30 mins',
    badges: row.status === 'approved' ? ['Verified Mentor'] : ['New Mentor'],
    isNew: true,
    suspended: false,
    resources: [],
    appliedAt: row.created_at || new Date().toISOString(),
    avatar: DEFAULT_AVATAR,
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
  // Auth loading state (waits for Supabase session restore when configured)
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);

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
    return getInitialSessionRequests();
  });

  const [reviews, setReviews] = useState(() => {
    return getInitialReviews();
  });

  const [reports, setReports] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.REPORTS);
    return saved ? JSON.parse(saved) : initialReports;
  });

  const [notifications, setNotifications] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
    return saved ? JSON.parse(saved) : initialNotifications;
  });

  const [mentorFeedbacks, setMentorFeedbacks] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.MENTOR_FEEDBACK);
    return saved ? JSON.parse(saved) : [];
  });

  const [platformFeedback, setPlatformFeedback] = useState(() => {
    return getInitialPlatformFeedback();
  });

  // Fetch mentors from Supabase joined with profiles
  const fetchMentors = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return [];

    // Try direct PostgREST foreign-key join first
    const { data, error } = await supabase
      .from('mentors')
      .select('*, profiles(full_name, email, role)');

    if (!error && Array.isArray(data)) {
      const mapped = data.map((row) => mapSupabaseMentor(row));
      setMentors(mapped);
      return mapped;
    }

    // Fallback if mentors.id references auth.users instead of profiles directly
    if (error && error.code === 'PGRST200') {
      const { data: mentorRows, error: mErr } = await supabase
        .from('mentors')
        .select('*');
      if (mErr || !Array.isArray(mentorRows)) {
        console.error('Failed to load mentors from Supabase:', mErr);
        return [];
      }
      const ids = mentorRows.map((m) => m.id);
      let profilesById = {};
      if (ids.length > 0) {
        const { data: profileRows } = await supabase
          .from('profiles')
          .select('id, full_name, email, role')
          .in('id', ids);
        if (Array.isArray(profileRows)) {
          profilesById = Object.fromEntries(profileRows.map((p) => [p.id, p]));
        }
      }
      const mapped = mentorRows.map((row) => mapSupabaseMentor(row, profilesById[row.id]));
      setMentors(mapped);
      return mapped;
    }

    if (error && error.code !== '42501') {
      console.error('Failed to fetch mentors:', error);
    }
    return [];
  }, []);

  // Load authenticated user's profile and optional mentor row
  const hydrateUserFromSupabase = useCallback(async (authUser) => {
    if (!authUser || !supabase) {
      setCurrentUser(null);
      return null;
    }

    const [{ data: profile }, { data: mentorRow }] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, email, role')
        .eq('id', authUser.id)
        .maybeSingle(),
      supabase
        .from('mentors')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle(),
    ]);

    const profileRole = profile?.role || 'student';
    const mentorStatus = mentorRow?.status || null;
    const rejectionReason = mentorRow?.rejection_reason || null;

    // Expose role, mentorStatus, and rejectionReason as the existing UI expects
    const effectiveRole =
      profileRole === 'admin'
        ? 'admin'
        : mentorStatus === 'approved'
          ? 'mentor'
          : profileRole;

    const displayName =
      profile?.full_name ||
      authUser.user_metadata?.full_name ||
      (authUser.email ? authUser.email.split('@')[0] : 'NED Student');

    const hydratedUser = {
      id: authUser.id,
      name: displayName,
      full_name: displayName,
      email: profile?.email || authUser.email || '',
      role: effectiveRole,
      profileRole,
      mentorStatus,
      rejectionReason,
      rejectReason: rejectionReason,
      avatar: DEFAULT_AVATAR,
    };

    setCurrentUser(hydratedUser);

    // Load mentors list and profiles count (for admin stats) after authentication
    await fetchMentors();

    if (effectiveRole === 'admin') {
      const { data: allProfiles } = await supabase
        .from('profiles')
        .select('id, full_name, email, role');
      if (Array.isArray(allProfiles)) {
        setUsers(
          allProfiles.map((p) => ({
            id: p.id,
            name: p.full_name || p.email,
            email: p.email,
            role: p.role || 'student',
            avatar: DEFAULT_AVATAR,
          }))
        );
      }
    }

    return hydratedUser;
  }, [fetchMentors]);

  // Restore Supabase session on mount and subscribe to auth state changes
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    let mounted = true;

    supabase.auth
      .getSession()
      .then(async ({ data: { session } }) => {
        if (!mounted) return;
        if (session?.user) {
          await hydrateUserFromSupabase(session.user);
        } else {
          setCurrentUser(null);
        }
      })
      .catch((err) => {
        console.error('Failed to restore Supabase session:', err);
      })
      .finally(() => {
        if (mounted) setAuthLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT' || !session?.user) {
        setCurrentUser(null);
        setMentors([]);
        setUsers([]);
        setAuthLoading(false);
        return;
      }
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setTimeout(() => {
          if (mounted) hydrateUserFromSupabase(session.user);
        }, 0);
      }
    });

    return () => {
      mounted = false;
      subscription?.unsubscribe();
    };
  }, [hydrateUserFromSupabase]);

  // Mark data version updated in storage
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.DATA_VERSION, DATA_VERSION);
  }, []);

  // Save offline-fallback changes to localStorage (skip auth/mentors when Supabase is active)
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
    localStorage.setItem(STORAGE_KEYS.SESSION_REQUESTS, JSON.stringify(sessionRequests));
  }, [sessionRequests]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.REVIEWS, JSON.stringify(reviews));
  }, [reviews]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(reports));
  }, [reports]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifications));
  }, [notifications]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.MENTOR_FEEDBACK, JSON.stringify(mentorFeedbacks));
  }, [mentorFeedbacks]);

  useEffect(() => {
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

      const hydrated = await hydrateUserFromSupabase(data.user);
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
        const hydrated = await hydrateUserFromSupabase(authUser);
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
      await supabase.auth.signOut();
      setCurrentUser(null);
      setMentors([]);
      setUsers([]);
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

      const mapped = mapSupabaseMentor(data, {
        full_name: currentUser.name,
        email: currentUser.email,
        role: currentUser.profileRole || 'student',
      });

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
  const suspendMentor = (mentorId, suspended) => {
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

  // Phase 5: Study Resources (Add & Delete)
  const addResource = (mentorId, { title, link, subject }) => {
    const newRes = {
      id: `res-${Date.now()}`,
      title,
      link,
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

  const deleteResource = (mentorId, resourceId) => {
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

  // Notifications Helper
  const addNotification = ({ userId, title, message, type = 'info', link = '/sessions' }) => {
    const newNotif = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      userId,
      title,
      message,
      type,
      link,
      createdAt: new Date().toISOString(),
      read: false,
    };
    setNotifications((prev) => [newNotif, ...prev]);
    return newNotif;
  };

  const markNotificationsRead = () => {
    if (!currentUser) return;
    setNotifications((prev) =>
      prev.map((n) => (n.userId === currentUser.id ? { ...n, read: true } : n))
    );
  };

  // User Sessions query
  const getUserSessions = (userId) => {
    if (!userId) return [];
    const userMentor = mentors.find((m) => m.userId === userId || m.email === currentUser?.email);
    const mentorId = userMentor?.id;

    return sessionRequests.filter(
      (s) => s.studentId === userId || (mentorId && s.mentorId === mentorId)
    );
  };

  // Session Management Actions
  const createSessionRequest = (requestData) => {
    if (!currentUser) throw new Error('Must be logged in to request a session.');

    const mentorObj = mentors.find((m) => m.id === requestData.mentorId);

    if (currentUser.id === mentorObj?.userId || currentUser.email === mentorObj?.email) {
      throw new Error(
        'You cannot request a session with yourself. Please log in with a student account to test session booking.'
      );
    }

    // Only block if there is already an active pending request for the EXACT SAME time slot and subject
    const duplicate = sessionRequests.find(
      (req) =>
        req.studentId === currentUser.id &&
        req.mentorId === requestData.mentorId &&
        req.subject === requestData.subject &&
        req.preferredSlot === requestData.preferredSlot &&
        req.status === 'requested'
    );

    if (duplicate) {
      throw new Error(
        `You already have an active request for ${requestData.preferredSlot} (${requestData.subject}). Check 'My Sessions' to view status.`
      );
    }

    const initialMsg = {
      id: `msg-${Date.now()}`,
      senderId: currentUser.id,
      senderName: currentUser.name,
      text: requestData.description,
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
      durationMinutes: requestData.durationMinutes || 60,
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
        message: `${currentUser.name} requested a ${requestData.durationMinutes || 60}m session on ${requestData.subject}.`,
        type: 'session_requested',
        link: '/sessions',
      });
    }

    return newRequest;
  };

  const acceptRequest = (requestId, { confirmedTime, durationMinutes = 60, note = '' }) => {
    const meetingLink = generatePlatformMeetingLink();
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: `Session confirmed for ${new Date(confirmedTime).toLocaleString()} (${durationMinutes} mins). Meeting link: ${meetingLink}`,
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
              createdAt: new Date().toISOString(),
            });
          }
          return {
            ...req,
            status: 'accepted',
            confirmedTime,
            durationMinutes: parseInt(durationMinutes, 10),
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
        message: `Your mentor accepted the session. Meeting link generated.`,
        type: 'session_accepted',
        link: '/sessions',
      });
    }
  };

  const declineRequest = (requestId, { reason }) => {
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: `Request declined by mentor: ${reason}`,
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

  const rescheduleSession = (requestId, { newTime, reason }) => {
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: `Session rescheduled by ${currentUser.name} to ${new Date(newTime).toLocaleString()}. Reason: ${reason}`,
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

  const cancelSession = (requestId, { reason }) => {
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: `Session cancelled by ${currentUser.name}: ${reason}`,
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

  const completeSession = (requestId) => {
    const systemMsg = {
      id: `sys-${Date.now()}`,
      isSystem: true,
      text: `Session marked as completed. Both student and mentor are eligible to submit feedback.`,
      createdAt: new Date().toISOString(),
    };

    let mentorIdToUpdate = null;
    let durationToAdd = 60;
    let studentIdToNotify = null;

    setSessionRequests((prev) =>
      prev.map((req) => {
        if (req.id === requestId) {
          mentorIdToUpdate = req.mentorId;
          durationToAdd = req.durationMinutes || 60;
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

    if (mentorIdToUpdate) {
      const addedHours = Math.ceil(durationToAdd / 60);
      setMentors((prev) =>
        prev.map((m) => {
          if (m.id === mentorIdToUpdate) {
            return {
              ...m,
              hoursTaught: (m.hoursTaught || 0) + addedHours,
              sessionsCount: (m.sessionsCount || 0) + 1,
            };
          }
          return m;
        })
      );
    }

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

  const sendMessage = (requestId, { text, flagged = false }) => {
    const newMsg = {
      id: `msg-${Date.now()}`,
      senderId: currentUser.id,
      senderName: currentUser.name,
      text,
      flagged,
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
        message: text.slice(0, 80),
        type: 'new_message',
        link: '/sessions',
      });
    }

    return newMsg;
  };

  const submitStudentFeedback = (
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
      throw new Error('Feedback has already been submitted for this session.');
    }

    const avgRating = Number(
      ((teachingRating + clarityRating + punctualityRating + overallRating) / 4).toFixed(1)
    );

    const newReview = {
      id: `v-${Date.now()}`,
      sessionId,
      mentorId,
      studentId: currentUser?.id || sess?.studentId || 'anonymous-student',
      studentName: (currentUser?.name || sess?.studentName || 'Student').split(' ')[0],
      rating: avgRating,
      comment: (comment || '').trim(),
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
      comment: (platformSuggestion && platformSuggestion.trim().length > 0)
        ? platformSuggestion.trim()
        : (comment || '').trim().slice(0, 160) || 'Helpful and structured peer session.',
      date: new Date().toISOString(),
    };
    setPlatformFeedback((prev) => [newPlatformEntry, ...prev]);

    // 5. Notify mentor
    const mentorObj = mentors.find((m) => m.id === mentorId);
    if (mentorObj?.userId) {
      addNotification({
        userId: mentorObj.userId,
        title: 'New Student Review Received',
        message: `${(currentUser?.name || 'Student').split(' ')[0]} gave you ${avgRating}★ for your recent session!`,
        type: 'feedback_received',
        link: `/mentors/${mentorId}`,
      });
    }

    return newReview;
  };

  const submitMentorFeedback = (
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
        comment: (platformSuggestion && platformSuggestion.trim().length > 0)
          ? platformSuggestion.trim()
          : 'Great experience hosting and coordinating through Skill Share.',
        date: new Date().toISOString(),
      };
      setPlatformFeedback((prev) => [newPlatformEntry, ...prev]);
    }

    return feedback;
  };

  const reportMentor = (reportData) => {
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
  const resolveReport = (reportId, actionTaken = 'Resolved by admin') => {
    setReports((prev) =>
      prev.map((r) =>
        r.id === reportId ? { ...r, status: 'Resolved', actionTaken } : r
      )
    );
  };

  // Phase 5: Query Flagged Messages across all sessions
  const getFlaggedMessages = () => {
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

  // Phase 5: Automatic Session Flags for Session Log auditing (Spec Section 6.3)
  const getSessionFlags = (sess) => {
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
      (s) => s.status === 'cancelled' && s.cancelledBy === sess.mentorName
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

  // Dynamic Statistics
  const totalVolunteerHours = mentors.reduce((acc, m) => {
    const ms = getMentorStats(m);
    return acc + ms.hoursTaught;
  }, 0);
  const totalCompletedSessions = sessionRequests.filter((s) => s.status === 'completed').length;

  const stats = {
    totalUsers: users.length,
    approvedMentors: mentors.filter((m) => m.status === 'approved' && !m.suspended).length,
    pendingMentors: mentors.filter((m) => m.status === 'pending').length,
    totalSessions: totalCompletedSessions,
    completedSessions: totalCompletedSessions,
    totalVolunteerHours,
    totalHours: totalVolunteerHours,
    openReports: reports.filter((r) => r.status === 'Open').length,
  };

  return (
    <AppContext.Provider
      value={{
        authLoading,
        isSupabaseConfigured,
        refreshMentors: fetchMentors,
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
        addNotification,
        markNotificationsRead,
      }}
    >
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
