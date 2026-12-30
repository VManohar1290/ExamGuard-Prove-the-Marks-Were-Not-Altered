export type UserRole = 'student' | 'teacher' | 'admin' | 'coe';

export type MarkStatus =
  | 'draft'
  | 'finalized'
  | 'published'
  | 'withheld'
  | 'absent'
  | 'malpractice'
  | 'supplementary';

export type CorrectionStatus =
  | 'submitted'
  | 'under_teacher_review'
  | 'returned_for_info'
  | 'forwarded_to_admin'
  | 'approved'
  | 'rejected'
  | 'escalated_to_coe'
  | 'resolved'
  | 'awaiting_post_publication_review';

export const PREDEFINED_CORRECTION_REASONS = [
  'Incorrect Marks Entry',
  'Calculation Error',
  'Data Entry Mistake',
  'Incorrect Student Record Mapping',
  'Incorrect Assessment Component',
  'Marks Entered for the Wrong Student',
  'Marks Verification Error',
  'Revaluation / Rechecking Request',
  'Other',
] as const;

export type CorrectionReason = (typeof PREDEFINED_CORRECTION_REASONS)[number];

export interface UserPublic {
  id: string;
  role: UserRole;
  name: string;
  email: string;
  identifier: string; // USN, Teacher ID, Admin ID, or COE ID
  departmentId: string;
  departmentName: string;
  course?: string;
  academicYear?: string;
  semester?: number;
  section?: string;
  phone?: string;
  active: boolean;
  isDemo: boolean;
  mfaEnabled: boolean;
  canPublishResults?: boolean; // Disabled by default for admins; only COE can toggle
  assignedSubjectIds?: string[];
  assignedSections?: string[];
}

export interface Department {
  id: string;
  code: string;
  name: string;
  hodName: string;
}

export interface Course {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  durationSemesters: number;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  courseId: string;
  semester: number;
  credits: number;
  internalWeight: number;
  externalWeight: number;
}

export interface ExamComponent {
  id: string;
  code: 'IA1' | 'IA2' | 'IA3' | 'ASG' | 'LAB' | 'END';
  name: string;
  maxMarks: number;
  weightage: number;
  deadline: string;
  category: 'internal' | 'practical' | 'external';
}

export interface MarksRecord {
  id: string;
  studentId: string;
  studentUsn: string;
  studentName: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  componentId: string;
  componentCode: ExamComponent['code'];
  componentName: string;
  academicYear: string;
  semester: number;
  section: string;
  marksObtained: number;
  maxMarks: number;
  attendanceStatus: 'present' | 'absent';
  status: MarkStatus;
  version: number;
  remarks?: string;
  enteredByUserId: string;
  enteredByName: string;
  approvalState: 'draft' | 'finalized' | 'admin_approved' | 'coe_published' | 'coe_revised';
  finalizedAt: string | null;
  updatedAt: string;
  currentHash: string;
  previousHash: string | null;
  teacherCorrectionAttemptsUsed: number;
  studentRevalRequestsUsed: number;
  locked: boolean;
}

export interface MarksVersionEntry {
  id: string;
  marksRecordId: string;
  version: number;
  marksObtained: number;
  maxMarks: number;
  status: MarkStatus;
  hash: string;
  previousHash: string | null;
  changedByUserId: string;
  changedByName: string;
  changedByRole: UserRole;
  approvedByUserId: string | null;
  approvedByName: string | null;
  reason: string;
  timestamp: string;
  stage: 'initial' | 'pre_publication_correction' | 'post_publication_correction' | 'publication_lock';
}

export interface StudentCorrectionRequest {
  id: string;
  studentId: string;
  studentUsn: string;
  studentName: string;
  marksRecordId: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  componentCode: string;
  componentName: string;
  existingMarks: number;
  claimedMarks: number;
  maxMarks: number;
  reason: CorrectionReason;
  explanation: string;
  attachmentNote?: string;
  status: CorrectionStatus;
  isPostPublication: boolean;
  teacherComments?: string;
  adminRemarks?: string;
  coeRemarks?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherCorrectionRecommendation {
  id: string;
  linkedStudentRequestId?: string;
  teacherId: string;
  teacherName: string;
  teacherIdentifier: string;
  studentId: string;
  studentUsn: string;
  studentName: string;
  marksRecordId: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  componentCode: string;
  componentName: string;
  originalMarks: number;
  proposedMarks: number;
  maxMarks: number;
  reason: CorrectionReason;
  explanation: string;
  attachmentNote?: string;
  flaggedForExtraReview: boolean;
  isPostPublication: boolean;
  attemptNumber: number;
  maxAttemptsAllowed: number;
  status: 'pending_admin' | 'returned_for_info' | 'approved' | 'rejected' | 'escalated_to_coe' | 'resolved';
  adminRemarks?: string;
  coeRemarks?: string;
  reviewedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  auditId: string;
  index: number;
  userId: string;
  userName: string;
  userRole: UserRole;
  action: string;
  studentId?: string;
  subjectId?: string;
  marksRecordId?: string;
  oldMarks?: number;
  newMarks?: number;
  reason: string;
  approvalIdentity?: string;
  previousRecordHash?: string | null;
  newRecordHash?: string | null;
  previousAuditHash: string;
  currentAuditHash: string;
  requestId: string;
  timestamp: string;
}

export interface ResultPublication {
  id: string;
  publicationCode: string;
  academicYear: string;
  semester: number;
  departmentId: string;
  status: 'draft_consolidated' | 'published' | 'superseded';
  publishedAt: string | null;
  publishedByName: string;
  recordCount: number;
  merkleLikeRootHash: string;
  signatureBase64: string;
  publicKeyFingerprint: string;
  marksheetIds: Record<string, string>; // studentId -> unique marksheet ID
  supersededById?: string;
}

export interface MarksheetRecord {
  marksheetId: string;
  publicationId: string;
  studentId: string;
  studentUsn: string;
  studentName: string;
  departmentName: string;
  courseName: string;
  academicYear: string;
  semester: number;
  section: string;
  issuedAt: string;
  version: number;
  status: 'official' | 'superseded';
  supersededBy?: string;
  sgpa: number;
  totalObtained: number;
  totalMax: number;
  percentage: number;
  overallStatus: 'PASS' | 'FAIL' | 'WITHHELD' | 'PROVISIONAL';
  recordRootHash: string;
  signatureBase64: string;
  publicKeyFingerprint: string;
}

export interface SecurityEvent {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  type:
    | 'failed_login'
    | 'rate_limit_hit'
    | 'unauthorized_access'
    | 'correction_limit_reached'
    | 'integrity_check_passed'
    | 'integrity_check_failed'
    | 'password_reset_requested'
    | 'password_reset_completed'
    | 'result_published'
    | 'admin_permission_change';
  message: string;
  actorLabel: string;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  userId?: string;
  roleTarget?: UserRole;
  title: string;
  message: string;
  category: 'marks' | 'correction' | 'publication' | 'security' | 'system';
  readBy: string[];
  createdAt: string;
}

export interface GradingRule {
  id: string;
  grade: string;
  minPercent: number;
  maxPercent: number;
  gradePoint: number;
  description: string;
}

export interface CorrectionPolicy {
  maxTeacherCorrectionAttempts: number;
  maxStudentRevalRequestsPerComponent: number;
  requireSupportingNoteForOther: boolean;
  allowAdminRoutinePrePubApproval: boolean;
  revalWindowOpen: boolean;
  internalMarksDeadline: string;
  endSemMarksDeadline: string;
  updatedAt: string;
  updatedByName: string;
}

export interface InstitutionSettings {
  name: string;
  shortName: string;
  tagline: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  copyrightText: string;
  enableDepartmentCoordinatorRole: boolean;
  activeCrestSvg?: string;
  activeSealSvg?: string;
}

export interface SmtpStatus {
  configured: boolean;
  host: string;
  port: string;
  fromName: string;
  maskedUser: string | null;
}

export interface VerificationResult {
  valid: boolean;
  marksheetId: string;
  signatureValid: boolean;
  hashMatchesRecord: boolean;
  publicationStatus: 'official' | 'superseded' | 'not_found';
  academicYear?: string;
  semester?: number;
  issuedAt?: string;
  supersededBy?: string;
  recordRootHash?: string;
  publicKeyFingerprint?: string;
  message: string;
}

export interface IntegrityReport {
  overallValid: boolean;
  checkedAt: string;
  marksRecordsChecked: number;
  marksHashMismatches: Array<{ recordId: string; subjectCode: string; expected: string; actual: string }>;
  auditEntriesChecked: number;
  auditChainIntact: boolean;
  brokenAuditIndex: number | null;
  publicationsChecked: number;
  invalidSignatures: string[];
  publicKeyFingerprint: string;
  tamperEvidenceNote: string;
}

export interface ConsolidatedSubjectRow {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  credits: number;
  ia1: number | null;
  ia2: number | null;
  ia3: number | null;
  assignment: number | null;
  lab: number | null;
  endSem: number | null;
  internalTotal: number;
  internalMax: number;
  externalTotal: number;
  externalMax: number;
  totalObtained: number;
  totalMax: number;
  percentage: number;
  grade: string;
  gradePoint: number;
  status: MarkStatus;
  hashShort: string;
}
