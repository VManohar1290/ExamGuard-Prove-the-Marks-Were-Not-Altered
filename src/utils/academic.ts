import type {
  ConsolidatedSubjectRow,
  GradingRule,
  MarksRecord,
  Subject,
} from '../../shared/types';

export const DEFAULT_GRADING_RULES: GradingRule[] = [
  { id: 'gr-o', grade: 'O', minPercent: 90, maxPercent: 100, gradePoint: 10, description: 'Outstanding' },
  { id: 'gr-ap', grade: 'A+', minPercent: 80, maxPercent: 89.99, gradePoint: 9, description: 'Excellent' },
  { id: 'gr-a', grade: 'A', minPercent: 70, maxPercent: 79.99, gradePoint: 8, description: 'Very Good' },
  { id: 'gr-bp', grade: 'B+', minPercent: 60, maxPercent: 69.99, gradePoint: 7, description: 'Good' },
  { id: 'gr-b', grade: 'B', minPercent: 50, maxPercent: 59.99, gradePoint: 6, description: 'Above Average' },
  { id: 'gr-c', grade: 'C', minPercent: 40, maxPercent: 49.99, gradePoint: 5, description: 'Pass' },
  { id: 'gr-f', grade: 'F', minPercent: 0, maxPercent: 39.99, gradePoint: 0, description: 'Fail / Reappear' },
];

export function computePercentage(obtained: number, max: number): number {
  if (!Number.isFinite(obtained) || !Number.isFinite(max) || max <= 0) {
    return 0;
  }
  const pct = (obtained / max) * 100;
  return Math.round(pct * 100) / 100;
}

export function resolveGrade(
  percentage: number,
  rules: GradingRule[] = DEFAULT_GRADING_RULES
): { grade: string; gradePoint: number; description: string } {
  const sorted = [...rules].sort((a, b) => b.minPercent - a.minPercent);
  const clamped = Math.max(0, Math.min(100, percentage));
  for (const rule of sorted) {
    if (clamped >= rule.minPercent) {
      return { grade: rule.grade, gradePoint: rule.gradePoint, description: rule.description };
    }
  }
  return { grade: 'F', gradePoint: 0, description: 'Fail / Reappear' };
}

export function validateMarksEntry(
  marks: number,
  maxMarks: number,
  attendanceStatus: 'present' | 'absent'
): { valid: boolean; error?: string } {
  if (attendanceStatus === 'absent') {
    return marks === 0
      ? { valid: true }
      : { valid: false, error: 'Marks must be 0 when attendance is marked Absent.' };
  }
  if (!Number.isFinite(marks) || Number.isNaN(marks)) {
    return { valid: false, error: 'Marks must be a valid number.' };
  }
  if (marks < 0) {
    return { valid: false, error: 'Marks cannot be negative.' };
  }
  if (marks > maxMarks) {
    return { valid: false, error: `Marks cannot exceed maximum (${maxMarks}).` };
  }
  const decimals = marks.toString().split('.')[1];
  if (decimals && decimals.length > 2) {
    return { valid: false, error: 'Maximum 2 decimal places permitted.' };
  }
  return { valid: true };
}

export function consolidateStudentSubjects(
  records: MarksRecord[],
  subjects: Subject[],
  rules: GradingRule[] = DEFAULT_GRADING_RULES
): {
  rows: ConsolidatedSubjectRow[];
  totalObtained: number;
  totalMax: number;
  percentage: number;
  sgpa: number;
  overallStatus: 'PASS' | 'FAIL' | 'WITHHELD' | 'PROVISIONAL';
} {
  const rows: ConsolidatedSubjectRow[] = [];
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

    const findScore = (code: string) => {
      const rec = subRecords.find((r) => r.componentCode === code);
      return rec ? rec.marksObtained : null;
    };

    const internalRecords = subRecords.filter((r) =>
      ['IA1', 'IA2', 'IA3', 'ASG', 'LAB'].includes(r.componentCode)
    );
    const externalRecords = subRecords.filter((r) => r.componentCode === 'END');

    const internalTotal = Math.round(internalRecords.reduce((s, r) => s + r.marksObtained, 0) * 100) / 100;
    const internalMax = internalRecords.reduce((s, r) => s + r.maxMarks, 0);
    const externalTotal = Math.round(externalRecords.reduce((s, r) => s + r.marksObtained, 0) * 100) / 100;
    const externalMax = externalRecords.reduce((s, r) => s + r.maxMarks, 0);
    const totalObtained = Math.round((internalTotal + externalTotal) * 100) / 100;
    const totalMax = internalMax + externalMax;
    const pct = computePercentage(totalObtained, totalMax);
    const { grade, gradePoint } = resolveGrade(pct, rules);

    const anyWithheld = subRecords.some((r) => r.status === 'withheld' || r.status === 'malpractice');
    const anyDraft = subRecords.some((r) => r.status === 'draft');
    const anyFinalizedOnly = subRecords.some((r) => r.status === 'finalized');
    const anyAbsent = subRecords.some((r) => r.status === 'absent');

    let status: ConsolidatedSubjectRow['status'] = 'published';
    if (anyWithheld) {
      status = 'withheld';
      hasWithheld = true;
    } else if (anyDraft) {
      status = 'draft';
      hasDraft = true;
    } else if (anyFinalizedOnly) {
      status = 'finalized';
      hasDraft = true;
    } else if (anyAbsent && grade === 'F') {
      status = 'absent';
    }

    if (grade === 'F' && !anyWithheld) {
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
      ia1: findScore('IA1'),
      ia2: findScore('IA2'),
      ia3: findScore('IA3'),
      assignment: findScore('ASG'),
      lab: findScore('LAB'),
      endSem: findScore('END'),
      internalTotal,
      internalMax,
      externalTotal,
      externalMax,
      totalObtained,
      totalMax,
      percentage: pct,
      grade: anyWithheld ? 'W' : grade,
      gradePoint: anyWithheld ? 0 : gradePoint,
      status,
      hashShort: latest?.currentHash ? latest.currentHash.slice(0, 12) : 'pending',
    });
  }

  const sgpa = totalCredits > 0 ? Math.round((weightedPoints / totalCredits) * 100) / 100 : 0;
  const percentage = computePercentage(grandObtained, grandMax);
  const overallStatus = hasWithheld
    ? 'WITHHELD'
    : hasDraft
      ? 'PROVISIONAL'
      : hasFail
        ? 'FAIL'
        : 'PASS';

  return {
    rows,
    totalObtained: Math.round(grandObtained * 100) / 100,
    totalMax: grandMax,
    percentage,
    sgpa,
    overallStatus,
  };
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  // Guard against spreadsheet formula injection
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function formatMarkStatusLabel(status: MarksRecord['status']): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'finalized':
      return 'Provisional (Finalized)';
    case 'published':
      return 'Official Published';
    case 'withheld':
      return 'Withheld';
    case 'absent':
      return 'Absent';
    case 'malpractice':
      return 'Under Review';
    case 'supplementary':
      return 'Supplementary';
    default:
      return status;
  }
}

export function formatCorrectionStatusLabel(status: string): string {
  const map: Record<string, string> = {
    submitted: 'Submitted',
    under_teacher_review: 'Under Teacher Review',
    returned_for_info: 'Returned for Info',
    forwarded_to_admin: 'Forwarded to Admin',
    pending_admin: 'Pending Admin Review',
    approved: 'Approved',
    rejected: 'Rejected',
    escalated_to_coe: 'Escalated to COE',
    resolved: 'Resolved',
    awaiting_post_publication_review: 'Awaiting Post-Pub Review',
  };
  return map[status] || status;
}
