import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  PREDEFINED_CORRECTION_REASONS,
  type IntegrityReport,
  type MarksRecord,
  type UserPublic,
  type UserRole,
  type VerificationResult,
} from './shared/types.js';
import {
  computeMarksHash,
  getPublicSigningInfo,
  hashPasswordScrypt,
  issueSessionToken,
  sha256Hex,
  signPayloadEd25519,
  verifyAuditChain,
  verifyPasswordScrypt,
  verifySessionToken,
  verifySignatureEd25519,
} from './server/crypto.js';
import {
  appendAuditLog,
  loadDb,
  sanitizeUser,
  saveDb,
  type StoredUser,
} from './server/store.js';
import { getSmtpStatus, maskEmail, sendOtpEmail, sendPasswordResetEmail, sendSmtpTestEmail } from './server/mailer.js';
import { createImageCaptcha, verifyImageCaptcha } from './server/captcha.js';
import { createOtpChallenge, refreshOtpChallenge, verifyOtpChallenge } from './server/otp.js';
import {
  consolidateStudentSubjects,
  escapeCsvCell,
  validateMarksEntry,
} from './src/utils/academic.js';

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '2mb' }));

const db = loadDb();
const revokedTokens = new Set<string>();


// Simple in-memory rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function createRateLimiter(bucketPrefix: string, maxRequests: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || 'local';
    const key = `${bucketPrefix}:${ip}`;
    const now = Date.now();
    const current = rateBuckets.get(key);
    if (!current || current.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (current.count >= maxRequests) {
      db.securityEvents.unshift({
        id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        severity: 'warning',
        type: 'rate_limit_hit',
        message: `Rate limit triggered on ${bucketPrefix} endpoint.`,
        actorLabel: ip,
        timestamp: new Date().toISOString(),
      });
      return res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    }
    current.count += 1;
    return next();
  };
}

interface AuthedRequest extends express.Request {
  authUser?: StoredUser;
  authTokenJti?: string;
}

function requireAuth(req: AuthedRequest, res: express.Response, next: express.NextFunction) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const token = header.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload || revokedTokens.has(payload.jti)) {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }
  const user = db.users.find((u) => u.id === payload.userId);
  if (!user || !user.active) {
    return res.status(403).json({ error: 'Account is inactive or no longer exists.' });
  }
  req.authUser = user;
  req.authTokenJti = payload.jti;
  return next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: express.Response, next: express.NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.authUser.role)) {
      db.securityEvents.unshift({
        id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        severity: 'warning',
        type: 'unauthorized_access',
        message: `Blocked ${req.authUser.role} (${req.authUser.identifier}) from accessing ${req.method} ${req.path}.`,
        actorLabel: `${req.authUser.identifier} · ${req.authUser.name}`,
        timestamp: new Date().toISOString(),
      });
      saveDb(db);
      return res.status(403).json({ error: 'You do not have permission for this action.' });
    }
    return next();
  };
}

function pushNotification(params: {
  userId?: string;
  roleTarget?: UserRole;
  title: string;
  message: string;
  category: 'marks' | 'correction' | 'publication' | 'security' | 'system';
}) {
  db.notifications.unshift({
    id: `NTF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    userId: params.userId,
    roleTarget: params.roleTarget,
    title: params.title,
    message: params.message,
    category: params.category,
    readBy: [],
    createdAt: new Date().toISOString(),
  });
}

function buildIntegrityReport(): IntegrityReport {
  const marksHashMismatches: IntegrityReport['marksHashMismatches'] = [];
  for (const m of db.marks) {
    const recomputed = computeMarksHash(m);
    if (recomputed !== m.currentHash) {
      marksHashMismatches.push({
        recordId: m.id,
        subjectCode: m.subjectCode,
        expected: recomputed,
        actual: m.currentHash,
      });
    }
  }
  const auditCheck = verifyAuditChain(db.auditLogs);
  const invalidSignatures: string[] = [];
  for (const pub of db.publications) {
    const payload = `${pub.publicationCode}|${pub.merkleLikeRootHash}|${pub.academicYear}|${pub.semester}`;
    if (!verifySignatureEd25519(payload, pub.signatureBase64)) {
      invalidSignatures.push(pub.publicationCode);
    }
  }
  const overallValid =
    marksHashMismatches.length === 0 && auditCheck.intact && invalidSignatures.length === 0;

  return {
    overallValid,
    checkedAt: new Date().toISOString(),
    marksRecordsChecked: db.marks.length,
    marksHashMismatches,
    auditEntriesChecked: db.auditLogs.length,
    auditChainIntact: auditCheck.intact,
    brokenAuditIndex: auditCheck.brokenIndex,
    publicationsChecked: db.publications.length,
    invalidSignatures,
    publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
    tamperEvidenceNote:
      'BMS provides tamper-evident cryptographic verification combining SHA-256 record hashes, a hash-chained append-only audit log, and Ed25519 digital signatures. It detects unauthorized modification or deletion; it does not claim blockchain decentralization or absolute physical immutability.',
  };
}

// ---------- Public Routes ----------

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.get('/api/public/institution', (_req, res) => {
  const signing = getPublicSigningInfo();
  res.json({
    institution: db.institution,
    smtp: getSmtpStatus(),
    signing: {
      algorithm: signing.algorithm,
      publicKeyFingerprint: signing.publicKeyFingerprint,
    },
  });
});

app.get('/api/auth/captcha', (_req, res) => {
  res.json(createImageCaptcha());
});

// Public QR marksheet verification (never exposes private student marks/PII)
app.get('/api/verify/:marksheetId', (req, res) => {
  const rawId = String(req.params.marksheetId || '').trim().toUpperCase();
  const ms = db.marksheets.find((m) => m.marksheetId.toUpperCase() === rawId);
  if (!ms) {
    const result: VerificationResult = {
      valid: false,
      marksheetId: rawId,
      signatureValid: false,
      hashMatchesRecord: false,
      publicationStatus: 'not_found',
      message: 'No official marksheet matching this identifier was found in the examination registry.',
    };
    return res.status(404).json(result);
  }
  const pub = db.publications.find((p) => p.id === ms.publicationId);
  if (!pub) {
    return res.status(404).json({
      valid: false,
      marksheetId: ms.marksheetId,
      signatureValid: false,
      hashMatchesRecord: false,
      publicationStatus: 'not_found',
      message: 'Linked result publication record could not be located.',
    } satisfies VerificationResult);
  }

  const pubPayload = `${pub.publicationCode}|${pub.merkleLikeRootHash}|${pub.academicYear}|${pub.semester}`;
  const sigValid = verifySignatureEd25519(pubPayload, ms.signatureBase64);
  const hashMatches = pub.merkleLikeRootHash === ms.recordRootHash;

  const result: VerificationResult = {
    valid: sigValid && hashMatches && ms.status === 'official',
    marksheetId: ms.marksheetId,
    signatureValid: sigValid,
    hashMatchesRecord: hashMatches,
    publicationStatus: ms.status,
    academicYear: ms.academicYear,
    semester: ms.semester,
    issuedAt: ms.issuedAt,
    supersededBy: ms.supersededBy,
    recordRootHash: ms.recordRootHash,
    publicKeyFingerprint: ms.publicKeyFingerprint,
    message:
      ms.status === 'superseded'
        ? `This marksheet has been superseded by an authorized post-publication revision (${ms.supersededBy || 'newer version'}).`
        : sigValid && hashMatches
          ? 'Authentic official marksheet. The Ed25519 signature and SHA-256 root hash match the signed publication record.'
          : 'Integrity mismatch detected. Do not accept this copy without contacting the Office of the Controller of Examinations.',
  };
  return res.json(result);
});

// ---------- Authentication Routes ----------

const loginSchema = z.object({
  role: z.enum(['student', 'teacher', 'admin', 'coe']).optional(),
  username: z.string().trim().min(2).max(200),
  password: z.string().min(4).max(128),
  captchaId: z.string().min(1),
  captchaAnswer: z.string().trim().min(4).max(10),
});

app.post('/api/auth/login', createRateLimiter('login', 25, 15 * 60 * 1000), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please complete your email/username, password, and security code.' });
  }
  const { role, username, password, captchaId, captchaAnswer } = parsed.data;
  if (!verifyImageCaptcha(captchaId, captchaAnswer)) {
    return res.status(400).json({ error: 'Security code is incorrect or expired. Please try again.' });
  }

  const lookup = username.toLowerCase();
  const user = db.users.find(
    (u) =>
      (!role || u.role === role) &&
      (u.email.toLowerCase() === lookup || u.identifier.toLowerCase() === lookup)
  );

  if (!user || !user.active || !verifyPasswordScrypt(password, user.passwordHash)) {
    db.securityEvents.unshift({
      id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      severity: 'warning',
      type: 'failed_login',
      message: `Failed ${role || 'portal'} login attempt for ${username}.`,
      actorLabel: username,
      timestamp: new Date().toISOString(),
    });
    saveDb(db);
    return res.status(401).json({ error: 'Invalid email/username or password.' });
  }

  // Email OTP verification is required ONLY for Admin and COE (not for Student or Faculty)
  if (user.role === 'admin' || user.role === 'coe') {
    const challenge = createOtpChallenge({
      purpose: 'login',
      userId: user.id,
      role: user.role,
      email: user.email,
    });
    const smtp = getSmtpStatus();
    const roleLabel = user.role === 'coe' ? 'Controller of Examinations' : 'Administrator';
    const delivery = await sendOtpEmail({
      to: user.email,
      recipientName: user.name,
      otpCode: challenge.code,
      purpose: 'login',
      expiresMinutes: challenge.expiresMinutes,
      roleLabel,
    });

    if (smtp.configured && !delivery.delivered) {
      return res.status(502).json({
        error: `Unable to send login OTP email: ${delivery.error || 'SMTP delivery failed.'}`,
      });
    }

    const masked = maskEmail(user.email);
    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action: 'LOGIN_OTP_SENT',
      reason: `6-digit sign-in OTP issued for ${user.role} (${masked}).`,
    });
    saveDb(db);

    return res.json({
      otpRequired: true,
      challengeId: challenge.challengeId,
      maskedEmail: masked,
      role: user.role,
      smtpConfigured: smtp.configured,
      delivered: delivery.delivered,
      message: delivery.delivered
        ? `A 6-digit verification OTP has been sent to ${masked}.`
        : `SMTP is not configured yet in Settings > Secrets. Use the preview OTP below to finish testing ${roleLabel} login.`,
      previewOtp: !smtp.configured ? challenge.code : undefined,
    });
  }

  const token = issueSessionToken(user.id, user.role);
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: 'USER_LOGIN',
    reason: `Authenticated via ${user.role} portal.`,
  });
  saveDb(db);

  res.json({ token, user: sanitizeUser(user) });
});

const verifyOtpSchema = z.object({
  challengeId: z.string().min(10).max(128),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit numeric OTP.'),
});

app.post('/api/auth/login/verify-otp', createRateLimiter('login-otp', 20, 15 * 60 * 1000), (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter a valid 6-digit OTP.' });
  }
  const result = verifyOtpChallenge({
    challengeId: parsed.data.challengeId,
    purpose: 'login',
    code: parsed.data.otp,
  });
  if (!result.ok) {
    return res.status(401).json({ error: result.error });
  }
  const user = db.users.find((u) => u.id === result.userId && u.active);
  if (!user) {
    return res.status(403).json({ error: 'Account is inactive or no longer exists.' });
  }

  const token = issueSessionToken(user.id, user.role);
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: 'USER_LOGIN',
    reason: `Authenticated via ${user.role} portal with email OTP verification.`,
  });
  saveDb(db);
  res.json({ token, user: sanitizeUser(user) });
});

const resendOtpSchema = z.object({
  challengeId: z.string().min(10).max(128),
});

app.post('/api/auth/login/resend-otp', createRateLimiter('login-resend', 10, 15 * 60 * 1000), async (req, res) => {
  const parsed = resendOtpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid OTP session.' });

  const refreshed = refreshOtpChallenge({ challengeId: parsed.data.challengeId, purpose: 'login' });
  if (!refreshed.ok) return res.status(400).json({ error: refreshed.error });

  const user = db.users.find((u) => u.id === refreshed.userId);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  const smtp = getSmtpStatus();
  const roleLabel = user.role === 'coe' ? 'Controller of Examinations' : 'Administrator';
  const delivery = await sendOtpEmail({
    to: user.email,
    recipientName: user.name,
    otpCode: refreshed.code,
    purpose: 'login',
    expiresMinutes: refreshed.expiresMinutes,
    roleLabel,
  });
  if (smtp.configured && !delivery.delivered) {
    return res.status(502).json({ error: `Unable to resend OTP: ${delivery.error || 'SMTP error.'}` });
  }
  const masked = maskEmail(user.email);
  return res.json({
    ok: true,
    maskedEmail: masked,
    delivered: delivery.delivered,
    smtpConfigured: smtp.configured,
    message: delivery.delivered
      ? `A new 6-digit OTP has been sent to ${masked}.`
      : 'SMTP is not configured yet. Use the new preview OTP below.',
    previewOtp: !smtp.configured ? refreshed.code : undefined,
  });
});

// Firebase Google Sign-In bridge (accepts verified Firebase user email/displayName to link a BMS role session)
// Note: Maps to existing provisioned account by email or creates a read-only student profile without privilege escalation.
const googleBridgeSchema = z.object({
  email: z.string().trim().email().max(200),
  displayName: z.string().trim().min(1).max(120),
  uid: z.string().trim().min(1).max(128),
  emailVerified: z.boolean(),
});

app.post('/api/auth/firebase-link', createRateLimiter('firebase-link', 30, 15 * 60 * 1000), (req, res) => {
  const parsed = googleBridgeSchema.safeParse(req.body);
  if (!parsed.success || !parsed.data.emailVerified) {
    return res.status(400).json({ error: 'Verified Google account required.' });
  }
  const { email, displayName } = parsed.data;
  let user = db.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user) {
    const newId = `usr-g-${crypto.randomBytes(4).toString('hex')}`;
    const usn = `1BM26G${String(Math.floor(100 + Math.random() * 899))}`;
    user = {
      id: newId,
      role: 'student',
      name: displayName,
      email,
      identifier: usn,
      departmentId: 'dept-cse',
      departmentName: 'Computer Science & Engineering',
      course: 'B.E. CSE',
      academicYear: '2026-27',
      semester: 5,
      section: 'A',
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: hashPasswordScrypt(crypto.randomBytes(24).toString('hex')),
    };
    db.users.push(user);
    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action: 'GOOGLE_SIGNIN_LINKED',
      reason: `Provisioned student workspace via Google Sign-In (${email}).`,
    });
    saveDb(db);
  }
  if (!user.active) {
    return res.status(403).json({ error: 'This account is inactive. Contact the examination office.' });
  }
  if (user.role === 'admin' || user.role === 'coe') {
    return res.status(403).json({
      error: 'Administrator and COE accounts must sign in using their official credentials with email OTP verification.',
    });
  }
  const token = issueSessionToken(user.id, user.role);
  res.json({ token, user: sanitizeUser(user) });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: sanitizeUser(req.authUser!) });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.authTokenJti) revokedTokens.add(req.authTokenJti);
  appendAuditLog(db, {
    userId: req.authUser!.id,
    userName: req.authUser!.name,
    userRole: req.authUser!.role,
    action: 'USER_LOGOUT',
    reason: 'Session ended securely by user.',
  });
  saveDb(db);
  res.json({ ok: true });
});

// Password Reset Request (Real Gmail SMTP via App Password in Settings > Secrets)
const forgotSchema = z.object({
  role: z.enum(['student', 'teacher', 'admin', 'coe']).optional(),
  email: z.string().trim().email().max(200),
  captchaId: z.string().min(1),
  captchaAnswer: z.string().trim().min(4).max(10),
});

app.post('/api/auth/forgot-password', createRateLimiter('forgot-pw', 10, 15 * 60 * 1000), async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter a valid registered email address and security code.' });
  }
  if (!verifyImageCaptcha(parsed.data.captchaId, parsed.data.captchaAnswer)) {
    return res.status(400).json({ error: 'Security code is incorrect or expired. Please try again.' });
  }

  const lookupEmail = parsed.data.email.toLowerCase();
  const user =
    (parsed.data.role
      ? db.users.find((u) => u.role === parsed.data.role && u.email.toLowerCase() === lookupEmail)
      : undefined) || db.users.find((u) => u.email.toLowerCase() === lookupEmail);
  const smtp = getSmtpStatus();

  db.securityEvents.unshift({
    id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    severity: 'info',
    type: 'password_reset_requested',
    message: `Password reset OTP requested for ${parsed.data.email}${parsed.data.role ? ` (${parsed.data.role})` : ''}.`,
    actorLabel: parsed.data.email,
    timestamp: new Date().toISOString(),
  });

  if (!user) {
    saveDb(db);
    return res.status(404).json({
      error: parsed.data.role
        ? `No ${parsed.data.role} account is registered with that email address.`
        : 'No account is registered with that email address.',
    });
  }

  const challenge = createOtpChallenge({
    purpose: 'reset',
    userId: user.id,
    role: user.role,
    email: user.email,
  });

  const delivery = await sendOtpEmail({
    to: user.email,
    recipientName: user.name,
    otpCode: challenge.code,
    purpose: 'reset',
    expiresMinutes: challenge.expiresMinutes,
    roleLabel: user.role === 'coe' ? 'Controller of Examinations' : user.role === 'admin' ? 'Administrator' : user.role === 'teacher' ? 'Faculty' : 'Student',
  });

  if (smtp.configured && !delivery.delivered) {
    saveDb(db);
    return res.status(502).json({
      error: `Unable to send password reset OTP email: ${delivery.error || 'SMTP delivery failed.'}`,
    });
  }

  saveDb(db);
  const masked = maskEmail(user.email);
  return res.json({
    ok: true,
    challengeId: challenge.challengeId,
    maskedEmail: masked,
    smtpConfigured: smtp.configured,
    delivered: delivery.delivered,
    message: delivery.delivered
      ? `A 6-digit password reset OTP has been sent to ${masked}.`
      : 'SMTP is not configured yet in Settings > Secrets. Use the preview OTP below to test password reset.',
    previewOtp: !smtp.configured ? challenge.code : undefined,
  });
});

const resetOtpSchema = z.object({
  challengeId: z.string().min(10).max(128),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit numeric OTP.'),
  newPassword: z.string().min(8).max(128),
});

app.post('/api/auth/reset-password/verify-otp', createRateLimiter('reset-pw', 15, 15 * 60 * 1000), (req, res) => {
  const parsed = resetOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter the 6-digit OTP and a password of at least 8 characters.' });
  }
  const result = verifyOtpChallenge({
    challengeId: parsed.data.challengeId,
    purpose: 'reset',
    code: parsed.data.otp,
  });
  if (!result.ok) {
    return res.status(401).json({ error: result.error });
  }
  const user = db.users.find((u) => u.id === result.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  user.passwordHash = hashPasswordScrypt(parsed.data.newPassword);
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: 'PASSWORD_RESET_COMPLETED',
    reason: 'Password updated after 6-digit email OTP verification.',
  });
  db.securityEvents.unshift({
    id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    severity: 'info',
    type: 'password_reset_completed',
    message: `Password updated via email OTP for ${user.identifier}.`,
    actorLabel: `${user.identifier} · ${user.name}`,
    timestamp: new Date().toISOString(),
  });
  saveDb(db);
  res.json({ ok: true, message: 'Password updated successfully. You may now sign in with your new password.' });
});

app.post('/api/auth/reset-password/resend-otp', createRateLimiter('reset-resend', 10, 15 * 60 * 1000), async (req, res) => {
  const parsed = resendOtpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid OTP session.' });

  const refreshed = refreshOtpChallenge({ challengeId: parsed.data.challengeId, purpose: 'reset' });
  if (!refreshed.ok) return res.status(400).json({ error: refreshed.error });

  const user = db.users.find((u) => u.id === refreshed.userId);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  const smtp = getSmtpStatus();
  const delivery = await sendOtpEmail({
    to: user.email,
    recipientName: user.name,
    otpCode: refreshed.code,
    purpose: 'reset',
    expiresMinutes: refreshed.expiresMinutes,
  });
  if (smtp.configured && !delivery.delivered) {
    return res.status(502).json({ error: `Unable to resend OTP: ${delivery.error || 'SMTP error.'}` });
  }
  const masked = maskEmail(user.email);
  return res.json({
    ok: true,
    maskedEmail: masked,
    delivered: delivery.delivered,
    smtpConfigured: smtp.configured,
    message: delivery.delivered
      ? `A new 6-digit password reset OTP has been sent to ${masked}.`
      : 'SMTP is not configured yet. Use the new preview OTP below.',
    previewOtp: !smtp.configured ? refreshed.code : undefined,
  });
});

const resetSchema = z.object({
  token: z.string().trim().min(10).max(128),
  newPassword: z.string().min(8).max(128),
});

app.post('/api/auth/reset-password', createRateLimiter('reset-pw', 10, 15 * 60 * 1000), (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }
  const tokenHash = sha256Hex(parsed.data.token);
  const record = db.passwordResets.find((r) => r.tokenHash === tokenHash && !r.used);
  if (!record || new Date(record.expiresAt).getTime() < Date.now()) {
    return res.status(400).json({ error: 'Reset token is invalid, expired, or already used.' });
  }
  const user = db.users.find((u) => u.id === record.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  user.passwordHash = hashPasswordScrypt(parsed.data.newPassword);
  record.used = true;
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: 'PASSWORD_RESET_COMPLETED',
    reason: 'Single-use password reset token redeemed successfully.',
  });
  db.securityEvents.unshift({
    id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    severity: 'info',
    type: 'password_reset_completed',
    message: `Password updated via reset link for ${user.identifier}.`,
    actorLabel: `${user.identifier} · ${user.name}`,
    timestamp: new Date().toISOString(),
  });
  saveDb(db);
  res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
});

// ---------- Common Academic Metadata (Authenticated) ----------

app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const notifications = db.notifications
    .filter((n) => !n.userId && !n.roleTarget ? true : n.userId === user.id || n.roleTarget === user.role)
    .slice(0, 40)
    .map((n) => ({
      ...n,
      read: n.readBy.includes(user.id),
    }));

  const signing = getPublicSigningInfo();

  res.json({
    user: sanitizeUser(user),
    institution: db.institution,
    policy: db.policy,
    gradingRules: db.gradingRules,
    departments: db.departments,
    courses: db.courses,
    subjects: db.subjects,
    components: db.components,
    notifications,
    smtp: getSmtpStatus(),
    signing: {
      algorithm: signing.algorithm,
      publicKeyFingerprint: signing.publicKeyFingerprint,
      publicKeyPem: signing.publicKeyPem,
    },
  });
});

app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const n = db.notifications.find((item) => item.id === req.params.id);
  if (n && !n.readBy.includes(req.authUser!.id)) {
    n.readBy.push(req.authUser!.id);
    saveDb(db);
  }
  res.json({ ok: true });
});

// ---------- STUDENT ROUTES ----------

app.get('/api/student/records', requireAuth, requireRoles('student'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const myMarks = db.marks.filter((m) => m.studentId === user.id && m.status !== 'draft');
  const myRequests = db.studentRequests.filter((r) => r.studentId === user.id);
  const myMarksheets = db.marksheets.filter((ms) => ms.studentId === user.id);
  const semesters = Array.from(new Set(myMarks.map((m) => m.semester))).sort((a, b) => b - a);
  const selectedSemester = Number(req.query.semester) || user.semester || semesters[0] || 5;
  const semSubjects = db.subjects.filter((s) => s.semester === selectedSemester);
  const semMarks = myMarks.filter((m) => m.semester === selectedSemester);
  const consolidated = consolidateStudentSubjects(semMarks, semSubjects, db.gradingRules);

  res.json({
    semesters,
    selectedSemester,
    marks: semMarks,
    allMarks: myMarks,
    consolidated,
    requests: myRequests,
    marksheets: myMarksheets,
  });
});

const studentReqSchema = z.object({
  marksRecordId: z.string().min(1),
  claimedMarks: z.number().min(0).max(100),
  reason: z.enum(PREDEFINED_CORRECTION_REASONS),
  explanation: z.string().trim().min(10).max(1000),
  attachmentNote: z.string().trim().max(240).optional(),
});

app.post(
  '/api/student/correction-requests',
  requireAuth,
  requireRoles('student'),
  createRateLimiter('student-corr', 20, 15 * 60 * 1000),
  (req: AuthedRequest, res) => {
    const parsed = studentReqSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid reason and at least 10 characters explaining your request.' });
    }
    const user = req.authUser!;
    if (!db.policy.revalWindowOpen) {
      return res.status(403).json({ error: 'The student revaluation request window is currently closed.' });
    }
    const record = db.marks.find((m) => m.id === parsed.data.marksRecordId);
    if (!record || record.studentId !== user.id) {
      return res.status(403).json({ error: 'You may only submit requests for your own marks records.' });
    }
    if (record.status === 'draft') {
      return res.status(400).json({ error: 'Unpublished draft marks cannot be disputed.' });
    }
    if (parsed.data.claimedMarks > record.maxMarks) {
      return res.status(400).json({ error: `Claimed marks cannot exceed ${record.maxMarks}.` });
    }
    if (record.studentRevalRequestsUsed >= db.policy.maxStudentRevalRequestsPerComponent) {
      return res.status(409).json({
        error: `Student revaluation limit reached (${db.policy.maxStudentRevalRequestsPerComponent} per component per window).`,
      });
    }

    const isPostPub = record.status === 'published';
    const newReq = {
      id: `SREQ-${1000 + db.studentRequests.length + 1}`,
      studentId: user.id,
      studentUsn: user.identifier,
      studentName: user.name,
      marksRecordId: record.id,
      subjectId: record.subjectId,
      subjectCode: record.subjectCode,
      subjectName: record.subjectName,
      componentCode: record.componentCode,
      componentName: record.componentName,
      existingMarks: record.marksObtained,
      claimedMarks: parsed.data.claimedMarks,
      maxMarks: record.maxMarks,
      reason: parsed.data.reason,
      explanation: parsed.data.explanation,
      attachmentNote: parsed.data.attachmentNote,
      status: isPostPub ? ('awaiting_post_publication_review' as const) : ('submitted' as const),
      isPostPublication: isPostPub,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    record.studentRevalRequestsUsed += 1;
    db.studentRequests.unshift(newReq);

    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: 'student',
      action: 'STUDENT_REVAL_REQUESTED',
      studentId: user.id,
      subjectId: record.subjectId,
      marksRecordId: record.id,
      oldMarks: record.marksObtained,
      newMarks: parsed.data.claimedMarks,
      reason: `${parsed.data.reason}: ${parsed.data.explanation}`,
    });
    pushNotification({
      roleTarget: 'teacher',
      title: `Student Request ${newReq.id}`,
      message: `${user.name} (${user.identifier}) requested review for ${record.subjectCode} ${record.componentCode}.`,
      category: 'correction',
    });
    saveDb(db);
    res.status(201).json({ request: newReq });
  }
);

// ---------- TEACHER ROUTES ----------

app.get('/api/teacher/workspace', requireAuth, requireRoles('teacher'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const assignedSubIds = new Set(user.assignedSubjectIds || []);
  const assignedSections = new Set(user.assignedSections || []);

  const assignedSubjects = db.subjects.filter((s) => assignedSubIds.has(s.id));
  const assignedStudents = db.users
    .filter((u) => u.role === 'student' && assignedSections.has(u.section || '') && u.departmentId === user.departmentId)
    .map(sanitizeUser);
  const assignedMarks = db.marks.filter((m) => assignedSubIds.has(m.subjectId) && assignedSections.has(m.section));
  const studentRequests = db.studentRequests.filter((r) => assignedSubIds.has(r.subjectId));
  const recommendations = db.teacherRecommendations.filter((r) => r.teacherId === user.id);

  res.json({
    assignedSubjects,
    assignedStudents,
    marks: assignedMarks,
    studentRequests,
    recommendations,
    submissionHistory: assignedMarks
      .filter((m) => m.finalizedAt)
      .sort((a, b) => (b.finalizedAt || '').localeCompare(a.finalizedAt || ''))
      .slice(0, 25),
  });
});

const markSaveSchema = z.object({
  subjectId: z.string().min(1),
  componentId: z.string().min(1),
  section: z.string().min(1).max(8),
  entries: z.array(
    z.object({
      studentId: z.string().min(1),
      marksObtained: z.number(),
      attendanceStatus: z.enum(['present', 'absent']),
      remarks: z.string().max(240).optional(),
    })
  ).min(1).max(100),
  finalize: z.boolean(),
});

app.post('/api/teacher/marks', requireAuth, requireRoles('teacher'), (req: AuthedRequest, res) => {
  const parsed = markSaveSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid marks submission payload.' });
  }
  const user = req.authUser!;
  const { subjectId, componentId, section, entries, finalize } = parsed.data;

  // Enforce server-side teacher scope
  if (!(user.assignedSubjectIds || []).includes(subjectId) || !(user.assignedSections || []).includes(section)) {
    return res.status(403).json({ error: 'You are not assigned to this subject or section.' });
  }
  const subject = db.subjects.find((s) => s.id === subjectId);
  const component = db.components.find((c) => c.id === componentId);
  if (!subject || !component) {
    return res.status(404).json({ error: 'Subject or examination component not found.' });
  }

  const updated: MarksRecord[] = [];
  const errors: string[] = [];

  for (const item of entries) {
    const student = db.users.find((u) => u.id === item.studentId && u.role === 'student' && u.section === section);
    if (!student) {
      errors.push(`Unauthorized or invalid student ID: ${item.studentId}`);
      continue;
    }
    const validation = validateMarksEntry(item.marksObtained, component.maxMarks, item.attendanceStatus);
    if (!validation.valid) {
      errors.push(`${student.identifier}: ${validation.error}`);
      continue;
    }

    const existing = db.marks.find(
      (m) => m.studentId === student.id && m.subjectId === subject.id && m.componentId === component.id
    );
    if (existing && (existing.locked || existing.status === 'published' || existing.status === 'finalized')) {
      errors.push(`${student.identifier}: Record is locked/finalized. Use the Correction Recommendation workflow.`);
      continue;
    }

    const nowIso = new Date().toISOString();
    if (existing) {
      existing.marksObtained = item.marksObtained;
      existing.attendanceStatus = item.attendanceStatus;
      existing.remarks = item.remarks;
      existing.status = finalize ? (item.attendanceStatus === 'absent' ? 'absent' : 'finalized') : 'draft';
      existing.approvalState = finalize ? 'finalized' : 'draft';
      existing.finalizedAt = finalize ? nowIso : null;
      existing.updatedAt = nowIso;
      existing.locked = finalize;
      existing.currentHash = computeMarksHash(existing);
      updated.push(existing);
    } else {
      const created: MarksRecord = {
        id: `MRK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        studentId: student.id,
        studentUsn: student.identifier,
        studentName: student.name,
        subjectId: subject.id,
        subjectCode: subject.code,
        subjectName: subject.name,
        componentId: component.id,
        componentCode: component.code,
        componentName: component.name,
        academicYear: student.academicYear || '2026-27',
        semester: subject.semester,
        section,
        marksObtained: item.marksObtained,
        maxMarks: component.maxMarks,
        attendanceStatus: item.attendanceStatus,
        status: finalize ? (item.attendanceStatus === 'absent' ? 'absent' : 'finalized') : 'draft',
        version: 1,
        remarks: item.remarks,
        enteredByUserId: user.id,
        enteredByName: user.name,
        approvalState: finalize ? 'finalized' : 'draft',
        finalizedAt: finalize ? nowIso : null,
        updatedAt: nowIso,
        currentHash: '',
        previousHash: null,
        teacherCorrectionAttemptsUsed: 0,
        studentRevalRequestsUsed: 0,
        locked: finalize,
      };
      created.currentHash = computeMarksHash(created);
      db.marks.push(created);
      db.marksVersions.push({
        id: `VER-${created.id}-1`,
        marksRecordId: created.id,
        version: 1,
        marksObtained: created.marksObtained,
        maxMarks: created.maxMarks,
        status: created.status,
        hash: created.currentHash,
        previousHash: null,
        changedByUserId: user.id,
        changedByName: user.name,
        changedByRole: 'teacher',
        approvedByUserId: null,
        approvedByName: null,
        reason: finalize ? 'Initial entry finalized by faculty' : 'Initial draft saved',
        timestamp: nowIso,
        stage: 'initial',
      });
      updated.push(created);
    }
  }

  if (updated.length === 0 && errors.length > 0) {
    return res.status(409).json({ error: errors.join(' | ') });
  }

  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: 'teacher',
    action: finalize ? 'MARKS_BATCH_FINALIZED' : 'MARKS_BATCH_DRAFT_SAVED',
    subjectId: subject.id,
    reason: `${finalize ? 'Finalized and locked' : 'Saved draft'} ${updated.length} records for ${subject.code} ${component.code} (Sec ${section}).`,
  });
  if (finalize) {
    pushNotification({
      roleTarget: 'coe',
      title: `Marks Finalized: ${subject.code} ${component.code}`,
      message: `${user.name} finalized ${updated.length} marks entries for Section ${section}.`,
      category: 'marks',
    });
  }
  saveDb(db);
  res.json({ updatedCount: updated.length, warnings: errors, records: updated });
});

const teacherRecSchema = z.object({
  marksRecordId: z.string().min(1),
  linkedStudentRequestId: z.string().optional(),
  proposedMarks: z.number().min(0).max(100),
  reason: z.enum(PREDEFINED_CORRECTION_REASONS),
  explanation: z.string().trim().min(10).max(1000),
  attachmentNote: z.string().trim().max(240).optional(),
});

app.post(
  '/api/teacher/correction-recommendations',
  requireAuth,
  requireRoles('teacher'),
  createRateLimiter('teacher-corr', 25, 15 * 60 * 1000),
  (req: AuthedRequest, res) => {
    const parsed = teacherRecSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Complete all fields with at least 10 characters of explanation.' });
    }
    const user = req.authUser!;
    const record = db.marks.find((m) => m.id === parsed.data.marksRecordId);
    if (!record) return res.status(404).json({ error: 'Marks record not found.' });
    if (!(user.assignedSubjectIds || []).includes(record.subjectId) || !(user.assignedSections || []).includes(record.section)) {
      return res.status(403).json({ error: 'You cannot recommend corrections for unassigned records.' });
    }
    if (record.status === 'draft') {
      return res.status(400).json({ error: 'Draft records can be edited directly before finalization.' });
    }
    if (parsed.data.proposedMarks > record.maxMarks) {
      return res.status(400).json({ error: `Proposed marks cannot exceed ${record.maxMarks}.` });
    }
    // Check duplicate active recommendation before consuming an attempt
    const duplicate = db.teacherRecommendations.find(
      (r) => r.marksRecordId === record.id && (r.status === 'pending_admin' || r.status === 'escalated_to_coe')
    );
    if (duplicate) {
      return res.status(409).json({
        error: 'An active correction recommendation already exists for this record. Duplicate blocked without consuming an attempt.',
      });
    }
    // Atomic server-side attempt limit enforcement
    const maxAttempts = db.policy.maxTeacherCorrectionAttempts;
    if (record.teacherCorrectionAttemptsUsed >= maxAttempts) {
      db.securityEvents.unshift({
        id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        severity: 'warning',
        type: 'correction_limit_reached',
        message: `Teacher ${user.identifier} attempted to exceed correction limit (${maxAttempts}) on ${record.subjectCode} ${record.componentCode} for ${record.studentUsn}.`,
        actorLabel: `${user.identifier} · ${user.name}`,
        timestamp: new Date().toISOString(),
      });
      saveDb(db);
      return res.status(409).json({
        error: `Correction attempt limit reached (${record.teacherCorrectionAttemptsUsed}/${maxAttempts}). Escalate exceptional cases directly to the Controller of Examinations.`,
      });
    }

    const isPostPub = record.status === 'published';
    const attemptNumber = record.teacherCorrectionAttemptsUsed + 1;
    record.teacherCorrectionAttemptsUsed = attemptNumber;

    const newRec = {
      id: `TREC-${2000 + db.teacherRecommendations.length + 1}`,
      linkedStudentRequestId: parsed.data.linkedStudentRequestId,
      teacherId: user.id,
      teacherName: user.name,
      teacherIdentifier: user.identifier,
      studentId: record.studentId,
      studentUsn: record.studentUsn,
      studentName: record.studentName,
      marksRecordId: record.id,
      subjectId: record.subjectId,
      subjectCode: record.subjectCode,
      subjectName: record.subjectName,
      componentCode: record.componentCode,
      componentName: record.componentName,
      originalMarks: record.marksObtained,
      proposedMarks: parsed.data.proposedMarks,
      maxMarks: record.maxMarks,
      reason: parsed.data.reason,
      explanation: parsed.data.explanation,
      attachmentNote: parsed.data.attachmentNote,
      flaggedForExtraReview: parsed.data.reason === 'Other' || isPostPub,
      isPostPublication: isPostPub,
      attemptNumber,
      maxAttemptsAllowed: maxAttempts,
      status: isPostPub ? ('escalated_to_coe' as const) : ('pending_admin' as const),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.teacherRecommendations.unshift(newRec);

    if (parsed.data.linkedStudentRequestId) {
      const sReq = db.studentRequests.find((s) => s.id === parsed.data.linkedStudentRequestId);
      if (sReq) {
        sReq.status = isPostPub ? 'escalated_to_coe' : 'forwarded_to_admin';
        sReq.teacherComments = parsed.data.explanation;
        sReq.updatedAt = new Date().toISOString();
      }
    }

    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: 'teacher',
      action: 'CORRECTION_RECOMMENDATION_SUBMITTED',
      studentId: record.studentId,
      subjectId: record.subjectId,
      marksRecordId: record.id,
      oldMarks: record.marksObtained,
      newMarks: parsed.data.proposedMarks,
      reason: `Attempt ${attemptNumber}/${maxAttempts} — ${parsed.data.reason}: ${parsed.data.explanation}`,
      previousRecordHash: record.currentHash,
    });
    pushNotification({
      roleTarget: isPostPub ? 'coe' : 'admin',
      title: isPostPub ? `Post-Publication Escalation: ${newRec.id}` : `New Correction Recommendation: ${newRec.id}`,
      message: `${user.name} proposed ${record.marksObtained} → ${parsed.data.proposedMarks} for ${record.studentUsn} (${record.subjectCode} ${record.componentCode}).`,
      category: 'correction',
    });
    saveDb(db);
    res.status(201).json({
      recommendation: newRec,
      attemptsUsed: attemptNumber,
      attemptsRemaining: Math.max(0, maxAttempts - attemptNumber),
    });
  }
);

app.post('/api/teacher/student-requests/:id/comment', requireAuth, requireRoles('teacher'), (req: AuthedRequest, res) => {
  const sReq = db.studentRequests.find((r) => r.id === req.params.id);
  if (!sReq) return res.status(404).json({ error: 'Request not found.' });
  if (!(req.authUser!.assignedSubjectIds || []).includes(sReq.subjectId)) {
    return res.status(403).json({ error: 'Not assigned to this subject.' });
  }
  const comment = String(req.body?.comment || '').trim();
  const status = req.body?.status === 'returned_for_info' ? 'returned_for_info' : 'under_teacher_review';
  sReq.teacherComments = comment;
  sReq.status = status;
  sReq.updatedAt = new Date().toISOString();
  pushNotification({
    userId: sReq.studentId,
    title: `Update on Request ${sReq.id}`,
    message: `Faculty status changed to ${status === 'returned_for_info' ? 'Returned for More Information' : 'Under Teacher Review'}.`,
    category: 'correction',
  });
  saveDb(db);
  res.json({ request: sReq });
});

// ---------- SHARED ADMIN + COE DATA ROUTES ----------

function getOverviewMetrics() {
  const students = db.users.filter((u) => u.role === 'student').length;
  const teachers = db.users.filter((u) => u.role === 'teacher').length;
  const admins = db.users.filter((u) => u.role === 'admin').length;
  const pendingRecs = db.teacherRecommendations.filter((r) => r.status === 'pending_admin' || r.status === 'escalated_to_coe').length;
  const approvedRecs = db.teacherRecommendations.filter((r) => r.status === 'approved' || r.status === 'resolved').length;
  const rejectedRecs = db.teacherRecommendations.filter((r) => r.status === 'rejected').length;
  const draftMarks = db.marks.filter((m) => m.status === 'draft').length;
  const finalizedMarks = db.marks.filter((m) => m.status === 'finalized').length;
  const publishedMarks = db.marks.filter((m) => m.status === 'published').length;
  const postPubPending = db.teacherRecommendations.filter((r) => r.isPostPublication && r.status === 'escalated_to_coe').length;

  return {
    totalStudents: students,
    totalTeachers: teachers,
    totalAdmins: admins,
    totalDepartments: db.departments.length,
    totalCourses: db.courses.length,
    totalSubjects: db.subjects.length,
    totalMarksRecords: db.marks.length,
    pendingCorrections: pendingRecs,
    approvedCorrections: approvedRecs,
    rejectedCorrections: rejectedRecs,
    incompleteSubmissions: draftMarks,
    activeExaminationCycles: 1,
    awaitingCoeApproval: finalizedMarks > 0 ? 1 : 0,
    publishedResults: db.publications.filter((p) => p.status === 'published').length,
    publishedMarksRecords: publishedMarks,
    postPubPending,
    securityAlerts: db.securityEvents.filter((e) => e.severity !== 'info').length,
  };
}

function applyApprovedCorrection(
  recId: string,
  approver: StoredUser,
  remarks: string,
  stage: 'pre_publication_correction' | 'post_publication_correction'
) {
  const rec = db.teacherRecommendations.find((r) => r.id === recId);
  if (!rec) throw new Error('Recommendation not found.');
  const mark = db.marks.find((m) => m.id === rec.marksRecordId);
  if (!mark) throw new Error('Linked marks record not found.');

  const oldMarks = mark.marksObtained;
  const previousHash = mark.currentHash;
  const nextVersion = mark.version + 1;
  const nowIso = new Date().toISOString();

  mark.marksObtained = rec.proposedMarks;
  mark.version = nextVersion;
  mark.previousHash = previousHash;
  mark.approvalState = stage === 'post_publication_correction' ? 'coe_revised' : 'admin_approved';
  mark.finalizedAt = nowIso;
  mark.updatedAt = nowIso;
  mark.status = stage === 'post_publication_correction' ? 'published' : 'finalized';
  mark.currentHash = computeMarksHash(mark);

  db.marksVersions.push({
    id: `VER-${mark.id}-${nextVersion}`,
    marksRecordId: mark.id,
    version: nextVersion,
    marksObtained: mark.marksObtained,
    maxMarks: mark.maxMarks,
    status: mark.status,
    hash: mark.currentHash,
    previousHash,
    changedByUserId: rec.teacherId,
    changedByName: rec.teacherName,
    changedByRole: 'teacher',
    approvedByUserId: approver.id,
    approvedByName: approver.name,
    reason: `${rec.reason} — ${remarks || rec.explanation}`,
    timestamp: nowIso,
    stage,
  });

  rec.status = stage === 'post_publication_correction' ? 'resolved' : 'approved';
  rec.reviewedByName = approver.name;
  if (stage === 'post_publication_correction') rec.coeRemarks = remarks;
  else rec.adminRemarks = remarks;
  rec.updatedAt = nowIso;

  if (rec.linkedStudentRequestId) {
    const sReq = db.studentRequests.find((s) => s.id === rec.linkedStudentRequestId);
    if (sReq) {
      sReq.status = stage === 'post_publication_correction' ? 'resolved' : 'approved';
      if (stage === 'post_publication_correction') sReq.coeRemarks = remarks;
      else sReq.adminRemarks = remarks;
      sReq.updatedAt = nowIso;
    }
  }

  // If post-publication, supersede previous official marksheet and reissue new signed version
  if (stage === 'post_publication_correction') {
    const oldMs = db.marksheets.find(
      (ms) => ms.studentId === mark.studentId && ms.semester === mark.semester && ms.status === 'official'
    );
    const semSubjects = db.subjects.filter((s) => s.semester === mark.semester);
    const allSemMarks = db.marks.filter((m) => m.semester === mark.semester);
    const studentSemMarks = allSemMarks.filter((m) => m.studentId === mark.studentId);
    const consolidated = consolidateStudentSubjects(studentSemMarks, semSubjects, db.gradingRules);
    const rootHash = sha256Hex(allSemMarks.map((m) => m.currentHash).sort().join('|'));
    const pub = db.publications.find((p) => p.semester === mark.semester && p.status === 'published');
    const newMsId = `MS-${new Date().getFullYear()}-${mark.studentUsn}-S${mark.semester}-V${(oldMs?.version || 1) + 1}`;
    const sig = signPayloadEd25519(`${pub?.publicationCode || 'REV'}|${rootHash}|${mark.academicYear}|${mark.semester}`);

    if (oldMs) {
      oldMs.status = 'superseded';
      oldMs.supersededBy = newMsId;
    }
    if (pub) {
      pub.merkleLikeRootHash = rootHash;
      pub.signatureBase64 = sig;
      pub.marksheetIds[mark.studentId] = newMsId;
      // Keep unaffected active official marksheets in this publication aligned to the re-signed semester root
      for (const otherMs of db.marksheets) {
        if (otherMs.publicationId === pub.id && otherMs.status === 'official' && otherMs.studentId !== mark.studentId) {
          otherMs.recordRootHash = rootHash;
          otherMs.signatureBase64 = sig;
        }
      }
    }
    db.marksheets.unshift({
      marksheetId: newMsId,
      publicationId: pub?.id || `PUB-REV-${crypto.randomBytes(2).toString('hex')}`,
      studentId: mark.studentId,
      studentUsn: mark.studentUsn,
      studentName: mark.studentName,
      departmentName: db.departments.find((d) => d.id === semSubjects[0]?.departmentId)?.name || 'Engineering',
      courseName: 'B.E. CSE',
      academicYear: mark.academicYear,
      semester: mark.semester,
      section: mark.section,
      issuedAt: nowIso,
      version: (oldMs?.version || 1) + 1,
      status: 'official',
      sgpa: consolidated.sgpa,
      totalObtained: consolidated.totalObtained,
      totalMax: consolidated.totalMax,
      percentage: consolidated.percentage,
      overallStatus: consolidated.overallStatus,
      recordRootHash: rootHash,
      signatureBase64: sig,
      publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
    });
  }

  appendAuditLog(db, {
    userId: approver.id,
    userName: approver.name,
    userRole: approver.role,
    action: stage === 'post_publication_correction' ? 'POST_PUB_CORRECTION_APPROVED' : 'PRE_PUB_CORRECTION_APPROVED',
    studentId: mark.studentId,
    subjectId: mark.subjectId,
    marksRecordId: mark.id,
    oldMarks,
    newMarks: mark.marksObtained,
    reason: remarks || rec.explanation,
    approvalIdentity: `${approver.identifier} (${approver.name})`,
    previousRecordHash: previousHash,
    newRecordHash: mark.currentHash,
  });

  pushNotification({
    userId: mark.studentId,
    title: `Marks Updated: ${mark.subjectCode} ${mark.componentCode}`,
    message: `Authorized ${stage === 'post_publication_correction' ? 'post-publication' : 'pre-publication'} revision (${oldMarks} → ${mark.marksObtained}, Version ${nextVersion}). Previous record preserved.`,
    category: 'correction',
  });
  pushNotification({
    userId: rec.teacherId,
    title: `Recommendation ${rec.id} Approved`,
    message: `${approver.name} approved your correction for ${mark.studentUsn} (${oldMarks} → ${mark.marksObtained}).`,
    category: 'correction',
  });

  return { rec, mark };
}

// ---------- ADMINISTRATOR ROUTES ----------

app.get('/api/admin/overview', requireAuth, requireRoles('admin', 'coe'), (_req, res) => {
  const deptStats = db.departments.map((d) => {
    const deptSubIds = new Set(db.subjects.filter((s) => s.departmentId === d.id).map((s) => s.id));
    const records = db.marks.filter((m) => deptSubIds.has(m.subjectId));
    const finalized = records.filter((m) => m.status !== 'draft').length;
    return {
      department: d.code,
      name: d.name,
      total: records.length,
      finalized,
      draft: records.length - finalized,
    };
  });

  const semesterNumbers = Array.from(new Set(db.marks.map((m) => m.semester))).sort((a, b) => b - a);
  const semesterReadiness = semesterNumbers.map((semester) => {
    const semMarks = db.marks.filter((m) => m.semester === semester);
    const academicYear = semMarks[0]?.academicYear || '2026-27';
    const draftCount = semMarks.filter((m) => m.status === 'draft').length;
    const finalizedCount = semMarks.filter((m) => m.status === 'finalized' || m.status === 'absent').length;
    const publishedCount = semMarks.filter((m) => m.status === 'published').length;
    const pendingPrePubCorrections = db.teacherRecommendations.filter(
      (r) =>
        !r.isPostPublication &&
        (r.status === 'pending_admin' || r.status === 'escalated_to_coe' || r.status === 'returned_for_info') &&
        semMarks.some((m) => m.id === r.marksRecordId)
    ).length;
    const alreadyPublished = db.publications.some(
      (p) => p.semester === semester && p.academicYear === academicYear && p.status === 'published'
    );
    return {
      semester,
      academicYear,
      totalRecords: semMarks.length,
      draftCount,
      finalizedCount,
      publishedCount,
      pendingPrePubCorrections,
      alreadyPublished,
    };
  });

  res.json({
    metrics: getOverviewMetrics(),
    deptStats,
    semesterReadiness,
    users: db.users.map(sanitizeUser),
    departments: db.departments,
    courses: db.courses,
    subjects: db.subjects,
    components: db.components,
    teacherRecommendations: db.teacherRecommendations,
    studentRequests: db.studentRequests,
    marksVersions: db.marksVersions.slice(-40).reverse(),
    publications: db.publications,
    securityEvents: db.securityEvents.slice(0, 40),
  });
});

const createAccountSchema = z.object({
  role: z.enum(['student', 'teacher', 'admin']),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  identifier: z.string().trim().min(2).max(40),
  departmentId: z.string().min(1),
  course: z.string().max(80).optional(),
  semester: z.number().min(1).max(8).optional(),
  section: z.string().max(8).optional(),
  phone: z.string().max(40).optional(),
  tempPassword: z.string().min(8).max(128),
  assignedSubjectIds: z.array(z.string()).optional(),
  assignedSections: z.array(z.string()).optional(),
});

app.post('/api/admin/users', requireAuth, requireRoles('admin', 'coe'), (req: AuthedRequest, res) => {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide valid account fields and a password of at least 8 characters.' });
  }
  const actor = req.authUser!;
  if (parsed.data.role === 'admin' && actor.role !== 'coe') {
    return res.status(403).json({ error: 'Only the Controller of Examinations can provision Administrator accounts.' });
  }
  if (db.users.some((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase() || u.identifier.toLowerCase() === parsed.data.identifier.toLowerCase())) {
    return res.status(409).json({ error: 'An account with this email or identifier already exists.' });
  }
  const dept = db.departments.find((d) => d.id === parsed.data.departmentId);
  if (!dept) return res.status(404).json({ error: 'Department not found.' });

  const newUser: StoredUser = {
    id: `usr-${parsed.data.role}-${crypto.randomBytes(3).toString('hex')}`,
    role: parsed.data.role,
    name: parsed.data.name,
    email: parsed.data.email,
    identifier: parsed.data.identifier.toUpperCase(),
    departmentId: dept.id,
    departmentName: dept.name,
    course: parsed.data.course,
    academicYear: '2026-27',
    semester: parsed.data.semester,
    section: parsed.data.section,
    phone: parsed.data.phone,
    active: true,
    isDemo: false,
    mfaEnabled: parsed.data.role === 'admin',
    canPublishResults: false,
    assignedSubjectIds: parsed.data.assignedSubjectIds || [],
    assignedSections: parsed.data.assignedSections || [],
    passwordHash: hashPasswordScrypt(parsed.data.tempPassword),
  };
  db.users.push(newUser);
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: 'ACCOUNT_CREATED',
    reason: `Provisioned ${newUser.role} account ${newUser.identifier} (${newUser.name}).`,
  });
  saveDb(db);
  res.status(201).json({ user: sanitizeUser(newUser) });
});

app.patch('/api/admin/users/:id/status', requireAuth, requireRoles('admin', 'coe'), (req: AuthedRequest, res) => {
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  const actor = req.authUser!;
  if (target.role === 'coe') {
    return res.status(403).json({ error: 'COE account cannot be modified here.' });
  }
  if (target.id === actor.id && req.body?.active === false) {
    return res.status(400).json({ error: 'You cannot deactivate your own active account.' });
  }
  if (target.role === 'admin' && actor.role !== 'coe') {
    return res.status(403).json({ error: 'Only COE can activate/deactivate Administrator accounts.' });
  }
  target.active = Boolean(req.body?.active);
  if (actor.role === 'coe' && typeof req.body?.canPublishResults === 'boolean' && target.role === 'admin') {
    target.canPublishResults = req.body.canPublishResults;
    db.securityEvents.unshift({
      id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      severity: 'info',
      type: 'admin_permission_change',
      message: `COE updated canPublishResults=${target.canPublishResults} for ${target.identifier}.`,
      actorLabel: `${actor.identifier} · ${actor.name}`,
      timestamp: new Date().toISOString(),
    });
  }
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: 'ACCOUNT_UPDATED',
    reason: `Updated status for ${target.identifier} (active=${target.active}).`,
  });
  saveDb(db);
  res.json({ user: sanitizeUser(target) });
});

app.post('/api/admin/recommendations/:id/decision', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const actor = req.authUser!;
  const rec = db.teacherRecommendations.find((r) => r.id === req.params.id);
  if (!rec) return res.status(404).json({ error: 'Recommendation not found.' });
  const action = String(req.body?.action || '');
  const remarks = String(req.body?.remarks || '').trim();

  if (rec.teacherId === actor.id) {
    return res.status(403).json({ error: 'Administrators cannot approve their own recommendations.' });
  }
  if (rec.status === 'approved' || rec.status === 'resolved' || rec.status === 'rejected') {
    return res.status(409).json({ error: `This recommendation has already been ${rec.status}.` });
  }
  if (rec.isPostPublication && action === 'approve') {
    return res.status(403).json({ error: 'Post-publication corrections require COE approval. Please escalate to COE.' });
  }

  if (action === 'approve') {
    if (!db.policy.allowAdminRoutinePrePubApproval) {
      return res.status(403).json({ error: 'Routine admin approval is disabled by current COE policy.' });
    }
    const result = applyApprovedCorrection(rec.id, actor, remarks || 'Verified against evaluation sheet.', 'pre_publication_correction');
    saveDb(db);
    return res.json(result);
  }
  if (action === 'reject') {
    if (remarks.length < 5) return res.status(400).json({ error: 'Provide a clear reason for rejection.' });
    rec.status = 'rejected';
    rec.adminRemarks = remarks;
    rec.reviewedByName = actor.name;
    rec.updatedAt = new Date().toISOString();
    appendAuditLog(db, {
      userId: actor.id,
      userName: actor.name,
      userRole: 'admin',
      action: 'CORRECTION_REJECTED',
      studentId: rec.studentId,
      subjectId: rec.subjectId,
      marksRecordId: rec.marksRecordId,
      reason: remarks,
    });
    pushNotification({
      userId: rec.teacherId,
      title: `Recommendation ${rec.id} Rejected`,
      message: `${actor.name} rejected the correction recommendation: ${remarks}`,
      category: 'correction',
    });
    saveDb(db);
    return res.json({ rec });
  }
  if (action === 'escalate') {
    rec.status = 'escalated_to_coe';
    rec.adminRemarks = remarks || 'Escalated for Controller of Examinations review.';
    rec.updatedAt = new Date().toISOString();
    appendAuditLog(db, {
      userId: actor.id,
      userName: actor.name,
      userRole: 'admin',
      action: 'CORRECTION_ESCALATED_TO_COE',
      studentId: rec.studentId,
      subjectId: rec.subjectId,
      marksRecordId: rec.marksRecordId,
      reason: rec.adminRemarks,
    });
    pushNotification({
      roleTarget: 'coe',
      title: `Escalated Correction ${rec.id}`,
      message: `${actor.name} escalated ${rec.subjectCode} ${rec.componentCode} for ${rec.studentUsn} to COE.`,
      category: 'correction',
    });
    saveDb(db);
    return res.json({ rec });
  }
  if (action === 'request_info') {
    rec.status = 'returned_for_info';
    rec.adminRemarks = remarks || 'Please upload supporting evaluation sheet reference.';
    rec.updatedAt = new Date().toISOString();
    saveDb(db);
    return res.json({ rec });
  }
  return res.status(400).json({ error: 'Unsupported decision action.' });
});

app.put('/api/admin/institution', requireAuth, requireRoles('admin', 'coe'), (req: AuthedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  if (name.length < 2 || name.length > 160) {
    return res.status(400).json({ error: 'Institution name must be 2–160 characters.' });
  }
  db.institution = {
    ...db.institution,
    name,
    shortName: String(req.body?.shortName || db.institution.shortName).trim().slice(0, 24),
    contactEmail: String(req.body?.contactEmail || db.institution.contactEmail).trim().slice(0, 160),
    contactPhone: String(req.body?.contactPhone || db.institution.contactPhone).trim().slice(0, 40),
    address: String(req.body?.address || db.institution.address).trim().slice(0, 300),
    activeCrestSvg: typeof req.body?.activeCrestSvg === 'string' ? req.body.activeCrestSvg.slice(0, 60000) : db.institution.activeCrestSvg,
    activeSealSvg: typeof req.body?.activeSealSvg === 'string' ? req.body.activeSealSvg.slice(0, 60000) : db.institution.activeSealSvg,
  };
  appendAuditLog(db, {
    userId: req.authUser!.id,
    userName: req.authUser!.name,
    userRole: req.authUser!.role,
    action: 'INSTITUTION_SETTINGS_UPDATED',
    reason: `Updated branding/contact details for ${db.institution.name}.`,
  });
  saveDb(db);
  res.json({ institution: db.institution });
});

// Authorized CSV Export (Admin & COE only)
app.get('/api/reports/marks.csv', requireAuth, requireRoles('admin', 'coe'), (_req, res) => {
  const headers = [
    'RecordID',
    'USN',
    'StudentName',
    'SubjectCode',
    'SubjectName',
    'Component',
    'Semester',
    'MarksObtained',
    'MaxMarks',
    'Status',
    'Version',
    'SHA256Hash',
  ];
  const rows = db.marks.map((m) =>
    [
      m.id,
      m.studentUsn,
      m.studentName,
      m.subjectCode,
      m.subjectName,
      m.componentCode,
      m.semester,
      m.marksObtained,
      m.maxMarks,
      m.status,
      m.version,
      m.currentHash,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  const csv = [headers.join(','), ...rows].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="bms-marks-report.csv"');
  res.send(csv);
});

// ---------- COE ROUTES ----------

app.get('/api/coe/audit-logs', requireAuth, requireRoles('coe'), (_req, res) => {
  res.json({ auditLogs: [...db.auditLogs].reverse() });
});

app.get('/api/coe/verify-integrity', requireAuth, requireRoles('coe'), (req: AuthedRequest, res) => {
  const report = buildIntegrityReport();
  db.securityEvents.unshift({
    id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    severity: report.overallValid ? 'info' : 'critical',
    type: report.overallValid ? 'integrity_check_passed' : 'integrity_check_failed',
    message: report.overallValid
      ? `Manual integrity audit verified ${report.marksRecordsChecked} marks hashes and ${report.auditEntriesChecked} audit-chain links.`
      : 'Integrity discrepancy detected during COE audit!',
    actorLabel: `${req.authUser!.identifier} · ${req.authUser!.name}`,
    timestamp: report.checkedAt,
  });
  saveDb(db);
  res.json(report);
});

app.post('/api/coe/recommendations/:id/decision', requireAuth, requireRoles('coe'), (req: AuthedRequest, res) => {
  const actor = req.authUser!;
  const rec = db.teacherRecommendations.find((r) => r.id === req.params.id);
  if (!rec) return res.status(404).json({ error: 'Recommendation not found.' });
  if (rec.status === 'approved' || rec.status === 'resolved' || rec.status === 'rejected') {
    return res.status(409).json({ error: `This recommendation has already been ${rec.status}.` });
  }
  const action = String(req.body?.action || '');
  const remarks = String(req.body?.remarks || '').trim();
  if (remarks.length < 5) {
    return res.status(400).json({ error: 'COE decisions require a documented reason (at least 5 characters).' });
  }
  if (action === 'approve') {
    const stage = rec.isPostPublication ? 'post_publication_correction' : 'pre_publication_correction';
    const result = applyApprovedCorrection(rec.id, actor, remarks, stage);
    saveDb(db);
    return res.json(result);
  }
  if (action === 'reject') {
    rec.status = 'rejected';
    rec.coeRemarks = remarks;
    rec.reviewedByName = actor.name;
    rec.updatedAt = new Date().toISOString();
    appendAuditLog(db, {
      userId: actor.id,
      userName: actor.name,
      userRole: 'coe',
      action: 'COE_CORRECTION_REJECTED',
      studentId: rec.studentId,
      subjectId: rec.subjectId,
      marksRecordId: rec.marksRecordId,
      reason: remarks,
    });
    saveDb(db);
    return res.json({ rec });
  }
  return res.status(400).json({ error: 'Invalid COE decision.' });
});

app.post('/api/coe/publish-semester', requireAuth, requireRoles('coe', 'admin'), (req: AuthedRequest, res) => {
  const actor = req.authUser!;
  if (actor.role === 'admin' && !actor.canPublishResults) {
    return res.status(403).json({
      error: 'Administrators cannot publish official results unless explicitly granted permission by the COE.',
    });
  }
  const semester = Number(req.body?.semester) || 5;
  const academicYear = String(req.body?.academicYear || '2026-27');
  const alreadyPublished = db.publications.some(
    (p) => p.semester === semester && p.academicYear === academicYear && p.status === 'published'
  );
  if (alreadyPublished) {
    return res.status(409).json({
      error: `Semester ${semester} (${academicYear}) results have already been published. Use post-publication corrections for authorized revisions.`,
    });
  }
  const semMarks = db.marks.filter((m) => m.semester === semester);
  if (semMarks.length === 0) {
    return res.status(400).json({ error: `No marks found for Semester ${semester}.` });
  }
  const draftCount = semMarks.filter((m) => m.status === 'draft').length;
  const pendingRecs = db.teacherRecommendations.filter(
    (r) =>
      !r.isPostPublication &&
      (r.status === 'pending_admin' || r.status === 'escalated_to_coe' || r.status === 'returned_for_info') &&
      semMarks.some((m) => m.id === r.marksRecordId)
  ).length;
  if (draftCount > 0 || pendingRecs > 0) {
    return res.status(409).json({
      error: `Cannot publish while ${draftCount} draft record(s) and ${pendingRecs} pending pre-publication correction(s) remain unresolved.`,
    });
  }

  const nowIso = new Date().toISOString();
  for (const m of semMarks) {
    m.status = m.attendanceStatus === 'absent' ? 'absent' : 'published';
    m.approvalState = 'coe_published';
    m.locked = true;
    m.updatedAt = nowIso;
    m.currentHash = computeMarksHash(m);
  }
  const rootHash = sha256Hex(semMarks.map((m) => m.currentHash).sort().join('|'));
  const pubCode = `BMS-PUB-${academicYear.slice(0, 4)}-S${semester}`;
  const sig = signPayloadEd25519(`${pubCode}|${rootHash}|${academicYear}|${semester}`);
  const pubId = `PUB-S${semester}-${Date.now()}`;
  const marksheetIds: Record<string, string> = {};

  const studentIds = Array.from(new Set(semMarks.map((m) => m.studentId)));
  const semSubjects = db.subjects.filter((s) => s.semester === semester);
  for (const sid of studentIds) {
    const stu = db.users.find((u) => u.id === sid);
    if (!stu) continue;
    const stuMarks = semMarks.filter((m) => m.studentId === sid);
    const consolidated = consolidateStudentSubjects(stuMarks, semSubjects, db.gradingRules);
    const msId = `MS-${new Date().getFullYear()}-${stu.identifier}-S${semester}-V1`;
    marksheetIds[sid] = msId;
    db.marksheets.unshift({
      marksheetId: msId,
      publicationId: pubId,
      studentId: stu.id,
      studentUsn: stu.identifier,
      studentName: stu.name,
      departmentName: stu.departmentName,
      courseName: stu.course || 'B.E. CSE',
      academicYear,
      semester,
      section: stu.section || 'A',
      issuedAt: nowIso,
      version: 1,
      status: 'official',
      sgpa: consolidated.sgpa,
      totalObtained: consolidated.totalObtained,
      totalMax: consolidated.totalMax,
      percentage: consolidated.percentage,
      overallStatus: consolidated.overallStatus,
      recordRootHash: rootHash,
      signatureBase64: sig,
      publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
    });
  }

  const pub = {
    id: pubId,
    publicationCode: pubCode,
    academicYear,
    semester,
    departmentId: 'dept-cse',
    status: 'published' as const,
    publishedAt: nowIso,
    publishedByName: actor.name,
    recordCount: semMarks.length,
    merkleLikeRootHash: rootHash,
    signatureBase64: sig,
    publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
    marksheetIds,
  };
  db.publications.unshift(pub);

  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: 'SEMESTER_RESULTS_PUBLISHED',
    reason: `Published & Ed25519-signed ${semMarks.length} records for Semester ${semester} (${academicYear}).`,
    newRecordHash: rootHash,
    approvalIdentity: `${actor.identifier} (${actor.name})`,
  });
  pushNotification({
    roleTarget: 'student',
    title: `Semester ${semester} Official Results Published`,
    message: `Your officially signed Semester ${semester} marksheet is now available for download and QR verification.`,
    category: 'publication',
  });
  saveDb(db);
  res.json({ publication: pub, issuedMarksheets: Object.keys(marksheetIds).length });
});

app.put('/api/coe/policy', requireAuth, requireRoles('coe'), (req: AuthedRequest, res) => {
  const actor = req.authUser!;
  const maxTeacher = Number(req.body?.maxTeacherCorrectionAttempts);
  const maxStudent = Number(req.body?.maxStudentRevalRequestsPerComponent);
  if (Number.isFinite(maxTeacher) && maxTeacher >= 1 && maxTeacher <= 10) {
    db.policy.maxTeacherCorrectionAttempts = maxTeacher;
  }
  if (Number.isFinite(maxStudent) && maxStudent >= 1 && maxStudent <= 5) {
    db.policy.maxStudentRevalRequestsPerComponent = maxStudent;
  }
  if (typeof req.body?.allowAdminRoutinePrePubApproval === 'boolean') {
    db.policy.allowAdminRoutinePrePubApproval = req.body.allowAdminRoutinePrePubApproval;
  }
  if (typeof req.body?.revalWindowOpen === 'boolean') {
    db.policy.revalWindowOpen = req.body.revalWindowOpen;
  }
  db.policy.updatedAt = new Date().toISOString();
  db.policy.updatedByName = actor.name;
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: 'coe',
    action: 'CORRECTION_POLICY_UPDATED',
    reason: `Updated correction limits (teacher=${db.policy.maxTeacherCorrectionAttempts}, student=${db.policy.maxStudentRevalRequestsPerComponent}, windowOpen=${db.policy.revalWindowOpen}).`,
  });
  saveDb(db);
  res.json({ policy: db.policy });
});

app.post('/api/admin/smtp/test', requireAuth, requireRoles('admin', 'coe'), async (req: AuthedRequest, res) => {
  const emailParsed = z.string().trim().email().max(200).safeParse(req.body?.email || req.authUser!.email);
  if (!emailParsed.success) {
    return res.status(400).json({ error: 'Please enter a valid recipient email address.' });
  }
  const targetEmail = emailParsed.data;
  const status = getSmtpStatus();
  if (!status.configured) {
    return res.status(400).json({
      error: 'Gmail SMTP is not configured yet. Add SMTP_USER, SMTP_PASS (Google App Password), and SMTP_FROM_NAME in Settings > Secrets.',
      smtp: status,
    });
  }
  const result = await sendSmtpTestEmail({
    to: targetEmail,
    recipientName: req.authUser!.name,
  });
  if (!result.delivered) {
    return res.status(502).json({ error: result.error || 'SMTP delivery failed.', smtp: status });
  }
  res.json({ ok: true, message: `Test email sent to ${targetEmail} via ${status.fromName}.`, smtp: status });
});

app.get('/api/manual/download', requireAuth, requireRoles('admin', 'coe'), (req: AuthedRequest, res) => {
  const candidates = [
    path.resolve(process.cwd(), 'server', 'private', 'BMS_User_Manual.pdf'),
    path.resolve(process.cwd(), '.aistudio', 'artifacts', 'computer_use', 'BMS_User_Manual.pdf'),
  ];
  const pdfPath = candidates.find((p) => fs.existsSync(p));
  if (!pdfPath) {
    return res.status(404).json({ error: 'User manual PDF not found on server.' });
  }
  const actor = req.authUser!;
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: 'USER_MANUAL_DOWNLOADED',
    reason: 'Downloaded official BMS User Manual PDF from authorized dashboard.',
  });
  saveDb(db);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="BMS_User_Manual.pdf"');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.sendFile(pdfPath);
});

app.get('/api/manual/file/:token', (req, res) => {
  const sharePath = path.resolve(process.cwd(), 'server', 'private', 'manual-share.json');
  const pdfPath = path.resolve(process.cwd(), 'server', 'private', 'BMS_User_Manual.pdf');
  if (!fs.existsSync(sharePath) || !fs.existsSync(pdfPath)) {
    return res.status(404).send('Download link not found.');
  }
  try {
    const meta = JSON.parse(fs.readFileSync(sharePath, 'utf8')) as {
      tokenHash?: string;
      expiresAt?: number;
    };
    if (!meta.tokenHash || !meta.expiresAt || Date.now() > meta.expiresAt) {
      return res.status(410).send('This download link has expired.');
    }
    const providedHash = sha256Hex(String(req.params.token || ''));
    const a = Buffer.from(providedHash, 'hex');
    const b = Buffer.from(meta.tokenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).send('Invalid download link.');
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="BMS_User_Manual.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(pdfPath);
  } catch {
    return res.status(500).send('Unable to serve download.');
  }
});

app.get('/api/report/file/:token', (req, res) => {
  const sharePath = path.resolve(process.cwd(), 'server', 'private', 'report-share.json');
  const pdfPath = path.resolve(process.cwd(), 'server', 'private', 'ExamGuard_Skill_Lab_Project_Report.pdf');
  if (!fs.existsSync(sharePath) || !fs.existsSync(pdfPath)) {
    return res.status(404).send('Download link not found.');
  }
  try {
    const meta = JSON.parse(fs.readFileSync(sharePath, 'utf8')) as {
      tokenHash?: string;
      expiresAt?: number;
    };
    if (!meta.tokenHash || !meta.expiresAt || Date.now() > meta.expiresAt) {
      return res.status(410).send('This download link has expired.');
    }
    const providedHash = sha256Hex(String(req.params.token || ''));
    const a = Buffer.from(providedHash, 'hex');
    const b = Buffer.from(meta.tokenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).send('Invalid download link.');
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="ExamGuard_Skill_Lab_Project_Report.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(pdfPath);
  } catch {
    return res.status(500).send('Unable to serve download.');
  }
});

// Optional: Server-side free-tier Gemini SVG suggestion helper (only if GEMINI_API_KEY is configured)
app.post('/api/svg-studio/ai-suggest', requireAuth, requireRoles('admin', 'coe'), async (req, res) => {
  if (!process.env.GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY === 'MY_GEMINI_API_KEY') {
    return res.status(400).json({
      error: 'No Gemini API key detected. You can continue using all built-in editable layered SVG templates completely free with zero API key needed.',
    });
  }
  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const prompt = String(req.body?.prompt || 'University academic crest in navy blue').slice(0, 300);
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Generate a clean, minimal 400x400 SVG university emblem with 3 semantic <g id="..."> layers (shield-base, crest-symbol, title-text). Only output raw <svg>...</svg> markup with no markdown fences. Request: ${prompt}`,
      store: false,
    });
    const text = interaction.output_text || '';
    const match = text.match(/<svg[\s\S]*<\/svg>/i);
    if (!match) {
      return res.status(502).json({ error: 'Could not extract valid SVG markup from response.' });
    }
    return res.json({ svg: match[0] });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach Gemini API.',
    });
  }
});

// ---------- Vite / Static Serving ----------

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BMS server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start BMS server:', err);
  process.exit(1);
});
