import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GENESIS_AUDIT_HASH,
  computeAuditHash,
  computeMarksHash,
  hashPasswordScrypt,
  issueSessionToken,
  signPayloadEd25519,
  verifyAuditChain,
  verifyPasswordScrypt,
  verifySessionToken,
  verifySignatureEd25519,
} from './crypto';
import type { AuditLogEntry } from '../shared/types';

test('SHA-256 marks hash is deterministic and sensitive to any mark change', () => {
  const base = {
    studentId: 'stu-1',
    subjectId: 'sub-1',
    componentId: 'cmp-ia1',
    marksObtained: 20,
    maxMarks: 25,
    version: 1,
    academicYear: '2026-27',
    semester: 5,
    enteredByUserId: 't-1',
    approvalState: 'finalized' as const,
    finalizedAt: '2026-11-28T00:00:00.000Z',
  };
  const h1 = computeMarksHash(base);
  const h2 = computeMarksHash({ ...base });
  const hChanged = computeMarksHash({ ...base, marksObtained: 21 });

  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.notEqual(h1, hChanged);
});

test('audit hash chain detects modification of any historical entry', () => {
  const makeEntry = (index: number, prev: string, reason: string): AuditLogEntry => {
    const rest = {
      auditId: `AUD-${index + 1}`,
      index,
      userId: 'u1',
      userName: 'Tester',
      userRole: 'coe' as const,
      action: 'TEST',
      reason,
      previousAuditHash: prev,
      requestId: `REQ-${index}`,
      timestamp: '2026-11-28T00:00:00.000Z',
    };
    return { ...rest, currentAuditHash: computeAuditHash(rest) };
  };

  const e0 = makeEntry(0, GENESIS_AUDIT_HASH, 'Initial');
  const e1 = makeEntry(1, e0.currentAuditHash, 'Second');
  assert.deepEqual(verifyAuditChain([e0, e1]), { intact: true, brokenIndex: null });

  const tampered = [{ ...e0, reason: 'Altered silently' }, e1];
  const check = verifyAuditChain(tampered);
  assert.equal(check.intact, false);
  assert.equal(check.brokenIndex, 0);
});

test('Ed25519 digital signatures verify authentic payload and reject tampered payload', () => {
  const payload = 'PUB-2026|hash123';
  const sig = signPayloadEd25519(payload);
  assert.equal(verifySignatureEd25519(payload, sig), true);
  assert.equal(verifySignatureEd25519('PUB-2026|hash999', sig), false);
});

test('scrypt password hashing and HMAC session tokens verify cleanly', () => {
  const hashed = hashPasswordScrypt('StrongPass!2026');
  assert.equal(verifyPasswordScrypt('StrongPass!2026', hashed), true);
  assert.equal(verifyPasswordScrypt('WrongPass', hashed), false);

  const token = issueSessionToken('usr-1', 'admin', 60);
  const parsed = verifySessionToken(token);
  assert.equal(parsed?.userId, 'usr-1');
  assert.equal(parsed?.role, 'admin');
  assert.equal(verifySessionToken(`${token}x`), null);
});
