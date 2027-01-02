-- ============================================================================
-- Skill-Share (NED University) - Server-Side NED Email & Confirmation Guard
-- Run directly in Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Enforces <name><7 digits>@cloud.neduet.edu.pk at the database level for all
-- non-admin signups while preserving admin accounts and any pre-existing rows.
-- ============================================================================

-- 1. Add NOT VALID CHECK constraint on public.profiles
--    NOT VALID enforces the rule on all future INSERTs and UPDATEs without
--    breaking any pre-existing demo or admin rows already in the table.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_ned_email_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_ned_email_check
  CHECK (
    role = 'admin'
    OR lower(trim(email)) ~ '^[a-z]+[0-9]{7}@cloud\.neduet\.edu\.pk$'
  ) NOT VALID;

-- 2. Harden handle_new_user() trigger on auth.users so non-admin signups with
--    non-NED emails are rejected even if someone calls the Supabase Auth API directly.
--    Note: admins created from the Supabase Dashboard can set raw_user_meta_data
--    {"role":"admin"} or be inserted when email matches the NED pattern and then promoted.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(COALESCE(NEW.email, '')));
  v_full_name text;
  v_is_ned_email boolean;
BEGIN
  v_is_ned_email := v_email ~ '^[a-z]+[0-9]{7}@cloud\.neduet\.edu\.pk$';

  -- Allow manual admin creation from Supabase Dashboard (raw_app_meta_data->>'is_admin' = 'true')
  -- Reject all other non-NED student signups at the DB level
  IF NOT v_is_ned_email AND COALESCE(NEW.raw_app_meta_data ->> 'is_admin', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Use your NED email: your name followed by 7 digits, then @cloud.neduet.edu.pk (example: hasan4801212@cloud.neduet.edu.pk)'
      USING ERRCODE = '23514';
  END IF;

  v_full_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(v_email, '@', 1)
  );

  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (
    NEW.id,
    v_full_name,
    v_email,
    CASE
      WHEN COALESCE(NEW.raw_app_meta_data ->> 'is_admin', 'false') = 'true' THEN 'admin'::public.user_role
      ELSE 'student'::public.user_role
    END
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
