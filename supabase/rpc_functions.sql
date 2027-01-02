-- ============================================================================
-- Skill-Share (NED University) - Phase 3: Atomic RPC Functions & Triggers
-- Run directly in Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Requires supabase/schema.sql and supabase/auth_rls.sql to be applied first.
-- ============================================================================

-- ============================================================================
-- 1. AUTOMATIC MENTOR RATING & REVIEW COUNT RECALCULATION
-- ============================================================================

-- Add cached rating columns to public.mentors (kept strictly in sync by trigger)
ALTER TABLE public.mentors
  ADD COLUMN IF NOT EXISTS avg_rating numeric(2, 1),
  ADD COLUMN IF NOT EXISTS review_count integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.recalculate_mentor_rating(p_mentor_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_avg numeric(2, 1);
  v_count integer;
BEGIN
  SELECT
    CASE WHEN COUNT(*) > 0 THEN ROUND(AVG(rating)::numeric, 1) ELSE NULL END,
    COUNT(*)::integer
  INTO v_avg, v_count
  FROM public.reviews
  WHERE mentor_id = p_mentor_id;

  UPDATE public.mentors
  SET avg_rating = v_avg,
      review_count = v_count
  WHERE id = p_mentor_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_reviews_recalculate_mentor_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recalculate_mentor_rating(OLD.mentor_id);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.mentor_id IS DISTINCT FROM NEW.mentor_id THEN
      PERFORM public.recalculate_mentor_rating(OLD.mentor_id);
    END IF;
    PERFORM public.recalculate_mentor_rating(NEW.mentor_id);
    RETURN NEW;
  ELSE
    PERFORM public.recalculate_mentor_rating(NEW.mentor_id);
    RETURN NEW;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_recalculate_mentor_rating ON public.reviews;
CREATE TRIGGER trg_recalculate_mentor_rating
  AFTER INSERT OR UPDATE OR DELETE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_reviews_recalculate_mentor_rating();

-- Backfill existing mentors with accurate avg_rating and review_count
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM public.mentors LOOP
    PERFORM public.recalculate_mentor_rating(r.id);
  END LOOP;
END $$;

-- ============================================================================
-- 2. ATOMIC SESSION BOOKING (Prevents Self-Booking & Duplicate / Overlapping Slots)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.book_session_slot(
  p_mentor_id uuid,
  p_subject text,
  p_preferred_slot text,
  p_description text,
  p_duration_minutes integer DEFAULT 60,
  p_is_group_session boolean DEFAULT false,
  p_flagged boolean DEFAULT false
)
RETURNS public.session_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_student_id uuid := auth.uid();
  v_mentor public.mentors%ROWTYPE;
  v_req public.session_requests%ROWTYPE;
  v_duration integer := GREATEST(60, COALESCE(p_duration_minutes, 60));
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to book a session.' USING ERRCODE = '42501';
  END IF;

  IF v_student_id = p_mentor_id THEN
    RAISE EXCEPTION 'You cannot request a session with yourself.' USING ERRCODE = 'P0001';
  END IF;

  -- Lock mentor row to serialize concurrent booking checks
  SELECT * INTO v_mentor
  FROM public.mentors
  WHERE id = p_mentor_id
  FOR UPDATE;

  IF NOT FOUND OR v_mentor.status <> 'approved' OR v_mentor.suspended THEN
    RAISE EXCEPTION 'This mentor is currently unavailable for booking.' USING ERRCODE = 'P0001';
  END IF;

  -- Prevent duplicate pending request for same student + mentor + subject + preferred_slot
  IF EXISTS (
    SELECT 1
    FROM public.session_requests
    WHERE student_id = v_student_id
      AND mentor_id = p_mentor_id
      AND subject = p_subject
      AND preferred_slot = p_preferred_slot
      AND status = 'requested'
  ) THEN
    RAISE EXCEPTION 'You already have an active request for % (%). Check My Sessions to view status.', p_preferred_slot, p_subject
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.session_requests (
    student_id,
    mentor_id,
    subject,
    preferred_slot,
    description,
    status,
    duration_minutes,
    is_group_session
  )
  VALUES (
    v_student_id,
    p_mentor_id,
    trim(p_subject),
    trim(p_preferred_slot),
    trim(p_description),
    'requested',
    v_duration,
    COALESCE(p_is_group_session, false)
  )
  RETURNING * INTO v_req;

  -- Seed initial thread message
  IF trim(COALESCE(p_description, '')) <> '' THEN
    INSERT INTO public.messages (request_id, sender_id, body, flagged, is_system)
    VALUES (v_req.id, v_student_id, trim(p_description), COALESCE(p_flagged, false), false);
  END IF;

  -- Notify mentor
  INSERT INTO public.notifications (user_id, title, body, type, link, read)
  VALUES (
    p_mentor_id,
    'New Session Request',
    format('A student requested a %sm session on %s (%s).', v_duration, trim(p_subject), trim(p_preferred_slot)),
    'session_requested',
    '/sessions',
    false
  );

  RETURN v_req;
END;
$$;

-- ============================================================================
-- 3. ATOMIC SESSION ACCEPTANCE (Prevents Double-Booking of Overlapping Times)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.accept_session_atomic(
  p_request_id uuid,
  p_confirmed_time timestamptz,
  p_duration_minutes integer DEFAULT 60,
  p_meeting_link text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_note_flagged boolean DEFAULT false
)
RETURNS public.session_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_req public.session_requests%ROWTYPE;
  v_duration integer := GREATEST(60, COALESCE(p_duration_minutes, 60));
  v_end_time timestamptz := p_confirmed_time + make_interval(mins => v_duration);
  v_link text;
  v_overlap_exists boolean;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req
  FROM public.session_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session request not found.' USING ERRCODE = 'P0001';
  END IF;

  IF v_req.mentor_id <> v_actor_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the assigned mentor can accept this session.' USING ERRCODE = '42501';
  END IF;

  IF v_req.status <> 'requested' THEN
    RAISE EXCEPTION 'Only pending requests can be accepted (current status: %).', v_req.status USING ERRCODE = 'P0001';
  END IF;

  -- Lock mentor row to prevent concurrent overlapping acceptances
  PERFORM 1 FROM public.mentors WHERE id = v_req.mentor_id FOR UPDATE;

  -- Check for overlapping accepted sessions for this mentor OR student
  SELECT EXISTS (
    SELECT 1
    FROM public.session_requests sr
    WHERE sr.id <> p_request_id
      AND sr.status = 'accepted'
      AND sr.confirmed_time IS NOT NULL
      AND (sr.mentor_id = v_req.mentor_id OR sr.student_id = v_req.student_id)
      AND tstzrange(
            sr.confirmed_time,
            sr.confirmed_time + make_interval(mins => GREATEST(60, sr.duration_minutes)),
            '[)'
          ) && tstzrange(p_confirmed_time, v_end_time, '[)')
  ) INTO v_overlap_exists;

  IF v_overlap_exists THEN
    RAISE EXCEPTION 'Time slot conflict: an overlapping confirmed session already exists for this time window.'
      USING ERRCODE = 'P0001';
  END IF;

  v_link := COALESCE(
    NULLIF(trim(p_meeting_link), ''),
    'https://meet.google.com/ned-' || substr(md5(p_request_id::text || now()::text), 1, 8)
  );

  UPDATE public.session_requests
  SET status = 'accepted',
      confirmed_time = p_confirmed_time,
      duration_minutes = v_duration,
      meeting_link = v_link
  WHERE id = p_request_id
  RETURNING * INTO v_req;

  -- Insert confirmation system message
  INSERT INTO public.messages (request_id, sender_id, body, flagged, is_system)
  VALUES (
    p_request_id,
    v_actor_id,
    format('Session confirmed for %s (%s mins). Meeting link: %s', to_char(p_confirmed_time AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI UTC'), v_duration, v_link),
    false,
    true
  );

  -- Optional mentor note
  IF trim(COALESCE(p_note, '')) <> '' THEN
    INSERT INTO public.messages (request_id, sender_id, body, flagged, is_system)
    VALUES (p_request_id, v_actor_id, trim(p_note), COALESCE(p_note_flagged, false), false);
  END IF;

  -- Notify student
  INSERT INTO public.notifications (user_id, title, body, type, link, read)
  VALUES (
    v_req.student_id,
    'Session Accepted!',
    'Your mentor accepted the session. Meeting link generated.',
    'session_accepted',
    '/sessions',
    false
  );

  RETURN v_req;
END;
$$;

-- ============================================================================
-- 4. ATOMIC REVIEW SUBMISSION (Inserts Review, Updates feedback_given & Platform Feedback)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.submit_review_atomic(
  p_session_id uuid,
  p_teaching_rating smallint,
  p_clarity_rating smallint,
  p_punctuality_rating smallint,
  p_overall_rating smallint,
  p_comment text,
  p_reviewer_name text,
  p_platform_rating smallint DEFAULT 5,
  p_platform_comment text DEFAULT NULL
)
RETURNS public.reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_student_id uuid := auth.uid();
  v_req public.session_requests%ROWTYPE;
  v_avg numeric(2, 1);
  v_review public.reviews%ROWTYPE;
  v_pf_comment text;
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to submit a review.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req
  FROM public.session_requests
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND OR v_req.student_id <> v_student_id OR v_req.status <> 'completed' THEN
    RAISE EXCEPTION 'Reviews can only be submitted by the student for their own completed session.'
      USING ERRCODE = '42501';
  END IF;

  v_avg := ROUND((p_teaching_rating + p_clarity_rating + p_punctuality_rating + p_overall_rating)::numeric / 4.0, 1);

  INSERT INTO public.reviews (
    session_id,
    mentor_id,
    student_id,
    teaching_rating,
    clarity_rating,
    punctuality_rating,
    overall_rating,
    rating,
    comment,
    reviewer_name
  )
  VALUES (
    p_session_id,
    v_req.mentor_id,
    v_student_id,
    p_teaching_rating,
    p_clarity_rating,
    p_punctuality_rating,
    p_overall_rating,
    v_avg,
    trim(p_comment),
    trim(p_reviewer_name)
  )
  RETURNING * INTO v_review;

  UPDATE public.session_requests
  SET feedback_given = true
  WHERE id = p_session_id;

  v_pf_comment := COALESCE(NULLIF(trim(p_platform_comment), ''), left(trim(p_comment), 160));
  INSERT INTO public.platform_feedback (user_id, rating, comment)
  VALUES (v_student_id, GREATEST(1, LEAST(5, COALESCE(p_platform_rating, 5))), v_pf_comment);

  INSERT INTO public.notifications (user_id, title, body, type, link, read)
  VALUES (
    v_req.mentor_id,
    'New Student Review Received',
    format('%s gave you %s★ for your recent session!', trim(p_reviewer_name), v_avg),
    'feedback_received',
    '/mentors/' || v_req.mentor_id::text,
    false
  );

  RETURN v_review;
END;
$$;

-- ============================================================================
-- 5. GRANTS FOR RPC FUNCTIONS
-- ============================================================================
GRANT EXECUTE ON FUNCTION public.recalculate_mentor_rating(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.book_session_slot(uuid, text, text, text, integer, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_session_atomic(uuid, timestamptz, integer, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_review_atomic(uuid, smallint, smallint, smallint, smallint, text, text, smallint, text) TO authenticated;
