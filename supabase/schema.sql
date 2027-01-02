-- ============================================================================
-- Skill-Share (NED University) - Phase 1 PostgreSQL / Supabase Schema
-- Run directly in the Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Idempotent: safe to inspect and execute on a fresh Supabase project.
-- ============================================================================

-- 0. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================================
-- 1. ENUM TYPES
-- ============================================================================
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('student', 'mentor', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.mentor_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.session_status AS ENUM ('requested', 'accepted', 'completed', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.report_status AS ENUM ('open', 'resolved');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- 2. UPDATED_AT TRIGGER FUNCTION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 3. CORE TABLES
-- ============================================================================

-- 3.1 PROFILES (extends auth.users for juniors/students, senior mentors, admins)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email text NOT NULL UNIQUE CHECK (char_length(trim(email)) >= 5),
  phone text,
  role public.user_role NOT NULL DEFAULT 'student',
  department text,
  year smallint CHECK (year IS NULL OR year BETWEEN 1 AND 5),
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.2 SUBJECTS (normalized catalog of subjects / skills)
CREATE TABLE IF NOT EXISTS public.subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  category text NOT NULL DEFAULT 'Engineering',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.3 MENTORS (senior mentor applications & approved directory listings)
CREATE TABLE IF NOT EXISTS public.mentors (
  id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  year smallint NOT NULL CHECK (year BETWEEN 1 AND 5),
  department text NOT NULL CHECK (char_length(trim(department)) >= 2),
  gpa numeric(3, 2) NOT NULL CHECK (gpa >= 0.00 AND gpa <= 4.00),
  subjects text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(subjects) BETWEEN 1 AND 5),
  bio text NOT NULL CHECK (char_length(trim(bio)) >= 20 AND char_length(bio) <= 500),
  availability text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(availability) >= 1),
  status public.mentor_status NOT NULL DEFAULT 'pending',
  rejection_reason text,
  suspended boolean NOT NULL DEFAULT false,
  response_time text NOT NULL DEFAULT '< 30 mins',
  applied_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_mentors_updated_at ON public.mentors;
CREATE TRIGGER trg_mentors_updated_at
  BEFORE UPDATE ON public.mentors
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.4 MENTOR_SUBJECTS (normalized M:N junction between mentors and subjects)
CREATE TABLE IF NOT EXISTS public.mentor_subjects (
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mentor_id, subject_id)
);

-- 3.5 RESOURCES (study material links curated by mentors)
CREATE TABLE IF NOT EXISTS public.resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2 AND char_length(title) <= 200),
  url text NOT NULL CHECK (url ~* '^https?://'),
  subject text NOT NULL CHECK (char_length(trim(subject)) >= 2),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_resources_updated_at ON public.resources;
CREATE TRIGGER trg_resources_updated_at
  BEFORE UPDATE ON public.resources
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.6 SESSION_REQUESTS (1-on-1 or small-group mentoring bookings)
CREATE TABLE IF NOT EXISTS public.session_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (char_length(trim(subject)) >= 2),
  preferred_slot text NOT NULL CHECK (char_length(trim(preferred_slot)) >= 2),
  description text NOT NULL CHECK (char_length(trim(description)) >= 1 AND char_length(description) <= 500),
  status public.session_status NOT NULL DEFAULT 'requested',
  confirmed_time timestamptz,
  duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes >= 60 AND duration_minutes <= 240),
  meeting_link text CHECK (meeting_link IS NULL OR meeting_link ~* '^https?://'),
  is_group_session boolean NOT NULL DEFAULT false,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancel_reason text,
  feedback_given boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_session_no_self_booking CHECK (student_id <> mentor_id)
);

DROP TRIGGER IF EXISTS trg_session_requests_updated_at ON public.session_requests;
CREATE TRIGGER trg_session_requests_updated_at
  BEFORE UPDATE ON public.session_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.7 MESSAGES (per-session coordination thread & system notices)
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.session_requests(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(trim(body)) >= 1 AND char_length(body) <= 2000),
  flagged boolean NOT NULL DEFAULT false,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.8 REVIEWS (student ratings & written reviews per completed session)
CREATE TABLE IF NOT EXISTS public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL UNIQUE REFERENCES public.session_requests(id) ON DELETE CASCADE,
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  teaching_rating smallint CHECK (teaching_rating IS NULL OR teaching_rating BETWEEN 1 AND 5),
  clarity_rating smallint CHECK (clarity_rating IS NULL OR clarity_rating BETWEEN 1 AND 5),
  punctuality_rating smallint CHECK (punctuality_rating IS NULL OR punctuality_rating BETWEEN 1 AND 5),
  overall_rating smallint CHECK (overall_rating IS NULL OR overall_rating BETWEEN 1 AND 5),
  rating numeric(2, 1) NOT NULL CHECK (rating >= 1.0 AND rating <= 5.0),
  comment text NOT NULL CHECK (char_length(trim(comment)) >= 10 AND char_length(comment) <= 500),
  reviewer_name text NOT NULL CHECK (char_length(trim(reviewer_name)) >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.9 MENTOR_FEEDBACKS (optional private mentor feedback on student readiness)
CREATE TABLE IF NOT EXISTS public.mentor_feedbacks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL UNIQUE REFERENCES public.session_requests(id) ON DELETE CASCADE,
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  student_experience_rating smallint NOT NULL CHECK (student_experience_rating BETWEEN 1 AND 5),
  student_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.10 PLATFORM_FEEDBACK (testimonials & platform improvement suggestions)
CREATE TABLE IF NOT EXISTS public.platform_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL CHECK (char_length(trim(comment)) >= 1 AND char_length(comment) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.11 REPORTS (safety & Code of Conduct incident reports)
CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reported_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.session_requests(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  details text NOT NULL CHECK (char_length(trim(details)) >= 3 AND char_length(details) <= 1000),
  status public.report_status NOT NULL DEFAULT 'open',
  action_taken text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_report_not_self CHECK (reporter_id <> reported_user_id)
);

DROP TRIGGER IF EXISTS trg_reports_updated_at ON public.reports;
CREATE TRIGGER trg_reports_updated_at
  BEFORE UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3.12 NOTIFICATIONS (in-app bell notifications)
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) >= 1),
  body text NOT NULL DEFAULT '',
  type text NOT NULL DEFAULT 'info',
  link text NOT NULL DEFAULT '/sessions',
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.13 HELP_ARTICLES (Help Chatbot knowledge base metadata)
CREATE TABLE IF NOT EXISTS public.help_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2),
  keywords text[] NOT NULL DEFAULT '{}'::text[],
  answer text NOT NULL CHECK (char_length(trim(answer)) >= 5),
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_help_articles_updated_at ON public.help_articles;
CREATE TRIGGER trg_help_articles_updated_at
  BEFORE UPDATE ON public.help_articles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================================
-- 4. B-TREE & GIN INDEXES
-- ============================================================================

-- Profiles
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);

-- Mentors (directory filtering + GIN array & bio search)
CREATE INDEX IF NOT EXISTS idx_mentors_status_suspended ON public.mentors (status, suspended);
CREATE INDEX IF NOT EXISTS idx_mentors_department ON public.mentors (department);
CREATE INDEX IF NOT EXISTS idx_mentors_subjects_gin ON public.mentors USING GIN (subjects);
CREATE INDEX IF NOT EXISTS idx_mentors_availability_gin ON public.mentors USING GIN (availability);
CREATE INDEX IF NOT EXISTS idx_mentors_bio_trgm ON public.mentors USING GIN (bio gin_trgm_ops);

-- Mentor subjects junction
CREATE INDEX IF NOT EXISTS idx_mentor_subjects_subject_id ON public.mentor_subjects (subject_id);

-- Resources
CREATE INDEX IF NOT EXISTS idx_resources_mentor_created ON public.resources (mentor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_subject ON public.resources (subject);

-- Session requests
CREATE INDEX IF NOT EXISTS idx_session_requests_student_status ON public.session_requests (student_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_requests_mentor_status ON public.session_requests (mentor_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_requests_subject ON public.session_requests (subject);
CREATE INDEX IF NOT EXISTS idx_session_requests_created_at ON public.session_requests (created_at DESC);

-- Messages
CREATE INDEX IF NOT EXISTS idx_messages_request_created ON public.messages (request_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_flagged ON public.messages (flagged, created_at DESC) WHERE flagged = true;

-- Reviews
CREATE INDEX IF NOT EXISTS idx_reviews_mentor_created ON public.reviews (mentor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_student_id ON public.reviews (student_id);

-- Platform feedback
CREATE INDEX IF NOT EXISTS idx_platform_feedback_created ON public.platform_feedback (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_feedback_user_id ON public.platform_feedback (user_id);

-- Reports
CREATE INDEX IF NOT EXISTS idx_reports_status_created ON public.reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reported_user ON public.reports (reported_user_id);

-- Notifications
CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created ON public.notifications (user_id, read, created_at DESC);

-- Help articles (GIN keyword lookup)
CREATE INDEX IF NOT EXISTS idx_help_articles_keywords_gin ON public.help_articles USING GIN (keywords);
CREATE INDEX IF NOT EXISTS idx_help_articles_active_order ON public.help_articles (is_active, sort_order);

-- ============================================================================
-- 5. VIEWS & PRIVACY-PRESERVING RPCs
-- ============================================================================

-- 5.1 Helper: check if current authenticated user is an admin (avoids recursive RLS)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

-- 5.2 PUBLIC_PROFILES view (exposes only id and full_name; never email/phone)
CREATE OR REPLACE VIEW public.public_profiles AS
SELECT id, full_name
FROM public.profiles;

-- 5.3 MENTOR_STATS view (computed from completed session_requests, never stored counters)
CREATE OR REPLACE VIEW public.mentor_stats AS
SELECT
  mentor_id,
  ROUND(COALESCE(SUM(duration_minutes), 0)::numeric / 60.0, 1) AS hours_taught,
  COUNT(*)::integer AS completed_sessions,
  COUNT(DISTINCT student_id)::integer AS students_taught
FROM public.session_requests
WHERE status = 'completed'
GROUP BY mentor_id;

-- 5.4 MENTOR_PUBLIC_SESSIONS view (public completed session log without student PII)
CREATE OR REPLACE VIEW public.mentor_public_sessions AS
SELECT
  id,
  mentor_id,
  subject,
  duration_minutes,
  confirmed_time
FROM public.session_requests
WHERE status = 'completed';

-- 5.5 GET_CONTACT RPC (unlocks counterpart email & phone ONLY for accepted/completed sessions)
CREATE OR REPLACE FUNCTION public.get_contact(p_request_id uuid)
RETURNS TABLE (email text, phone text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_req public.session_requests%ROWTYPE;
  v_other_id uuid;
BEGIN
  SELECT * INTO v_req
  FROM public.session_requests
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Only participants (or admins) may inspect contact details, and only once accepted/completed
  IF v_req.status NOT IN ('accepted', 'completed') THEN
    RETURN;
  END IF;

  IF auth.uid() = v_req.student_id THEN
    v_other_id := v_req.mentor_id;
  ELSIF auth.uid() = v_req.mentor_id THEN
    v_other_id := v_req.student_id;
  ELSE
    RETURN;
  END IF;

  RETURN QUERY
  SELECT p.email, p.phone
  FROM public.profiles p
  WHERE p.id = v_other_id;
END;
$$;

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) & GRANTS
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT ON public.public_profiles TO authenticated;
GRANT SELECT ON public.subjects TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.mentors TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.mentor_subjects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.resources TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.session_requests TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT ON public.reviews TO authenticated;
GRANT SELECT, INSERT ON public.mentor_feedbacks TO authenticated;
GRANT SELECT, INSERT ON public.platform_feedback TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.reports TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notifications TO authenticated;
GRANT SELECT ON public.help_articles TO anon, authenticated;
GRANT SELECT ON public.mentor_stats TO authenticated;
GRANT SELECT ON public.mentor_public_sessions TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_contact(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentor_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentor_feedbacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_articles ENABLE ROW LEVEL SECURITY;

-- Profiles policies
DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND role = 'student');

DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_or_admin" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- Subjects policies
DROP POLICY IF EXISTS "subjects_select_all" ON public.subjects;
CREATE POLICY "subjects_select_all" ON public.subjects
  FOR SELECT TO anon, authenticated
  USING (true);

-- Mentors policies
DROP POLICY IF EXISTS "mentors_select_approved_own_or_admin" ON public.mentors;
CREATE POLICY "mentors_select_approved_own_or_admin" ON public.mentors
  FOR SELECT TO authenticated
  USING (status = 'approved' OR id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "mentors_insert_own" ON public.mentors;
CREATE POLICY "mentors_insert_own" ON public.mentors
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND status = 'pending');

DROP POLICY IF EXISTS "mentors_update_own_or_admin" ON public.mentors;
CREATE POLICY "mentors_update_own_or_admin" ON public.mentors
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- Mentor subjects policies
DROP POLICY IF EXISTS "mentor_subjects_select_all" ON public.mentor_subjects;
CREATE POLICY "mentor_subjects_select_all" ON public.mentor_subjects
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "mentor_subjects_manage_own" ON public.mentor_subjects;
CREATE POLICY "mentor_subjects_manage_own" ON public.mentor_subjects
  FOR ALL TO authenticated
  USING (mentor_id = auth.uid() OR public.is_admin())
  WITH CHECK (mentor_id = auth.uid() OR public.is_admin());

-- Resources policies
DROP POLICY IF EXISTS "resources_select_all" ON public.resources;
CREATE POLICY "resources_select_all" ON public.resources
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "resources_insert_own_mentor" ON public.resources;
CREATE POLICY "resources_insert_own_mentor" ON public.resources
  FOR INSERT TO authenticated
  WITH CHECK (mentor_id = auth.uid());

DROP POLICY IF EXISTS "resources_delete_own_mentor_or_admin" ON public.resources;
CREATE POLICY "resources_delete_own_mentor_or_admin" ON public.resources
  FOR DELETE TO authenticated
  USING (mentor_id = auth.uid() OR public.is_admin());

-- Session requests policies
DROP POLICY IF EXISTS "sessions_select_participant_or_admin" ON public.session_requests;
CREATE POLICY "sessions_select_participant_or_admin" ON public.session_requests
  FOR SELECT TO authenticated
  USING (student_id = auth.uid() OR mentor_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "sessions_insert_student" ON public.session_requests;
CREATE POLICY "sessions_insert_student" ON public.session_requests
  FOR INSERT TO authenticated
  WITH CHECK (student_id = auth.uid() AND student_id <> mentor_id);

DROP POLICY IF EXISTS "sessions_update_participant_or_admin" ON public.session_requests;
CREATE POLICY "sessions_update_participant_or_admin" ON public.session_requests
  FOR UPDATE TO authenticated
  USING (student_id = auth.uid() OR mentor_id = auth.uid() OR public.is_admin())
  WITH CHECK (student_id = auth.uid() OR mentor_id = auth.uid() OR public.is_admin());

-- Messages policies
DROP POLICY IF EXISTS "messages_select_participant_or_admin" ON public.messages;
CREATE POLICY "messages_select_participant_or_admin" ON public.messages
  FOR SELECT TO authenticated
  USING (
    public.is_admin() OR EXISTS (
      SELECT 1 FROM public.session_requests sr
      WHERE sr.id = messages.request_id
        AND (sr.student_id = auth.uid() OR sr.mentor_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "messages_insert_participant" ON public.messages;
CREATE POLICY "messages_insert_participant" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.session_requests sr
      WHERE sr.id = messages.request_id
        AND (sr.student_id = auth.uid() OR sr.mentor_id = auth.uid())
    )
  );

-- Reviews policies (student may only review their own completed session)
DROP POLICY IF EXISTS "reviews_select_all" ON public.reviews;
CREATE POLICY "reviews_select_all" ON public.reviews
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "reviews_insert_own_completed_session" ON public.reviews;
CREATE POLICY "reviews_insert_own_completed_session" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.session_requests sr
      WHERE sr.id = reviews.session_id
        AND sr.student_id = auth.uid()
        AND sr.mentor_id = reviews.mentor_id
        AND sr.status = 'completed'
    )
  );

-- Mentor feedbacks policies
DROP POLICY IF EXISTS "mentor_feedbacks_select_own_or_admin" ON public.mentor_feedbacks;
CREATE POLICY "mentor_feedbacks_select_own_or_admin" ON public.mentor_feedbacks
  FOR SELECT TO authenticated
  USING (mentor_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "mentor_feedbacks_insert_own_mentor" ON public.mentor_feedbacks;
CREATE POLICY "mentor_feedbacks_insert_own_mentor" ON public.mentor_feedbacks
  FOR INSERT TO authenticated
  WITH CHECK (mentor_id = auth.uid());

-- Platform feedback policies
DROP POLICY IF EXISTS "platform_feedback_select_all" ON public.platform_feedback;
CREATE POLICY "platform_feedback_select_all" ON public.platform_feedback
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "platform_feedback_insert_own" ON public.platform_feedback;
CREATE POLICY "platform_feedback_insert_own" ON public.platform_feedback
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Reports policies
DROP POLICY IF EXISTS "reports_select_own_or_admin" ON public.reports;
CREATE POLICY "reports_select_own_or_admin" ON public.reports
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "reports_insert_own" ON public.reports;
CREATE POLICY "reports_insert_own" ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (reporter_id = auth.uid() AND reporter_id <> reported_user_id);

DROP POLICY IF EXISTS "reports_update_admin" ON public.reports;
CREATE POLICY "reports_update_admin" ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Notifications policies
DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_insert_authenticated" ON public.notifications;
CREATE POLICY "notifications_insert_authenticated" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Help articles policies
DROP POLICY IF EXISTS "help_articles_select_active" ON public.help_articles;
CREATE POLICY "help_articles_select_active" ON public.help_articles
  FOR SELECT TO anon, authenticated
  USING (is_active = true);

-- ============================================================================
-- 7. INITIAL CATALOG SEED (Subjects & Help Knowledge Base Metadata)
-- ============================================================================
INSERT INTO public.subjects (slug, name, category) VALUES
  ('programming', 'Programming', 'Computing'),
  ('data-structures', 'Data Structures', 'Computing'),
  ('algorithms', 'Algorithms', 'Computing'),
  ('database-systems', 'Database Systems', 'Computing'),
  ('operating-systems', 'Operating Systems', 'Computing'),
  ('computer-networks', 'Computer Networks', 'Computing'),
  ('digital-logic', 'Digital Logic', 'Electronics'),
  ('calculus', 'Calculus', 'Mathematics'),
  ('linear-algebra', 'Linear Algebra', 'Mathematics'),
  ('physics', 'Physics', 'Sciences'),
  ('electromagnetism', 'Electromagnetism', 'Electrical'),
  ('english', 'English', 'Humanities')
ON CONFLICT (slug) DO NOTHING;
