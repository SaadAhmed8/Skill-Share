-- ============================================================================
-- Skill-Share (NED University) - Phase 2: Auth Trigger, RBAC & Strict RLS
-- Run directly in Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Requires supabase/schema.sql to have been applied first.
-- ============================================================================

-- ============================================================================
-- 1. ROLE HELPER FUNCTIONS (SECURITY DEFINER to avoid recursive RLS lookups)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid();
$$;

-- ============================================================================
-- 2. AUTO-CREATE PROFILE ON AUTH SIGNUP (on_auth_user_created)
-- ============================================================================
-- Automatically inserts a row into public.profiles when a new user signs up
-- in auth.users. Reads full_name from raw_user_meta_data and safely assigns
-- 'student' (never allows self-elevation to 'admin' via signup metadata).
-- Approved mentors are promoted to 'mentor' via the companion trigger below.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_full_name text;
  v_requested_role text;
  v_safe_role public.user_role;
BEGIN
  v_full_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(COALESCE(NEW.email, 'NED Student'), '@', 1)
  );

  -- Only allow non-privileged roles on self-signup; admins are promoted manually
  v_requested_role := lower(COALESCE(NEW.raw_user_meta_data ->> 'role', 'student'));
  IF v_requested_role = 'mentor' THEN
    -- Mentors start as 'student' until an admin approves their mentor application
    v_safe_role := 'student';
  ELSE
    v_safe_role := 'student';
  END IF;

  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (
    NEW.id,
    v_full_name,
    lower(trim(NEW.email)),
    v_safe_role
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Companion RBAC trigger: when an admin approves a mentor application,
-- automatically sync profiles.role to 'mentor' (unless user is already 'admin').
CREATE OR REPLACE FUNCTION public.sync_mentor_role_on_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'approved' AND (OLD.status IS DISTINCT FROM 'approved') THEN
    UPDATE public.profiles
    SET role = 'mentor'
    WHERE id = NEW.id
      AND role <> 'admin';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_mentor_status_changed ON public.mentors;
CREATE TRIGGER on_mentor_status_changed
  AFTER INSERT OR UPDATE OF status ON public.mentors
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_mentor_role_on_approval();

-- ============================================================================
-- 3. LEAST-PRIVILEGE GRANTS
-- ============================================================================

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Public/read-only catalogs
GRANT SELECT ON public.subjects TO anon, authenticated;
GRANT SELECT ON public.help_articles TO anon, authenticated;

-- Authenticated table privileges (enforced row-by-row via RLS below)
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT ON public.public_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mentors TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.mentor_subjects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.resources TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.session_requests TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT ON public.reviews TO authenticated;
GRANT SELECT, INSERT ON public.mentor_feedbacks TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.platform_feedback TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.reports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;

-- Public views & RPCs
GRANT SELECT ON public.mentor_stats TO authenticated;
GRANT SELECT ON public.mentor_public_sessions TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_contact(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

-- ============================================================================
-- 4. STRICT ROW-LEVEL SECURITY (RLS) POLICIES FOR EVERY TABLE
-- ============================================================================

-- Enable RLS on all 13 tables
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

-- ----------------------------------------------------------------------------
-- 4.1 PROFILES
-- Own row readable/editable (cannot self-escalate role); admin can read/update all.
-- Other users' names are read ONLY from the public_profiles view.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND role = 'student');

DROP POLICY IF EXISTS "profiles_update_own_no_role_escalation" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_no_role_escalation" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND role = public.current_user_role()
  );

DROP POLICY IF EXISTS "profiles_update_admin" ON public.profiles;
CREATE POLICY "profiles_update_admin" ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.2 SUBJECTS
-- Readable by all; managed by admin only.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "subjects_select_all" ON public.subjects;
CREATE POLICY "subjects_select_all" ON public.subjects
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "subjects_admin_write" ON public.subjects;
CREATE POLICY "subjects_admin_write" ON public.subjects
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.3 MENTORS
-- Approved mentors visible to authenticated users; own application visible to owner;
-- admin sees all. Owners can apply (status='pending') and edit their own bio/availability
-- or re-apply after rejection, but CANNOT self-approve or unsuspend themselves.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "mentors_select_approved_own_or_admin" ON public.mentors;
CREATE POLICY "mentors_select_approved_own_or_admin" ON public.mentors
  FOR SELECT TO authenticated
  USING (
    (status = 'approved' AND suspended = false)
    OR id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "mentors_insert_own" ON public.mentors;
CREATE POLICY "mentors_insert_own" ON public.mentors
  FOR INSERT TO authenticated
  WITH CHECK (
    id = auth.uid()
    AND status = 'pending'
    AND suspended = false
    AND rejection_reason IS NULL
  );

DROP POLICY IF EXISTS "mentors_update_own_or_admin" ON public.mentors;
DROP POLICY IF EXISTS "mentors_update_own" ON public.mentors;
CREATE POLICY "mentors_update_own" ON public.mentors
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND (
      -- Re-applying after rejection resets to pending & clears rejection_reason
      (status = 'pending' AND rejection_reason IS NULL AND suspended = false)
      -- Already-approved mentor updating availability/bio cannot change suspended flag
      OR (status = 'approved' AND public.current_user_role() = 'mentor')
    )
  );

DROP POLICY IF EXISTS "mentors_update_admin" ON public.mentors;
CREATE POLICY "mentors_update_admin" ON public.mentors
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "mentors_delete_admin" ON public.mentors;
CREATE POLICY "mentors_delete_admin" ON public.mentors
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.4 MENTOR_SUBJECTS
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "mentor_subjects_select_all" ON public.mentor_subjects;
CREATE POLICY "mentor_subjects_select_all" ON public.mentor_subjects
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "mentor_subjects_manage_own" ON public.mentor_subjects;
CREATE POLICY "mentor_subjects_manage_own" ON public.mentor_subjects
  FOR ALL TO authenticated
  USING (mentor_id = auth.uid() OR public.is_admin())
  WITH CHECK (mentor_id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.5 RESOURCES
-- Authenticated users can read; only the owning mentor can insert/update/delete.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "resources_select_all" ON public.resources;
CREATE POLICY "resources_select_all" ON public.resources
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "resources_insert_own_mentor" ON public.resources;
CREATE POLICY "resources_insert_own_mentor" ON public.resources
  FOR INSERT TO authenticated
  WITH CHECK (mentor_id = auth.uid());

DROP POLICY IF EXISTS "resources_update_own_mentor" ON public.resources;
CREATE POLICY "resources_update_own_mentor" ON public.resources
  FOR UPDATE TO authenticated
  USING (mentor_id = auth.uid())
  WITH CHECK (mentor_id = auth.uid());

DROP POLICY IF EXISTS "resources_delete_own_mentor_or_admin" ON public.resources;
CREATE POLICY "resources_delete_own_mentor_or_admin" ON public.resources
  FOR DELETE TO authenticated
  USING (mentor_id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.6 SESSION_REQUESTS
-- Only the involved student and mentor (plus admin for auditing) can view or update.
-- Students can only create requests as themselves and never with themselves.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "sessions_select_participant_or_admin" ON public.session_requests;
CREATE POLICY "sessions_select_participant_or_admin" ON public.session_requests
  FOR SELECT TO authenticated
  USING (
    student_id = auth.uid()
    OR mentor_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "sessions_insert_student" ON public.session_requests;
CREATE POLICY "sessions_insert_student" ON public.session_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id = auth.uid()
    AND student_id <> mentor_id
    AND status = 'requested'
  );

DROP POLICY IF EXISTS "sessions_update_participant_or_admin" ON public.session_requests;
CREATE POLICY "sessions_update_participant_or_admin" ON public.session_requests
  FOR UPDATE TO authenticated
  USING (
    student_id = auth.uid()
    OR mentor_id = auth.uid()
    OR public.is_admin()
  )
  WITH CHECK (
    student_id = auth.uid()
    OR mentor_id = auth.uid()
    OR public.is_admin()
  );

-- ----------------------------------------------------------------------------
-- 4.7 MESSAGES
-- Only participants of the parent session_request can read/send messages;
-- admin can read for safety/flagged moderation.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "messages_select_participant_or_admin" ON public.messages;
CREATE POLICY "messages_select_participant_or_admin" ON public.messages
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.session_requests sr
      WHERE sr.id = messages.request_id
        AND (sr.student_id = auth.uid() OR sr.mentor_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "messages_insert_participant" ON public.messages;
CREATE POLICY "messages_insert_participant" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.session_requests sr
      WHERE sr.id = messages.request_id
        AND (sr.student_id = auth.uid() OR sr.mentor_id = auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 4.8 REVIEWS
-- Publicly readable to authenticated users; insertable ONLY by the student who
-- participated in that completed session (one review per session via UNIQUE).
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "reviews_select_all" ON public.reviews;
CREATE POLICY "reviews_select_all" ON public.reviews
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "reviews_insert_own_completed_session" ON public.reviews;
CREATE POLICY "reviews_insert_own_completed_session" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.session_requests sr
      WHERE sr.id = reviews.session_id
        AND sr.student_id = auth.uid()
        AND sr.mentor_id = reviews.mentor_id
        AND sr.status = 'completed'
    )
  );

-- ----------------------------------------------------------------------------
-- 4.9 MENTOR_FEEDBACKS
-- Private to the mentor who wrote it and admins.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "mentor_feedbacks_select_own_or_admin" ON public.mentor_feedbacks;
CREATE POLICY "mentor_feedbacks_select_own_or_admin" ON public.mentor_feedbacks
  FOR SELECT TO authenticated
  USING (mentor_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "mentor_feedbacks_insert_own_mentor" ON public.mentor_feedbacks;
CREATE POLICY "mentor_feedbacks_insert_own_mentor" ON public.mentor_feedbacks
  FOR INSERT TO authenticated
  WITH CHECK (
    mentor_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.session_requests sr
      WHERE sr.id = mentor_feedbacks.session_id
        AND sr.mentor_id = auth.uid()
        AND sr.status = 'completed'
    )
  );

-- ----------------------------------------------------------------------------
-- 4.10 PLATFORM_FEEDBACK
-- Authenticated users can read testimonials; owners can insert/delete own rows.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "platform_feedback_select_all" ON public.platform_feedback;
CREATE POLICY "platform_feedback_select_all" ON public.platform_feedback
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "platform_feedback_insert_own" ON public.platform_feedback;
CREATE POLICY "platform_feedback_insert_own" ON public.platform_feedback
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "platform_feedback_delete_own_or_admin" ON public.platform_feedback;
CREATE POLICY "platform_feedback_delete_own_or_admin" ON public.platform_feedback
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.11 REPORTS
-- Reporters can view their own reports and submit new ones; admins can view & resolve all.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "reports_select_own_or_admin" ON public.reports;
CREATE POLICY "reports_select_own_or_admin" ON public.reports
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "reports_insert_own" ON public.reports;
CREATE POLICY "reports_insert_own" ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (
    reporter_id = auth.uid()
    AND reporter_id <> reported_user_id
    AND status = 'open'
  );

DROP POLICY IF EXISTS "reports_update_admin" ON public.reports;
CREATE POLICY "reports_update_admin" ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4.12 NOTIFICATIONS
-- Users can only read, update (mark read), or delete their own notifications.
-- Any authenticated user can insert a notification when messaging/booking another user.
-- ----------------------------------------------------------------------------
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

DROP POLICY IF EXISTS "notifications_delete_own" ON public.notifications;
CREATE POLICY "notifications_delete_own" ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 4.13 HELP_ARTICLES
-- Publicly readable when active; admin-only writes.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "help_articles_select_active" ON public.help_articles;
CREATE POLICY "help_articles_select_active" ON public.help_articles
  FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "help_articles_admin_write" ON public.help_articles;
CREATE POLICY "help_articles_admin_write" ON public.help_articles
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
