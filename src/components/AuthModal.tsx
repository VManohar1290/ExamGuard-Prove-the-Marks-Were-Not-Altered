import { useState, useEffect, useCallback } from 'react';
import {
  X,
  RefreshCw,
  Mail,
  Lock,
  Pencil,
  LogIn,
  KeyRound,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import type { InstitutionSettings, SmtpStatus, UserPublic, UserRole } from '../../shared/types';
import { apiRequest, setSessionToken } from '../lib/api';
import { auth, googleProvider, syncFirebaseUserProfile } from '../lib/firebase';
import { BmsCrest } from './BmsCrest';

interface AuthModalProps {
  initialRole: UserRole;
  resetToken?: string;
  institution: InstitutionSettings;
  smtp: SmtpStatus;
  onSuccess: (user: UserPublic) => void;
  onClose: () => void;
}

const ROLE_TABS: Array<{ role: UserRole; label: string; placeholder: string }> = [
  { role: 'student', label: 'Student', placeholder: 'Enter USN or email address' },
  { role: 'teacher', label: 'Faculty', placeholder: 'Enter Faculty ID or email' },
  { role: 'admin', label: 'Admin', placeholder: 'Enter Admin ID or email' },
  { role: 'coe', label: 'COE', placeholder: 'Enter COE ID or email' },
];

type AuthMode = 'login' | 'login_otp' | 'forgot' | 'reset_otp' | 'reset_token';

export function AuthModal({
  initialRole,
  resetToken: initialResetToken,
  institution,
  smtp,
  onSuccess,
  onClose,
}: AuthModalProps) {
  const [role, setRole] = useState<UserRole>(initialRole);
  const [mode, setMode] = useState<AuthMode>(initialResetToken ? 'reset_token' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [captcha, setCaptcha] = useState<{ captchaId: string; imageDataUrl: string; length: number } | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);

  // OTP challenge state (shared cleanly between login_otp and reset_otp)
  const [challengeId, setChallengeId] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [previewOtp, setPreviewOtp] = useState<string | undefined>(undefined);

  // Password reset state
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [newPassword, setNewPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    try {
      const data = await apiRequest<{ captchaId: string; imageDataUrl: string; length: number }>(
        '/api/auth/captcha'
      );
      setCaptcha(data);
      setCaptchaAnswer('');
    } catch {
      setError('Unable to load security code. Please retry.');
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'login' || mode === 'forgot') {
      void loadCaptcha();
    }
  }, [mode, loadCaptcha]);

  const handleRoleSwitch = (nextRole: UserRole) => {
    setRole(nextRole);
    setUsername('');
    setPassword('');
    setCaptchaAnswer('');
    setError('');
    setNotice('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captcha) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{
        token?: string;
        user?: UserPublic;
        otpRequired?: boolean;
        challengeId?: string;
        maskedEmail?: string;
        message?: string;
        previewOtp?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          role,
          username,
          password,
          captchaId: captcha.captchaId,
          captchaAnswer,
        }),
      });

      if (res.otpRequired && res.challengeId) {
        setChallengeId(res.challengeId);
        setMaskedEmail(res.maskedEmail || 'your registered email');
        setOtpCode('');
        setPreviewOtp(res.previewOtp);
        setNotice(res.message || `Enter the 6-digit OTP sent to ${res.maskedEmail}.`);
        setMode('login_otp');
        return;
      }

      if (res.token && res.user) {
        setSessionToken(res.token);
        onSuccess(res.user);
      }
    } catch (err: any) {
      setError(err?.message || 'Sign-in failed. Please check your credentials and security code.');
      void loadCaptcha();
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ token: string; user: UserPublic }>('/api/auth/login/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ challengeId, otp: otpCode.trim() }),
      });
      setSessionToken(res.token);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async (purpose: 'login' | 'reset') => {
    setResending(true);
    setError('');
    setNotice('');
    try {
      const endpoint =
        purpose === 'login' ? '/api/auth/login/resend-otp' : '/api/auth/reset-password/resend-otp';
      const res = await apiRequest<{ message: string; previewOtp?: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ challengeId }),
      });
      setOtpCode('');
      setPreviewOtp(res.previewOtp);
      setNotice(res.message);
    } catch (err: any) {
      setError(err?.message || 'Unable to resend OTP.');
    } finally {
      setResending(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError('');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!cred.user.email) {
        throw new Error('Google account did not return an email address.');
      }
      const res = await apiRequest<{ token: string; user: UserPublic }>('/api/auth/firebase-link', {
        method: 'POST',
        body: JSON.stringify({
          email: cred.user.email,
          displayName: cred.user.displayName || cred.user.email.split('@')[0],
          uid: cred.user.uid,
          emailVerified: cred.user.emailVerified,
        }),
      });
      void syncFirebaseUserProfile(res.user.role);
      setSessionToken(res.token);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || 'Google Sign-In could not be completed.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captcha) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{
        challengeId: string;
        maskedEmail: string;
        message: string;
        delivered: boolean;
        smtpConfigured: boolean;
        previewOtp?: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({
          role,
          email,
          captchaId: captcha.captchaId,
          captchaAnswer,
        }),
      });
      setChallengeId(res.challengeId);
      setMaskedEmail(res.maskedEmail);
      setOtpCode('');
      setNewPassword('');
      setPreviewOtp(res.previewOtp);
      setNotice(res.message);
      setMode('reset_otp');
    } catch (err: any) {
      setError(err?.message || 'Password reset request failed.');
      void loadCaptcha();
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyResetOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          challengeId,
          otp: otpCode.trim(),
          newPassword,
        }),
      });
      setNotice(res.message);
      setMode('login');
      setPassword('');
      setNewPassword('');
      setOtpCode('');
      setPreviewOtp(undefined);
    } catch (err: any) {
      setError(err?.message || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetByToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword }),
      });
      setNotice(res.message);
      setMode('login');
      setPassword('');
      setNewPassword('');
    } catch (err: any) {
      setError(err?.message || 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const activeTabMeta = ROLE_TABS.find((t) => t.role === role) || ROLE_TABS[0];

  const backToLogin = () => {
    setMode('login');
    setOtpCode('');
    setPreviewOtp(undefined);
    setError('');
    setNotice('');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F2140]/65 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="BMS Portal Sign In"
    >
      <div className="bg-[#FAF7F2] rounded-sm border border-[#E5DCCB] shadow-2xl max-w-lg w-full overflow-hidden max-h-[94vh] flex flex-col">
        {/* Classic College Header Band */}
        <div className="bg-[#0F2140] text-white px-6 py-4 flex items-center justify-between gap-4 border-b-2 border-[#B8923A] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <BmsCrest customSvg={institution.activeCrestSvg} variant="white" className="w-9 h-9 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-serif text-base font-bold leading-tight truncate">
                {institution.name}
              </h2>
              <p className="text-[11px] text-[#E6CB88] truncate">
                {institution.address}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-1.5 text-slate-300 hover:text-white rounded-sm hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 sm:p-7 overflow-y-auto bg-white">
          <div className="mb-5 px-4 py-2.5 bg-[#FBF6E9] border-l-2 border-[#B8923A] text-xs text-[#4A3C1B]">
            <span className="font-semibold">Note:</span> For login or hall ticket issues, email{' '}
            <a
              href={`mailto:${institution.contactEmail}`}
              className="font-semibold text-[#0F2140] hover:underline"
            >
              {institution.contactEmail}
            </a>
            .
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-sm">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-4 px-3.5 py-2.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-sm">
              {notice}
            </div>
          )}

          {mode === 'login' && (
            <>
              <div className="grid grid-cols-4 border-b border-[#E5DCCB] mb-5">
                {ROLE_TABS.map((t) => (
                  <button
                    key={t.role}
                    type="button"
                    onClick={() => handleRoleSwitch(t.role)}
                    className={`pb-2.5 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                      role === t.role
                        ? 'border-[#B8923A] text-[#0F2140]'
                        : 'border-transparent text-[#6E7785] hover:text-[#0F2140]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleLogin} className="space-y-5">
                <div>
                  <label
                    htmlFor="auth-username"
                    className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                  >
                    Email / Username
                  </label>
                  <div className="relative border-b border-[#C9BEAA] focus-within:border-[#0F2140] transition-colors">
                    <Mail className="w-4 h-4 text-[#8C96A5] absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={activeTabMeta.placeholder}
                      className="w-full pl-8 pr-3 py-2.5 text-sm text-[#0F2140] placeholder:text-[#94A3B8] bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative border-b border-[#C9BEAA] focus-within:border-[#0F2140] transition-colors">
                    <Lock className="w-4 h-4 text-[#8C96A5] absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-8 pr-3 py-2.5 text-sm text-[#0F2140] placeholder:text-[#94A3B8] bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start pt-1">
                  <div className="sm:col-span-6">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5">
                      Security Code
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="h-[46px] w-[156px] border border-[#D8CEBC] bg-[#FAF8F5] rounded-xs flex items-center justify-center overflow-hidden shrink-0">
                        {captcha?.imageDataUrl ? (
                          <img
                            src={captcha.imageDataUrl}
                            alt="Security verification code"
                            className="w-full h-full object-contain select-none"
                          />
                        ) : (
                          <span className="text-xs text-[#6E7785]">Loading...</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadCaptcha()}
                        disabled={captchaLoading}
                        aria-label="Refresh security code"
                        title="Refresh security code"
                        className="h-[46px] w-10 border border-[#D8CEBC] bg-[#FAF7F2] text-[#8C6D27] hover:bg-[#F3ECE0] hover:text-[#0F2140] rounded-xs flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-4 h-4 ${captchaLoading ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                    <p className="text-[11px] text-[#6E7785] mt-1.5">
                      5 characters · not case-sensitive
                    </p>
                  </div>

                  <div className="sm:col-span-6">
                    <label
                      htmlFor="auth-captcha"
                      className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                    >
                      Enter Code
                    </label>
                    <div className="relative border-b border-[#C9BEAA] focus-within:border-[#0F2140] transition-colors h-[46px] flex items-center">
                      <Pencil className="w-3.5 h-3.5 text-[#8C96A5] absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-captcha"
                        type="text"
                        required
                        maxLength={5}
                        autoComplete="off"
                        value={captchaAnswer}
                        onChange={(e) => setCaptchaAnswer(e.target.value)}
                        placeholder="Type the code"
                        className="w-full pl-7 pr-2 py-2 text-sm tracking-widest uppercase text-[#0F2140] placeholder:text-[#94A3B8] placeholder:normal-case placeholder:tracking-normal bg-transparent focus:outline-none font-mono"
                      />
                    </div>
                  </div>
                </div>

                {(role === 'admin' || role === 'coe') && (
                  <p className="text-[11px] text-[#5A6475] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#8C6D27] shrink-0" />
                    A 6-digit email OTP will be sent to complete {role === 'coe' ? 'COE' : 'Admin'} sign-in.
                  </p>
                )}

                <div className="space-y-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 text-xs font-bold uppercase tracking-[0.14em] text-white bg-[#0F2140] hover:bg-[#19325C] rounded-xs transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    {loading ? 'Verifying...' : role === 'admin' || role === 'coe' ? 'Continue to Email OTP' : 'Sign In'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError('');
                      setNotice('');
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-bold uppercase tracking-[0.12em] text-[#334155] bg-white border border-[#D8CEBC] hover:bg-[#FAF7F2] hover:border-[#B8923A] rounded-xs transition-colors cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5 text-[#6E7785]" />
                    Set / Reset Password
                  </button>
                </div>
              </form>

              <div className="mt-4 pt-4 border-t border-[#EFE8DC]">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  className="w-full py-2 text-xs font-medium text-[#334155] bg-[#FAF7F2] border border-[#E5DCCB] rounded-xs hover:bg-[#F3ECE0] transition-colors cursor-pointer"
                >
                  Continue with Google Account
                </button>
              </div>
            </>
          )}

          {mode === 'login_otp' && (
            <form onSubmit={handleVerifyLoginOtp} className="space-y-5">
              <div className="text-center">
                <div className="w-11 h-11 rounded-full bg-[#FAF5E8] border border-[#E5DCCB] text-[#8C6D27] flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="font-serif text-xl font-bold text-[#0F2140]">
                  Email OTP Verification
                </h3>
                <p className="text-xs text-[#5A6475] mt-1.5 leading-relaxed">
                  Enter the 6-digit verification code sent to <strong className="text-[#0F2140]">{maskedEmail}</strong> to sign in to the {role === 'coe' ? 'COE' : 'Administrator'} portal.
                </p>
              </div>

              {previewOtp && (
                <div className="p-3 bg-[#FBF6E9] border border-[#E5DCCB] rounded-xs text-center text-xs text-[#4A3C1B]">
                  Preview mode (SMTP not configured): <span className="font-mono font-bold tracking-widest">{previewOtp}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="login-otp-input"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5 text-center"
                >
                  6-Digit OTP Code
                </label>
                <input
                  id="login-otp-input"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full py-3 text-center text-2xl font-mono font-bold tracking-[0.45em] text-[#0F2140] border border-[#D8CEBC] rounded-xs focus:outline-none focus:border-[#0F2140] bg-[#FAF8F5]"
                />
                <p className="text-[11px] text-[#6E7785] text-center mt-1.5">
                  Valid for 10 minutes · single use
                </p>
              </div>

              <button
                type="submit"
                disabled={loading || otpCode.length !== 6}
                className="w-full py-3 text-xs font-bold uppercase tracking-[0.14em] text-white bg-[#0F2140] hover:bg-[#19325C] rounded-xs cursor-pointer disabled:opacity-60"
              >
                {loading ? 'Verifying OTP...' : 'Verify OTP & Sign In'}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => void handleResendOtp('login')}
                  disabled={resending}
                  className="font-semibold text-[#8C6D27] hover:underline cursor-pointer disabled:opacity-50"
                >
                  {resending ? 'Sending...' : 'Resend OTP'}
                </button>
                <button
                  type="button"
                  onClick={backToLogin}
                  className="inline-flex items-center gap-1 font-medium text-[#5A6475] hover:text-[#0F2140] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgotSubmit} className="space-y-5">
              <div>
                <h3 className="font-serif text-lg font-bold text-[#0F2140]">Set / Reset Password</h3>
                <p className="text-xs text-[#5A6475] mt-1">
                  Select your role and enter your registered email address. We will send a 6-digit OTP to verify your identity.
                  {smtp.configured ? ` Sent via ${smtp.fromName}.` : ''}
                </p>
              </div>

              <div className="grid grid-cols-4 border-b border-[#E5DCCB]">
                {ROLE_TABS.map((t) => (
                  <button
                    key={t.role}
                    type="button"
                    onClick={() => {
                      setRole(t.role);
                      setError('');
                    }}
                    className={`pb-2 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                      role === t.role
                        ? 'border-[#B8923A] text-[#0F2140]'
                        : 'border-transparent text-[#6E7785] hover:text-[#0F2140]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div>
                <label
                  htmlFor="forgot-email"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                >
                  Registered Email Address
                </label>
                <div className="relative border-b border-[#C9BEAA] focus-within:border-[#0F2140]">
                  <Mail className="w-4 h-4 text-[#8C96A5] absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="w-full pl-8 pr-3 py-2.5 text-sm text-[#0F2140] bg-transparent focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                <div className="sm:col-span-6">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5">
                    Security Code
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="h-[46px] w-[156px] border border-[#D8CEBC] bg-[#FAF8F5] rounded-xs flex items-center justify-center overflow-hidden shrink-0">
                      {captcha?.imageDataUrl && (
                        <img
                          src={captcha.imageDataUrl}
                          alt="Security verification code"
                          className="w-full h-full object-contain select-none"
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadCaptcha()}
                      aria-label="Refresh security code"
                      className="h-[46px] w-10 border border-[#D8CEBC] bg-[#FAF7F2] text-[#8C6D27] hover:bg-[#F3ECE0] rounded-xs flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-4 h-4 ${captchaLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
                <div className="sm:col-span-6">
                  <label
                    htmlFor="forgot-captcha"
                    className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                  >
                    Enter Code
                  </label>
                  <div className="relative border-b border-[#C9BEAA] focus-within:border-[#0F2140] h-[46px] flex items-center">
                    <Pencil className="w-3.5 h-3.5 text-[#8C96A5] absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="forgot-captcha"
                      type="text"
                      required
                      maxLength={5}
                      autoComplete="off"
                      value={captchaAnswer}
                      onChange={(e) => setCaptchaAnswer(e.target.value)}
                      placeholder="Type the code"
                      className="w-full pl-7 pr-2 py-2 text-sm tracking-widest uppercase text-[#0F2140] bg-transparent focus:outline-none font-mono"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 text-xs font-bold uppercase tracking-[0.14em] text-white bg-[#0F2140] hover:bg-[#19325C] rounded-xs cursor-pointer disabled:opacity-60"
              >
                {loading ? 'Sending OTP...' : 'Send Reset OTP'}
              </button>
              <button
                type="button"
                onClick={backToLogin}
                className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#5A6475] hover:text-[#0F2140] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </form>
          )}

          {mode === 'reset_otp' && (
            <form onSubmit={handleVerifyResetOtp} className="space-y-5">
              <div className="flex items-start gap-2.5 p-3 bg-[#FAF7F2] border border-[#E5DCCB] rounded-xs text-xs text-[#5A6475]">
                <KeyRound className="w-4 h-4 text-[#8C6D27] shrink-0 mt-0.5" />
                <p>
                  Enter the 6-digit OTP sent to <strong className="text-[#0F2140]">{maskedEmail}</strong> and choose your new password (minimum 8 characters).
                </p>
              </div>

              {previewOtp && (
                <div className="p-3 bg-[#FBF6E9] border border-[#E5DCCB] rounded-xs text-center text-xs text-[#4A3C1B]">
                  Preview mode (SMTP not configured): <span className="font-mono font-bold tracking-widest">{previewOtp}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="reset-otp-input"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                >
                  6-Digit Verification OTP
                </label>
                <input
                  id="reset-otp-input"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-3 py-2.5 text-center text-xl font-mono font-bold tracking-[0.4em] text-[#0F2140] border border-[#D8CEBC] rounded-xs focus:outline-none focus:border-[#0F2140] bg-[#FAF8F5]"
                />
              </div>

              <div>
                <label
                  htmlFor="reset-new-pw"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                >
                  New Password
                </label>
                <div className="relative border-b border-[#C9BEAA] focus-within:border-[#0F2140]">
                  <Lock className="w-4 h-4 text-[#8C96A5] absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="reset-new-pw"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full pl-8 pr-3 py-2.5 text-sm text-[#0F2140] bg-transparent focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || otpCode.length !== 6}
                className="w-full py-3 text-xs font-bold uppercase tracking-[0.14em] text-white bg-[#0F2140] hover:bg-[#19325C] rounded-xs cursor-pointer disabled:opacity-60"
              >
                {loading ? 'Updating Password...' : 'Verify OTP & Update Password'}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => void handleResendOtp('reset')}
                  disabled={resending}
                  className="font-semibold text-[#8C6D27] hover:underline cursor-pointer disabled:opacity-50"
                >
                  {resending ? 'Sending...' : 'Resend OTP'}
                </button>
                <button
                  type="button"
                  onClick={backToLogin}
                  className="inline-flex items-center gap-1 font-medium text-[#5A6475] hover:text-[#0F2140] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              </div>
            </form>
          )}

          {mode === 'reset_token' && (
            <form onSubmit={handleResetByToken} className="space-y-5">
              <div className="flex items-start gap-2.5 p-3 bg-[#FAF7F2] border border-[#E5DCCB] rounded-xs text-xs text-[#5A6475]">
                <KeyRound className="w-4 h-4 text-[#8C6D27] shrink-0 mt-0.5" />
                <p>Enter your reset token and choose a new password (minimum 8 characters).</p>
              </div>
              <div>
                <label
                  htmlFor="reset-token"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                >
                  Reset Token
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#D8CEBC] rounded-xs focus:outline-none focus:border-[#0F2140]"
                />
              </div>
              <div>
                <label
                  htmlFor="reset-token-pw"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#334155] mb-1.5"
                >
                  New Password
                </label>
                <input
                  id="reset-token-pw"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D8CEBC] rounded-xs focus:outline-none focus:border-[#0F2140]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 text-xs font-bold uppercase tracking-[0.14em] text-white bg-[#0F2140] hover:bg-[#19325C] rounded-xs cursor-pointer disabled:opacity-60"
              >
                {loading ? 'Updating...' : 'Update Password'}
              </button>
              <button
                type="button"
                onClick={backToLogin}
                className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#5A6475] hover:text-[#0F2140] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
