import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AuditLogEntry,
  CorrectionPolicy,
  Course,
  Department,
  ExamComponent,
  GradingRule,
  InstitutionSettings,
  MarksheetRecord,
  MarksRecord,
  MarksVersionEntry,
  NotificationItem,
  ResultPublication,
  SecurityEvent,
  StudentCorrectionRequest,
  Subject,
  TeacherCorrectionRecommendation,
  UserPublic,
  UserRole,
} from '../shared/types.js';
import {
  GENESIS_AUDIT_HASH,
  computeAuditHash,
  computeMarksHash,
  getPublicSigningInfo,
  hashPasswordScrypt,
  sha256Hex,
  signPayloadEd25519,
} from './crypto.js';
import { DEFAULT_GRADING_RULES, consolidateStudentSubjects } from '../src/utils/academic.js';

export interface StoredUser extends UserPublic {
  passwordHash: string;
  mfaSecretCode?: string; // Development demo TOTP display helper only when isDemo=true
}

export interface PasswordResetRecord {
  tokenHash: string;
  userId: string;
  email: string;
  expiresAt: string;
  used: boolean;
}

export interface BmsDatabase {
  institution: InstitutionSettings;
  policy: CorrectionPolicy;
  gradingRules: GradingRule[];
  departments: Department[];
  courses: Course[];
  subjects: Subject[];
  components: ExamComponent[];
  users: StoredUser[];
  marks: MarksRecord[];
  marksVersions: MarksVersionEntry[];
  studentRequests: StudentCorrectionRequest[];
  teacherRecommendations: TeacherCorrectionRecommendation[];
  auditLogs: AuditLogEntry[];
  publications: ResultPublication[];
  marksheets: MarksheetRecord[];
  notifications: NotificationItem[];
  securityEvents: SecurityEvent[];
  passwordResets: PasswordResetRecord[];
  signingKeyFingerprint: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'bms-store.json');

export function sanitizeUser(user: StoredUser): UserPublic {
  const { passwordHash: _pw, mfaSecretCode: _mfa, ...pub } = user;
  return pub;
}

export function appendAuditLog(
  db: BmsDatabase,
  params: {
    userId: string;
    userName: string;
    userRole: UserRole;
    action: string;
    reason: string;
    studentId?: string;
    subjectId?: string;
    marksRecordId?: string;
    oldMarks?: number;
    newMarks?: number;
    approvalIdentity?: string;
    previousRecordHash?: string | null;
    newRecordHash?: string | null;
    requestId?: string;
    timestamp?: string;
  }
): AuditLogEntry {
  const index = db.auditLogs.length;
  const previousAuditHash =
    index === 0 ? GENESIS_AUDIT_HASH : db.auditLogs[index - 1].currentAuditHash;

  const base: Omit<AuditLogEntry, 'currentAuditHash'> = {
    auditId: `AUD-${String(index + 1).padStart(4, '0')}`,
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
    requestId: params.requestId || `REQ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    timestamp: params.timestamp || new Date().toISOString(),
  };

  const entry: AuditLogEntry = {
    ...base,
    currentAuditHash: computeAuditHash(base),
  };
  db.auditLogs.push(entry);
  return entry;
}

function buildSeedDatabase(): BmsDatabase {
  const now = new Date('2026-11-28T09:30:00.000Z');
  const ts = (offsetHours: number) =>
    new Date(now.getTime() + offsetHours * 3600 * 1000).toISOString();

  // Development-only demo password hash (never hardcoded in plaintext in responses)
  const demoPassHash = hashPasswordScrypt('Demo@2026');

  const departments: Department[] = [
    { id: 'dept-cse', code: 'CSE', name: 'Computer Science & Engineering', hodName: 'Dr. Kavitha Rao' },
    { id: 'dept-ise', code: 'ISE', name: 'Information Science & Engineering', hodName: 'Dr. Prakash Hegde' },
    { id: 'dept-ece', code: 'ECE', name: 'Electronics & Communication', hodName: 'Dr. Sudha Murthy' },
  ];

  const courses: Course[] = [
    { id: 'crs-be-cse', code: 'B.E. CSE', name: 'Bachelor of Engineering in Computer Science', departmentId: 'dept-cse', durationSemesters: 8 },
    { id: 'crs-be-ise', code: 'B.E. ISE', name: 'Bachelor of Engineering in Information Science', departmentId: 'dept-ise', durationSemesters: 8 },
    { id: 'crs-be-ece', code: 'B.E. ECE', name: 'Bachelor of Engineering in Electronics & Comm.', departmentId: 'dept-ece', durationSemesters: 8 },
  ];

  const subjects: Subject[] = [
    { id: 'sub-cs51', code: '22CS51', name: 'Database Management Systems', departmentId: 'dept-cse', courseId: 'crs-be-cse', semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: 'sub-cs52', code: '22CS52', name: 'Computer Networks & Security', departmentId: 'dept-cse', courseId: 'crs-be-cse', semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: 'sub-cs53', code: '22CS53', name: 'Software Engineering & Ethics', departmentId: 'dept-cse', courseId: 'crs-be-cse', semester: 5, credits: 3, internalWeight: 50, externalWeight: 50 },
    { id: 'sub-cs54', code: '22CS54', name: 'Operating Systems Design', departmentId: 'dept-cse', courseId: 'crs-be-cse', semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: 'sub-cs55', code: '22CS55', name: 'Machine Learning Foundations', departmentId: 'dept-cse', courseId: 'crs-be-cse', semester: 5, credits: 3, internalWeight: 50, externalWeight: 50 },
    { id: 'sub-cs41', code: '22CS41', name: 'Analysis & Design of Algorithms', departmentId: 'dept-cse', courseId: 'crs-be-cse', semester: 4, credits: 4, internalWeight: 50, externalWeight: 50 },
  ];

  const components: ExamComponent[] = [
    { id: 'cmp-ia1', code: 'IA1', name: 'Internal Assessment 1', maxMarks: 25, weightage: 10, deadline: '2026-09-20', category: 'internal' },
    { id: 'cmp-ia2', code: 'IA2', name: 'Internal Assessment 2', maxMarks: 25, weightage: 10, deadline: '2026-10-25', category: 'internal' },
    { id: 'cmp-ia3', code: 'IA3', name: 'Internal Assessment 3', maxMarks: 25, weightage: 10, deadline: '2026-11-18', category: 'internal' },
    { id: 'cmp-asg', code: 'ASG', name: 'Assignments & Quiz', maxMarks: 10, weightage: 10, deadline: '2026-11-22', category: 'internal' },
    { id: 'cmp-lab', code: 'LAB', name: 'Practical / Lab Exam', maxMarks: 15, weightage: 10, deadline: '2026-11-26', category: 'practical' },
    { id: 'cmp-end', code: 'END', name: 'End-Semester Examination', maxMarks: 100, weightage: 50, deadline: '2026-12-12', category: 'external' },
  ];

  const users: StoredUser[] = [
    {
      id: 'usr-student-1',
      role: 'student',
      name: 'Aarav Sharma',
      email: 'iconicmanu814@gmail.com',
      identifier: '1BM22CS042',
      departmentId: 'dept-cse',
      departmentName: 'Computer Science & Engineering',
      course: 'B.E. CSE',
      academicYear: '2026-27',
      semester: 5,
      section: 'A',
      phone: '+91 98450 11201',
      active: true,
      isDemo: true,
      mfaEnabled: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-student-2',
      role: 'student',
      name: 'Diya Deshmukh',
      email: 'diya.deshmukh@bms-demo.edu',
      identifier: '1BM22CS058',
      departmentId: 'dept-cse',
      departmentName: 'Computer Science & Engineering',
      course: 'B.E. CSE',
      academicYear: '2026-27',
      semester: 5,
      section: 'A',
      phone: '+91 98450 11202',
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-student-3',
      role: 'student',
      name: 'Rohan Iyer',
      email: 'rohan.iyer@bms-demo.edu',
      identifier: '1BM22CS071',
      departmentId: 'dept-cse',
      departmentName: 'Computer Science & Engineering',
      course: 'B.E. CSE',
      academicYear: '2026-27',
      semester: 5,
      section: 'A',
      phone: '+91 98450 11203',
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-student-4',
      role: 'student',
      name: 'Ananya Verma',
      email: 'ananya.verma@bms-demo.edu',
      identifier: '1BM22IS019',
      departmentId: 'dept-ise',
      departmentName: 'Information Science & Engineering',
      course: 'B.E. ISE',
      academicYear: '2026-27',
      semester: 5,
      section: 'B',
      phone: '+91 98450 11204',
      active: true,
      isDemo: false,
      mfaEnabled: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-teacher-1',
      role: 'teacher',
      name: 'Dr. Meera Nair',
      email: 'prof.meera@bms-demo.edu',
      identifier: 'FAC-104',
      departmentId: 'dept-cse',
      departmentName: 'Computer Science & Engineering',
      phone: '+91 98450 22014',
      active: true,
      isDemo: true,
      mfaEnabled: false,
      assignedSubjectIds: ['sub-cs51', 'sub-cs52', 'sub-cs53'],
      assignedSections: ['A'],
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-teacher-2',
      role: 'teacher',
      name: 'Prof. Arvind Joshi',
      email: 'prof.arvind@bms-demo.edu',
      identifier: 'FAC-119',
      departmentId: 'dept-cse',
      departmentName: 'Computer Science & Engineering',
      phone: '+91 98450 22019',
      active: true,
      isDemo: false,
      mfaEnabled: false,
      assignedSubjectIds: ['sub-cs54', 'sub-cs55', 'sub-cs41'],
      assignedSections: ['A', 'B'],
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-admin-1',
      role: 'admin',
      name: 'Rajesh Kulkarni',
      email: 'v.manohar1290@gmail.com',
      identifier: 'ADM-002',
      departmentId: 'dept-cse',
      departmentName: 'Academic Administration',
      phone: '+91 80 2662 2130',
      active: true,
      isDemo: true,
      mfaEnabled: true,
      canPublishResults: false, // Disabled by default per specification
      mfaSecretCode: '482910',
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-admin-2',
      role: 'admin',
      name: 'Vishunuvardhan Rao',
      email: 'vishunuvardhanrao.cs25@bmsce.ac.in',
      identifier: 'ADM-003',
      departmentId: 'dept-cse',
      departmentName: 'Academic Administration',
      phone: '+91 80 2662 2131',
      active: true,
      isDemo: true,
      mfaEnabled: false,
      canPublishResults: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-admin-3',
      role: 'admin',
      name: 'Vishnu R',
      email: 'vishnur.cs25@bmsce.ac.in',
      identifier: 'ADM-004',
      departmentId: 'dept-cse',
      departmentName: 'Academic Administration',
      phone: '+91 80 2662 2132',
      active: true,
      isDemo: true,
      mfaEnabled: false,
      canPublishResults: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-coe-1',
      role: 'coe',
      name: 'Dr. Vikramaditya Rao',
      email: 'v.manohar1290@gmail.com',
      identifier: 'COE-001',
      departmentId: 'dept-cse',
      departmentName: 'Office of Controller of Examinations',
      phone: '+91 80 2662 2100',
      active: true,
      isDemo: true,
      mfaEnabled: true,
      mfaSecretCode: '739204',
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-coe-2',
      role: 'coe',
      name: 'Vishunuvardhan Rao',
      email: 'vishunuvardhanrao.cs25@bmsce.ac.in',
      identifier: 'COE-002',
      departmentId: 'dept-cse',
      departmentName: 'Office of Controller of Examinations',
      phone: '+91 80 2662 2101',
      active: true,
      isDemo: true,
      mfaEnabled: false,
      passwordHash: demoPassHash,
    },
    {
      id: 'usr-coe-3',
      role: 'coe',
      name: 'Vishnu R',
      email: 'vishnur.cs25@bmsce.ac.in',
      identifier: 'COE-003',
      departmentId: 'dept-cse',
      departmentName: 'Office of Controller of Examinations',
      phone: '+91 80 2662 2102',
      active: true,
      isDemo: true,
      mfaEnabled: false,
      passwordHash: demoPassHash,
    },
  ];

  const db: BmsDatabase = {
    institution: {
      name: 'BMS College of Engineering',
      shortName: 'BMS',
      tagline: 'Transparency | Integrity | Security',
      contactEmail: 'coe.office@bms-demo.edu',
      contactPhone: '+91 80 2662 2130',
      address: 'Bull Temple Road, Basavanagudi, Bengaluru, Karnataka 560019',
      copyrightText: '© 2026 BMS College of Engineering · Examination Authority',
      enableDepartmentCoordinatorRole: false,
    },
    policy: {
      maxTeacherCorrectionAttempts: 2,
      maxStudentRevalRequestsPerComponent: 1,
      requireSupportingNoteForOther: true,
      allowAdminRoutinePrePubApproval: true,
      revalWindowOpen: true,
      internalMarksDeadline: '2026-11-30',
      endSemMarksDeadline: '2026-12-15',
      updatedAt: ts(-48),
      updatedByName: 'Dr. Vikramaditya Rao',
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
    signingKeyFingerprint: getPublicSigningInfo().publicKeyFingerprint,
  };

  // Seed Semester 4 (already officially published & locked) + Semester 5 (mixed finalized & ready for workflow)
  const addSeedMark = (opts: {
    id: string;
    student: StoredUser;
    subject: Subject;
    component: ExamComponent;
    teacher: StoredUser;
    marksObtained: number;
    status: MarksRecord['status'];
    approvalState: MarksRecord['approvalState'];
    academicYear: string;
    semester: number;
    hourOffset: number;
    locked: boolean;
    attendance?: 'present' | 'absent';
    remarks?: string;
    teacherAttempts?: number;
    studentAttempts?: number;
  }) => {
    const finalizedAt = opts.status === 'draft' ? null : ts(opts.hourOffset);
    const base: MarksRecord = {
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
      section: opts.student.section || 'A',
      marksObtained: opts.marksObtained,
      maxMarks: opts.component.maxMarks,
      attendanceStatus: opts.attendance || 'present',
      status: opts.status,
      version: 1,
      remarks: opts.remarks,
      enteredByUserId: opts.teacher.id,
      enteredByName: opts.teacher.name,
      approvalState: opts.approvalState,
      finalizedAt,
      updatedAt: ts(opts.hourOffset),
      currentHash: '',
      previousHash: null,
      teacherCorrectionAttemptsUsed: opts.teacherAttempts ?? 0,
      studentRevalRequestsUsed: opts.studentAttempts ?? 0,
      locked: opts.locked,
    };
    base.currentHash = computeMarksHash(base);
    db.marks.push(base);
    db.marksVersions.push({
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
      changedByRole: 'teacher',
      approvedByUserId: opts.locked ? 'usr-coe-1' : null,
      approvedByName: opts.locked ? 'Dr. Vikramaditya Rao' : null,
      reason: 'Initial marks entry and finalization',
      timestamp: base.updatedAt,
      stage: 'initial',
    });
    return base;
  };

  const s1 = users[0]; // Aarav
  const s2 = users[1]; // Diya
  const s3 = users[2]; // Rohan
  const t1 = users[4]; // Dr. Meera
  const t2 = users[5]; // Prof. Arvind

  // Published Sem 4 record for Aarav (so official PDF marksheet + QR verification work out of the box!)
  const sem4Sub = subjects.find((s) => s.id === 'sub-cs41')!;
  const sem4Scores = [23, 22, 24, 9, 14, 86];
  components.forEach((cmp, idx) => {
    addSeedMark({
      id: `MRK-S4-A-${cmp.code}`,
      student: s1,
      subject: sem4Sub,
      component: cmp,
      teacher: t2,
      marksObtained: sem4Scores[idx],
      status: 'published',
      approvalState: 'coe_published',
      academicYear: '2025-26',
      semester: 4,
      hourOffset: -120 + idx,
      locked: true,
    });
  });

  // Sem 5 marks matrix for Aarav, Diya, Rohan across 5 subjects
  const sem5Matrix: Array<{
    student: StoredUser;
    subject: Subject;
    teacher: StoredUser;
    scores: Record<ExamComponent['code'], number>;
    endStatus?: MarksRecord['status'];
  }> = [
    { student: s1, subject: subjects[0], teacher: t1, scores: { IA1: 21, IA2: 23, IA3: 22, ASG: 9, LAB: 14, END: 82 } },
    { student: s1, subject: subjects[1], teacher: t1, scores: { IA1: 19, IA2: 20, IA3: 22, ASG: 8, LAB: 13, END: 76 } },
    { student: s1, subject: subjects[2], teacher: t1, scores: { IA1: 24, IA2: 23, IA3: 24, ASG: 10, LAB: 14, END: 88 } },
    { student: s1, subject: subjects[3], teacher: t2, scores: { IA1: 20, IA2: 18, IA3: 21, ASG: 9, LAB: 13, END: 74 } },
    { student: s1, subject: subjects[4], teacher: t2, scores: { IA1: 22, IA2: 24, IA3: 23, ASG: 9, LAB: 15, END: 84 } },

    { student: s2, subject: subjects[0], teacher: t1, scores: { IA1: 24, IA2: 25, IA3: 24, ASG: 10, LAB: 15, END: 91 } },
    { student: s2, subject: subjects[1], teacher: t1, scores: { IA1: 22, IA2: 21, IA3: 23, ASG: 9, LAB: 14, END: 85 } },
    { student: s2, subject: subjects[2], teacher: t1, scores: { IA1: 23, IA2: 22, IA3: 24, ASG: 9, LAB: 14, END: 86 } },

    { student: s3, subject: subjects[0], teacher: t1, scores: { IA1: 14, IA2: 16, IA3: 15, ASG: 7, LAB: 11, END: 54 } },
    { student: s3, subject: subjects[1], teacher: t1, scores: { IA1: 18, IA2: 15, IA3: 17, ASG: 8, LAB: 12, END: 0 }, endStatus: 'absent' },
    { student: s3, subject: subjects[2], teacher: t1, scores: { IA1: 19, IA2: 20, IA3: 21, ASG: 8, LAB: 13, END: 68 } },
  ];

  sem5Matrix.forEach((row, rIdx) => {
    components.forEach((cmp, cIdx) => {
      const score = row.scores[cmp.code];
      const isAbsentEnd = cmp.code === 'END' && row.endStatus === 'absent';
      const isDraftEnd = cmp.code === 'END' && row.subject.id === 'sub-cs52' && row.student.id === s2.id;
      addSeedMark({
        id: `MRK-S5-${rIdx}-${cmp.code}`,
        student: row.student,
        subject: row.subject,
        component: cmp,
        teacher: row.teacher,
        marksObtained: score,
        status: isAbsentEnd ? 'absent' : isDraftEnd ? 'draft' : 'finalized',
        approvalState: isDraftEnd ? 'draft' : 'finalized',
        academicYear: '2026-27',
        semester: 5,
        hourOffset: -40 + rIdx * 2 + cIdx * 0.1,
        locked: !isDraftEnd,
        attendance: isAbsentEnd ? 'absent' : 'present',
        teacherAttempts: row.student.id === s1.id && row.subject.id === 'sub-cs52' && cmp.code === 'IA1' ? 1 : 0,
        studentAttempts: row.student.id === s1.id && row.subject.id === 'sub-cs51' && cmp.code === 'IA1' ? 1 : 0,
      });
    });
  });

  // Simulate one realistic approved correction version on Aarav's DBMS IA1 (19 -> 21)
  const sampleCorrected = db.marks.find((m) => m.id === 'MRK-S5-0-IA1');
  if (sampleCorrected) {
    const oldHash = sampleCorrected.currentHash;
    sampleCorrected.marksObtained = 19;
    sampleCorrected.currentHash = computeMarksHash(sampleCorrected);
    db.marksVersions[db.marksVersions.findIndex((v) => v.marksRecordId === sampleCorrected.id)] = {
      id: `VER-${sampleCorrected.id}-1`,
      marksRecordId: sampleCorrected.id,
      version: 1,
      marksObtained: 19,
      maxMarks: sampleCorrected.maxMarks,
      status: 'finalized',
      hash: sampleCorrected.currentHash,
      previousHash: null,
      changedByUserId: t1.id,
      changedByName: t1.name,
      changedByRole: 'teacher',
      approvedByUserId: null,
      approvedByName: null,
      reason: 'Initial IA1 marks entry',
      timestamp: ts(-36),
      stage: 'initial',
    };

    const prevHash = sampleCorrected.currentHash;
    sampleCorrected.marksObtained = 21;
    sampleCorrected.version = 2;
    sampleCorrected.previousHash = prevHash;
    sampleCorrected.approvalState = 'admin_approved';
    sampleCorrected.finalizedAt = ts(-20);
    sampleCorrected.updatedAt = ts(-20);
    sampleCorrected.currentHash = computeMarksHash(sampleCorrected);
    sampleCorrected.teacherCorrectionAttemptsUsed = 1;

    db.marksVersions.push({
      id: `VER-${sampleCorrected.id}-2`,
      marksRecordId: sampleCorrected.id,
      version: 2,
      marksObtained: 21,
      maxMarks: sampleCorrected.maxMarks,
      status: 'finalized',
      hash: sampleCorrected.currentHash,
      previousHash: prevHash,
      changedByUserId: t1.id,
      changedByName: t1.name,
      changedByRole: 'teacher',
      approvedByUserId: 'usr-admin-1',
      approvedByName: 'Rajesh Kulkarni',
      reason: 'Totaling oversight on Q4 ER diagram (2 marks omitted)',
      timestamp: ts(-20),
      stage: 'pre_publication_correction',
    });
    void oldHash;
  }

  // Seed sample student correction request (pending teacher review)
  const targetForReq = db.marks.find(
    (m) => m.studentId === s1.id && m.subjectId === 'sub-cs51' && m.componentCode === 'IA2'
  );
  if (targetForReq) {
    targetForReq.studentRevalRequestsUsed = 1;
    db.studentRequests.push({
      id: 'SREQ-1001',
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
      reason: 'Calculation Error',
      explanation: 'Part B Question 3 carried 6 marks, awarded 4 on paper but 2 in the portal sum.',
      attachmentNote: 'IA2-script-scan-ref-42.pdf (attached note)',
      status: 'under_teacher_review',
      isPostPublication: false,
      teacherComments: 'Reviewing original answer booklet copy.',
      createdAt: ts(-12),
      updatedAt: ts(-8),
    });
  }

  // Seed sample teacher correction recommendation (pending Admin review)
  const targetForRec = db.marks.find(
    (m) => m.studentId === s1.id && m.subjectId === 'sub-cs52' && m.componentCode === 'IA1'
  );
  if (targetForRec) {
    db.teacherRecommendations.push({
      id: 'TREC-2001',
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
      reason: 'Data Entry Mistake',
      explanation: 'Transposed digits during batch import; verified against signed attendance and evaluation sheet.',
      attachmentNote: 'Signed-eval-sheet-22CS52-IA1.pdf',
      flaggedForExtraReview: false,
      isPostPublication: false,
      attemptNumber: 1,
      maxAttemptsAllowed: 2,
      status: 'pending_admin',
      createdAt: ts(-10),
      updatedAt: ts(-10),
    });
  }

  // Seed Official Published Sem 4 Result Publication & Digitally Signed Marksheet
  const sem4Marks = db.marks.filter((m) => m.studentId === s1.id && m.semester === 4);
  const consolidatedSem4 = consolidateStudentSubjects(sem4Marks, [sem4Sub], db.gradingRules);
  const rootHash = sha256Hex(sem4Marks.map((m) => m.currentHash).sort().join('|'));
  const pubCode = 'BMS-PUB-2026-S4';
  const pubPayload = `${pubCode}|${rootHash}|2025-26|4`;
  const sig = signPayloadEd25519(pubPayload);
  const marksheetId = 'MS-2026-1BM22CS042-S4-V1';

  db.publications.push({
    id: 'PUB-S4-2025',
    publicationCode: pubCode,
    academicYear: '2025-26',
    semester: 4,
    departmentId: 'dept-cse',
    status: 'published',
    publishedAt: ts(-100),
    publishedByName: 'Dr. Vikramaditya Rao',
    recordCount: sem4Marks.length,
    merkleLikeRootHash: rootHash,
    signatureBase64: sig,
    publicKeyFingerprint: db.signingKeyFingerprint,
    marksheetIds: { [s1.id]: marksheetId },
  });

  db.marksheets.push({
    marksheetId,
    publicationId: 'PUB-S4-2025',
    studentId: s1.id,
    studentUsn: s1.identifier,
    studentName: s1.name,
    departmentName: s1.departmentName,
    courseName: 'B.E. CSE',
    academicYear: '2025-26',
    semester: 4,
    section: 'A',
    issuedAt: ts(-100),
    version: 1,
    status: 'official',
    sgpa: consolidatedSem4.sgpa,
    totalObtained: consolidatedSem4.totalObtained,
    totalMax: consolidatedSem4.totalMax,
    percentage: consolidatedSem4.percentage,
    overallStatus: consolidatedSem4.overallStatus,
    recordRootHash: rootHash,
    signatureBase64: sig,
    publicKeyFingerprint: db.signingKeyFingerprint,
  });

  // Seed hash-chained audit logs (genuine cryptographic chain!)
  appendAuditLog(db, {
    userId: 'usr-coe-1',
    userName: 'Dr. Vikramaditya Rao',
    userRole: 'coe',
    action: 'SYSTEM_INITIALIZED',
    reason: 'Initialized academic year 2026-27 examination cycle with Ed25519 signing key.',
    timestamp: ts(-130),
  });
  appendAuditLog(db, {
    userId: 'usr-coe-1',
    userName: 'Dr. Vikramaditya Rao',
    userRole: 'coe',
    action: 'RESULT_PUBLISHED',
    reason: 'Officially published & signed Semester 4 results for B.E. CSE.',
    newRecordHash: rootHash,
    approvalIdentity: 'COE-001 (Dr. Vikramaditya Rao)',
    timestamp: ts(-100),
  });
  appendAuditLog(db, {
    userId: t1.id,
    userName: t1.name,
    userRole: 'teacher',
    action: 'MARKS_FINALIZED',
    subjectId: 'sub-cs51',
    reason: 'Finalized IA1 marks batch for 22CS51 Section A.',
    timestamp: ts(-36),
  });
  if (sampleCorrected) {
    appendAuditLog(db, {
      userId: 'usr-admin-1',
      userName: 'Rajesh Kulkarni',
      userRole: 'admin',
      action: 'PRE_PUB_CORRECTION_APPROVED',
      studentId: s1.id,
      subjectId: sampleCorrected.subjectId,
      marksRecordId: sampleCorrected.id,
      oldMarks: 19,
      newMarks: 21,
      reason: 'Verified Q4 totaling omission against signed evaluation sheet.',
      approvalIdentity: 'ADM-002 (Rajesh Kulkarni)',
      previousRecordHash: sampleCorrected.previousHash,
      newRecordHash: sampleCorrected.currentHash,
      timestamp: ts(-20),
    });
  }
  appendAuditLog(db, {
    userId: s1.id,
    userName: s1.name,
    userRole: 'student',
    action: 'CORRECTION_REQUEST_SUBMITTED',
    studentId: s1.id,
    subjectId: 'sub-cs51',
    reason: 'Student submitted calculation error review request for 22CS51 IA2.',
    timestamp: ts(-12),
  });
  appendAuditLog(db, {
    userId: t1.id,
    userName: t1.name,
    userRole: 'teacher',
    action: 'CORRECTION_RECOMMENDATION_SUBMITTED',
    studentId: s1.id,
    subjectId: 'sub-cs52',
    oldMarks: 19,
    newMarks: 22,
    reason: 'Teacher recommended pre-publication correction (Attempt 1 of 2).',
    timestamp: ts(-10),
  });

  // Seed Notifications
  db.notifications.push(
    {
      id: 'NTF-1',
      roleTarget: 'student',
      title: 'Semester 4 Official Marksheet Ready',
      message: 'Your digitally signed Semester 4 marksheet (MS-2026-1BM22CS042-S4-V1) is ready for PDF download and QR verification.',
      category: 'publication',
      readBy: [],
      createdAt: ts(-100),
    },
    {
      id: 'NTF-2',
      userId: s1.id,
      title: 'Correction Request Approved (22CS51 · IA1)',
      message: 'Marks updated from 19 to 21 (Version 2) after Academic Admin verification. Previous record preserved.',
      category: 'correction',
      readBy: [],
      createdAt: ts(-20),
    },
    {
      id: 'NTF-3',
      roleTarget: 'teacher',
      title: 'New Student Review Request (SREQ-1001)',
      message: 'Aarav Sharma (1BM22CS042) requested a calculation check for 22CS51 Internal Assessment 2.',
      category: 'correction',
      readBy: [],
      createdAt: ts(-12),
    },
    {
      id: 'NTF-4',
      roleTarget: 'admin',
      title: 'Teacher Recommendation Pending Verification',
      message: 'Dr. Meera Nair submitted TREC-2001 (19 → 22) for 22CS52 IA1. Attempt 1 of 2 used.',
      category: 'correction',
      readBy: [],
      createdAt: ts(-10),
    },
    {
      id: 'NTF-5',
      roleTarget: 'coe',
      title: 'Semester 5 Marks Awaiting Consolidation',
      message: '1 draft record remains in 22CS52 End-Sem before full CSE consolidation can be published.',
      category: 'marks',
      readBy: [],
      createdAt: ts(-4),
    }
  );

  // Seed Security Events
  db.securityEvents.push(
    {
      id: 'SEC-1',
      severity: 'info',
      type: 'result_published',
      message: 'Semester 4 official results published and signed with Ed25519 key.',
      actorLabel: 'COE-001 · Dr. Vikramaditya Rao',
      timestamp: ts(-100),
    },
    {
      id: 'SEC-2',
      severity: 'info',
      type: 'integrity_check_passed',
      message: 'Scheduled SHA-256 marks hash and audit-chain verification passed with zero anomalies.',
      actorLabel: 'System Verification Job',
      timestamp: ts(-6),
    },
    {
      id: 'SEC-3',
      severity: 'warning',
      type: 'failed_login',
      message: 'Two unsuccessful login attempts observed for identifier FAC-119 (within rate limit).',
      actorLabel: 'Auth Gateway',
      timestamp: ts(-2),
    }
  );

  return db;
}

let cachedDb: BmsDatabase | null = null;

export function loadDb(): BmsDatabase {
  if (cachedDb) return cachedDb;
  if (fs.existsSync(DATA_FILE)) {
    try {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as BmsDatabase;
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.marks)) {
        // Re-sign publications on reboot because process Ed25519 keypair is ephemeral in memory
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
      // Rebuild clean seed if file unreadable
    }
  }
  cachedDb = buildSeedDatabase();
  saveDb(cachedDb);
  return cachedDb;
}

export function saveDb(db: BmsDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}
