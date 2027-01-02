-- ============================================================================
-- Skill-Share (NED University) - Phase 4: Storage Buckets, Storage RLS & Realtime
-- Run directly in Supabase Dashboard -> SQL Editor -> New query -> Run.
-- ============================================================================

-- ============================================================================
-- 1. STORAGE BUCKETS (with file size limits and allowed MIME types)
-- ============================================================================

-- 1.1 Profile Avatars bucket: public read, max 2 MB, images only
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  true,
  2097152, -- 2 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 1.2 Shared Study Resources bucket: private (signed URLs), max 10 MB, PDF/docs/images
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'study-resources',
  'study-resources',
  false,
  10485760, -- 10 MB
  ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================================
-- 2. STORAGE RLS POLICIES (Owner-only upload/update/delete by auth.uid() folder)
-- Object path convention:
--   avatars/<user_id>/<filename>
--   study-resources/<mentor_id>/<filename>
-- ============================================================================

-- Avatars policies
DROP POLICY IF EXISTS "avatars_public_read" ON storage.objects;
CREATE POLICY "avatars_public_read" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "avatars_owner_insert" ON storage.objects;
CREATE POLICY "avatars_owner_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "avatars_owner_update" ON storage.objects;
CREATE POLICY "avatars_owner_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "avatars_owner_delete" ON storage.objects;
CREATE POLICY "avatars_owner_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Study Resources policies
DROP POLICY IF EXISTS "study_resources_authenticated_read" ON storage.objects;
CREATE POLICY "study_resources_authenticated_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'study-resources');

DROP POLICY IF EXISTS "study_resources_owner_insert" ON storage.objects;
CREATE POLICY "study_resources_owner_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'study-resources'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "study_resources_owner_update" ON storage.objects;
CREATE POLICY "study_resources_owner_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'study-resources'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'study-resources'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "study_resources_owner_or_admin_delete" ON storage.objects;
CREATE POLICY "study_resources_owner_or_admin_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'study-resources'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

-- ============================================================================
-- 3. ENABLE SUPABASE REALTIME FOR LIVE TABLES
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'session_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.session_requests;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;
