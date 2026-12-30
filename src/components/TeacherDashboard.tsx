import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  Users,
  BookOpen,
  Edit3,
  MessageSquareWarning,
  History,
  Lock,
} from 'lucide-react';
import {
  PREDEFINED_CORRECTION_REASONS,
  type CorrectionPolicy,
  type CorrectionReason,
  type ExamComponent,
  type InstitutionSettings,
  type MarksRecord,
  type NotificationItem,
  type StudentCorrectionRequest,
  type Subject,
  type TeacherCorrectionRecommendation,
  type UserPublic,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { DashboardShell, type NavItem } from './DashboardShell';
import { CorrectionStatusText, MarkStatusText } from './StatusText';

interface TeacherWorkspace {
  assignedSubjects: Subject[];
  assignedStudents: UserPublic[];
  marks: MarksRecord[];
  studentRequests: StudentCorrectionRequest[];
  recommendations: TeacherCorrectionRecommendation[];
  submissionHistory: MarksRecord[];
}

interface TeacherDashboardProps {
  user: UserPublic;
  institution: InstitutionSettings;
  components: ExamComponent[];
  policy: CorrectionPolicy;
  notifications: Array<NotificationItem & { read: boolean }>;
  onMarkRead: (id: string) => void;
  onLogout: () => void;
}

export function TeacherDashboard({
  user,
  institution,
  components,
  policy,
  notifications,
  onMarkRead,
  onLogout,
}: TeacherDashboardProps) {
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState<TeacherWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Marks entry state
  const [entrySubjectId, setEntrySubjectId] = useState('');
  const [entryComponentId, setEntryComponentId] = useState(components[0]?.id || 'cmp-ia1');
  const [entrySection, setEntrySection] = useState(user.assignedSections?.[0] || 'A');
  const [draftScores, setDraftScores] = useState<Record<string, { score: string; attendance: 'present' | 'absent' }>>({});
  const [confirmFinalize, setConfirmFinalize] = useState(false);

  // Teacher correction recommendation state
  const [recMarkId, setRecMarkId] = useState('');
  const [linkedStuReqId, setLinkedStuReqId] = useState<string | undefined>(undefined);
  const [proposedMarks, setProposedMarks] = useState('');
  const [recReason, setRecReason] = useState<CorrectionReason>('Data Entry Mistake');
  const [recExplanation, setRecExplanation] = useState('');
  const [recAttachment, setRecAttachment] = useState('');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<TeacherWorkspace>('/api/teacher/workspace');
      setData(res);
      if (res.assignedSubjects.length > 0 && !entrySubjectId) {
        setEntrySubjectId(res.assignedSubjects[0].id);
      }
      if (res.marks.length > 0 && !recMarkId) {
        const finalized = res.marks.find((m) => m.status !== 'draft');
        if (finalized) setRecMarkId(finalized.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load faculty workspace.');
    } finally {
      setLoading(false);
    }
  }, [entrySubjectId, recMarkId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Populate draft input map when subject/component changes
  useEffect(() => {
    if (!data || !entrySubjectId || !entryComponentId) return;
    const next: Record<string, { score: string; attendance: 'present' | 'absent' }> = {};
    for (const stu of data.assignedStudents.filter((s) => s.section === entrySection)) {
      const existing = data.marks.find(
        (m) => m.studentId === stu.id && m.subjectId === entrySubjectId && m.componentId === entryComponentId
      );
      next[stu.id] = {
        score: existing ? String(existing.marksObtained) : '',
        attendance: existing ? existing.attendanceStatus : 'present',
      };
    }
    setDraftScores(next);
  }, [data, entrySubjectId, entryComponentId, entrySection]);

  const activeComp = components.find((c) => c.id === entryComponentId);

  const handleSaveBatch = async (finalize: boolean) => {
    if (!data || !entrySubjectId || !activeComp) return;
    setError('');
    setNotice('');
    const eligibleStudents = data.assignedStudents.filter((s) => s.section === entrySection);
    const entries = eligibleStudents
      .filter((s) => {
        const existing = data.marks.find(
          (m) => m.studentId === s.id && m.subjectId === entrySubjectId && m.componentId === entryComponentId
        );
        return !(existing && existing.locked);
      })
      .map((s) => {
        const row = draftScores[s.id] || { score: '0', attendance: 'present' as const };
        return {
          studentId: s.id,
          marksObtained: row.attendance === 'absent' ? 0 : Number(row.score || 0),
          attendanceStatus: row.attendance,
        };
      });

    if (entries.length === 0) {
      setError('All marks in this selection are already finalized and locked.');
      return;
    }

    try {
      const res = await apiRequest<{ updatedCount: number; warnings: string[] }>('/api/teacher/marks', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: entrySubjectId,
          componentId: entryComponentId,
          section: entrySection,
          entries,
          finalize,
        }),
      });
      setConfirmFinalize(false);
      setNotice(
        finalize
          ? `Finalized and SHA-256 locked ${res.updatedCount} marks record(s).`
          : `Saved draft for ${res.updatedCount} marks record(s).`
      );
      await loadWorkspace();
    } catch (err: any) {
      setError(err?.message || 'Unable to save marks batch.');
    }
  };

  const handleSubmitRecommendation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recMarkId) return;
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ attemptsUsed: number; attemptsRemaining: number }>(
        '/api/teacher/correction-recommendations',
        {
          method: 'POST',
          body: JSON.stringify({
            marksRecordId: recMarkId,
            linkedStudentRequestId: linkedStuReqId,
            proposedMarks: Number(proposedMarks),
            reason: recReason,
            explanation: recExplanation,
            attachmentNote: recAttachment || undefined,
          }),
        }
      );
      setNotice(
        `Correction recommendation submitted (Attempt ${res.attemptsUsed}/${policy.maxTeacherCorrectionAttempts}; ${res.attemptsRemaining} remaining). Routed for approval.`
      );
      setProposedMarks('');
      setRecExplanation('');
      setRecAttachment('');
      setLinkedStuReqId(undefined);
      await loadWorkspace();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit recommendation.');
    }
  };

  const selectedRecMark = data?.marks.find((m) => m.id === recMarkId);

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    { id: 'subjects', label: 'My Subjects & Students', Icon: Users },
    { id: 'enter', label: 'Enter Marks', Icon: Edit3 },
    {
      id: 'corrections',
      label: 'Correction Requests',
      Icon: MessageSquareWarning,
      badge: data?.studentRequests.filter((r) => r.status === 'submitted' || r.status === 'under_teacher_review').length,
    },
    { id: 'history', label: 'Submission History', Icon: History },
  ];

  return (
    <DashboardShell
      user={user}
      institution={institution}
      navItems={navItems}
      activeTab={tab}
      onSelectTab={(nextTab) => {
        setTab(nextTab);
        setError('');
        setNotice('');
      }}
      notifications={notifications}
      onMarkNotificationRead={onMarkRead}
      onLogout={onLogout}
    >
      {error && (
        <div className="mb-5 px-4 py-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-5 px-4 py-2.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md">
          {notice}
        </div>
      )}

      {loading && !data ? (
        <div className="py-12 text-sm text-[#55657A]">Loading faculty workspace...</div>
      ) : data ? (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-serif text-2xl font-semibold text-[#0B1F3A]">{user.name}</h2>
                <p className="text-sm text-[#55657A]">
                  <span className="font-mono">{user.identifier}</span> · {user.departmentName} · Sections: {(user.assignedSections || []).join(', ')}
                </p>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Assigned Subjects</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#0B1F3A] mt-1">{data.assignedSubjects.length}</p>
                </div>
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Assigned Students</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#0B1F3A] mt-1">{data.assignedStudents.length}</p>
                </div>
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Finalized Records</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#1D5B9E] mt-1">
                    {data.marks.filter((m) => m.status !== 'draft').length}/{data.marks.length}
                  </p>
                </div>
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Pending Student Reviews</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-amber-800 mt-1">
                    {data.studentRequests.filter((r) => ['submitted', 'under_teacher_review'].includes(r.status)).length}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-[#DDE3EC] rounded-lg p-6">
                <h3 className="text-base font-semibold text-[#0B1F3A] mb-3">Quick Actions</h3>
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => setTab('enter')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Enter / Finalize Marks
                  </button>
                  <button
                    onClick={() => setTab('corrections')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#1D5B9E] bg-[#EBF2FA] rounded-md hover:bg-[#DCE8F6] cursor-pointer"
                  >
                    <MessageSquareWarning className="w-3.5 h-3.5" />
                    Review Student Requests
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'subjects' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {data.assignedSubjects.map((sub) => (
                  <div key={sub.id} className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                    <div className="flex items-center gap-2 text-[#1D5B9E] text-xs font-mono mb-1">
                      <BookOpen className="w-3.5 h-3.5" />
                      {sub.code}
                    </div>
                    <h3 className="font-semibold text-[#0B1F3A]">{sub.name}</h3>
                    <p className="text-xs text-[#55657A] mt-1">Semester {sub.semester} · {sub.credits} credits</p>
                  </div>
                ))}
              </div>
              <div className="bg-white border border-[#DDE3EC] rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-[#DDE3EC]">
                  <h3 className="text-sm font-semibold text-[#0B1F3A]">Assigned Students (Server-Scoped)</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-[#F4F6F9] text-xs font-semibold text-[#55657A] border-b border-[#DDE3EC]">
                      <tr>
                        <th className="px-4 py-3">USN</th>
                        <th className="px-4 py-3">Name</th>
                        <th className="px-4 py-3">Email</th>
                        <th className="px-4 py-3">Semester / Section</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF2F6]">
                      {data.assignedStudents.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-3 font-mono text-xs">{s.identifier}</td>
                          <td className="px-4 py-3 font-medium text-[#0B1F3A]">{s.name}</td>
                          <td className="px-4 py-3 text-[#55657A]">{s.email}</td>
                          <td className="px-4 py-3 text-xs">Sem {s.semester} · Sec {s.section}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'enter' && (
            <div className="space-y-5">
              <div className="bg-white border border-[#DDE3EC] rounded-lg p-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="t-sub" className="block text-xs font-medium text-[#0B1F3A] mb-1">Assigned Subject</label>
                  <select
                    id="t-sub"
                    value={entrySubjectId}
                    onChange={(e) => setEntrySubjectId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {data.assignedSubjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="t-cmp" className="block text-xs font-medium text-[#0B1F3A] mb-1">Examination Component</label>
                  <select
                    id="t-cmp"
                    value={entryComponentId}
                    onChange={(e) => setEntryComponentId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {components.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} (Max {c.maxMarks})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="t-sec" className="block text-xs font-medium text-[#0B1F3A] mb-1">Section</label>
                  <select
                    id="t-sec"
                    value={entrySection}
                    onChange={(e) => setEntrySection(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {(user.assignedSections || ['A']).map((sec) => (
                      <option key={sec} value={sec}>Section {sec}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="bg-white border border-[#DDE3EC] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-[#F4F6F9] text-xs font-semibold text-[#55657A] border-b border-[#DDE3EC]">
                      <tr>
                        <th className="px-4 py-3">USN</th>
                        <th className="px-4 py-3">Student</th>
                        <th className="px-4 py-3">Attendance</th>
                        <th className="px-4 py-3 text-right">Marks / {activeComp?.maxMarks}</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF2F6]">
                      {data.assignedStudents
                        .filter((s) => s.section === entrySection)
                        .map((stu) => {
                          const existing = data.marks.find(
                            (m) => m.studentId === stu.id && m.subjectId === entrySubjectId && m.componentId === entryComponentId
                          );
                          const locked = Boolean(existing?.locked);
                          const row = draftScores[stu.id] || { score: '', attendance: 'present' };
                          return (
                            <tr key={stu.id}>
                              <td className="px-4 py-3 font-mono text-xs">{stu.identifier}</td>
                              <td className="px-4 py-3 font-medium text-[#0B1F3A]">{stu.name}</td>
                              <td className="px-4 py-3">
                                <select
                                  disabled={locked}
                                  value={row.attendance}
                                  onChange={(e) =>
                                    setDraftScores((prev) => ({
                                      ...prev,
                                      [stu.id]: {
                                        score: e.target.value === 'absent' ? '0' : row.score,
                                        attendance: e.target.value as 'present' | 'absent',
                                      },
                                    }))
                                  }
                                  className="px-2 py-1 text-xs border border-[#DDE3EC] rounded bg-white disabled:bg-[#F4F6F9]"
                                >
                                  <option value="present">Present</option>
                                  <option value="absent">Absent</option>
                                </select>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <input
                                  type="number"
                                  disabled={locked || row.attendance === 'absent'}
                                  min={0}
                                  max={activeComp?.maxMarks || 100}
                                  step="0.5"
                                  value={row.attendance === 'absent' ? '0' : row.score}
                                  onChange={(e) =>
                                    setDraftScores((prev) => ({
                                      ...prev,
                                      [stu.id]: { ...row, score: e.target.value },
                                    }))
                                  }
                                  aria-label={`Marks for ${stu.name}`}
                                  className="w-24 px-2.5 py-1.5 text-sm font-mono text-right border border-[#DDE3EC] rounded bg-white disabled:bg-[#F4F6F9] disabled:text-[#55657A]"
                                />
                              </td>
                              <td className="px-4 py-3">
                                {existing ? (
                                  <MarkStatusText status={existing.status} />
                                ) : (
                                  <span className="text-xs text-[#55657A]">Not entered</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>

                <div className="p-4 border-t border-[#DDE3EC] bg-[#F9FBFD] flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-[#55657A] flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    Finalizing computes a SHA-256 hash and locks records against direct edits.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void handleSaveBatch(false)}
                      className="px-4 py-2 text-xs font-medium text-[#0B1F3A] bg-white border border-[#DDE3EC] rounded-md hover:bg-[#F4F6F9] cursor-pointer"
                    >
                      Save Draft
                    </button>
                    {!confirmFinalize ? (
                      <button
                        onClick={() => setConfirmFinalize(true)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer"
                      >
                        Review &amp; Finalize
                      </button>
                    ) : (
                      <button
                        onClick={() => void handleSaveBatch(true)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#1D5B9E] rounded-md hover:bg-[#164A82] cursor-pointer"
                      >
                        Confirm Lock &amp; Finalize
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'corrections' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleSubmitRecommendation}
                className="lg:col-span-5 bg-white border border-[#DDE3EC] rounded-lg p-6 space-y-4 h-fit"
              >
                <div>
                  <h2 className="text-lg font-semibold text-[#0B1F3A]">Submit Correction Recommendation</h2>
                  <p className="text-xs text-[#55657A] mt-0.5">
                    Max {policy.maxTeacherCorrectionAttempts} recommendations per finalized record. Existing marks are read-only.
                  </p>
                </div>

                <div>
                  <label htmlFor="rec-mark" className="block text-xs font-medium text-[#0B1F3A] mb-1">Finalized Marks Record</label>
                  <select
                    id="rec-mark"
                    value={recMarkId}
                    onChange={(e) => setRecMarkId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {data.marks
                      .filter((m) => m.status !== 'draft')
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.studentUsn} · {m.subjectCode} {m.componentCode} ({m.marksObtained}/{m.maxMarks})
                        </option>
                      ))}
                  </select>
                </div>

                {selectedRecMark && (
                  <div className="grid grid-cols-2 gap-3 bg-[#F4F6F9] p-3 rounded-md text-xs">
                    <div>
                      <span className="text-[#55657A]">Existing (locked)</span>
                      <p className="font-mono font-semibold text-[#0B1F3A] text-sm mt-0.5">
                        {selectedRecMark.marksObtained} / {selectedRecMark.maxMarks}
                      </p>
                    </div>
                    <div>
                      <span className="text-[#55657A]">Attempts Remaining</span>
                      <p className="font-mono font-semibold text-[#1D5B9E] text-sm mt-0.5">
                        {Math.max(0, policy.maxTeacherCorrectionAttempts - selectedRecMark.teacherCorrectionAttemptsUsed)} / {policy.maxTeacherCorrectionAttempts}
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="rec-prop" className="block text-xs font-medium text-[#0B1F3A] mb-1">Proposed Corrected Marks</label>
                  <input
                    id="rec-prop"
                    type="number"
                    required
                    min={0}
                    max={selectedRecMark?.maxMarks || 100}
                    step="0.5"
                    value={proposedMarks}
                    onChange={(e) => setProposedMarks(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#DDE3EC] rounded-md"
                  />
                </div>

                <div>
                  <label htmlFor="rec-reason" className="block text-xs font-medium text-[#0B1F3A] mb-1">Predefined Reason</label>
                  <select
                    id="rec-reason"
                    value={recReason}
                    onChange={(e) => setRecReason(e.target.value as CorrectionReason)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {PREDEFINED_CORRECTION_REASONS.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="rec-exp" className="block text-xs font-medium text-[#0B1F3A] mb-1">Mandatory Explanation</label>
                  <textarea
                    id="rec-exp"
                    required
                    minLength={10}
                    rows={3}
                    value={recExplanation}
                    onChange={(e) => setRecExplanation(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md"
                  />
                </div>

                <div>
                  <label htmlFor="rec-doc" className="block text-xs font-medium text-[#0B1F3A] mb-1">Supporting Sheet Reference</label>
                  <input
                    id="rec-doc"
                    type="text"
                    value={recAttachment}
                    onChange={(e) => setRecAttachment(e.target.value)}
                    placeholder="e.g. Evaluation sheet #14"
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer"
                >
                  Submit Recommendation
                </button>
              </form>

              <div className="lg:col-span-7 space-y-5">
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-6">
                  <h3 className="text-base font-semibold text-[#0B1F3A] mb-3">Incoming Student Requests</h3>
                  {data.studentRequests.length === 0 ? (
                    <p className="text-xs text-[#55657A]">No student requests assigned.</p>
                  ) : (
                    <div className="divide-y divide-[#EEF2F6]">
                      {data.studentRequests.map((sr) => (
                        <div key={sr.id} className="py-3.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-[#0B1F3A]">
                              {sr.id} · {sr.studentUsn} ({sr.subjectCode} {sr.componentCode})
                            </p>
                            <CorrectionStatusText status={sr.status} />
                          </div>
                          <p className="text-xs text-[#55657A]">
                            Current {sr.existingMarks} → Claimed {sr.claimedMarks} · {sr.reason}
                          </p>
                          <p className="text-xs text-[#0B1F3A]">{sr.explanation}</p>
                          {['submitted', 'under_teacher_review'].includes(sr.status) && (
                            <button
                              type="button"
                              onClick={() => {
                                setRecMarkId(sr.marksRecordId);
                                setLinkedStuReqId(sr.id);
                                setProposedMarks(String(sr.claimedMarks));
                                setRecReason(sr.reason);
                              }}
                              className="text-xs font-medium text-[#1D5B9E] hover:underline cursor-pointer"
                            >
                              Load into recommendation form →
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-[#DDE3EC] rounded-lg p-6">
                  <h3 className="text-base font-semibold text-[#0F2140] mb-3">My Submitted Recommendations</h3>
                  {data.recommendations.length === 0 ? (
                    <p className="text-xs text-[#55657A]">You have not submitted any correction recommendations yet.</p>
                  ) : (
                    <div className="divide-y divide-[#EEF2F6]">
                      {data.recommendations.map((rec) => (
                        <div key={rec.id} className="py-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F2140]">
                              {rec.id} · {rec.studentUsn} · {rec.subjectCode} {rec.componentCode}
                            </span>
                            <CorrectionStatusText status={rec.status} />
                          </div>
                          <p className="text-[#55657A]">
                            {rec.originalMarks} → {rec.proposedMarks} · Attempt {rec.attemptNumber}/{rec.maxAttemptsAllowed} · {rec.reason}
                          </p>
                          {rec.adminRemarks && (
                            <p className="text-[#55657A]">Admin note: {rec.adminRemarks}</p>
                          )}
                          {rec.coeRemarks && (
                            <p className="text-[#0F2140]">COE note: {rec.coeRemarks}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="bg-white border border-[#DDE3EC] rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-[#DDE3EC]">
                <h2 className="text-base font-semibold text-[#0B1F3A]">Marks Submission &amp; Version History</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#F4F6F9] text-xs font-semibold text-[#55657A] border-b border-[#DDE3EC]">
                    <tr>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Subject / Component</th>
                      <th className="px-4 py-3 text-right">Score</th>
                      <th className="px-4 py-3 text-right">Ver</th>
                      <th className="px-4 py-3">SHA-256 Hash</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F6]">
                    {data.submissionHistory.map((m) => (
                      <tr key={m.id}>
                        <td className="px-4 py-3 font-mono text-xs">{m.studentUsn}</td>
                        <td className="px-4 py-3 text-xs">{m.subjectCode} · {m.componentCode}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{m.marksObtained}/{m.maxMarks}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs">v{m.version}</td>
                        <td className="px-4 py-3 font-mono text-xs text-[#55657A]">{m.currentHash.slice(0, 16)}...</td>
                        <td className="px-4 py-3"><MarkStatusText status={m.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : null}
    </DashboardShell>
  );
}
