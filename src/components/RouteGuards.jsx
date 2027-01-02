// src/components/RouteGuards.jsx
import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

function AuthLoadingFallback({ timedOut }) {
  if (timedOut) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm text-[var(--gray-600)]">
          Connection is taking longer than expected. Please reload the page.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-5 py-2 rounded-full bg-[var(--ink)] text-white text-xs font-semibold cursor-pointer"
        >
          Reload
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-[60vh] flex items-center justify-center text-sm text-[var(--gray-600)]">
      Loading...
    </div>
  );
}

/**
 * Protects routes that require an authenticated user.
 * Redirects unauthenticated visitors to /auth while preserving the target path.
 */
export function RequireAuth({ children, redirectTo = '/auth' }) {
  const { isAuthenticated, authLoading, authTimedOut } = useAuth();
  const location = useLocation();

  if (authLoading) {
    return <AuthLoadingFallback timedOut={false} />;
  }

  if (authTimedOut && !isAuthenticated) {
    return <AuthLoadingFallback timedOut={true} />;
  }

  if (!isAuthenticated) {
    return <Navigate to={redirectTo} state={{ from: location.pathname }} replace />;
  }

  return children;
}

/**
 * Protects routes by RBAC role (e.g., allowedRoles={['admin', 'mentor']}).
 * Optionally allows pending/rejected mentor applicants via allowMentorApplicant.
 */
export function RequireRole({
  children,
  allowedRoles = [],
  allowMentorApplicant = false,
  fallbackPath = '/mentors',
}) {
  const { isAuthenticated, role, mentorStatus, authLoading, authTimedOut } = useAuth();
  const location = useLocation();

  if (authLoading) {
    return <AuthLoadingFallback timedOut={false} />;
  }

  if (authTimedOut && !isAuthenticated) {
    return <AuthLoadingFallback timedOut={true} />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/auth" state={{ from: location.pathname }} replace />;
  }

  const hasRole = allowedRoles.length === 0 || allowedRoles.includes(role);
  const isApprovedMentor = allowedRoles.includes('mentor') && mentorStatus === 'approved';
  const isApplicantAllowed =
    allowMentorApplicant && (mentorStatus === 'pending' || mentorStatus === 'rejected');

  if (!hasRole && !isApprovedMentor && !isApplicantAllowed) {
    return <Navigate to={fallbackPath} replace />;
  }

  return children;
}
