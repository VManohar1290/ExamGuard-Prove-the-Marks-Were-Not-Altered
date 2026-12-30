import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePercentage,
  consolidateStudentSubjects,
  escapeCsvCell,
  resolveGrade,
  validateMarksEntry,
} from './academic';
import type { MarksRecord, Subject } from '../../shared/types';

test('percentage and grade resolution follow institutional boundaries', () => {
  assert.equal(computePercentage(85, 100), 85);
  assert.equal(computePercentage(19, 25), 76);
  assert.equal(computePercentage(0, 0), 0);

  assert.equal(resolveGrade(92).grade, 'O');
  assert.equal(resolveGrade(82).grade, 'A+');
  assert.equal(resolveGrade(72).grade, 'A');
  assert.equal(resolveGrade(39).grade, 'F');
  assert.equal(resolveGrade(100).gradePoint, 10);
});

test('marks validation rejects negative, overflow, excessive decimals, and non-zero absent entries', () => {
  assert.equal(validateMarksEntry(20, 25, 'present').valid, true);
  assert.equal(validateMarksEntry(-1, 25, 'present').valid, false);
  assert.equal(validateMarksEntry(26, 25, 'present').valid, false);
  assert.equal(validateMarksEntry(12.345, 25, 'present').valid, false);
  assert.equal(validateMarksEntry(0, 100, 'absent').valid, true);
  assert.equal(validateMarksEntry(15, 100, 'absent').valid, false);
});

test('consolidateStudentSubjects computes SGPA and detects provisional vs published status', () => {
  const subjects: Subject[] = [
    { id: 's1', code: 'CS1', name: 'DBMS', departmentId: 'd1', courseId: 'c1', semester: 5, credits: 4, internalWeight: 50, externalWeight: 50 },
    { id: 's2', code: 'CS2', name: 'OS', departmentId: 'd1', courseId: 'c1', semester: 5, credits: 2, internalWeight: 50, externalWeight: 50 },
  ];
  const makeRec = (subjectId: string, code: 'IA1' | 'END', val: number, max: number, status: MarksRecord['status']): MarksRecord => ({
    id: `${subjectId}-${code}`,
    studentId: 'stu-1',
    studentUsn: '1BM22CS001',
    studentName: 'Test',
    subjectId,
    subjectCode: subjectId,
    subjectName: subjectId,
    componentId: code,
    componentCode: code,
    componentName: code,
    academicYear: '2026-27',
    semester: 5,
    section: 'A',
    marksObtained: val,
    maxMarks: max,
    attendanceStatus: 'present',
    status,
    version: 1,
    enteredByUserId: 't1',
    enteredByName: 'Teacher',
    approvalState: status === 'published' ? 'coe_published' : 'finalized',
    finalizedAt: '2026-11-28T00:00:00Z',
    updatedAt: '2026-11-28T00:00:00Z',
    currentHash: 'abcdef1234567890',
    previousHash: null,
    teacherCorrectionAttemptsUsed: 0,
    studentRevalRequestsUsed: 0,
    locked: true,
  });

  const published = consolidateStudentSubjects(
    [makeRec('s1', 'END', 90, 100, 'published'), makeRec('s2', 'END', 75, 100, 'published')],
    subjects
  );
  // (10*4 + 8*2) / 6 = 56/6 = 9.33
  assert.equal(published.sgpa, 9.33);
  assert.equal(published.overallStatus, 'PASS');

  const provisional = consolidateStudentSubjects(
    [makeRec('s1', 'END', 90, 100, 'finalized')],
    subjects
  );
  assert.equal(provisional.overallStatus, 'PROVISIONAL');
});

test('escapeCsvCell neutralizes formula injection and escapes quotes', () => {
  assert.equal(escapeCsvCell('=CMD|calc'), "'=CMD|calc");
  assert.equal(escapeCsvCell('Normal "Text", here'), '"Normal ""Text"", here"');
});
