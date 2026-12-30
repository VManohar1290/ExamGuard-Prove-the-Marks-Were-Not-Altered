import crypto from 'node:crypto';

export type OtpPurpose = 'login' | 'reset';

interface OtpChallenge {
  challengeId: string;
  purpose: OtpPurpose;
  userId: string;
  role: string;
  email: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
}

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const otpStore = new Map<string, OtpChallenge>();

function pruneExpired() {
  const now = Date.now();
  for (const [id, entry] of otpStore.entries()) {
    if (entry.expiresAt < now) {
      otpStore.delete(id);
    }
  }
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(code: string): string {
  return crypto.createHash('sha256').update(code.trim(), 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createOtpChallenge(params: {
  purpose: OtpPurpose;
  userId: string;
  role: string;
  email: string;
}): { challengeId: string; code: string; expiresMinutes: number } {
  pruneExpired();
  const code = generateOtpCode();
  const challengeId = crypto.randomBytes(16).toString('hex');
  otpStore.set(challengeId, {
    challengeId,
    purpose: params.purpose,
    userId: params.userId,
    role: params.role,
    email: params.email,
    otpHash: hashOtp(code),
    expiresAt: Date.now() + OTP_TTL_MS,
    attempts: 0,
    maxAttempts: MAX_OTP_ATTEMPTS,
  });
  return { challengeId, code, expiresMinutes: 10 };
}

export function verifyOtpChallenge(params: {
  challengeId: string;
  purpose: OtpPurpose;
  code: string;
}): { ok: true; userId: string; role: string; email: string } | { ok: false; error: string } {
  pruneExpired();
  const entry = otpStore.get(params.challengeId);
  if (!entry || entry.purpose !== params.purpose) {
    return { ok: false, error: 'Verification code expired or invalid. Please request a new OTP.' };
  }
  if (entry.expiresAt < Date.now()) {
    otpStore.delete(params.challengeId);
    return { ok: false, error: 'Verification code has expired. Please request a new OTP.' };
  }

  const candidate = params.code.trim();
  if (!/^\d{6}$/.test(candidate)) {
    return { ok: false, error: 'Please enter the 6-digit numeric OTP.' };
  }

  entry.attempts += 1;
  const candidateHash = hashOtp(candidate);
  if (!timingSafeHexEqual(entry.otpHash, candidateHash)) {
    if (entry.attempts >= entry.maxAttempts) {
      otpStore.delete(params.challengeId);
      return { ok: false, error: 'Too many incorrect attempts. Please request a new OTP.' };
    }
    const remaining = entry.maxAttempts - entry.attempts;
    return { ok: false, error: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.` };
  }

  // Single-use: consume immediately
  otpStore.delete(params.challengeId);
  return { ok: true, userId: entry.userId, role: entry.role, email: entry.email };
}

export function refreshOtpChallenge(params: {
  challengeId: string;
  purpose: OtpPurpose;
}): { ok: true; challengeId: string; code: string; userId: string; role: string; email: string; expiresMinutes: number } | { ok: false; error: string } {
  pruneExpired();
  const entry = otpStore.get(params.challengeId);
  if (!entry || entry.purpose !== params.purpose) {
    return { ok: false, error: 'Session expired. Please start again to receive a new OTP.' };
  }
  const code = generateOtpCode();
  entry.otpHash = hashOtp(code);
  entry.expiresAt = Date.now() + OTP_TTL_MS;
  entry.attempts = 0;
  return {
    ok: true,
    challengeId: entry.challengeId,
    code,
    userId: entry.userId,
    role: entry.role,
    email: entry.email,
    expiresMinutes: 10,
  };
}
