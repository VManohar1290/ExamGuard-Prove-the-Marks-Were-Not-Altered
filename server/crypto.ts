import crypto from 'node:crypto';
import type { AuditLogEntry, MarksRecord, UserRole } from '../shared/types.js';

const GENESIS_AUDIT_HASH = '0'.repeat(64);

// Per-process Ed25519 asymmetric signing keypair (private key never leaves server memory)
const keyPair = crypto.generateKeyPairSync('ed25519');
const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const publicKeyFingerprint = crypto
  .createHash('sha256')
  .update(publicKeyPem)
  .digest('hex')
  .slice(0, 16)
  .toUpperCase();

// Session HMAC secret from env or secure per-process fallback
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export function getPublicSigningInfo() {
  return {
    algorithm: 'Ed25519',
    publicKeyPem,
    publicKeyFingerprint,
  };
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Deterministic canonical JSON representation of a marks record.
 * Matches Section 12.1 of the BMS specification.
 */
export function canonicalizeMarkPayload(record: {
  studentId: string;
  subjectId: string;
  componentId: string;
  marksObtained: number;
  maxMarks: number;
  version: number;
  academicYear: string;
  semester: number;
  enteredByUserId: string;
  approvalState: string;
  finalizedAt: string | null;
}): string {
  const ordered = {
    academicYear: record.academicYear,
    approvalState: record.approvalState,
    componentId: record.componentId,
    enteredByUserId: record.enteredByUserId,
    finalizedAt: record.finalizedAt ?? 'UNFINALIZED',
    marksObtained: Number(record.marksObtained.toFixed(2)),
    maxMarks: Number(record.maxMarks.toFixed(2)),
    semester: record.semester,
    studentId: record.studentId,
    subjectId: record.subjectId,
    version: record.version,
  };
  return JSON.stringify(ordered);
}

export function computeMarksHash(record: Pick<
  MarksRecord,
  | 'studentId'
  | 'subjectId'
  | 'componentId'
  | 'marksObtained'
  | 'maxMarks'
  | 'version'
  | 'academicYear'
  | 'semester'
  | 'enteredByUserId'
  | 'approvalState'
  | 'finalizedAt'
>): string {
  return sha256Hex(canonicalizeMarkPayload(record));
}

export function computeAuditHash(
  entry: Omit<AuditLogEntry, 'currentAuditHash'>
): string {
  const canonical = JSON.stringify({
    action: entry.action,
    approvalIdentity: entry.approvalIdentity ?? null,
    auditId: entry.auditId,
    index: entry.index,
    marksRecordId: entry.marksRecordId ?? null,
    newMarks: entry.newMarks ?? null,
    newRecordHash: entry.newRecordHash ?? null,
    oldMarks: entry.oldMarks ?? null,
    previousAuditHash: entry.previousAuditHash,
    previousRecordHash: entry.previousRecordHash ?? null,
    reason: entry.reason,
    requestId: entry.requestId,
    studentId: entry.studentId ?? null,
    subjectId: entry.subjectId ?? null,
    timestamp: entry.timestamp,
    userId: entry.userId,
    userName: entry.userName,
    userRole: entry.userRole,
  });
  return sha256Hex(canonical);
}

export function verifyAuditChain(entries: AuditLogEntry[]): {
  intact: boolean;
  brokenIndex: number | null;
} {
  let expectedPrev = GENESIS_AUDIT_HASH;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.index !== i || entry.previousAuditHash !== expectedPrev) {
      return { intact: false, brokenIndex: i };
    }
    const { currentAuditHash, ...rest } = entry;
    const recomputed = computeAuditHash(rest);
    if (recomputed !== currentAuditHash) {
      return { intact: false, brokenIndex: i };
    }
    expectedPrev = currentAuditHash;
  }
  return { intact: true, brokenIndex: null };
}

export function signPayloadEd25519(payload: string): string {
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), keyPair.privateKey);
  return sig.toString('base64');
}

export function verifySignatureEd25519(payload: string, signatureBase64: string): boolean {
  try {
    return crypto.verify(
      null,
      Buffer.from(payload, 'utf8'),
      keyPair.publicKey,
      Buffer.from(signatureBase64, 'base64')
    );
  } catch {
    return false;
  }
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

export interface SessionPayload {
  userId: string;
  role: UserRole;
  exp: number;
  jti: string;
}

export function issueSessionToken(userId: string, role: UserRole, ttlSeconds = 8 * 3600): string {
  const payload: SessionPayload = {
    userId,
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (!parsed.userId || !parsed.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

export { GENESIS_AUDIT_HASH };
