// src/hooks/useAuth.js
// Dedicated Auth & RBAC hook backed by AppContext / Supabase Auth.
import { useApp } from '../context/AppContext';

export function useAuth() {
  const {
    currentUser,
    authLoading,
    authTimedOut,
    passwordRecoveryMode,
    isSupabaseConfigured,
    logIn,
    signUp,
    logOut,
    logout,
    resendConfirmationEmail,
    resetPassword,
    updatePassword,
  } = useApp();

  const role = currentUser?.role || null;
  const mentorStatus = currentUser?.mentorStatus || null;

  return {
    user: currentUser,
    currentUser,
    role,
    mentorStatus,
    isAuthenticated: Boolean(currentUser),
    isAdmin: role === 'admin',
    isMentor: role === 'mentor' || mentorStatus === 'approved',
    isStudent: role === 'student',
    authLoading,
    authTimedOut,
    passwordRecoveryMode,
    isSupabaseConfigured,
    logIn,
    signUp,
    logOut,
    logout,
    resendConfirmationEmail,
    resetPassword,
    updatePassword,
  };
}
