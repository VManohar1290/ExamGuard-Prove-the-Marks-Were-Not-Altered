// server.ts
import "dotenv/config";
import express from "express";
import path2 from "node:path";
import fs2 from "node:fs";
import crypto5 from "node:crypto";
import { z } from "zod";
import { createServer as createViteServer } from "vite";

// shared/types.ts
var PREDEFINED_CORRECTION_REASONS = [
  "Incorrect Marks Entry",
  "Calculation Error",
  "Data Entry Mistake",
  "Incorrect Student Record Mapping",
  "Incorrect Assessment Component",
  "Marks Entered for the Wrong Student",
  "Marks Verification Error",
  "Revaluation / Rechecking Request",
  "Other"
];

// server/crypto.ts
import crypto from "node:crypto";
var GENESIS_AUDIT_HASH = "0".repeat(64);
var keyPair = crypto.generateKeyPairSync("ed25519");
var publicKeyPem = keyPair.publicKey.export({ type: "spki", format: "pem" }).toString();
var publicKeyFingerprint = crypto.createHash("sha256").update(publicKeyPem).digest("hex").slice(0, 16).toUpperCase();
var SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString("hex");
function getPublicSigningInfo() {
  return {
    algorithm: "Ed25519",
    publicKeyPem,
    publicKeyFingerprint
  };
}
function sha256Hex(input) {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}
function canonicalizeMarkPayload(record) {
  const ordered = {
    academicYear: record.academicYear,
    approvalState: record.approvalState,
    componentId: record.componentId,
    enteredByUserId: record.enteredByUserId,
    finalizedAt: record.finalizedAt ?? "UNFINALIZED",
    marksObtained: Number(record.marksObtained.toFixed(2)),
    maxMarks: Number(record.maxMarks.toFixed(2)),
    semester: record.semester,
    studentId: record.studentId,
    subjectId: record.subjectId,
    version: record.version
  };
  return JSON.stringify(ordered);
}
function computeMarksHash(record) {
  return sha256Hex(canonicalizeMarkPayload(record));
}
function computeAuditHash(entry) {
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
    userRole: entry.userRole
  });
  return sha256Hex(canonical);
}
function verifyAuditChain(entries) {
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
function signPayloadEd25519(payload) {
  const sig = crypto.sign(null, Buffer.from(payload, "utf8"), keyPair.privateKey);
  return sig.toString("base64");
}
function verifySignatureEd25519(payload, signatureBase64) {
  try {
    return crypto.verify(
      null,
      Buffer.from(payload, "utf8"),
      keyPair.publicKey,
      Buffer.from(signatureBase64, "base64")
    );
  } catch {
    return false;
  }
}
function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPasswordScrypt(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(keyHex, "hex");
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}
function issueSessionToken(userId, role, ttlSeconds = 8 * 3600) {
  const payload = {
    userId,
    role,
    exp: Math.floor(Date.now() / 1e3) + ttlSeconds,
    jti: crypto.randomBytes(12).toString("hex")
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySessionToken(token) {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof parsed.exp !== "number" || parsed.exp < Math.floor(Date.now() / 1e3)) {
      return null;
    }
    if (!parsed.userId || !parsed.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

// server/store.ts
import fs from "node:fs";
import path from "node:path";
import crypto2 from "node:crypto";

// src/utils/academic.ts
var DEFAULT_GRADING_RULES = [
  { id: "gr-o", grade: "O", minPercent: 90, maxPercent: 100, gradePoint: 10, description: "Outstanding" },
  { id: "gr-ap", grade: "A+", minPercent: 80, maxPercent: 89.99, gradePoint: 9, description: "Excellent" },
  { id: "gr-a", grade: "A", minPercent: 70, maxPercent: 79.99, gradePoint: 8, description: "Very Good" },
  { id: "gr-bp", grade: "B+", minPercent: 60, maxPercent: 69.99, gradePoint: 7, description: "Good" },
  { id: "gr-b", grade: "B", minPercent: 50, maxPercent: 59.99, gradePoint: 6, description: "Above Average" },
  { id: "gr-c", grade: "C", minPercent: 40, maxPercent: 49.99, gradePoint: 5, description: "Pass" },
  { id: "gr-f", grade: "F", minPercent: 0, maxPercent: 39.99, gradePoint: 0, description: "Fail / Reappear" }
];
function computePercentage(obtained, max) {
  if (!Number.isFinite(obtained) || !Number.isFinite(max) || max <= 0) {
    return 0;
  }
  const pct = obtained / max * 100;
  return Math.round(pct * 100) / 100;
}
function resolveGrade(percentage, rules = DEFAULT_GRADING_RULES) {
  const sorted = [...rules].sort((a, b) => b.minPercent - a.minPercent);
  const clamped = Math.max(0, Math.min(100, percentage));
  for (const rule of sorted) {
    if (clamped >= rule.minPercent) {
      return { grade: rule.grade, gradePoint: rule.gradePoint, description: rule.description };
    }
  }
  return { grade: "F", gradePoint: 0, description: "Fail / Reappear" };
}
function validateMarksEntry(marks, maxMarks, attendanceStatus) {
  if (attendanceStatus === "absent") {
    return marks === 0 ? { valid: true } : { valid: false, error: "Marks must be 0 when attendance is marked Absent." };
  }
  if (!Number.isFinite(marks) || Number.isNaN(marks)) {
    return { valid: false, error: "Marks must be a valid number." };
  }
  if (marks < 0) {
    return { valid: false, error: "Marks cannot be negative." };
  }
  if (marks > maxMarks) {
    return { valid: false, error: `Marks cannot exceed maximum (${maxMarks}).` };
  }
  const decimals = marks.toString().split(".")[1];
  if (decimals && decimals.length > 2) {
    return { valid: false, error: "Maximum 2 decimal places permitted." };
  }
  return { valid: true };
}
function consolidateStudentSubjects(records, subjects, rules = DEFAULT_GRADING_RULES) {
  const rows = [];
  let weightedPoints = 0;
  let totalCredits = 0;
  let grandObtained = 0;
  let grandMax = 0;
  let hasWithheld = false;
  let hasFail = false;
  let hasDraft = false;
  for (const subject of subjects) {
    const subRecords = records.filter((r) => r.subjectId === subject.id);
    if (subRecords.length === 0) continue;
    const findScore = (code) => {
      const rec = subRecords.find((r) => r.componentCode === code);
      return rec ? rec.marksObtained : null;
    };
    const internalRecords = subRecords.filter(
      (r) => ["IA1", "IA2", "IA3", "ASG", "LAB"].includes(r.componentCode)
    );
    const externalRecords = subRecords.filter((r) => r.componentCode === "END");
    const internalTotal = Math.round(internalRecords.reduce((s, r) => s + r.marksObtained, 0) * 100) / 100;
    const internalMax = internalRecords.reduce((s, r) => s + r.maxMarks, 0);
    const externalTotal = Math.round(externalRecords.reduce((s, r) => s + r.marksObtained, 0) * 100) / 100;
    const externalMax = externalRecords.reduce((s, r) => s + r.maxMarks, 0);
    const totalObtained = Math.round((internalTotal + externalTotal) * 100) / 100;
    const totalMax = internalMax + externalMax;
    const pct = computePercentage(totalObtained, totalMax);
    const { grade, gradePoint } = resolveGrade(pct, rules);
    const anyWithheld = subRecords.some((r) => r.status === "withheld" || r.status === "malpractice");
    const anyDraft = subRecords.some((r) => r.status === "draft");
    const anyFinalizedOnly = subRecords.some((r) => r.status === "finalized");
    const anyAbsent = subRecords.some((r) => r.status === "absent");
    let status = "published";
    if (anyWithheld) {
      status = "withheld";
      hasWithheld = true;
    } else if (anyDraft) {
      status = "draft";
      hasDraft = true;
    } else if (anyFinalizedOnly) {
      status = "finalized";
      hasDraft = true;
    } else if (anyAbsent && grade === "F") {
      status = "absent";
    }
    if (grade === "F" && !anyWithheld) {
      hasFail = true;
    }
    grandObtained += totalObtained;
    grandMax += totalMax;
    weightedPoints += gradePoint * subject.credits;
    totalCredits += subject.credits;
    const latest = subRecords[subRecords.length - 1];
    rows.push({
      subjectId: subject.id,
      subjectCode: subject.code,
      subjectName: subject.name,
      credits: subject.credits,
      ia1: findScore("IA1"),
      ia2: findScore("IA2"),
      ia3: findScore("IA3"),
      assignment: findScore("ASG"),
      lab: findScore("LAB"),
      endSem: findScore("END"),
      internalTotal,
      internalMax,
      externalTotal,
      externalMax,
      totalObtained,
      totalMax,
      percentage: pct,
      grade: anyWithheld ? "W" : grade,
      gradePoint: anyWithheld ? 0 : gradePoint,
      status,
      hashShort: latest?.currentHash ? latest.currentHash.slice(0, 12) : "pending"
    });
  }
  const sgpa = totalCredits > 0 ? Math.round(weightedPoints / totalCredits * 100) / 100 : 0;
  const percentage = computePercentage(grandObtained, grandMax);
  const overallStatus = hasWithheld ? "WITHHELD" : hasDraft ? "PROVISIONAL" : hasFail ? "FAIL" : "PASS";
  return {
    rows,
    totalObtained: Math.round(grandObtained * 100) / 100,
    totalMax: grandMax,
    percentage,
    sgpa,
    overallStatus
  };
}
function escapeCsvCell(value) {
  const str = String(value ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

// server/store.ts
var DATA_DIR = path.resolve(process.cwd(), "data");
var DATA_FILE = path.join(DATA_DIR, "bms-store.json");
function sanitizeUser(user) {
  const { passwordHash: _pw, mfaSecretCode: _mfa, ...pub } = user;
  return pub;
}
function appendAuditLog(db2, params) {
  const index = db2.auditLogs.length;
  const previousAuditHash = index === 0 ? GENESIS_AUDIT_HASH : db2.auditLogs[index - 1].currentAuditHash;
  const base = {
    auditId: `AUD-${String(index + 1).padStart(4, "0")}`,
    index,
    userId: params.userId,
    userName: params.userName,
    userRole: params.userRole,
    action: params.action,
    studentId: params.studentId,
    subjectId: params.subjectId,
    marksRecordId: params.marksRecordId,
    oldMarks: params.oldMarks,
    newMarks: params.newMarks,
    reason: params.reason,
    approvalIdentity: params.approvalIdentity,
    previousRecordHash: params.previousRecordHash,
    newRecordHash: params.newRecordHash,
    previousAuditHash,
    requestId: params.requestId || `REQ-${crypto2.randomBytes(4).toString("hex").toUpperCase()}`,
    timestamp: params.timestamp || (/* @__PURE__ */ new Date()).toISOString()
  };
  const entry = {
    ...base,
    currentAuditHash: computeAuditHash(base)
  };
  db2.auditLogs.push(entry);
  return entry;
}
function buildSeedDatabase() {
  const now = /* @__PURE__ */ new Date("2026-11-28T09:30:00.000Z");
  const ts = (offsetHours) => new Date(now.getTime() + offsetHours * 3600 * 1e3).toISOString();
  const demoPassHash = hashPasswordScrypt("Demo@2026");
  const departments = [
    { id: "dept-cse", code: "CSE", name: "Computer Science & Engineering", hodName: "Dr. Kavitha Rao" },
    { id: "dept-ise", code: "ISE", name: "Information Science & Engineering", hodName: "Dr. Prakash Hegde" },
    { id: "dept-ece", code: "ECE", name: "Electronics & Communication", hodName: "Dr. Sudha Murthy" }
  ];
  const courses = [
    { id: "crs-be-cse", code: "B.E. CSE", name: "Bachelor of Engineering in Computer Science", departmentId: "dept-cse", durationSemesters: 8 },
    { id: "crs-be-ise", code: "B.E. ISE", name: "Bachelor of Engineering in Information Science", departmentId: "dept-ise", durationSemesters: 8 },
    { id: "crs-be-ece", code: "B.E. ECE", name: "Bachelor of Engineering in Electronics & Comm.", departmentId: "dept-ece", durationSemesters: 8 }
  ];
  const subjects = [
    { id: "sub-cs51", code: "22CS51", name: "Database Management Systems", departmentId: "dept-cse", courseId: "crs-be-cse", semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: "sub-cs52", code: "22CS52", name: "Computer Networks & Security", departmentId: "dept-cse", courseId: "crs-be-cse", semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: "sub-cs53", code: "22CS53", name: "Software Engineering & Ethics", departmentId: "dept-cse", courseId: "crs-be-cse", semester: 5, credits: 3, internalWeight: 50, externalWeight: 50 },
    { id: "sub-cs54", code: "22CS54", name: "Operating Systems Design", departmentId: "dept-cse", courseId: "crs-be-cse", semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: "sub-cs55", code: "22CS55", name: "Machine Learning Foundations", departmentId: "dept-cse", courseId: "crs-be-cse", semester: 5, credits: 3, internalWeight: 50, externalWeight: 50 },
    { id: "sub-cs41", code: "22CS41", name: "Analysis & Design of Algorithms", departmentId: "dept-cse", courseId: "crs-be-cse", semester: 4, credits: 4, internalWeight: 50, externalWeight: 50 }
  ];
  const components = [
    { id: "cmp-ia1", code: "IA1", name: "Internal Assessment 1", maxMarks: 25, weightage: 10, deadline: "2026-09-20", category: "internal" },
    { id: "cmp-ia2", code: "IA2", name: "Internal Assessment 2", maxMarks: 25, weightage: 10, deadline: "2026-10-25", category: "internal" },
    { id: "cmp-ia3", code: "IA3", name: "Internal Assessment 3", maxMarks: 25, weightage: 10, deadline: "2026-11-18", category: "internal" },
    { id: "cmp-asg", code: "ASG", name: "Assignments & Quiz", maxMarks: 10, weightage: 10, deadline: "2026-11-22", category: "internal" },
    { id: "cmp-lab", code: "LAB", name: "Practical / Lab Exam", maxMarks: 15, weightage: 10, deadline: "2026-11-26", category: "practical" },
    { id: "cmp-end", code: "END", name: "End-Semester Examination", maxMarks: 100, weightage: 50, deadline: "2026-12-12", category: "external" }
  ];
  const users = [
    {
      id: "usr-student-1",
      role: "student",
      name: "Aarav Sharma",
      email: "iconicmanu814@gmail.com",
      identifier: "1BM22CS042",
      departmentId: "dept-cse",
      departmentName: "Computer Science & Engineering",
      course: "B.E. CSE",
      academicYear: "2026-27",
      semester: 5,
      section: "A",
      phone: "+91 98450 11201",
      active: true,
      isDemo: true,
      mfaEnabled: false,
      passwordHash: demoPassHash
    },
    {
      id: "usr-student-2",
      role: "student",
      name: "Diya Deshmukh",
      email: "diya.deshmukh@bms-demo.edu",
      identifier: "1BM22CS058",
      departmentId: "dept-cse",
      departmentName: "Computer Science & Engineering",
      course: "B.E. CSE",
      academicYear: "2026-27",
      semester: 5,
      section: "A",
      phone: "+91 98450 11202",
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: demoPassHash
    },
    {
      id: "usr-student-3",
      role: "student",
      name: "Rohan Iyer",
      email: "rohan.iyer@bms-demo.edu",
      identifier: "1BM22CS071",
      departmentId: "dept-cse",
      departmentName: "Computer Science & Engineering",
      course: "B.E. CSE",
      academicYear: "2026-27",
      semester: 5,
      section: "A",
      phone: "+91 98450 11203",
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: demoPassHash
    },
    {
      id: "usr-student-4",
      role: "student",
      name: "Ananya Verma",
      email: "ananya.verma@bms-demo.edu",
      identifier: "1BM22IS019",
      departmentId: "dept-ise",
      departmentName: "Information Science & Engineering",
      course: "B.E. ISE",
      academicYear: "2026-27",
      semester: 5,
      section: "B",
      phone: "+91 98450 11204",
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: demoPassHash
    },
    {
      id: "usr-teacher-1",
      role: "teacher",
      name: "Dr. Meera Nair",
      email: "prof.meera@bms-demo.edu",
      identifier: "FAC-104",
      departmentId: "dept-cse",
      departmentName: "Computer Science & Engineering",
      phone: "+91 98450 22014",
      active: true,
      isDemo: true,
      mfaEnabled: false,
      assignedSubjectIds: ["sub-cs51", "sub-cs52", "sub-cs53"],
      assignedSections: ["A"],
      passwordHash: demoPassHash
    },
    {
      id: "usr-teacher-2",
      role: "teacher",
      name: "Prof. Arvind Joshi",
      email: "prof.arvind@bms-demo.edu",
      identifier: "FAC-119",
      departmentId: "dept-cse",
      departmentName: "Computer Science & Engineering",
      phone: "+91 98450 22019",
      active: true,
      isDemo: false,
      mfaEnabled: false,
      assignedSubjectIds: ["sub-cs54", "sub-cs55", "sub-cs41"],
      assignedSections: ["A", "B"],
      passwordHash: demoPassHash
    },
    {
      id: "usr-admin-1",
      role: "admin",
      name: "Rajesh Kulkarni",
      email: "v.manohar1290@gmail.com",
      identifier: "ADM-002",
      departmentId: "dept-cse",
      departmentName: "Academic Administration",
      phone: "+91 80 2662 2130",
      active: true,
      isDemo: true,
      mfaEnabled: true,
      canPublishResults: false,
      // Disabled by default per specification
      mfaSecretCode: "482910",
      passwordHash: demoPassHash
    },
    {
      id: "usr-coe-1",
      role: "coe",
      name: "Dr. Vikramaditya Rao",
      email: "v.manohar1290@gmail.com",
      identifier: "COE-001",
      departmentId: "dept-cse",
      departmentName: "Office of Controller of Examinations",
      phone: "+91 80 2662 2100",
      active: true,
      isDemo: true,
      mfaEnabled: true,
      mfaSecretCode: "739204",
      passwordHash: demoPassHash
    }
  ];
  const db2 = {
    institution: {
      name: "BMS College of Engineering",
      shortName: "BMS",
      tagline: "Transparency | Integrity | Security",
      contactEmail: "coe.office@bms-demo.edu",
      contactPhone: "+91 80 2662 2130",
      address: "Bull Temple Road, Basavanagudi, Bengaluru, Karnataka 560019",
      copyrightText: "\xA9 2026 BMS College of Engineering \xB7 Examination Authority",
      enableDepartmentCoordinatorRole: false
    },
    policy: {
      maxTeacherCorrectionAttempts: 2,
      maxStudentRevalRequestsPerComponent: 1,
      requireSupportingNoteForOther: true,
      allowAdminRoutinePrePubApproval: true,
      revalWindowOpen: true,
      internalMarksDeadline: "2026-11-30",
      endSemMarksDeadline: "2026-12-15",
      updatedAt: ts(-48),
      updatedByName: "Dr. Vikramaditya Rao"
    },
    gradingRules: DEFAULT_GRADING_RULES,
    departments,
    courses,
    subjects,
    components,
    users,
    marks: [],
    marksVersions: [],
    studentRequests: [],
    teacherRecommendations: [],
    auditLogs: [],
    publications: [],
    marksheets: [],
    notifications: [],
    securityEvents: [],
    passwordResets: [],
    signingKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint
  };
  const addSeedMark = (opts) => {
    const finalizedAt = opts.status === "draft" ? null : ts(opts.hourOffset);
    const base = {
      id: opts.id,
      studentId: opts.student.id,
      studentUsn: opts.student.identifier,
      studentName: opts.student.name,
      subjectId: opts.subject.id,
      subjectCode: opts.subject.code,
      subjectName: opts.subject.name,
      componentId: opts.component.id,
      componentCode: opts.component.code,
      componentName: opts.component.name,
      academicYear: opts.academicYear,
      semester: opts.semester,
      section: opts.student.section || "A",
      marksObtained: opts.marksObtained,
      maxMarks: opts.component.maxMarks,
      attendanceStatus: opts.attendance || "present",
      status: opts.status,
      version: 1,
      remarks: opts.remarks,
      enteredByUserId: opts.teacher.id,
      enteredByName: opts.teacher.name,
      approvalState: opts.approvalState,
      finalizedAt,
      updatedAt: ts(opts.hourOffset),
      currentHash: "",
      previousHash: null,
      teacherCorrectionAttemptsUsed: opts.teacherAttempts ?? 0,
      studentRevalRequestsUsed: opts.studentAttempts ?? 0,
      locked: opts.locked
    };
    base.currentHash = computeMarksHash(base);
    db2.marks.push(base);
    db2.marksVersions.push({
      id: `VER-${opts.id}-1`,
      marksRecordId: base.id,
      version: 1,
      marksObtained: base.marksObtained,
      maxMarks: base.maxMarks,
      status: base.status,
      hash: base.currentHash,
      previousHash: null,
      changedByUserId: opts.teacher.id,
      changedByName: opts.teacher.name,
      changedByRole: "teacher",
      approvedByUserId: opts.locked ? "usr-coe-1" : null,
      approvedByName: opts.locked ? "Dr. Vikramaditya Rao" : null,
      reason: "Initial marks entry and finalization",
      timestamp: base.updatedAt,
      stage: "initial"
    });
    return base;
  };
  const s1 = users[0];
  const s2 = users[1];
  const s3 = users[2];
  const t1 = users[4];
  const t2 = users[5];
  const sem4Sub = subjects.find((s) => s.id === "sub-cs41");
  const sem4Scores = [23, 22, 24, 9, 14, 86];
  components.forEach((cmp, idx) => {
    addSeedMark({
      id: `MRK-S4-A-${cmp.code}`,
      student: s1,
      subject: sem4Sub,
      component: cmp,
      teacher: t2,
      marksObtained: sem4Scores[idx],
      status: "published",
      approvalState: "coe_published",
      academicYear: "2025-26",
      semester: 4,
      hourOffset: -120 + idx,
      locked: true
    });
  });
  const sem5Matrix = [
    { student: s1, subject: subjects[0], teacher: t1, scores: { IA1: 21, IA2: 23, IA3: 22, ASG: 9, LAB: 14, END: 82 } },
    { student: s1, subject: subjects[1], teacher: t1, scores: { IA1: 19, IA2: 20, IA3: 22, ASG: 8, LAB: 13, END: 76 } },
    { student: s1, subject: subjects[2], teacher: t1, scores: { IA1: 24, IA2: 23, IA3: 24, ASG: 10, LAB: 14, END: 88 } },
    { student: s1, subject: subjects[3], teacher: t2, scores: { IA1: 20, IA2: 18, IA3: 21, ASG: 9, LAB: 13, END: 74 } },
    { student: s1, subject: subjects[4], teacher: t2, scores: { IA1: 22, IA2: 24, IA3: 23, ASG: 9, LAB: 15, END: 84 } },
    { student: s2, subject: subjects[0], teacher: t1, scores: { IA1: 24, IA2: 25, IA3: 24, ASG: 10, LAB: 15, END: 91 } },
    { student: s2, subject: subjects[1], teacher: t1, scores: { IA1: 22, IA2: 21, IA3: 23, ASG: 9, LAB: 14, END: 85 } },
    { student: s2, subject: subjects[2], teacher: t1, scores: { IA1: 23, IA2: 22, IA3: 24, ASG: 9, LAB: 14, END: 86 } },
    { student: s3, subject: subjects[0], teacher: t1, scores: { IA1: 14, IA2: 16, IA3: 15, ASG: 7, LAB: 11, END: 54 } },
    { student: s3, subject: subjects[1], teacher: t1, scores: { IA1: 18, IA2: 15, IA3: 17, ASG: 8, LAB: 12, END: 0 }, endStatus: "absent" },
    { student: s3, subject: subjects[2], teacher: t1, scores: { IA1: 19, IA2: 20, IA3: 21, ASG: 8, LAB: 13, END: 68 } }
  ];
  sem5Matrix.forEach((row, rIdx) => {
    components.forEach((cmp, cIdx) => {
      const score = row.scores[cmp.code];
      const isAbsentEnd = cmp.code === "END" && row.endStatus === "absent";
      const isDraftEnd = cmp.code === "END" && row.subject.id === "sub-cs52" && row.student.id === s2.id;
      addSeedMark({
        id: `MRK-S5-${rIdx}-${cmp.code}`,
        student: row.student,
        subject: row.subject,
        component: cmp,
        teacher: row.teacher,
        marksObtained: score,
        status: isAbsentEnd ? "absent" : isDraftEnd ? "draft" : "finalized",
        approvalState: isDraftEnd ? "draft" : "finalized",
        academicYear: "2026-27",
        semester: 5,
        hourOffset: -40 + rIdx * 2 + cIdx * 0.1,
        locked: !isDraftEnd,
        attendance: isAbsentEnd ? "absent" : "present",
        teacherAttempts: row.student.id === s1.id && row.subject.id === "sub-cs52" && cmp.code === "IA1" ? 1 : 0,
        studentAttempts: row.student.id === s1.id && row.subject.id === "sub-cs51" && cmp.code === "IA1" ? 1 : 0
      });
    });
  });
  const sampleCorrected = db2.marks.find((m) => m.id === "MRK-S5-0-IA1");
  if (sampleCorrected) {
    const oldHash = sampleCorrected.currentHash;
    sampleCorrected.marksObtained = 19;
    sampleCorrected.currentHash = computeMarksHash(sampleCorrected);
    db2.marksVersions[db2.marksVersions.findIndex((v) => v.marksRecordId === sampleCorrected.id)] = {
      id: `VER-${sampleCorrected.id}-1`,
      marksRecordId: sampleCorrected.id,
      version: 1,
      marksObtained: 19,
      maxMarks: sampleCorrected.maxMarks,
      status: "finalized",
      hash: sampleCorrected.currentHash,
      previousHash: null,
      changedByUserId: t1.id,
      changedByName: t1.name,
      changedByRole: "teacher",
      approvedByUserId: null,
      approvedByName: null,
      reason: "Initial IA1 marks entry",
      timestamp: ts(-36),
      stage: "initial"
    };
    const prevHash = sampleCorrected.currentHash;
    sampleCorrected.marksObtained = 21;
    sampleCorrected.version = 2;
    sampleCorrected.previousHash = prevHash;
    sampleCorrected.approvalState = "admin_approved";
    sampleCorrected.finalizedAt = ts(-20);
    sampleCorrected.updatedAt = ts(-20);
    sampleCorrected.currentHash = computeMarksHash(sampleCorrected);
    sampleCorrected.teacherCorrectionAttemptsUsed = 1;
    db2.marksVersions.push({
      id: `VER-${sampleCorrected.id}-2`,
      marksRecordId: sampleCorrected.id,
      version: 2,
      marksObtained: 21,
      maxMarks: sampleCorrected.maxMarks,
      status: "finalized",
      hash: sampleCorrected.currentHash,
      previousHash: prevHash,
      changedByUserId: t1.id,
      changedByName: t1.name,
      changedByRole: "teacher",
      approvedByUserId: "usr-admin-1",
      approvedByName: "Rajesh Kulkarni",
      reason: "Totaling oversight on Q4 ER diagram (2 marks omitted)",
      timestamp: ts(-20),
      stage: "pre_publication_correction"
    });
    void oldHash;
  }
  const targetForReq = db2.marks.find(
    (m) => m.studentId === s1.id && m.subjectId === "sub-cs51" && m.componentCode === "IA2"
  );
  if (targetForReq) {
    targetForReq.studentRevalRequestsUsed = 1;
    db2.studentRequests.push({
      id: "SREQ-1001",
      studentId: s1.id,
      studentUsn: s1.identifier,
      studentName: s1.name,
      marksRecordId: targetForReq.id,
      subjectId: targetForReq.subjectId,
      subjectCode: targetForReq.subjectCode,
      subjectName: targetForReq.subjectName,
      componentCode: targetForReq.componentCode,
      componentName: targetForReq.componentName,
      existingMarks: targetForReq.marksObtained,
      claimedMarks: 25,
      maxMarks: targetForReq.maxMarks,
      reason: "Calculation Error",
      explanation: "Part B Question 3 carried 6 marks, awarded 4 on paper but 2 in the portal sum.",
      attachmentNote: "IA2-script-scan-ref-42.pdf (attached note)",
      status: "under_teacher_review",
      isPostPublication: false,
      teacherComments: "Reviewing original answer booklet copy.",
      createdAt: ts(-12),
      updatedAt: ts(-8)
    });
  }
  const targetForRec = db2.marks.find(
    (m) => m.studentId === s1.id && m.subjectId === "sub-cs52" && m.componentCode === "IA1"
  );
  if (targetForRec) {
    db2.teacherRecommendations.push({
      id: "TREC-2001",
      teacherId: t1.id,
      teacherName: t1.name,
      teacherIdentifier: t1.identifier,
      studentId: s1.id,
      studentUsn: s1.identifier,
      studentName: s1.name,
      marksRecordId: targetForRec.id,
      subjectId: targetForRec.subjectId,
      subjectCode: targetForRec.subjectCode,
      subjectName: targetForRec.subjectName,
      componentCode: targetForRec.componentCode,
      componentName: targetForRec.componentName,
      originalMarks: targetForRec.marksObtained,
      proposedMarks: 22,
      maxMarks: targetForRec.maxMarks,
      reason: "Data Entry Mistake",
      explanation: "Transposed digits during batch import; verified against signed attendance and evaluation sheet.",
      attachmentNote: "Signed-eval-sheet-22CS52-IA1.pdf",
      flaggedForExtraReview: false,
      isPostPublication: false,
      attemptNumber: 1,
      maxAttemptsAllowed: 2,
      status: "pending_admin",
      createdAt: ts(-10),
      updatedAt: ts(-10)
    });
  }
  const sem4Marks = db2.marks.filter((m) => m.studentId === s1.id && m.semester === 4);
  const consolidatedSem4 = consolidateStudentSubjects(sem4Marks, [sem4Sub], db2.gradingRules);
  const rootHash = sha256Hex(sem4Marks.map((m) => m.currentHash).sort().join("|"));
  const pubCode = "BMS-PUB-2026-S4";
  const pubPayload = `${pubCode}|${rootHash}|2025-26|4`;
  const sig = signPayloadEd25519(pubPayload);
  const marksheetId = "MS-2026-1BM22CS042-S4-V1";
  db2.publications.push({
    id: "PUB-S4-2025",
    publicationCode: pubCode,
    academicYear: "2025-26",
    semester: 4,
    departmentId: "dept-cse",
    status: "published",
    publishedAt: ts(-100),
    publishedByName: "Dr. Vikramaditya Rao",
    recordCount: sem4Marks.length,
    merkleLikeRootHash: rootHash,
    signatureBase64: sig,
    publicKeyFingerprint: db2.signingKeyFingerprint,
    marksheetIds: { [s1.id]: marksheetId }
  });
  db2.marksheets.push({
    marksheetId,
    publicationId: "PUB-S4-2025",
    studentId: s1.id,
    studentUsn: s1.identifier,
    studentName: s1.name,
    departmentName: s1.departmentName,
    courseName: "B.E. CSE",
    academicYear: "2025-26",
    semester: 4,
    section: "A",
    issuedAt: ts(-100),
    version: 1,
    status: "official",
    sgpa: consolidatedSem4.sgpa,
    totalObtained: consolidatedSem4.totalObtained,
    totalMax: consolidatedSem4.totalMax,
    percentage: consolidatedSem4.percentage,
    overallStatus: consolidatedSem4.overallStatus,
    recordRootHash: rootHash,
    signatureBase64: sig,
    publicKeyFingerprint: db2.signingKeyFingerprint
  });
  appendAuditLog(db2, {
    userId: "usr-coe-1",
    userName: "Dr. Vikramaditya Rao",
    userRole: "coe",
    action: "SYSTEM_INITIALIZED",
    reason: "Initialized academic year 2026-27 examination cycle with Ed25519 signing key.",
    timestamp: ts(-130)
  });
  appendAuditLog(db2, {
    userId: "usr-coe-1",
    userName: "Dr. Vikramaditya Rao",
    userRole: "coe",
    action: "RESULT_PUBLISHED",
    reason: "Officially published & signed Semester 4 results for B.E. CSE.",
    newRecordHash: rootHash,
    approvalIdentity: "COE-001 (Dr. Vikramaditya Rao)",
    timestamp: ts(-100)
  });
  appendAuditLog(db2, {
    userId: t1.id,
    userName: t1.name,
    userRole: "teacher",
    action: "MARKS_FINALIZED",
    subjectId: "sub-cs51",
    reason: "Finalized IA1 marks batch for 22CS51 Section A.",
    timestamp: ts(-36)
  });
  if (sampleCorrected) {
    appendAuditLog(db2, {
      userId: "usr-admin-1",
      userName: "Rajesh Kulkarni",
      userRole: "admin",
      action: "PRE_PUB_CORRECTION_APPROVED",
      studentId: s1.id,
      subjectId: sampleCorrected.subjectId,
      marksRecordId: sampleCorrected.id,
      oldMarks: 19,
      newMarks: 21,
      reason: "Verified Q4 totaling omission against signed evaluation sheet.",
      approvalIdentity: "ADM-002 (Rajesh Kulkarni)",
      previousRecordHash: sampleCorrected.previousHash,
      newRecordHash: sampleCorrected.currentHash,
      timestamp: ts(-20)
    });
  }
  appendAuditLog(db2, {
    userId: s1.id,
    userName: s1.name,
    userRole: "student",
    action: "CORRECTION_REQUEST_SUBMITTED",
    studentId: s1.id,
    subjectId: "sub-cs51",
    reason: "Student submitted calculation error review request for 22CS51 IA2.",
    timestamp: ts(-12)
  });
  appendAuditLog(db2, {
    userId: t1.id,
    userName: t1.name,
    userRole: "teacher",
    action: "CORRECTION_RECOMMENDATION_SUBMITTED",
    studentId: s1.id,
    subjectId: "sub-cs52",
    oldMarks: 19,
    newMarks: 22,
    reason: "Teacher recommended pre-publication correction (Attempt 1 of 2).",
    timestamp: ts(-10)
  });
  db2.notifications.push(
    {
      id: "NTF-1",
      roleTarget: "student",
      title: "Semester 4 Official Marksheet Ready",
      message: "Your digitally signed Semester 4 marksheet (MS-2026-1BM22CS042-S4-V1) is ready for PDF download and QR verification.",
      category: "publication",
      readBy: [],
      createdAt: ts(-100)
    },
    {
      id: "NTF-2",
      userId: s1.id,
      title: "Correction Request Approved (22CS51 \xB7 IA1)",
      message: "Marks updated from 19 to 21 (Version 2) after Academic Admin verification. Previous record preserved.",
      category: "correction",
      readBy: [],
      createdAt: ts(-20)
    },
    {
      id: "NTF-3",
      roleTarget: "teacher",
      title: "New Student Review Request (SREQ-1001)",
      message: "Aarav Sharma (1BM22CS042) requested a calculation check for 22CS51 Internal Assessment 2.",
      category: "correction",
      readBy: [],
      createdAt: ts(-12)
    },
    {
      id: "NTF-4",
      roleTarget: "admin",
      title: "Teacher Recommendation Pending Verification",
      message: "Dr. Meera Nair submitted TREC-2001 (19 \u2192 22) for 22CS52 IA1. Attempt 1 of 2 used.",
      category: "correction",
      readBy: [],
      createdAt: ts(-10)
    },
    {
      id: "NTF-5",
      roleTarget: "coe",
      title: "Semester 5 Marks Awaiting Consolidation",
      message: "1 draft record remains in 22CS52 End-Sem before full CSE consolidation can be published.",
      category: "marks",
      readBy: [],
      createdAt: ts(-4)
    }
  );
  db2.securityEvents.push(
    {
      id: "SEC-1",
      severity: "info",
      type: "result_published",
      message: "Semester 4 official results published and signed with Ed25519 key.",
      actorLabel: "COE-001 \xB7 Dr. Vikramaditya Rao",
      timestamp: ts(-100)
    },
    {
      id: "SEC-2",
      severity: "info",
      type: "integrity_check_passed",
      message: "Scheduled SHA-256 marks hash and audit-chain verification passed with zero anomalies.",
      actorLabel: "System Verification Job",
      timestamp: ts(-6)
    },
    {
      id: "SEC-3",
      severity: "warning",
      type: "failed_login",
      message: "Two unsuccessful login attempts observed for identifier FAC-119 (within rate limit).",
      actorLabel: "Auth Gateway",
      timestamp: ts(-2)
    }
  );
  return db2;
}
var cachedDb = null;
function loadDb() {
  if (cachedDb) return cachedDb;
  if (fs.existsSync(DATA_FILE)) {
    try {
      const raw = fs.readFileSync(DATA_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.marks)) {
        const signing = getPublicSigningInfo();
        parsed.signingKeyFingerprint = signing.publicKeyFingerprint;
        for (const pub of parsed.publications) {
          const payload = `${pub.publicationCode}|${pub.merkleLikeRootHash}|${pub.academicYear}|${pub.semester}`;
          pub.signatureBase64 = signPayloadEd25519(payload);
          pub.publicKeyFingerprint = signing.publicKeyFingerprint;
        }
        for (const ms of parsed.marksheets) {
          const pub = parsed.publications.find((p) => p.id === ms.publicationId);
          if (pub) {
            ms.signatureBase64 = pub.signatureBase64;
            ms.publicKeyFingerprint = signing.publicKeyFingerprint;
          }
        }
        cachedDb = parsed;
        return cachedDb;
      }
    } catch {
    }
  }
  cachedDb = buildSeedDatabase();
  saveDb(cachedDb);
  return cachedDb;
}
function saveDb(db2) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db2, null, 2), "utf8");
  fs.renameSync(tmpFile, DATA_FILE);
}

// server/mailer.ts
import nodemailer from "nodemailer";
function maskEmail(email) {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const visible = local.length <= 2 ? local[0] : `${local.slice(0, 2)}***`;
  return `${visible}@${domain}`;
}
function normalizeSmtpHost(rawHost) {
  const cleaned = (rawHost || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  if (!cleaned || cleaned === "gmail.com" || cleaned === "www.gmail.com" || cleaned === "mail.google.com") {
    return "smtp.gmail.com";
  }
  return cleaned;
}
function getSmtpStatus() {
  const host = normalizeSmtpHost(process.env.SMTP_HOST);
  const port = process.env.SMTP_PORT?.trim() || "465";
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS?.trim() || "";
  const fromName = process.env.SMTP_FROM_NAME?.trim() || "BMS Examination Cell";
  const configured = Boolean(user && pass);
  return {
    configured,
    host,
    port,
    fromName,
    maskedUser: configured ? maskEmail(user) : null
  };
}
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function createTransporter(status) {
  const port = Number(status.port) || 465;
  const user = process.env.SMTP_USER.trim();
  const pass = process.env.SMTP_PASS.trim();
  return {
    user,
    transporter: nodemailer.createTransport({
      host: status.host,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      auth: { user, pass }
    })
  };
}
async function sendSmtpTestEmail(options) {
  const status = getSmtpStatus();
  if (!status.configured) {
    return { delivered: false, error: "SMTP credentials are not configured." };
  }
  try {
    const { user, transporter } = createTransporter(status);
    const safeNameText = options.recipientName.replace(/[\r\n<>]/g, "");
    const safeNameHtml = escapeHtml(safeNameText);
    const safeFromName = status.fromName.replace(/["\r\n<>]/g, "");
    const safeFromNameHtml = escapeHtml(safeFromName);
    await transporter.sendMail({
      from: `"${safeFromName}" <${user}>`,
      to: options.to,
      subject: "SMTP Connection Verified \u2014 BMS Marks Management System",
      text: [
        `Hello ${safeNameText},`,
        "",
        "Your SMTP email provider is connected and working properly for BMS \u2013 Secure Student Marks Management System.",
        `Host: ${status.host}:${status.port}`,
        `Sender: ${safeFromName}`,
        "",
        "Password reset links will now be delivered through this mailbox."
      ].join("\n"),
      html: `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; color: #0B1F3A; max-width: 560px; margin: 0 auto; border: 1px solid #DDE3EC; border-radius: 8px; padding: 28px;">
          <h2 style="margin: 0 0 8px; font-size: 20px; color: #0B1F3A;">SMTP Connection Verified</h2>
          <p style="margin: 0 0 16px; color: #55657A; font-size: 14px;">Hello ${safeNameHtml},</p>
          <p style="margin: 0 0 18px; font-size: 14px; line-height: 1.6;">
            Your email provider (<strong>${escapeHtml(status.host)}:${escapeHtml(status.port)}</strong>) is properly configured and ready to deliver password reset emails.
          </p>
          <p style="margin: 24px 0 0; font-size: 12px; color: #55657A;">
            Sent by ${safeFromNameHtml}
          </p>
        </div>
      `
    });
    return { delivered: true };
  } catch (err) {
    return {
      delivered: false,
      error: err instanceof Error ? err.message : "SMTP delivery failed"
    };
  }
}
async function sendOtpEmail(options) {
  const status = getSmtpStatus();
  if (!status.configured) {
    return { delivered: false, via: "preview" };
  }
  try {
    const { user, transporter } = createTransporter(status);
    const safeNameText = options.recipientName.replace(/[\r\n<>]/g, "");
    const safeNameHtml = escapeHtml(safeNameText);
    const safeFromName = status.fromName.replace(/["\r\n<>]/g, "");
    const safeFromNameHtml = escapeHtml(safeFromName);
    const safeOtp = escapeHtml(options.otpCode);
    const safeRole = escapeHtml(options.roleLabel || "Portal");
    const isLogin = options.purpose === "login";
    const subject = isLogin ? `${options.otpCode} is your ${safeRole} Login OTP \u2014 BMS` : `${options.otpCode} is your Password Reset OTP \u2014 BMS`;
    const heading = isLogin ? `${safeRole} Sign-In Verification` : "Password Reset Verification";
    const lead = isLogin ? `Use the 6-digit one-time password below to complete your sign-in to the <strong>${safeRole}</strong> portal.` : "Use the 6-digit one-time password below to reset your password.";
    await transporter.sendMail({
      from: `"${safeFromName}" <${user}>`,
      to: options.to,
      subject,
      text: [
        `Hello ${safeNameText},`,
        "",
        isLogin ? `Your 6-digit OTP to sign in to the ${options.roleLabel || "BMS"} portal is: ${options.otpCode}` : `Your 6-digit OTP to reset your BMS password is: ${options.otpCode}`,
        `This code expires in ${options.expiresMinutes} minutes and can only be used once.`,
        "",
        "If you did not request this code, please ignore this email and secure your account."
      ].join("\n"),
      html: `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; color: #0F2140; max-width: 560px; margin: 0 auto; border: 1px solid #E5DCCB; border-top: 4px solid #B8923A; border-radius: 4px; padding: 28px; background: #FFFFFF;">
          <h2 style="margin: 0 0 8px; font-size: 20px; color: #0F2140; font-family: Georgia, serif;">${heading}</h2>
          <p style="margin: 0 0 16px; color: #5A6475; font-size: 14px;">Hello ${safeNameHtml},</p>
          <p style="margin: 0 0 22px; font-size: 14px; line-height: 1.6; color: #334155;">
            ${lead} This OTP expires in <strong>${options.expiresMinutes} minutes</strong> and can only be used once.
          </p>
          <div style="text-align: center; background: #FAF7F2; border: 1px solid #E5DCCB; border-radius: 4px; padding: 18px; margin-bottom: 22px;">
            <span style="font-family: 'Courier New', monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #0F2140;">${safeOtp}</span>
          </div>
          <p style="margin: 0; font-size: 12px; color: #5A6475; line-height: 1.5;">
            Sent by ${safeFromNameHtml} \xB7 Do not share this OTP with anyone. If you did not request this, you can safely ignore this email.
          </p>
        </div>
      `
    });
    return { delivered: true, via: "smtp" };
  } catch (err) {
    return {
      delivered: false,
      via: "preview",
      error: err instanceof Error ? err.message : "SMTP delivery failed"
    };
  }
}

// server/captcha.ts
import crypto3 from "node:crypto";
var CAPTCHA_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
var captchaStore = /* @__PURE__ */ new Map();
function pruneCaptchas() {
  const now = Date.now();
  for (const [id, entry] of captchaStore.entries()) {
    if (entry.expiresAt < now) captchaStore.delete(id);
  }
}
function randomInt(min, max) {
  return crypto3.randomInt(min, max + 1);
}
function createImageCaptcha() {
  pruneCaptchas();
  let code = "";
  for (let i = 0; i < 5; i += 1) {
    code += CAPTCHA_CHARS[crypto3.randomInt(0, CAPTCHA_CHARS.length)];
  }
  const captchaId = crypto3.randomBytes(12).toString("hex");
  captchaStore.set(captchaId, {
    answer: code.toLowerCase(),
    expiresAt: Date.now() + 5 * 60 * 1e3
  });
  const width = 156;
  const height = 46;
  const lines = [];
  for (let i = 0; i < 6; i += 1) {
    const x1 = randomInt(2, 30);
    const y1 = randomInt(4, height - 4);
    const x2 = randomInt(width - 30, width - 2);
    const y2 = randomInt(4, height - 4);
    const stroke = i % 2 === 0 ? "#94A3B8" : "#64748B";
    const opacity = (randomInt(35, 65) / 100).toFixed(2);
    lines.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1" opacity="${opacity}" />`
    );
  }
  const dots = [];
  for (let i = 0; i < 28; i += 1) {
    const cx = randomInt(4, width - 4);
    const cy = randomInt(4, height - 4);
    const r = (randomInt(7, 14) / 10).toFixed(1);
    dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#64748B" opacity="0.45" />`);
  }
  const chars = code.split("").map((ch, idx) => {
    const x = 18 + idx * 27 + randomInt(-2, 2);
    const y = 31 + randomInt(-3, 3);
    const rot = randomInt(-14, 14);
    const fontSize = randomInt(22, 26);
    const color = idx % 2 === 0 ? "#1E293B" : "#334155";
    return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" font-family="Georgia, 'Times New Roman', serif" font-size="${fontSize}" font-weight="600" fill="${color}" letter-spacing="1">${ch}</text>`;
  });
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#FAF8F5" rx="3" />`,
    ...dots,
    ...lines,
    ...chars,
    `</svg>`
  ].join("");
  const imageDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
  return { captchaId, imageDataUrl, length: 5 };
}
function verifyImageCaptcha(captchaId, captchaAnswer) {
  pruneCaptchas();
  if (!captchaId || !captchaAnswer) return false;
  const entry = captchaStore.get(captchaId);
  if (!entry) return false;
  captchaStore.delete(captchaId);
  return entry.answer === captchaAnswer.trim().toLowerCase() && entry.expiresAt >= Date.now();
}

// server/otp.ts
import crypto4 from "node:crypto";
var OTP_TTL_MS = 10 * 60 * 1e3;
var MAX_OTP_ATTEMPTS = 5;
var otpStore = /* @__PURE__ */ new Map();
function pruneExpired() {
  const now = Date.now();
  for (const [id, entry] of otpStore.entries()) {
    if (entry.expiresAt < now) {
      otpStore.delete(id);
    }
  }
}
function generateOtpCode() {
  return String(crypto4.randomInt(1e5, 1e6));
}
function hashOtp(code) {
  return crypto4.createHash("sha256").update(code.trim(), "utf8").digest("hex");
}
function timingSafeHexEqual(a, b) {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto4.timingSafeEqual(bufA, bufB);
}
function createOtpChallenge(params) {
  pruneExpired();
  const code = generateOtpCode();
  const challengeId = crypto4.randomBytes(16).toString("hex");
  otpStore.set(challengeId, {
    challengeId,
    purpose: params.purpose,
    userId: params.userId,
    role: params.role,
    email: params.email,
    otpHash: hashOtp(code),
    expiresAt: Date.now() + OTP_TTL_MS,
    attempts: 0,
    maxAttempts: MAX_OTP_ATTEMPTS
  });
  return { challengeId, code, expiresMinutes: 10 };
}
function verifyOtpChallenge(params) {
  pruneExpired();
  const entry = otpStore.get(params.challengeId);
  if (!entry || entry.purpose !== params.purpose) {
    return { ok: false, error: "Verification code expired or invalid. Please request a new OTP." };
  }
  if (entry.expiresAt < Date.now()) {
    otpStore.delete(params.challengeId);
    return { ok: false, error: "Verification code has expired. Please request a new OTP." };
  }
  const candidate = params.code.trim();
  if (!/^\d{6}$/.test(candidate)) {
    return { ok: false, error: "Please enter the 6-digit numeric OTP." };
  }
  entry.attempts += 1;
  const candidateHash = hashOtp(candidate);
  if (!timingSafeHexEqual(entry.otpHash, candidateHash)) {
    if (entry.attempts >= entry.maxAttempts) {
      otpStore.delete(params.challengeId);
      return { ok: false, error: "Too many incorrect attempts. Please request a new OTP." };
    }
    const remaining = entry.maxAttempts - entry.attempts;
    return { ok: false, error: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.` };
  }
  otpStore.delete(params.challengeId);
  return { ok: true, userId: entry.userId, role: entry.role, email: entry.email };
}
function refreshOtpChallenge(params) {
  pruneExpired();
  const entry = otpStore.get(params.challengeId);
  if (!entry || entry.purpose !== params.purpose) {
    return { ok: false, error: "Session expired. Please start again to receive a new OTP." };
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
    expiresMinutes: 10
  };
}

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
var app = express();
app.use(express.json({ limit: "2mb" }));
var db = loadDb();
var revokedTokens = /* @__PURE__ */ new Set();
var rateBuckets = /* @__PURE__ */ new Map();
function createRateLimiter(bucketPrefix, maxRequests, windowMs) {
  return (req, res, next) => {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.ip || "local";
    const key = `${bucketPrefix}:${ip}`;
    const now = Date.now();
    const current = rateBuckets.get(key);
    if (!current || current.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (current.count >= maxRequests) {
      db.securityEvents.unshift({
        id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
        severity: "warning",
        type: "rate_limit_hit",
        message: `Rate limit triggered on ${bucketPrefix} endpoint.`,
        actorLabel: ip,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      return res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
    }
    current.count += 1;
    return next();
  };
}
function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Authentication required." });
  }
  const token = header.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload || revokedTokens.has(payload.jti)) {
    return res.status(401).json({ error: "Invalid or expired session." });
  }
  const user = db.users.find((u) => u.id === payload.userId);
  if (!user || !user.active) {
    return res.status(403).json({ error: "Account is inactive or no longer exists." });
  }
  req.authUser = user;
  req.authTokenJti = payload.jti;
  return next();
}
function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.authUser) {
      return res.status(401).json({ error: "Authentication required." });
    }
    if (!roles.includes(req.authUser.role)) {
      db.securityEvents.unshift({
        id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
        severity: "warning",
        type: "unauthorized_access",
        message: `Blocked ${req.authUser.role} (${req.authUser.identifier}) from accessing ${req.method} ${req.path}.`,
        actorLabel: `${req.authUser.identifier} \xB7 ${req.authUser.name}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      saveDb(db);
      return res.status(403).json({ error: "You do not have permission for this action." });
    }
    return next();
  };
}
function pushNotification(params) {
  db.notifications.unshift({
    id: `NTF-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
    userId: params.userId,
    roleTarget: params.roleTarget,
    title: params.title,
    message: params.message,
    category: params.category,
    readBy: [],
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  });
}
function buildIntegrityReport() {
  const marksHashMismatches = [];
  for (const m of db.marks) {
    const recomputed = computeMarksHash(m);
    if (recomputed !== m.currentHash) {
      marksHashMismatches.push({
        recordId: m.id,
        subjectCode: m.subjectCode,
        expected: recomputed,
        actual: m.currentHash
      });
    }
  }
  const auditCheck = verifyAuditChain(db.auditLogs);
  const invalidSignatures = [];
  for (const pub of db.publications) {
    const payload = `${pub.publicationCode}|${pub.merkleLikeRootHash}|${pub.academicYear}|${pub.semester}`;
    if (!verifySignatureEd25519(payload, pub.signatureBase64)) {
      invalidSignatures.push(pub.publicationCode);
    }
  }
  const overallValid = marksHashMismatches.length === 0 && auditCheck.intact && invalidSignatures.length === 0;
  return {
    overallValid,
    checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
    marksRecordsChecked: db.marks.length,
    marksHashMismatches,
    auditEntriesChecked: db.auditLogs.length,
    auditChainIntact: auditCheck.intact,
    brokenAuditIndex: auditCheck.brokenIndex,
    publicationsChecked: db.publications.length,
    invalidSignatures,
    publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
    tamperEvidenceNote: "BMS provides tamper-evident cryptographic verification combining SHA-256 record hashes, a hash-chained append-only audit log, and Ed25519 digital signatures. It detects unauthorized modification or deletion; it does not claim blockchain decentralization or absolute physical immutability."
  };
}
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", time: (/* @__PURE__ */ new Date()).toISOString() });
});
app.get("/api/public/institution", (_req, res) => {
  const signing = getPublicSigningInfo();
  res.json({
    institution: db.institution,
    smtp: getSmtpStatus(),
    signing: {
      algorithm: signing.algorithm,
      publicKeyFingerprint: signing.publicKeyFingerprint
    }
  });
});
app.get("/api/auth/captcha", (_req, res) => {
  res.json(createImageCaptcha());
});
app.get("/api/verify/:marksheetId", (req, res) => {
  const rawId = String(req.params.marksheetId || "").trim().toUpperCase();
  const ms = db.marksheets.find((m) => m.marksheetId.toUpperCase() === rawId);
  if (!ms) {
    const result2 = {
      valid: false,
      marksheetId: rawId,
      signatureValid: false,
      hashMatchesRecord: false,
      publicationStatus: "not_found",
      message: "No official marksheet matching this identifier was found in the examination registry."
    };
    return res.status(404).json(result2);
  }
  const pub = db.publications.find((p) => p.id === ms.publicationId);
  if (!pub) {
    return res.status(404).json({
      valid: false,
      marksheetId: ms.marksheetId,
      signatureValid: false,
      hashMatchesRecord: false,
      publicationStatus: "not_found",
      message: "Linked result publication record could not be located."
    });
  }
  const pubPayload = `${pub.publicationCode}|${pub.merkleLikeRootHash}|${pub.academicYear}|${pub.semester}`;
  const sigValid = verifySignatureEd25519(pubPayload, ms.signatureBase64);
  const hashMatches = pub.merkleLikeRootHash === ms.recordRootHash;
  const result = {
    valid: sigValid && hashMatches && ms.status === "official",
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
    message: ms.status === "superseded" ? `This marksheet has been superseded by an authorized post-publication revision (${ms.supersededBy || "newer version"}).` : sigValid && hashMatches ? "Authentic official marksheet. The Ed25519 signature and SHA-256 root hash match the signed publication record." : "Integrity mismatch detected. Do not accept this copy without contacting the Office of the Controller of Examinations."
  };
  return res.json(result);
});
var loginSchema = z.object({
  role: z.enum(["student", "teacher", "admin", "coe"]).optional(),
  username: z.string().trim().min(2).max(200),
  password: z.string().min(4).max(128),
  captchaId: z.string().min(1),
  captchaAnswer: z.string().trim().min(4).max(10)
});
app.post("/api/auth/login", createRateLimiter("login", 25, 15 * 60 * 1e3), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Please complete your email/username, password, and security code." });
  }
  const { role, username, password, captchaId, captchaAnswer } = parsed.data;
  if (!verifyImageCaptcha(captchaId, captchaAnswer)) {
    return res.status(400).json({ error: "Security code is incorrect or expired. Please try again." });
  }
  const lookup = username.toLowerCase();
  const user = db.users.find(
    (u) => (!role || u.role === role) && (u.email.toLowerCase() === lookup || u.identifier.toLowerCase() === lookup)
  );
  if (!user || !user.active || !verifyPasswordScrypt(password, user.passwordHash)) {
    db.securityEvents.unshift({
      id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
      severity: "warning",
      type: "failed_login",
      message: `Failed ${role || "portal"} login attempt for ${username}.`,
      actorLabel: username,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    saveDb(db);
    return res.status(401).json({ error: "Invalid email/username or password." });
  }
  if (user.role === "admin" || user.role === "coe") {
    const challenge = createOtpChallenge({
      purpose: "login",
      userId: user.id,
      role: user.role,
      email: user.email
    });
    const smtp = getSmtpStatus();
    const roleLabel = user.role === "coe" ? "Controller of Examinations" : "Administrator";
    const delivery = await sendOtpEmail({
      to: user.email,
      recipientName: user.name,
      otpCode: challenge.code,
      purpose: "login",
      expiresMinutes: challenge.expiresMinutes,
      roleLabel
    });
    if (smtp.configured && !delivery.delivered) {
      return res.status(502).json({
        error: `Unable to send login OTP email: ${delivery.error || "SMTP delivery failed."}`
      });
    }
    const masked = maskEmail(user.email);
    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action: "LOGIN_OTP_SENT",
      reason: `6-digit sign-in OTP issued for ${user.role} (${masked}).`
    });
    saveDb(db);
    return res.json({
      otpRequired: true,
      challengeId: challenge.challengeId,
      maskedEmail: masked,
      role: user.role,
      smtpConfigured: smtp.configured,
      delivered: delivery.delivered,
      message: delivery.delivered ? `A 6-digit verification OTP has been sent to ${masked}.` : `SMTP is not configured yet in Settings > Secrets. Use the preview OTP below to finish testing ${roleLabel} login.`,
      previewOtp: !smtp.configured ? challenge.code : void 0
    });
  }
  const token = issueSessionToken(user.id, user.role);
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: "USER_LOGIN",
    reason: `Authenticated via ${user.role} portal.`
  });
  saveDb(db);
  res.json({ token, user: sanitizeUser(user) });
});
var verifyOtpSchema = z.object({
  challengeId: z.string().min(10).max(128),
  otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit numeric OTP.")
});
app.post("/api/auth/login/verify-otp", createRateLimiter("login-otp", 20, 15 * 60 * 1e3), (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Please enter a valid 6-digit OTP." });
  }
  const result = verifyOtpChallenge({
    challengeId: parsed.data.challengeId,
    purpose: "login",
    code: parsed.data.otp
  });
  if (!result.ok) {
    return res.status(401).json({ error: result.error });
  }
  const user = db.users.find((u) => u.id === result.userId && u.active);
  if (!user) {
    return res.status(403).json({ error: "Account is inactive or no longer exists." });
  }
  const token = issueSessionToken(user.id, user.role);
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: "USER_LOGIN",
    reason: `Authenticated via ${user.role} portal with email OTP verification.`
  });
  saveDb(db);
  res.json({ token, user: sanitizeUser(user) });
});
var resendOtpSchema = z.object({
  challengeId: z.string().min(10).max(128)
});
app.post("/api/auth/login/resend-otp", createRateLimiter("login-resend", 10, 15 * 60 * 1e3), async (req, res) => {
  const parsed = resendOtpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid OTP session." });
  const refreshed = refreshOtpChallenge({ challengeId: parsed.data.challengeId, purpose: "login" });
  if (!refreshed.ok) return res.status(400).json({ error: refreshed.error });
  const user = db.users.find((u) => u.id === refreshed.userId);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const smtp = getSmtpStatus();
  const roleLabel = user.role === "coe" ? "Controller of Examinations" : "Administrator";
  const delivery = await sendOtpEmail({
    to: user.email,
    recipientName: user.name,
    otpCode: refreshed.code,
    purpose: "login",
    expiresMinutes: refreshed.expiresMinutes,
    roleLabel
  });
  if (smtp.configured && !delivery.delivered) {
    return res.status(502).json({ error: `Unable to resend OTP: ${delivery.error || "SMTP error."}` });
  }
  const masked = maskEmail(user.email);
  return res.json({
    ok: true,
    maskedEmail: masked,
    delivered: delivery.delivered,
    smtpConfigured: smtp.configured,
    message: delivery.delivered ? `A new 6-digit OTP has been sent to ${masked}.` : "SMTP is not configured yet. Use the new preview OTP below.",
    previewOtp: !smtp.configured ? refreshed.code : void 0
  });
});
var googleBridgeSchema = z.object({
  email: z.string().trim().email().max(200),
  displayName: z.string().trim().min(1).max(120),
  uid: z.string().trim().min(1).max(128),
  emailVerified: z.boolean()
});
app.post("/api/auth/firebase-link", createRateLimiter("firebase-link", 30, 15 * 60 * 1e3), (req, res) => {
  const parsed = googleBridgeSchema.safeParse(req.body);
  if (!parsed.success || !parsed.data.emailVerified) {
    return res.status(400).json({ error: "Verified Google account required." });
  }
  const { email, displayName } = parsed.data;
  let user = db.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user) {
    const newId = `usr-g-${crypto5.randomBytes(4).toString("hex")}`;
    const usn = `1BM26G${String(Math.floor(100 + Math.random() * 899))}`;
    user = {
      id: newId,
      role: "student",
      name: displayName,
      email,
      identifier: usn,
      departmentId: "dept-cse",
      departmentName: "Computer Science & Engineering",
      course: "B.E. CSE",
      academicYear: "2026-27",
      semester: 5,
      section: "A",
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: hashPasswordScrypt(crypto5.randomBytes(24).toString("hex"))
    };
    db.users.push(user);
    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action: "GOOGLE_SIGNIN_LINKED",
      reason: `Provisioned student workspace via Google Sign-In (${email}).`
    });
    saveDb(db);
  }
  const token = issueSessionToken(user.id, user.role);
  res.json({ token, user: sanitizeUser(user) });
});
app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: sanitizeUser(req.authUser) });
});
app.post("/api/auth/logout", requireAuth, (req, res) => {
  if (req.authTokenJti) revokedTokens.add(req.authTokenJti);
  appendAuditLog(db, {
    userId: req.authUser.id,
    userName: req.authUser.name,
    userRole: req.authUser.role,
    action: "USER_LOGOUT",
    reason: "Session ended securely by user."
  });
  saveDb(db);
  res.json({ ok: true });
});
var forgotSchema = z.object({
  role: z.enum(["student", "teacher", "admin", "coe"]).optional(),
  email: z.string().trim().email().max(200),
  captchaId: z.string().min(1),
  captchaAnswer: z.string().trim().min(4).max(10)
});
app.post("/api/auth/forgot-password", createRateLimiter("forgot-pw", 10, 15 * 60 * 1e3), async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Enter a valid registered email address and security code." });
  }
  if (!verifyImageCaptcha(parsed.data.captchaId, parsed.data.captchaAnswer)) {
    return res.status(400).json({ error: "Security code is incorrect or expired. Please try again." });
  }
  const lookupEmail = parsed.data.email.toLowerCase();
  const user = (parsed.data.role ? db.users.find((u) => u.role === parsed.data.role && u.email.toLowerCase() === lookupEmail) : void 0) || db.users.find((u) => u.email.toLowerCase() === lookupEmail);
  const smtp = getSmtpStatus();
  db.securityEvents.unshift({
    id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
    severity: "info",
    type: "password_reset_requested",
    message: `Password reset OTP requested for ${parsed.data.email}${parsed.data.role ? ` (${parsed.data.role})` : ""}.`,
    actorLabel: parsed.data.email,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
  if (!user) {
    saveDb(db);
    return res.status(404).json({
      error: parsed.data.role ? `No ${parsed.data.role} account is registered with that email address.` : "No account is registered with that email address."
    });
  }
  const challenge = createOtpChallenge({
    purpose: "reset",
    userId: user.id,
    role: user.role,
    email: user.email
  });
  const delivery = await sendOtpEmail({
    to: user.email,
    recipientName: user.name,
    otpCode: challenge.code,
    purpose: "reset",
    expiresMinutes: challenge.expiresMinutes,
    roleLabel: user.role === "coe" ? "Controller of Examinations" : user.role === "admin" ? "Administrator" : user.role === "teacher" ? "Faculty" : "Student"
  });
  if (smtp.configured && !delivery.delivered) {
    saveDb(db);
    return res.status(502).json({
      error: `Unable to send password reset OTP email: ${delivery.error || "SMTP delivery failed."}`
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
    message: delivery.delivered ? `A 6-digit password reset OTP has been sent to ${masked}.` : "SMTP is not configured yet in Settings > Secrets. Use the preview OTP below to test password reset.",
    previewOtp: !smtp.configured ? challenge.code : void 0
  });
});
var resetOtpSchema = z.object({
  challengeId: z.string().min(10).max(128),
  otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit numeric OTP."),
  newPassword: z.string().min(8).max(128)
});
app.post("/api/auth/reset-password/verify-otp", createRateLimiter("reset-pw", 15, 15 * 60 * 1e3), (req, res) => {
  const parsed = resetOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Enter the 6-digit OTP and a password of at least 8 characters." });
  }
  const result = verifyOtpChallenge({
    challengeId: parsed.data.challengeId,
    purpose: "reset",
    code: parsed.data.otp
  });
  if (!result.ok) {
    return res.status(401).json({ error: result.error });
  }
  const user = db.users.find((u) => u.id === result.userId);
  if (!user) return res.status(404).json({ error: "User not found." });
  user.passwordHash = hashPasswordScrypt(parsed.data.newPassword);
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: "PASSWORD_RESET_COMPLETED",
    reason: "Password updated after 6-digit email OTP verification."
  });
  db.securityEvents.unshift({
    id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
    severity: "info",
    type: "password_reset_completed",
    message: `Password updated via email OTP for ${user.identifier}.`,
    actorLabel: `${user.identifier} \xB7 ${user.name}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
  saveDb(db);
  res.json({ ok: true, message: "Password updated successfully. You may now sign in with your new password." });
});
app.post("/api/auth/reset-password/resend-otp", createRateLimiter("reset-resend", 10, 15 * 60 * 1e3), async (req, res) => {
  const parsed = resendOtpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid OTP session." });
  const refreshed = refreshOtpChallenge({ challengeId: parsed.data.challengeId, purpose: "reset" });
  if (!refreshed.ok) return res.status(400).json({ error: refreshed.error });
  const user = db.users.find((u) => u.id === refreshed.userId);
  if (!user) return res.status(404).json({ error: "Account not found." });
  const smtp = getSmtpStatus();
  const delivery = await sendOtpEmail({
    to: user.email,
    recipientName: user.name,
    otpCode: refreshed.code,
    purpose: "reset",
    expiresMinutes: refreshed.expiresMinutes
  });
  if (smtp.configured && !delivery.delivered) {
    return res.status(502).json({ error: `Unable to resend OTP: ${delivery.error || "SMTP error."}` });
  }
  const masked = maskEmail(user.email);
  return res.json({
    ok: true,
    maskedEmail: masked,
    delivered: delivery.delivered,
    smtpConfigured: smtp.configured,
    message: delivery.delivered ? `A new 6-digit password reset OTP has been sent to ${masked}.` : "SMTP is not configured yet. Use the new preview OTP below.",
    previewOtp: !smtp.configured ? refreshed.code : void 0
  });
});
var resetSchema = z.object({
  token: z.string().trim().min(10).max(128),
  newPassword: z.string().min(8).max(128)
});
app.post("/api/auth/reset-password", createRateLimiter("reset-pw", 10, 15 * 60 * 1e3), (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Password must be at least 8 characters long." });
  }
  const tokenHash = sha256Hex(parsed.data.token);
  const record = db.passwordResets.find((r) => r.tokenHash === tokenHash && !r.used);
  if (!record || new Date(record.expiresAt).getTime() < Date.now()) {
    return res.status(400).json({ error: "Reset token is invalid, expired, or already used." });
  }
  const user = db.users.find((u) => u.id === record.userId);
  if (!user) return res.status(404).json({ error: "User not found." });
  user.passwordHash = hashPasswordScrypt(parsed.data.newPassword);
  record.used = true;
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: "PASSWORD_RESET_COMPLETED",
    reason: "Single-use password reset token redeemed successfully."
  });
  db.securityEvents.unshift({
    id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
    severity: "info",
    type: "password_reset_completed",
    message: `Password updated via reset link for ${user.identifier}.`,
    actorLabel: `${user.identifier} \xB7 ${user.name}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
  saveDb(db);
  res.json({ ok: true, message: "Password updated successfully. You may now sign in." });
});
app.get("/api/bootstrap", requireAuth, (req, res) => {
  const user = req.authUser;
  const notifications = db.notifications.filter((n) => !n.userId && !n.roleTarget ? true : n.userId === user.id || n.roleTarget === user.role).slice(0, 40).map((n) => ({
    ...n,
    read: n.readBy.includes(user.id)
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
      publicKeyPem: signing.publicKeyPem
    }
  });
});
app.post("/api/notifications/:id/read", requireAuth, (req, res) => {
  const n = db.notifications.find((item) => item.id === req.params.id);
  if (n && !n.readBy.includes(req.authUser.id)) {
    n.readBy.push(req.authUser.id);
    saveDb(db);
  }
  res.json({ ok: true });
});
app.get("/api/student/records", requireAuth, requireRoles("student"), (req, res) => {
  const user = req.authUser;
  const myMarks = db.marks.filter((m) => m.studentId === user.id && m.status !== "draft");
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
    marksheets: myMarksheets
  });
});
var studentReqSchema = z.object({
  marksRecordId: z.string().min(1),
  claimedMarks: z.number().min(0).max(100),
  reason: z.enum(PREDEFINED_CORRECTION_REASONS),
  explanation: z.string().trim().min(10).max(1e3),
  attachmentNote: z.string().trim().max(240).optional()
});
app.post(
  "/api/student/correction-requests",
  requireAuth,
  requireRoles("student"),
  createRateLimiter("student-corr", 20, 15 * 60 * 1e3),
  (req, res) => {
    const parsed = studentReqSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Provide a valid reason and at least 10 characters explaining your request." });
    }
    const user = req.authUser;
    if (!db.policy.revalWindowOpen) {
      return res.status(403).json({ error: "The student revaluation request window is currently closed." });
    }
    const record = db.marks.find((m) => m.id === parsed.data.marksRecordId);
    if (!record || record.studentId !== user.id) {
      return res.status(403).json({ error: "You may only submit requests for your own marks records." });
    }
    if (record.status === "draft") {
      return res.status(400).json({ error: "Unpublished draft marks cannot be disputed." });
    }
    if (parsed.data.claimedMarks > record.maxMarks) {
      return res.status(400).json({ error: `Claimed marks cannot exceed ${record.maxMarks}.` });
    }
    if (record.studentRevalRequestsUsed >= db.policy.maxStudentRevalRequestsPerComponent) {
      return res.status(409).json({
        error: `Student revaluation limit reached (${db.policy.maxStudentRevalRequestsPerComponent} per component per window).`
      });
    }
    const isPostPub = record.status === "published";
    const newReq = {
      id: `SREQ-${1e3 + db.studentRequests.length + 1}`,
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
      status: isPostPub ? "awaiting_post_publication_review" : "submitted",
      isPostPublication: isPostPub,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    record.studentRevalRequestsUsed += 1;
    db.studentRequests.unshift(newReq);
    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: "student",
      action: "STUDENT_REVAL_REQUESTED",
      studentId: user.id,
      subjectId: record.subjectId,
      marksRecordId: record.id,
      oldMarks: record.marksObtained,
      newMarks: parsed.data.claimedMarks,
      reason: `${parsed.data.reason}: ${parsed.data.explanation}`
    });
    pushNotification({
      roleTarget: "teacher",
      title: `Student Request ${newReq.id}`,
      message: `${user.name} (${user.identifier}) requested review for ${record.subjectCode} ${record.componentCode}.`,
      category: "correction"
    });
    saveDb(db);
    res.status(201).json({ request: newReq });
  }
);
app.get("/api/teacher/workspace", requireAuth, requireRoles("teacher"), (req, res) => {
  const user = req.authUser;
  const assignedSubIds = new Set(user.assignedSubjectIds || []);
  const assignedSections = new Set(user.assignedSections || []);
  const assignedSubjects = db.subjects.filter((s) => assignedSubIds.has(s.id));
  const assignedStudents = db.users.filter((u) => u.role === "student" && assignedSections.has(u.section || "") && u.departmentId === user.departmentId).map(sanitizeUser);
  const assignedMarks = db.marks.filter((m) => assignedSubIds.has(m.subjectId) && assignedSections.has(m.section));
  const studentRequests = db.studentRequests.filter((r) => assignedSubIds.has(r.subjectId));
  const recommendations = db.teacherRecommendations.filter((r) => r.teacherId === user.id);
  res.json({
    assignedSubjects,
    assignedStudents,
    marks: assignedMarks,
    studentRequests,
    recommendations,
    submissionHistory: assignedMarks.filter((m) => m.finalizedAt).sort((a, b) => (b.finalizedAt || "").localeCompare(a.finalizedAt || "")).slice(0, 25)
  });
});
var markSaveSchema = z.object({
  subjectId: z.string().min(1),
  componentId: z.string().min(1),
  section: z.string().min(1).max(8),
  entries: z.array(
    z.object({
      studentId: z.string().min(1),
      marksObtained: z.number(),
      attendanceStatus: z.enum(["present", "absent"]),
      remarks: z.string().max(240).optional()
    })
  ).min(1).max(100),
  finalize: z.boolean()
});
app.post("/api/teacher/marks", requireAuth, requireRoles("teacher"), (req, res) => {
  const parsed = markSaveSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid marks submission payload." });
  }
  const user = req.authUser;
  const { subjectId, componentId, section, entries, finalize } = parsed.data;
  if (!(user.assignedSubjectIds || []).includes(subjectId) || !(user.assignedSections || []).includes(section)) {
    return res.status(403).json({ error: "You are not assigned to this subject or section." });
  }
  const subject = db.subjects.find((s) => s.id === subjectId);
  const component = db.components.find((c) => c.id === componentId);
  if (!subject || !component) {
    return res.status(404).json({ error: "Subject or examination component not found." });
  }
  const updated = [];
  const errors = [];
  for (const item of entries) {
    const student = db.users.find((u) => u.id === item.studentId && u.role === "student" && u.section === section);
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
    if (existing && (existing.locked || existing.status === "published" || existing.status === "finalized")) {
      errors.push(`${student.identifier}: Record is locked/finalized. Use the Correction Recommendation workflow.`);
      continue;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (existing) {
      existing.marksObtained = item.marksObtained;
      existing.attendanceStatus = item.attendanceStatus;
      existing.remarks = item.remarks;
      existing.status = finalize ? item.attendanceStatus === "absent" ? "absent" : "finalized" : "draft";
      existing.approvalState = finalize ? "finalized" : "draft";
      existing.finalizedAt = finalize ? nowIso : null;
      existing.updatedAt = nowIso;
      existing.locked = finalize;
      existing.currentHash = computeMarksHash(existing);
      updated.push(existing);
    } else {
      const created = {
        id: `MRK-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
        studentId: student.id,
        studentUsn: student.identifier,
        studentName: student.name,
        subjectId: subject.id,
        subjectCode: subject.code,
        subjectName: subject.name,
        componentId: component.id,
        componentCode: component.code,
        componentName: component.name,
        academicYear: student.academicYear || "2026-27",
        semester: subject.semester,
        section,
        marksObtained: item.marksObtained,
        maxMarks: component.maxMarks,
        attendanceStatus: item.attendanceStatus,
        status: finalize ? item.attendanceStatus === "absent" ? "absent" : "finalized" : "draft",
        version: 1,
        remarks: item.remarks,
        enteredByUserId: user.id,
        enteredByName: user.name,
        approvalState: finalize ? "finalized" : "draft",
        finalizedAt: finalize ? nowIso : null,
        updatedAt: nowIso,
        currentHash: "",
        previousHash: null,
        teacherCorrectionAttemptsUsed: 0,
        studentRevalRequestsUsed: 0,
        locked: finalize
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
        changedByRole: "teacher",
        approvedByUserId: null,
        approvedByName: null,
        reason: finalize ? "Initial entry finalized by faculty" : "Initial draft saved",
        timestamp: nowIso,
        stage: "initial"
      });
      updated.push(created);
    }
  }
  if (updated.length === 0 && errors.length > 0) {
    return res.status(409).json({ error: errors.join(" | ") });
  }
  appendAuditLog(db, {
    userId: user.id,
    userName: user.name,
    userRole: "teacher",
    action: finalize ? "MARKS_BATCH_FINALIZED" : "MARKS_BATCH_DRAFT_SAVED",
    subjectId: subject.id,
    reason: `${finalize ? "Finalized and locked" : "Saved draft"} ${updated.length} records for ${subject.code} ${component.code} (Sec ${section}).`
  });
  if (finalize) {
    pushNotification({
      roleTarget: "coe",
      title: `Marks Finalized: ${subject.code} ${component.code}`,
      message: `${user.name} finalized ${updated.length} marks entries for Section ${section}.`,
      category: "marks"
    });
  }
  saveDb(db);
  res.json({ updatedCount: updated.length, warnings: errors, records: updated });
});
var teacherRecSchema = z.object({
  marksRecordId: z.string().min(1),
  linkedStudentRequestId: z.string().optional(),
  proposedMarks: z.number().min(0).max(100),
  reason: z.enum(PREDEFINED_CORRECTION_REASONS),
  explanation: z.string().trim().min(10).max(1e3),
  attachmentNote: z.string().trim().max(240).optional()
});
app.post(
  "/api/teacher/correction-recommendations",
  requireAuth,
  requireRoles("teacher"),
  createRateLimiter("teacher-corr", 25, 15 * 60 * 1e3),
  (req, res) => {
    const parsed = teacherRecSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Complete all fields with at least 10 characters of explanation." });
    }
    const user = req.authUser;
    const record = db.marks.find((m) => m.id === parsed.data.marksRecordId);
    if (!record) return res.status(404).json({ error: "Marks record not found." });
    if (!(user.assignedSubjectIds || []).includes(record.subjectId) || !(user.assignedSections || []).includes(record.section)) {
      return res.status(403).json({ error: "You cannot recommend corrections for unassigned records." });
    }
    if (record.status === "draft") {
      return res.status(400).json({ error: "Draft records can be edited directly before finalization." });
    }
    if (parsed.data.proposedMarks > record.maxMarks) {
      return res.status(400).json({ error: `Proposed marks cannot exceed ${record.maxMarks}.` });
    }
    const duplicate = db.teacherRecommendations.find(
      (r) => r.marksRecordId === record.id && (r.status === "pending_admin" || r.status === "escalated_to_coe")
    );
    if (duplicate) {
      return res.status(409).json({
        error: "An active correction recommendation already exists for this record. Duplicate blocked without consuming an attempt."
      });
    }
    const maxAttempts = db.policy.maxTeacherCorrectionAttempts;
    if (record.teacherCorrectionAttemptsUsed >= maxAttempts) {
      db.securityEvents.unshift({
        id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
        severity: "warning",
        type: "correction_limit_reached",
        message: `Teacher ${user.identifier} attempted to exceed correction limit (${maxAttempts}) on ${record.subjectCode} ${record.componentCode} for ${record.studentUsn}.`,
        actorLabel: `${user.identifier} \xB7 ${user.name}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      saveDb(db);
      return res.status(409).json({
        error: `Correction attempt limit reached (${record.teacherCorrectionAttemptsUsed}/${maxAttempts}). Escalate exceptional cases directly to the Controller of Examinations.`
      });
    }
    const isPostPub = record.status === "published";
    const attemptNumber = record.teacherCorrectionAttemptsUsed + 1;
    record.teacherCorrectionAttemptsUsed = attemptNumber;
    const newRec = {
      id: `TREC-${2e3 + db.teacherRecommendations.length + 1}`,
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
      flaggedForExtraReview: parsed.data.reason === "Other" || isPostPub,
      isPostPublication: isPostPub,
      attemptNumber,
      maxAttemptsAllowed: maxAttempts,
      status: isPostPub ? "escalated_to_coe" : "pending_admin",
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    db.teacherRecommendations.unshift(newRec);
    if (parsed.data.linkedStudentRequestId) {
      const sReq = db.studentRequests.find((s) => s.id === parsed.data.linkedStudentRequestId);
      if (sReq) {
        sReq.status = isPostPub ? "escalated_to_coe" : "forwarded_to_admin";
        sReq.teacherComments = parsed.data.explanation;
        sReq.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      }
    }
    appendAuditLog(db, {
      userId: user.id,
      userName: user.name,
      userRole: "teacher",
      action: "CORRECTION_RECOMMENDATION_SUBMITTED",
      studentId: record.studentId,
      subjectId: record.subjectId,
      marksRecordId: record.id,
      oldMarks: record.marksObtained,
      newMarks: parsed.data.proposedMarks,
      reason: `Attempt ${attemptNumber}/${maxAttempts} \u2014 ${parsed.data.reason}: ${parsed.data.explanation}`,
      previousRecordHash: record.currentHash
    });
    pushNotification({
      roleTarget: isPostPub ? "coe" : "admin",
      title: isPostPub ? `Post-Publication Escalation: ${newRec.id}` : `New Correction Recommendation: ${newRec.id}`,
      message: `${user.name} proposed ${record.marksObtained} \u2192 ${parsed.data.proposedMarks} for ${record.studentUsn} (${record.subjectCode} ${record.componentCode}).`,
      category: "correction"
    });
    saveDb(db);
    res.status(201).json({
      recommendation: newRec,
      attemptsUsed: attemptNumber,
      attemptsRemaining: Math.max(0, maxAttempts - attemptNumber)
    });
  }
);
app.post("/api/teacher/student-requests/:id/comment", requireAuth, requireRoles("teacher"), (req, res) => {
  const sReq = db.studentRequests.find((r) => r.id === req.params.id);
  if (!sReq) return res.status(404).json({ error: "Request not found." });
  if (!(req.authUser.assignedSubjectIds || []).includes(sReq.subjectId)) {
    return res.status(403).json({ error: "Not assigned to this subject." });
  }
  const comment = String(req.body?.comment || "").trim();
  const status = req.body?.status === "returned_for_info" ? "returned_for_info" : "under_teacher_review";
  sReq.teacherComments = comment;
  sReq.status = status;
  sReq.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  pushNotification({
    userId: sReq.studentId,
    title: `Update on Request ${sReq.id}`,
    message: `Faculty status changed to ${status === "returned_for_info" ? "Returned for More Information" : "Under Teacher Review"}.`,
    category: "correction"
  });
  saveDb(db);
  res.json({ request: sReq });
});
function getOverviewMetrics() {
  const students = db.users.filter((u) => u.role === "student").length;
  const teachers = db.users.filter((u) => u.role === "teacher").length;
  const admins = db.users.filter((u) => u.role === "admin").length;
  const pendingRecs = db.teacherRecommendations.filter((r) => r.status === "pending_admin" || r.status === "escalated_to_coe").length;
  const approvedRecs = db.teacherRecommendations.filter((r) => r.status === "approved" || r.status === "resolved").length;
  const rejectedRecs = db.teacherRecommendations.filter((r) => r.status === "rejected").length;
  const draftMarks = db.marks.filter((m) => m.status === "draft").length;
  const finalizedMarks = db.marks.filter((m) => m.status === "finalized").length;
  const publishedMarks = db.marks.filter((m) => m.status === "published").length;
  const postPubPending = db.teacherRecommendations.filter((r) => r.isPostPublication && r.status === "escalated_to_coe").length;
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
    publishedResults: db.publications.filter((p) => p.status === "published").length,
    publishedMarksRecords: publishedMarks,
    postPubPending,
    securityAlerts: db.securityEvents.filter((e) => e.severity !== "info").length
  };
}
function applyApprovedCorrection(recId, approver, remarks, stage) {
  const rec = db.teacherRecommendations.find((r) => r.id === recId);
  if (!rec) throw new Error("Recommendation not found.");
  const mark = db.marks.find((m) => m.id === rec.marksRecordId);
  if (!mark) throw new Error("Linked marks record not found.");
  const oldMarks = mark.marksObtained;
  const previousHash = mark.currentHash;
  const nextVersion = mark.version + 1;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  mark.marksObtained = rec.proposedMarks;
  mark.version = nextVersion;
  mark.previousHash = previousHash;
  mark.approvalState = stage === "post_publication_correction" ? "coe_revised" : "admin_approved";
  mark.finalizedAt = nowIso;
  mark.updatedAt = nowIso;
  mark.status = stage === "post_publication_correction" ? "published" : "finalized";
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
    changedByRole: "teacher",
    approvedByUserId: approver.id,
    approvedByName: approver.name,
    reason: `${rec.reason} \u2014 ${remarks || rec.explanation}`,
    timestamp: nowIso,
    stage
  });
  rec.status = stage === "post_publication_correction" ? "resolved" : "approved";
  rec.reviewedByName = approver.name;
  if (stage === "post_publication_correction") rec.coeRemarks = remarks;
  else rec.adminRemarks = remarks;
  rec.updatedAt = nowIso;
  if (rec.linkedStudentRequestId) {
    const sReq = db.studentRequests.find((s) => s.id === rec.linkedStudentRequestId);
    if (sReq) {
      sReq.status = stage === "post_publication_correction" ? "resolved" : "approved";
      if (stage === "post_publication_correction") sReq.coeRemarks = remarks;
      else sReq.adminRemarks = remarks;
      sReq.updatedAt = nowIso;
    }
  }
  if (stage === "post_publication_correction") {
    const oldMs = db.marksheets.find(
      (ms) => ms.studentId === mark.studentId && ms.semester === mark.semester && ms.status === "official"
    );
    const semSubjects = db.subjects.filter((s) => s.semester === mark.semester);
    const studentSemMarks = db.marks.filter((m) => m.studentId === mark.studentId && m.semester === mark.semester);
    const consolidated = consolidateStudentSubjects(studentSemMarks, semSubjects, db.gradingRules);
    const rootHash = sha256Hex(studentSemMarks.map((m) => m.currentHash).sort().join("|"));
    const pub = db.publications.find((p) => p.semester === mark.semester && p.status === "published");
    const newMsId = `MS-${(/* @__PURE__ */ new Date()).getFullYear()}-${mark.studentUsn}-S${mark.semester}-V${(oldMs?.version || 1) + 1}`;
    const sig = signPayloadEd25519(`${pub?.publicationCode || "REV"}|${rootHash}|${mark.academicYear}|${mark.semester}`);
    if (oldMs) {
      oldMs.status = "superseded";
      oldMs.supersededBy = newMsId;
    }
    if (pub) {
      pub.merkleLikeRootHash = rootHash;
      pub.signatureBase64 = sig;
      pub.marksheetIds[mark.studentId] = newMsId;
    }
    db.marksheets.unshift({
      marksheetId: newMsId,
      publicationId: pub?.id || `PUB-REV-${crypto5.randomBytes(2).toString("hex")}`,
      studentId: mark.studentId,
      studentUsn: mark.studentUsn,
      studentName: mark.studentName,
      departmentName: db.departments.find((d) => d.id === semSubjects[0]?.departmentId)?.name || "Engineering",
      courseName: "B.E. CSE",
      academicYear: mark.academicYear,
      semester: mark.semester,
      section: mark.section,
      issuedAt: nowIso,
      version: (oldMs?.version || 1) + 1,
      status: "official",
      sgpa: consolidated.sgpa,
      totalObtained: consolidated.totalObtained,
      totalMax: consolidated.totalMax,
      percentage: consolidated.percentage,
      overallStatus: consolidated.overallStatus,
      recordRootHash: rootHash,
      signatureBase64: sig,
      publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint
    });
  }
  appendAuditLog(db, {
    userId: approver.id,
    userName: approver.name,
    userRole: approver.role,
    action: stage === "post_publication_correction" ? "POST_PUB_CORRECTION_APPROVED" : "PRE_PUB_CORRECTION_APPROVED",
    studentId: mark.studentId,
    subjectId: mark.subjectId,
    marksRecordId: mark.id,
    oldMarks,
    newMarks: mark.marksObtained,
    reason: remarks || rec.explanation,
    approvalIdentity: `${approver.identifier} (${approver.name})`,
    previousRecordHash: previousHash,
    newRecordHash: mark.currentHash
  });
  pushNotification({
    userId: mark.studentId,
    title: `Marks Updated: ${mark.subjectCode} ${mark.componentCode}`,
    message: `Authorized ${stage === "post_publication_correction" ? "post-publication" : "pre-publication"} revision (${oldMarks} \u2192 ${mark.marksObtained}, Version ${nextVersion}). Previous record preserved.`,
    category: "correction"
  });
  pushNotification({
    userId: rec.teacherId,
    title: `Recommendation ${rec.id} Approved`,
    message: `${approver.name} approved your correction for ${mark.studentUsn} (${oldMarks} \u2192 ${mark.marksObtained}).`,
    category: "correction"
  });
  return { rec, mark };
}
app.get("/api/admin/overview", requireAuth, requireRoles("admin", "coe"), (_req, res) => {
  const deptStats = db.departments.map((d) => {
    const deptSubIds = new Set(db.subjects.filter((s) => s.departmentId === d.id).map((s) => s.id));
    const records = db.marks.filter((m) => deptSubIds.has(m.subjectId));
    const finalized = records.filter((m) => m.status !== "draft").length;
    return {
      department: d.code,
      name: d.name,
      total: records.length,
      finalized,
      draft: records.length - finalized
    };
  });
  res.json({
    metrics: getOverviewMetrics(),
    deptStats,
    users: db.users.map(sanitizeUser),
    departments: db.departments,
    courses: db.courses,
    subjects: db.subjects,
    components: db.components,
    teacherRecommendations: db.teacherRecommendations,
    studentRequests: db.studentRequests,
    marksVersions: db.marksVersions.slice(-40).reverse(),
    publications: db.publications,
    securityEvents: db.securityEvents.slice(0, 40)
  });
});
var createAccountSchema = z.object({
  role: z.enum(["student", "teacher", "admin"]),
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
  assignedSections: z.array(z.string()).optional()
});
app.post("/api/admin/users", requireAuth, requireRoles("admin", "coe"), (req, res) => {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Provide valid account fields and a password of at least 8 characters." });
  }
  const actor = req.authUser;
  if (parsed.data.role === "admin" && actor.role !== "coe") {
    return res.status(403).json({ error: "Only the Controller of Examinations can provision Administrator accounts." });
  }
  if (db.users.some((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase() || u.identifier.toLowerCase() === parsed.data.identifier.toLowerCase())) {
    return res.status(409).json({ error: "An account with this email or identifier already exists." });
  }
  const dept = db.departments.find((d) => d.id === parsed.data.departmentId);
  if (!dept) return res.status(404).json({ error: "Department not found." });
  const newUser = {
    id: `usr-${parsed.data.role}-${crypto5.randomBytes(3).toString("hex")}`,
    role: parsed.data.role,
    name: parsed.data.name,
    email: parsed.data.email,
    identifier: parsed.data.identifier.toUpperCase(),
    departmentId: dept.id,
    departmentName: dept.name,
    course: parsed.data.course,
    academicYear: "2026-27",
    semester: parsed.data.semester,
    section: parsed.data.section,
    phone: parsed.data.phone,
    active: true,
    isDemo: false,
    mfaEnabled: parsed.data.role === "admin",
    canPublishResults: false,
    assignedSubjectIds: parsed.data.assignedSubjectIds || [],
    assignedSections: parsed.data.assignedSections || [],
    passwordHash: hashPasswordScrypt(parsed.data.tempPassword)
  };
  db.users.push(newUser);
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: "ACCOUNT_CREATED",
    reason: `Provisioned ${newUser.role} account ${newUser.identifier} (${newUser.name}).`
  });
  saveDb(db);
  res.status(201).json({ user: sanitizeUser(newUser) });
});
app.patch("/api/admin/users/:id/status", requireAuth, requireRoles("admin", "coe"), (req, res) => {
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: "User not found." });
  const actor = req.authUser;
  if (target.role === "coe") {
    return res.status(403).json({ error: "COE account cannot be modified here." });
  }
  if (target.role === "admin" && actor.role !== "coe") {
    return res.status(403).json({ error: "Only COE can activate/deactivate Administrator accounts." });
  }
  target.active = Boolean(req.body?.active);
  if (actor.role === "coe" && typeof req.body?.canPublishResults === "boolean" && target.role === "admin") {
    target.canPublishResults = req.body.canPublishResults;
    db.securityEvents.unshift({
      id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
      severity: "info",
      type: "admin_permission_change",
      message: `COE updated canPublishResults=${target.canPublishResults} for ${target.identifier}.`,
      actorLabel: `${actor.identifier} \xB7 ${actor.name}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: "ACCOUNT_UPDATED",
    reason: `Updated status for ${target.identifier} (active=${target.active}).`
  });
  saveDb(db);
  res.json({ user: sanitizeUser(target) });
});
app.post("/api/admin/recommendations/:id/decision", requireAuth, requireRoles("admin"), (req, res) => {
  const actor = req.authUser;
  const rec = db.teacherRecommendations.find((r) => r.id === req.params.id);
  if (!rec) return res.status(404).json({ error: "Recommendation not found." });
  const action = String(req.body?.action || "");
  const remarks = String(req.body?.remarks || "").trim();
  if (rec.teacherId === actor.id) {
    return res.status(403).json({ error: "Administrators cannot approve their own recommendations." });
  }
  if (rec.isPostPublication && action === "approve") {
    return res.status(403).json({ error: "Post-publication corrections require COE approval. Please escalate to COE." });
  }
  if (action === "approve") {
    if (!db.policy.allowAdminRoutinePrePubApproval) {
      return res.status(403).json({ error: "Routine admin approval is disabled by current COE policy." });
    }
    const result = applyApprovedCorrection(rec.id, actor, remarks || "Verified against evaluation sheet.", "pre_publication_correction");
    saveDb(db);
    return res.json(result);
  }
  if (action === "reject") {
    if (remarks.length < 5) return res.status(400).json({ error: "Provide a clear reason for rejection." });
    rec.status = "rejected";
    rec.adminRemarks = remarks;
    rec.reviewedByName = actor.name;
    rec.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    appendAuditLog(db, {
      userId: actor.id,
      userName: actor.name,
      userRole: "admin",
      action: "CORRECTION_REJECTED",
      studentId: rec.studentId,
      subjectId: rec.subjectId,
      marksRecordId: rec.marksRecordId,
      reason: remarks
    });
    pushNotification({
      userId: rec.teacherId,
      title: `Recommendation ${rec.id} Rejected`,
      message: `${actor.name} rejected the correction recommendation: ${remarks}`,
      category: "correction"
    });
    saveDb(db);
    return res.json({ rec });
  }
  if (action === "escalate") {
    rec.status = "escalated_to_coe";
    rec.adminRemarks = remarks || "Escalated for Controller of Examinations review.";
    rec.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    appendAuditLog(db, {
      userId: actor.id,
      userName: actor.name,
      userRole: "admin",
      action: "CORRECTION_ESCALATED_TO_COE",
      studentId: rec.studentId,
      subjectId: rec.subjectId,
      marksRecordId: rec.marksRecordId,
      reason: rec.adminRemarks
    });
    pushNotification({
      roleTarget: "coe",
      title: `Escalated Correction ${rec.id}`,
      message: `${actor.name} escalated ${rec.subjectCode} ${rec.componentCode} for ${rec.studentUsn} to COE.`,
      category: "correction"
    });
    saveDb(db);
    return res.json({ rec });
  }
  if (action === "request_info") {
    rec.status = "returned_for_info";
    rec.adminRemarks = remarks || "Please upload supporting evaluation sheet reference.";
    rec.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    saveDb(db);
    return res.json({ rec });
  }
  return res.status(400).json({ error: "Unsupported decision action." });
});
app.put("/api/admin/institution", requireAuth, requireRoles("admin", "coe"), (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (name.length < 2 || name.length > 160) {
    return res.status(400).json({ error: "Institution name must be 2\u2013160 characters." });
  }
  db.institution = {
    ...db.institution,
    name,
    shortName: String(req.body?.shortName || db.institution.shortName).trim().slice(0, 24),
    contactEmail: String(req.body?.contactEmail || db.institution.contactEmail).trim().slice(0, 160),
    contactPhone: String(req.body?.contactPhone || db.institution.contactPhone).trim().slice(0, 40),
    address: String(req.body?.address || db.institution.address).trim().slice(0, 300),
    activeCrestSvg: typeof req.body?.activeCrestSvg === "string" ? req.body.activeCrestSvg.slice(0, 6e4) : db.institution.activeCrestSvg,
    activeSealSvg: typeof req.body?.activeSealSvg === "string" ? req.body.activeSealSvg.slice(0, 6e4) : db.institution.activeSealSvg
  };
  appendAuditLog(db, {
    userId: req.authUser.id,
    userName: req.authUser.name,
    userRole: req.authUser.role,
    action: "INSTITUTION_SETTINGS_UPDATED",
    reason: `Updated branding/contact details for ${db.institution.name}.`
  });
  saveDb(db);
  res.json({ institution: db.institution });
});
app.get("/api/reports/marks.csv", requireAuth, requireRoles("admin", "coe"), (_req, res) => {
  const headers = [
    "RecordID",
    "USN",
    "StudentName",
    "SubjectCode",
    "SubjectName",
    "Component",
    "Semester",
    "MarksObtained",
    "MaxMarks",
    "Status",
    "Version",
    "SHA256Hash"
  ];
  const rows = db.marks.map(
    (m) => [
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
      m.currentHash
    ].map(escapeCsvCell).join(",")
  );
  const csv = [headers.join(","), ...rows].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="bms-marks-report.csv"');
  res.send(csv);
});
app.get("/api/coe/audit-logs", requireAuth, requireRoles("coe"), (_req, res) => {
  res.json({ auditLogs: [...db.auditLogs].reverse() });
});
app.get("/api/coe/verify-integrity", requireAuth, requireRoles("coe"), (req, res) => {
  const report = buildIntegrityReport();
  db.securityEvents.unshift({
    id: `SEC-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`,
    severity: report.overallValid ? "info" : "critical",
    type: report.overallValid ? "integrity_check_passed" : "integrity_check_failed",
    message: report.overallValid ? `Manual integrity audit verified ${report.marksRecordsChecked} marks hashes and ${report.auditEntriesChecked} audit-chain links.` : "Integrity discrepancy detected during COE audit!",
    actorLabel: `${req.authUser.identifier} \xB7 ${req.authUser.name}`,
    timestamp: report.checkedAt
  });
  saveDb(db);
  res.json(report);
});
app.post("/api/coe/recommendations/:id/decision", requireAuth, requireRoles("coe"), (req, res) => {
  const actor = req.authUser;
  const rec = db.teacherRecommendations.find((r) => r.id === req.params.id);
  if (!rec) return res.status(404).json({ error: "Recommendation not found." });
  const action = String(req.body?.action || "");
  const remarks = String(req.body?.remarks || "").trim();
  if (remarks.length < 5) {
    return res.status(400).json({ error: "COE decisions require a documented reason (at least 5 characters)." });
  }
  if (action === "approve") {
    const stage = rec.isPostPublication ? "post_publication_correction" : "pre_publication_correction";
    const result = applyApprovedCorrection(rec.id, actor, remarks, stage);
    saveDb(db);
    return res.json(result);
  }
  if (action === "reject") {
    rec.status = "rejected";
    rec.coeRemarks = remarks;
    rec.reviewedByName = actor.name;
    rec.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    appendAuditLog(db, {
      userId: actor.id,
      userName: actor.name,
      userRole: "coe",
      action: "COE_CORRECTION_REJECTED",
      studentId: rec.studentId,
      subjectId: rec.subjectId,
      marksRecordId: rec.marksRecordId,
      reason: remarks
    });
    saveDb(db);
    return res.json({ rec });
  }
  return res.status(400).json({ error: "Invalid COE decision." });
});
app.post("/api/coe/publish-semester", requireAuth, requireRoles("coe", "admin"), (req, res) => {
  const actor = req.authUser;
  if (actor.role === "admin" && !actor.canPublishResults) {
    return res.status(403).json({
      error: "Administrators cannot publish official results unless explicitly granted permission by the COE."
    });
  }
  const semester = Number(req.body?.semester) || 5;
  const academicYear = String(req.body?.academicYear || "2026-27");
  const semMarks = db.marks.filter((m) => m.semester === semester);
  if (semMarks.length === 0) {
    return res.status(400).json({ error: `No marks found for Semester ${semester}.` });
  }
  const draftCount = semMarks.filter((m) => m.status === "draft").length;
  const pendingRecs = db.teacherRecommendations.filter(
    (r) => !r.isPostPublication && r.status === "pending_admin" && semMarks.some((m) => m.id === r.marksRecordId)
  ).length;
  if (draftCount > 0 || pendingRecs > 0) {
    return res.status(409).json({
      error: `Cannot publish while ${draftCount} draft record(s) and ${pendingRecs} pending pre-publication correction(s) remain unresolved.`
    });
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  for (const m of semMarks) {
    m.status = m.attendanceStatus === "absent" ? "absent" : "published";
    m.approvalState = "coe_published";
    m.locked = true;
    m.updatedAt = nowIso;
    m.currentHash = computeMarksHash(m);
  }
  const rootHash = sha256Hex(semMarks.map((m) => m.currentHash).sort().join("|"));
  const pubCode = `BMS-PUB-${academicYear.slice(0, 4)}-S${semester}`;
  const sig = signPayloadEd25519(`${pubCode}|${rootHash}|${academicYear}|${semester}`);
  const pubId = `PUB-S${semester}-${Date.now()}`;
  const marksheetIds = {};
  const studentIds = Array.from(new Set(semMarks.map((m) => m.studentId)));
  const semSubjects = db.subjects.filter((s) => s.semester === semester);
  for (const sid of studentIds) {
    const stu = db.users.find((u) => u.id === sid);
    if (!stu) continue;
    const stuMarks = semMarks.filter((m) => m.studentId === sid);
    const consolidated = consolidateStudentSubjects(stuMarks, semSubjects, db.gradingRules);
    const msId = `MS-${(/* @__PURE__ */ new Date()).getFullYear()}-${stu.identifier}-S${semester}-V1`;
    marksheetIds[sid] = msId;
    db.marksheets.unshift({
      marksheetId: msId,
      publicationId: pubId,
      studentId: stu.id,
      studentUsn: stu.identifier,
      studentName: stu.name,
      departmentName: stu.departmentName,
      courseName: stu.course || "B.E. CSE",
      academicYear,
      semester,
      section: stu.section || "A",
      issuedAt: nowIso,
      version: 1,
      status: "official",
      sgpa: consolidated.sgpa,
      totalObtained: consolidated.totalObtained,
      totalMax: consolidated.totalMax,
      percentage: consolidated.percentage,
      overallStatus: consolidated.overallStatus,
      recordRootHash: rootHash,
      signatureBase64: sig,
      publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint
    });
  }
  const pub = {
    id: pubId,
    publicationCode: pubCode,
    academicYear,
    semester,
    departmentId: "dept-cse",
    status: "published",
    publishedAt: nowIso,
    publishedByName: actor.name,
    recordCount: semMarks.length,
    merkleLikeRootHash: rootHash,
    signatureBase64: sig,
    publicKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
    marksheetIds
  };
  db.publications.unshift(pub);
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: "SEMESTER_RESULTS_PUBLISHED",
    reason: `Published & Ed25519-signed ${semMarks.length} records for Semester ${semester} (${academicYear}).`,
    newRecordHash: rootHash,
    approvalIdentity: `${actor.identifier} (${actor.name})`
  });
  pushNotification({
    roleTarget: "student",
    title: `Semester ${semester} Official Results Published`,
    message: `Your officially signed Semester ${semester} marksheet is now available for download and QR verification.`,
    category: "publication"
  });
  saveDb(db);
  res.json({ publication: pub, issuedMarksheets: Object.keys(marksheetIds).length });
});
app.put("/api/coe/policy", requireAuth, requireRoles("coe"), (req, res) => {
  const actor = req.authUser;
  const maxTeacher = Number(req.body?.maxTeacherCorrectionAttempts);
  const maxStudent = Number(req.body?.maxStudentRevalRequestsPerComponent);
  if (Number.isFinite(maxTeacher) && maxTeacher >= 1 && maxTeacher <= 10) {
    db.policy.maxTeacherCorrectionAttempts = maxTeacher;
  }
  if (Number.isFinite(maxStudent) && maxStudent >= 1 && maxStudent <= 5) {
    db.policy.maxStudentRevalRequestsPerComponent = maxStudent;
  }
  if (typeof req.body?.allowAdminRoutinePrePubApproval === "boolean") {
    db.policy.allowAdminRoutinePrePubApproval = req.body.allowAdminRoutinePrePubApproval;
  }
  if (typeof req.body?.revalWindowOpen === "boolean") {
    db.policy.revalWindowOpen = req.body.revalWindowOpen;
  }
  db.policy.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  db.policy.updatedByName = actor.name;
  appendAuditLog(db, {
    userId: actor.id,
    userName: actor.name,
    userRole: "coe",
    action: "CORRECTION_POLICY_UPDATED",
    reason: `Updated correction limits (teacher=${db.policy.maxTeacherCorrectionAttempts}, student=${db.policy.maxStudentRevalRequestsPerComponent}, windowOpen=${db.policy.revalWindowOpen}).`
  });
  saveDb(db);
  res.json({ policy: db.policy });
});
app.post("/api/admin/smtp/test", requireAuth, requireRoles("admin", "coe"), async (req, res) => {
  const emailParsed = z.string().trim().email().max(200).safeParse(req.body?.email || req.authUser.email);
  if (!emailParsed.success) {
    return res.status(400).json({ error: "Please enter a valid recipient email address." });
  }
  const targetEmail = emailParsed.data;
  const status = getSmtpStatus();
  if (!status.configured) {
    return res.status(400).json({
      error: "Gmail SMTP is not configured yet. Add SMTP_USER, SMTP_PASS (Google App Password), and SMTP_FROM_NAME in Settings > Secrets.",
      smtp: status
    });
  }
  const result = await sendSmtpTestEmail({
    to: targetEmail,
    recipientName: req.authUser.name
  });
  if (!result.delivered) {
    return res.status(502).json({ error: result.error || "SMTP delivery failed.", smtp: status });
  }
  res.json({ ok: true, message: `Test email sent to ${targetEmail} via ${status.fromName}.`, smtp: status });
});
app.post("/api/svg-studio/ai-suggest", requireAuth, requireRoles("admin", "coe"), async (req, res) => {
  if (!process.env.GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY === "MY_GEMINI_API_KEY") {
    return res.status(400).json({
      error: "No Gemini API key detected. You can continue using all built-in editable layered SVG templates completely free with zero API key needed."
    });
  }
  try {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const prompt = String(req.body?.prompt || "University academic crest in navy blue").slice(0, 300);
    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: `Generate a clean, minimal 400x400 SVG university emblem with 3 semantic <g id="..."> layers (shield-base, crest-symbol, title-text). Only output raw <svg>...</svg> markup with no markdown fences. Request: ${prompt}`,
      store: false
    });
    const text = interaction.output_text || "";
    const match = text.match(/<svg[\s\S]*<\/svg>/i);
    if (!match) {
      return res.status(502).json({ error: "Could not extract valid SVG markup from response." });
    }
    return res.json({ svg: match[0] });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : "Unable to reach Gemini API."
    });
  }
});
async function startServer() {
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path2.join(distDir, "index.html");
      if (fs2.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build output missing.");
      }
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`BMS server running on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start BMS server:", err);
  process.exit(1);
});
