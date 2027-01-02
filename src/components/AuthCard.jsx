// src/components/AuthCard.jsx
import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  Eye,
  EyeSlash,
  ArrowRight,
  CaretDown,
  EnvelopeSimple,
  ArrowLeft,
} from '@phosphor-icons/react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './ui/tabs';
import { CodeOfConductModal } from './CodeOfConductModal';
import { useApp } from '../context/AppContext';
import {
  validateUniversityEmail,
  isValidEmailSyntax,
  getPasswordStrength,
  NED_EMAIL_ERROR,
} from '../lib/validators';
import { toast } from 'sonner';

export function AuthCard({ initialTab = 'login', onAuthSuccess, showBecomeMentorLink = true }) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    logIn,
    signUp,
    resendConfirmationEmail,
    resetPassword,
    updatePassword,
    passwordRecoveryMode,
    users,
    isSupabaseConfigured,
  } = useApp();

  const normalizedInitialTab = initialTab === 'signup' ? 'signup' : 'login';
  const [activeTab, setActiveTab] = useState(normalizedInitialTab);
  const [showAdminNote, setShowAdminNote] = useState(false);

  // State: Email Verification Screen & Resend Cooldown
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState('');
  const [unconfirmedLoginEmail, setUnconfirmedLoginEmail] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendingEmail, setResendingEmail] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleResendVerification = async (targetEmail) => {
    const cleanEmail = (targetEmail || '').trim().toLowerCase();
    if (!cleanEmail || resendCooldown > 0 || resendingEmail) return;
    setResendingEmail(true);
    try {
      await resendConfirmationEmail(cleanEmail);
      setResendCooldown(60);
      toast.success(`Verification email resent to ${cleanEmail}. Check your inbox and Spam/Junk folder.`);
    } catch (err) {
      toast.error(err?.message || 'Could not resend verification email.');
    } finally {
      setResendingEmail(false);
    }
  };

  // State: Forgot Password & Recovery
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);

  // State: Login Form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loginError, setLoginError] = useState('');
  const [loginSubmitting, setLoginSubmitting] = useState(false);

  // State: Sign Up Form
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [agreeCode, setAgreeCode] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [signupError, setSignupError] = useState('');
  const [signupNotice, setSignupNotice] = useState('');
  const [signupSubmitting, setSignupSubmitting] = useState(false);

  const strength = getPasswordStrength(signupPassword);
  const isEmailValidDomain = !signupEmail || validateUniversityEmail(signupEmail);

  // Offline fallback admin account (only used when Supabase env vars are missing)
  const offlineAdmin = !isSupabaseConfigured
    ? users.find((u) => u.role === 'admin')
    : null;
  const showDemoAdminNote = isSupabaseConfigured || Boolean(offlineAdmin);

  const handleSuccessfulAuth = (user) => {
    if (onAuthSuccess) {
      onAuthSuccess(user);
      return;
    }

    // Check redirect target saved in location.state or URL
    const savedRedirect = location.state?.from || new URLSearchParams(location.search).get('redirect');

    if (savedRedirect && savedRedirect !== '/' && savedRedirect !== '/auth') {
      navigate(savedRedirect, { replace: true });
      return;
    }

    if (
      user.role === 'admin' ||
      user.role === 'mentor' ||
      user.mentorStatus === 'approved'
    ) {
      navigate('/dashboard', { replace: true });
    } else {
      navigate('/mentors', { replace: true });
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setLoginError('');

    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!cleanEmail) {
      const msg = 'Please enter your email address.';
      setLoginError(msg);
      toast.error(msg);
      return;
    }
    // Allow admin login (created in Supabase) to bypass NED_EMAIL_REGEX on Log in only
    if (!isValidEmailSyntax(cleanEmail)) {
      const msg = 'Please enter a valid email address.';
      setLoginError(msg);
      toast.error(msg);
      return;
    }
    if (!loginPassword) {
      const msg = 'Please enter your password.';
      setLoginError(msg);
      toast.error(msg);
      return;
    }

    setLoginSubmitting(true);
    setUnconfirmedLoginEmail('');
    try {
      const user = await logIn(cleanEmail, loginPassword);
      toast.success(`Welcome back, ${user.name}!`);
      handleSuccessfulAuth(user);
    } catch (err) {
      const rawMsg = err?.message || 'Login failed.';
      if (/email not confirmed/i.test(rawMsg)) {
        const friendly =
          'Your NED Cloud email is not verified yet. Please click the verification link in your inbox (or Spam/Junk folder) before signing in.';
        setUnconfirmedLoginEmail(cleanEmail);
        setLoginError(friendly);
        toast.error(friendly);
      } else {
        setLoginError(rawMsg);
        toast.error(rawMsg);
      }
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e) => {
    e.preventDefault();
    setSignupError('');
    setSignupNotice('');

    if (!signupName.trim()) {
      const msg = 'Please enter your full name.';
      setSignupError(msg);
      toast.error(msg);
      return;
    }
    if (!signupEmail.trim() || !validateUniversityEmail(signupEmail)) {
      setSignupError(NED_EMAIL_ERROR);
      toast.error(NED_EMAIL_ERROR);
      return;
    }
    if (signupPassword.length < 6) {
      const msg = 'Password must be at least 6 characters.';
      setSignupError(msg);
      toast.error(msg);
      return;
    }
    if (signupPassword !== signupConfirm) {
      const msg = 'Passwords do not match.';
      setSignupError(msg);
      toast.error(msg);
      return;
    }
    if (!agreeCode) {
      const msg = 'You must agree to the Code of Conduct to register.';
      setSignupError(msg);
      toast.error(msg);
      return;
    }

    setSignupSubmitting(true);
    try {
      const user = await signUp(signupName.trim(), signupEmail.trim().toLowerCase(), signupPassword);
      if (user?.needsEmailConfirmation || user?.requiresEmailConfirmation) {
        setPendingVerificationEmail(user.email || signupEmail.trim().toLowerCase());
        setResendCooldown(60);
        toast.success('Verification email sent! Please check your NED Cloud inbox.');
        return;
      }
      toast.success(`Account created successfully! Welcome, ${user.name}.`);
      handleSuccessfulAuth(user);
    } catch (err) {
      const msg = err?.message || 'Registration failed.';
      setSignupError(msg);
      toast.error(msg);
    } finally {
      setSignupSubmitting(false);
    }
  };

  // Dedicated "Verify your NED Cloud Email" screen when email confirmation is required
  if (pendingVerificationEmail) {
    return (
      <div className="w-full bg-[var(--white)] border border-[var(--line)] rounded-[28px] p-6 sm:p-8 shadow-sm text-center space-y-5">
        <div className="size-12 rounded-full bg-[var(--mint)] text-[var(--green-900)] flex items-center justify-center mx-auto">
          <EnvelopeSimple className="size-6" weight="bold" />
        </div>

        <div className="space-y-2">
          <h2 className="font-heading font-bold text-2xl text-[var(--ink)]">
            Verify your NED Cloud Email
          </h2>
          <p className="text-xs text-[var(--gray-600)] leading-relaxed">
            We sent a confirmation link to{' '}
            <strong className="text-[var(--ink)] break-all">{pendingVerificationEmail}</strong>.
          </p>
          <p className="text-xs text-[var(--gray-600)] leading-relaxed">
            Open your <strong className="text-[var(--ink)]">@cloud.neduet.edu.pk</strong> inbox and click the verification link to activate your account. If you do not see it within a minute, check your <strong>Spam / Junk</strong> folder.
          </p>
        </div>

        <div className="space-y-2.5 pt-2">
          <button
            type="button"
            disabled={resendCooldown > 0 || resendingEmail}
            onClick={() => handleResendVerification(pendingVerificationEmail)}
            className="w-full py-3 rounded-full bg-[var(--ink)] hover:bg-[#222222] disabled:opacity-50 text-[var(--white)] text-xs font-semibold transition-colors cursor-pointer"
          >
            {resendingEmail
              ? 'Sending...'
              : resendCooldown > 0
                ? `Resend verification email (${resendCooldown}s)`
                : 'Resend verification email'}
          </button>

          <button
            type="button"
            onClick={() => {
              setLoginEmail(pendingVerificationEmail);
              setPendingVerificationEmail('');
              setActiveTab('login');
            }}
            className="w-full py-2.5 rounded-full border border-[var(--line)] bg-[var(--white)] hover:bg-[var(--snow)] text-[var(--ink)] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft className="size-3.5" weight="bold" />
            <span>Back to Sign In</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-[var(--white)] border border-[var(--line)] rounded-[28px] p-6 sm:p-8 shadow-sm">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="flex justify-start mb-6">
          <TabsList className="bg-[var(--snow)] p-1 rounded-full flex gap-1 border border-[var(--line)]">
            <TabsTrigger
              value="login"
              className="px-5 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors data-[state=active]:bg-[var(--ink)] data-[state=active]:text-[var(--white)] text-[var(--gray-600)] hover:text-[var(--ink)]"
            >
              Sign In
            </TabsTrigger>
            <TabsTrigger
              value="signup"
              className="px-5 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors data-[state=active]:bg-[var(--ink)] data-[state=active]:text-[var(--white)] text-[var(--gray-600)] hover:text-[var(--ink)]"
            >
              Sign Up
            </TabsTrigger>
          </TabsList>
        </div>

        {/* TAB 1: LOGIN */}
        <TabsContent value="login" className="space-y-4 focus-visible:outline-none">
          <div className="text-left">
            <h2 className="font-heading font-bold text-2xl text-[var(--ink)]">
              Welcome back
            </h2>
            <p className="text-xs text-[var(--gray-600)] mt-1">
              Sign in with your verified NED student credentials
            </p>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-3.5 text-left">
            {loginError && (
              <div className="p-3 rounded-[14px] border border-[var(--error)]/40 bg-red-50 text-xs text-[var(--error)] font-medium space-y-2">
                <p>{loginError}</p>
                {unconfirmedLoginEmail && (
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || resendingEmail}
                    onClick={() => handleResendVerification(unconfirmedLoginEmail)}
                    className="px-3.5 py-1.5 rounded-full bg-[var(--ink)] text-white text-[11px] font-semibold hover:bg-[var(--green-900)] disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {resendingEmail
                      ? 'Sending...'
                      : resendCooldown > 0
                        ? `Resend verification email (${resendCooldown}s)`
                        : 'Resend verification email'}
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[var(--ink)]">
                NED University Email <span className="text-[var(--error)]">*</span>
              </label>
              <input
                type="email"
                placeholder="hasan4801212@cloud.neduet.edu.pk"
                value={loginEmail}
                onChange={(e) => {
                  setLoginEmail(e.target.value);
                  if (loginError) setLoginError('');
                }}
                className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 text-xs text-[var(--ink)] outline-none"
              />
              <p className="text-[11px] text-[var(--gray-600)] leading-snug">
                {NED_EMAIL_ERROR}
              </p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--ink)]">
                  Password <span className="text-[var(--error)]">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowForgotModal(true)}
                  className="text-[11px] text-[var(--green-600)] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={(e) => {
                    setLoginPassword(e.target.value);
                    if (loginError) setLoginError('');
                  }}
                  className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 pr-10 text-xs text-[var(--ink)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword(!showLoginPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--gray-600)] hover:text-[var(--ink)]"
                >
                  {showLoginPassword ? <EyeSlash className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs pt-1">
              <label className="flex items-center gap-2 text-[var(--gray-600)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded size-3.5 accent-[var(--ink)]"
                />
                <span>Remember this device</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={loginSubmitting}
              className="w-full py-3 rounded-full bg-[var(--ink)] hover:bg-[#222222] disabled:opacity-60 text-[var(--white)] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
            >
              <span>{loginSubmitting ? 'Signing In...' : 'Sign In'}</span>
              <ArrowRight className="size-3.5" weight="bold" />
            </button>
          </form>

          {/* Small collapsed Demo admin note */}
          {showDemoAdminNote && (
            <div className="rounded-[14px] border border-[var(--line)] bg-[var(--snow)] p-3 text-xs text-left">
              <button
                type="button"
                onClick={() => setShowAdminNote(!showAdminNote)}
                className="w-full flex items-center justify-between text-left font-semibold text-[var(--ink)] cursor-pointer"
              >
                <span>Demo admin</span>
                <CaretDown className={`size-3.5 transition-transform ${showAdminNote ? 'rotate-180' : ''}`} weight="bold" />
              </button>

              {showAdminNote && (
                <div className="pt-2 border-t border-[var(--line)] mt-2 text-[11px] text-[var(--gray-600)] leading-relaxed">
                  {offlineAdmin ? (
                    <button
                      type="button"
                      onClick={() => {
                        setLoginEmail(offlineAdmin.email);
                        setLoginPassword('Password123');
                        toast.info(`Filled offline admin credentials (${offlineAdmin.email})`);
                      }}
                      className="w-full flex items-center justify-between p-1.5 rounded-[8px] bg-[var(--white)] border border-[var(--line)] hover:border-[var(--ink)] transition-colors text-left cursor-pointer"
                    >
                      <div>
                        <p className="font-semibold text-[var(--ink)] text-[11px]">{offlineAdmin.name}</p>
                        <p className="text-[10px] text-[var(--gray-600)]">{offlineAdmin.email}</p>
                      </div>
                      <span className="text-[10px] uppercase font-bold text-[var(--green-600)]">admin</span>
                    </button>
                  ) : (
                    <p>
                      Administrators can sign in directly above using the admin account configured in Supabase (admin login bypasses the student NED email pattern).
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </TabsContent>

        {/* TAB 2: SIGN UP */}
        <TabsContent value="signup" className="space-y-4 focus-visible:outline-none">
          <div className="text-left">
            <h2 className="font-heading font-bold text-2xl text-[var(--ink)]">
              Create an account
            </h2>
            <p className="text-xs text-[var(--gray-600)] mt-1">
              Join the official peer tutoring network for NED students
            </p>
          </div>

          <form onSubmit={handleSignupSubmit} className="space-y-3.5 text-left">
            {signupError && (
              <div className="p-3 rounded-[14px] border border-[var(--error)]/40 bg-red-50 text-xs text-[var(--error)] font-medium">
                {signupError}
              </div>
            )}

            {signupNotice && (
              <div className="p-3 rounded-[14px] border border-[var(--green-600)]/40 bg-[var(--mint)] text-xs text-[var(--green-900)] font-medium">
                {signupNotice}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[var(--ink)]">
                Full Name <span className="text-[var(--error)]">*</span>
              </label>
              <input
                type="text"
                placeholder="e.g. Ayesha Siddiqui"
                value={signupName}
                onChange={(e) => {
                  setSignupName(e.target.value);
                  if (signupError) setSignupError('');
                }}
                className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 text-xs text-[var(--ink)] outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[var(--ink)]">
                NED University Email <span className="text-[var(--error)]">*</span>
              </label>
              <input
                type="email"
                placeholder="hasan4801212@cloud.neduet.edu.pk"
                value={signupEmail}
                onChange={(e) => {
                  setSignupEmail(e.target.value);
                  if (signupError) setSignupError('');
                }}
                className={`w-full bg-[var(--white)] border rounded-[14px] px-3.5 py-2.5 text-xs text-[var(--ink)] outline-none ${!isEmailValidDomain
                  ? 'border-[var(--error)] focus:border-[var(--error)]'
                  : 'border-[var(--line)] focus:border-[var(--green-600)]'
                  }`}
              />
              <p
                className={`text-[11px] leading-snug ${!isEmailValidDomain ? 'text-[var(--error)]' : 'text-[var(--gray-600)]'
                  }`}
              >
                {NED_EMAIL_ERROR}
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[var(--ink)]">
                Password <span className="text-[var(--error)]">*</span>
              </label>
              <div className="relative">
                <input
                  type={showSignupPassword ? 'text' : 'password'}
                  placeholder="At least 6 characters"
                  value={signupPassword}
                  onChange={(e) => {
                    setSignupPassword(e.target.value);
                    if (signupError) setSignupError('');
                  }}
                  className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 pr-10 text-xs text-[var(--ink)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowSignupPassword(!showSignupPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--gray-600)] hover:text-[var(--ink)]"
                >
                  {showSignupPassword ? <EyeSlash className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>

              {signupPassword && (
                <div className="space-y-1 pt-1">
                  <div className="h-1 w-full bg-[var(--snow)] rounded-full overflow-hidden flex gap-0.5">
                    <div className={`h-full ${strength.color} transition-all duration-300`} style={{ width: `${(strength.score / 3) * 100}%` }} />
                  </div>
                  <span className="text-[10px] text-[var(--gray-600)]">{strength.label}</span>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[var(--ink)]">
                Confirm Password <span className="text-[var(--error)]">*</span>
              </label>
              <input
                type="password"
                placeholder="Re-enter your password"
                value={signupConfirm}
                onChange={(e) => {
                  setSignupConfirm(e.target.value);
                  if (signupError) setSignupError('');
                }}
                className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 text-xs text-[var(--ink)] outline-none"
              />
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-start gap-2 text-xs text-[var(--gray-600)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreeCode}
                  onChange={(e) => setAgreeCode(e.target.checked)}
                  className="mt-0.5 rounded size-3.5 accent-[var(--ink)]"
                />
                <span>
                  I agree to the{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setShowCodeModal(true);
                    }}
                    className="text-[var(--ink)] underline font-semibold cursor-pointer"
                  >
                    Code of Conduct
                  </button>{' '}
                  and university safety rules.
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={signupSubmitting}
              className="w-full py-3 rounded-full bg-[var(--ink)] hover:bg-[#222222] disabled:opacity-60 text-[var(--white)] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
            >
              <span>{signupSubmitting ? 'Creating Account...' : 'Create Account'}</span>
              <ArrowRight className="size-3.5" weight="bold" />
            </button>
          </form>
        </TabsContent>
      </Tabs>

      {/* Small text link below the form: Want to teach? Become a mentor */}
      {showBecomeMentorLink && (
        <div className="pt-4 border-t border-[var(--line)] mt-4 text-center">
          <Link
            to="/become-a-mentor"
            className="text-xs font-semibold text-[var(--gray-600)] hover:text-[var(--green-600)] transition-colors"
          >
            Want to teach? Become a mentor
          </Link>
        </div>
      )}

      {/* Code of Conduct Modal */}
      <CodeOfConductModal open={showCodeModal} onOpenChange={setShowCodeModal} />

      {/* Forgot Password Modal (Supabase resetPasswordForEmail) */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-[var(--white)] border border-[var(--line)] rounded-[20px] p-6 max-w-sm w-full space-y-3 text-left">
            <h3 className="font-heading font-semibold text-lg text-[var(--ink)]">
              Reset Password
            </h3>
            {forgotSent ? (
              <div className="space-y-3">
                <p className="text-xs text-[var(--green-900)] bg-[var(--mint)] border border-[var(--green-600)]/30 rounded-[12px] p-3 leading-relaxed">
                  Password reset link sent to <strong>{forgotEmail}</strong>. Check your inbox to set a new password.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotModal(false);
                    setForgotSent(false);
                    setForgotEmail('');
                    setForgotError('');
                  }}
                  className="w-full px-5 py-2.5 rounded-full bg-[var(--ink)] text-[var(--white)] text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setForgotError('');
                  const targetEmail = (forgotEmail || loginEmail).trim().toLowerCase();
                  if (!isValidEmailSyntax(targetEmail)) {
                    setForgotError('Please enter a valid email address.');
                    return;
                  }
                  setForgotSubmitting(true);
                  try {
                    await resetPassword(targetEmail);
                    setForgotEmail(targetEmail);
                    setForgotSent(true);
                    toast.success('Password reset email sent.');
                  } catch (err) {
                    const msg = err?.message || 'Could not send reset email.';
                    setForgotError(msg);
                    toast.error(msg);
                  } finally {
                    setForgotSubmitting(false);
                  }
                }}
                className="space-y-3"
              >
                <p className="text-xs text-[var(--gray-600)] leading-relaxed">
                  Enter your account email and we will send you a password reset link via Supabase Auth.
                </p>
                {forgotError && (
                  <p className="text-xs text-[var(--error)] font-medium">{forgotError}</p>
                )}
                <input
                  type="email"
                  placeholder="hasan4801212@cloud.neduet.edu.pk"
                  value={forgotEmail || loginEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 text-xs text-[var(--ink)] outline-none"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotModal(false);
                      setForgotError('');
                    }}
                    className="px-4 py-2 rounded-full border border-[var(--line)] text-[var(--gray-600)] text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={forgotSubmitting}
                    className="px-5 py-2 rounded-full bg-[var(--ink)] text-[var(--white)] text-xs font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    {forgotSubmitting ? 'Sending...' : 'Send Reset Link'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Password Recovery Modal (shown when returning from Supabase reset link) */}
      {passwordRecoveryMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (newRecoveryPassword.length < 6) {
                toast.error('Password must be at least 6 characters.');
                return;
              }
              setRecoverySubmitting(true);
              try {
                await updatePassword(newRecoveryPassword);
                setNewRecoveryPassword('');
                toast.success('Password updated successfully!');
              } catch (err) {
                toast.error(err?.message || 'Could not update password.');
              } finally {
                setRecoverySubmitting(false);
              }
            }}
            className="bg-[var(--white)] border border-[var(--line)] rounded-[20px] p-6 max-w-sm w-full space-y-3 text-left"
          >
            <h3 className="font-heading font-semibold text-lg text-[var(--ink)]">
              Set a New Password
            </h3>
            <p className="text-xs text-[var(--gray-600)] leading-relaxed">
              Choose a new password (at least 6 characters) for your Skill Share account.
            </p>
            <input
              type="password"
              placeholder="New password"
              value={newRecoveryPassword}
              onChange={(e) => setNewRecoveryPassword(e.target.value)}
              className="w-full bg-[var(--white)] border border-[var(--line)] focus:border-[var(--green-600)] rounded-[14px] px-3.5 py-2.5 text-xs text-[var(--ink)] outline-none"
            />
            <button
              type="submit"
              disabled={recoverySubmitting}
              className="w-full py-2.5 rounded-full bg-[var(--ink)] text-[var(--white)] text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {recoverySubmitting ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
