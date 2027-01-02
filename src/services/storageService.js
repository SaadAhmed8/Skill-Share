// src/services/storageService.js
// Media storage service for profile avatars and shared study resources.
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { ServiceError, toServiceError } from './errors';

export const STORAGE_BUCKETS = Object.freeze({
  AVATARS: 'avatars',
  STUDY_RESOURCES: 'study-resources',
});

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const AVATAR_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const AVATAR_ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp'];

export const RESOURCE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const RESOURCE_ALLOWED_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];
export const RESOURCE_ALLOWED_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'txt', 'docx', 'pptx'];

// Short-lived signed URL lifetime (10 minutes) for private study resources
export const RESOURCE_SIGNED_URL_TTL_SECONDS = 600;

function extractSafeExtension(fileName = '', allowedExts = []) {
  // Strip any directory/path traversal segments first
  const baseName = String(fileName || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || '';
  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === baseName.length - 1) return null;
  const ext = baseName
    .slice(dotIdx + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return allowedExts.includes(ext) ? ext : null;
}

function generateStorageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function assertSafeOwnerId(ownerId) {
  const safe = String(ownerId || '').trim();
  if (!safe || safe.includes('..') || safe.includes('/') || safe.includes('\\')) {
    throw new ServiceError('Invalid storage owner identifier.', { code: 'VALIDATION_ERROR' });
  }
  return safe;
}

function validateFile(file, { maxBytes, allowedTypes, allowedExts, label }) {
  if (!file) {
    throw new ServiceError(`Please select a ${label} file to upload.`, { code: 'VALIDATION_ERROR' });
  }
  if (file.size <= 0 || file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new ServiceError(`${label} must be smaller than ${mb} MB.`, { code: 'FILE_TOO_LARGE' });
  }
  if (allowedTypes && !allowedTypes.includes(file.type)) {
    throw new ServiceError(`Unsupported file type (${file.type || 'unknown'}) for ${label}.`, {
      code: 'INVALID_MIME_TYPE',
    });
  }
  const safeExt = extractSafeExtension(file.name, allowedExts);
  if (!safeExt) {
    throw new ServiceError(
      `Unsupported file extension for ${label}. Allowed: ${allowedExts.join(', ')}.`,
      { code: 'INVALID_FILE_EXTENSION' }
    );
  }
  return safeExt;
}

export const storageService = {
  /**
   * Uploads a profile avatar to `avatars/<userId>/<uuid>.<ext>` and persists the URL on `profiles`.
   */
  async uploadAvatar(userId, file) {
    const safeUserId = assertSafeOwnerId(userId);
    const safeExt = validateFile(file, {
      maxBytes: AVATAR_MAX_BYTES,
      allowedTypes: AVATAR_ALLOWED_TYPES,
      allowedExts: AVATAR_ALLOWED_EXTS,
      label: 'Profile avatar',
    });

    if (!isSupabaseConfigured || !supabase) {
      throw new ServiceError('Supabase Storage is not configured in offline mode.');
    }

    const path = `${safeUserId}/${generateStorageId()}.${safeExt}`;

    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKETS.AVATARS)
      .upload(path, file, { upsert: false, contentType: file.type });

    if (uploadError) {
      throw toServiceError(uploadError, 'Could not upload avatar.');
    }

    const { data: urlData } = supabase.storage
      .from(STORAGE_BUCKETS.AVATARS)
      .getPublicUrl(path);

    const avatarUrl = `${urlData.publicUrl}?t=${Date.now()}`;

    await supabase.from('profiles').update({ avatar_url: avatarUrl }).eq('id', safeUserId);
    return { path, publicUrl: avatarUrl };
  },

  async deleteAvatar(path) {
    if (!isSupabaseConfigured || !supabase || !path) return;
    const { error } = await supabase.storage.from(STORAGE_BUCKETS.AVATARS).remove([path]);
    if (error) throw toServiceError(error, 'Could not delete avatar.');
  },

  /**
   * Uploads a study resource file to `study-resources/<mentorId>/<uuid>.<ext>`
   * and returns a short-lived signed download URL (10 minutes).
   */
  async uploadStudyResource(mentorId, file) {
    const safeMentorId = assertSafeOwnerId(mentorId);
    const safeExt = validateFile(file, {
      maxBytes: RESOURCE_MAX_BYTES,
      allowedTypes: RESOURCE_ALLOWED_TYPES,
      allowedExts: RESOURCE_ALLOWED_EXTS,
      label: 'Study resource',
    });

    if (!isSupabaseConfigured || !supabase) {
      throw new ServiceError('Supabase Storage is not configured in offline mode.');
    }

    const path = `${safeMentorId}/${generateStorageId()}.${safeExt}`;

    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKETS.STUDY_RESOURCES)
      .upload(path, file, { upsert: false, contentType: file.type });

    if (uploadError) {
      throw toServiceError(uploadError, 'Could not upload study resource.');
    }

    const signedUrl = await storageService.getResourceSignedUrl(
      path,
      RESOURCE_SIGNED_URL_TTL_SECONDS
    );
    return { path, signedUrl };
  },

  async getResourceSignedUrl(path, expiresInSeconds = RESOURCE_SIGNED_URL_TTL_SECONDS) {
    if (!isSupabaseConfigured || !supabase || !path) return null;
    const safeTtl = Math.min(Math.max(Number(expiresInSeconds) || 600, 60), 900);
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKETS.STUDY_RESOURCES)
      .createSignedUrl(path, safeTtl);

    if (error) throw toServiceError(error, 'Could not generate download link.');
    return data?.signedUrl || null;
  },

  async deleteStudyResource(path) {
    if (!isSupabaseConfigured || !supabase || !path) return;
    const { error } = await supabase.storage.from(STORAGE_BUCKETS.STUDY_RESOURCES).remove([path]);
    if (error) throw toServiceError(error, 'Could not delete study resource file.');
  },
};
