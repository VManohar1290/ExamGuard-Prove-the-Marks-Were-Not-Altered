import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  User,
  ClipboardList,
  FileCheck,
  MessageSquarePlus,
  Download,
  QrCode,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  PREDEFINED_CORRECTION_REASONS,
  type ConsolidatedSubjectRow,
  type CorrectionPolicy,
  type CorrectionReason,
  type InstitutionSettings,
  type MarksheetRecord,
  type MarksRecord,
  type NotificationItem,
  type StudentCorrectionRequest,
  type UserPublic,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { DashboardShell, type NavItem } from './DashboardShell';
import { CorrectionStatusText, MarkStatusText } from './StatusText';
import { generateMarksheetPdf } from '../utils/pdfMarksheet';
import { consolidateStudentSubjects } from '../utils/academic';

interface StudentRecordsPayload {
  semesters: number[];
  selectedSemester: number;
  marks: MarksRecord[];
  allMarks: MarksRecord[];
  consolidated: {
    rows: ConsolidatedSubjectRow[];
    totalObtained: number;
    totalMax: number;
    percentage: number;
    sgpa: number;
    overallStatus: 'PASS' | 'FAIL' | 'WITHHELD' | 'PROVISIONAL';
  };
  requests: StudentCorrectionRequest[];
  marksheets: MarksheetRecord[];
}

interface StudentDashboardProps {
  user: UserPublic;
  institution: InstitutionSettings;
  subjects: Array<{ id: string; code: string; name: string; semester: number; credits: number; departmentId: string; courseId: string; internalWeight: number; externalWeight: number }>;
  policy: CorrectionPolicy | null;
  notifications: Array<NotificationItem & { read: boolean }>;
  onMarkRead: (id: string) => void;
  onLogout: () => void;
  onOpenVerify: (id: string) => void;
}

export function StudentDashboard({
  user,
  institution,
  subjects,
  policy,
  notifications,
  onMarkRead,
  onLogout,
  onOpenVerify,
}: StudentDashboardProps) {
  const [tab, setTab] = useState('overview');
  const [semester, setSemester] = useState(user.semester || 5);
  const [data, setData] = useState<StudentRecordsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Correction request form state
  const [selectedMarkId, setSelectedMarkId] = useState('');
  const [claimedMarks, setClaimedMarks] = useState('');
  const [reason, setReason] = useState<CorrectionReason>('Calculation Error');
  const [explanation, setExplanation] = useState('');
  const [attachmentNote, setAttachmentNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fetchRecords = useCallback(async (targetSem: number) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<StudentRecordsPayload>(`/api/student/records?semester=${targetSem}`);
      setData(res);
      if (res.marks.length > 0 && !selectedMarkId) {
        const eligible = res.marks.find((m) => m.studentRevalRequestsUsed === 0) || res.marks[0];
        setSelectedMarkId(eligible.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load academic records.');
    } finally {
      setLoading(false);
    }
  }, [selectedMarkId]);

  useEffect(() => {
    void fetchRecords(semester);
  }, [semester, fetchRecords]);

  const selectedMark = data?.marks.find((m) => m.id === selectedMarkId);

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMark) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/student/correction-requests', {
        method: 'POST',
        body: JSON.stringify({
          marksRecordId: selectedMark.id,
          claimedMarks: Number(claimedMarks),
          reason,
          explanation,
          attachmentNote: attachmentNote || undefined,
        }),
      });
      setNotice('Correction / revaluation request submitted and routed to your faculty advisor.');
      setClaimedMarks('');
      setExplanation('');
      setAttachmentNote('');
      await fetchRecords(semester);
    } catch (err: any) {
      setError(err?.message || 'Unable to submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadPdf = async (ms: MarksheetRecord) => {
    if (!data) return;
    const msMarks = data.allMarks.filter((m) => m.semester === ms.semester);
    const msSubjects = subjects.filter((s) => s.semester === ms.semester);
    const cons = consolidateStudentSubjects(msMarks, msSubjects);
    await generateMarksheetPdf({
      marksheet: ms,
      rows: cons.rows,
      institution,
    });
  };

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    { id: 'marks', label: 'My Marks', Icon: ClipboardList },
    { id: 'results', label: 'Semester Results', Icon: FileCheck },
    { id: 'requests', label: 'Correction Requests', Icon: MessageSquarePlus, badge: data?.requests.filter((r) => !['approved', 'rejected', 'resolved'].includes(r.status)).length },
    { id: 'marksheets', label: 'Download Marksheet', Icon: Download },
    { id: 'profile', label: 'My Profile', Icon: User },
  ];

  const chartData =
    data?.consolidated.rows.map((r) => ({
      code: r.subjectCode,
      percentage: r.percentage,
    })) || [];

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
        <div className="py-12 text-sm text-[#55657A]">Loading your academic records...</div>
      ) : data ? (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-2xl font-semibold text-[#0B1F3A]">Welcome, {user.name}</h2>
                  <p className="text-sm text-[#55657A]">
                    <span className="font-mono">{user.identifier}</span> · {user.course} · Semester {semester} · Section {user.section}
                  </p>
                </div>
                <select
                  aria-label="Select semester"
                  value={semester}
                  onChange={(e) => setSemester(Number(e.target.value))}
                  className="px-3 py-2 text-sm bg-white border border-[#DDE3EC] rounded-md text-[#0B1F3A]"
                >
                  {data.semesters.map((s) => (
                    <option key={s} value={s}>Semester {s}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Semester SGPA</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#0B1F3A] mt-1">
                    {data.consolidated.sgpa.toFixed(2)}
                  </p>
                </div>
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Aggregate Score</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#0B1F3A] mt-1">
                    {data.consolidated.percentage}%
                  </p>
                </div>
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Result Status</p>
                  <p className="text-lg font-semibold text-[#0B1F3A] mt-2">
                    {data.consolidated.overallStatus}
                  </p>
                </div>
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                  <p className="text-xs text-[#55657A]">Open Requests</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#1D5B9E] mt-1">
                    {data.requests.filter((r) => !['approved', 'rejected', 'resolved'].includes(r.status)).length}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-[#DDE3EC] rounded-lg p-6">
                <h3 className="text-base font-semibold text-[#0B1F3A] mb-4">Subject Performance (%)</h3>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="code" tick={{ fill: '#55657A', fontSize: 12 }} />
                      <YAxis domain={[0, 100]} tick={{ fill: '#55657A', fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="percentage" fill="#1D5B9E" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {(tab === 'marks' || tab === 'results') && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold text-[#0B1F3A]">
                    {tab === 'marks' ? 'Component-Wise Marks Breakdown' : 'Consolidated Semester Results'}
                  </h2>
                  <p className="text-xs text-[#55657A]">
                    Semester {semester} · Students can view only their own verified records.
                  </p>
                </div>
                <select
                  aria-label="Filter semester"
                  value={semester}
                  onChange={(e) => setSemester(Number(e.target.value))}
                  className="px-3 py-2 text-sm bg-white border border-[#DDE3EC] rounded-md text-[#0B1F3A]"
                >
                  {data.semesters.map((s) => (
                    <option key={s} value={s}>Semester {s}</option>
                  ))}
                </select>
              </div>

              <div className="bg-white border border-[#DDE3EC] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-[#F4F6F9] text-xs font-semibold text-[#55657A] border-b border-[#DDE3EC]">
                      <tr>
                        <th className="px-4 py-3">Subject</th>
                        <th className="px-4 py-3 text-right">IA1</th>
                        <th className="px-4 py-3 text-right">IA2</th>
                        <th className="px-4 py-3 text-right">IA3</th>
                        <th className="px-4 py-3 text-right">Asg</th>
                        <th className="px-4 py-3 text-right">Lab</th>
                        <th className="px-4 py-3 text-right">End-Sem</th>
                        <th className="px-4 py-3 text-right">Total</th>
                        <th className="px-4 py-3 text-right">Grade</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF2F6]">
                      {data.consolidated.rows.map((r) => (
                        <tr key={r.subjectId} className="hover:bg-[#F9FBFD]">
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#0B1F3A]">{r.subjectName}</p>
                            <p className="text-xs font-mono text-[#55657A]">{r.subjectCode} · {r.credits} cr · #{r.hashShort}</p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{r.ia1 ?? '—'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{r.ia2 ?? '—'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{r.ia3 ?? '—'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{r.assignment ?? '—'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{r.lab ?? '—'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{r.endSem ?? '—'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0B1F3A]">
                            {r.totalObtained}/{r.totalMax}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-[#0B1F3A]">{r.grade}</td>
                          <td className="px-4 py-3"><MarkStatusText status={r.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'requests' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleSubmitCorrection}
                className="lg:col-span-5 bg-white border border-[#DDE3EC] rounded-lg p-6 space-y-4 h-fit"
              >
                <div>
                  <h2 className="text-lg font-semibold text-[#0F2140]">Submit Correction Request</h2>
                  <p className="text-xs text-[#55657A] mt-0.5">
                    Policy allows up to {policy?.maxStudentRevalRequestsPerComponent ?? 1} revaluation request{(policy?.maxStudentRevalRequestsPerComponent ?? 1) === 1 ? '' : 's'} per component per window{policy && !policy.revalWindowOpen ? ' (window currently closed)' : ''}.
                  </p>
                </div>

                <div>
                  <label htmlFor="stu-mark-select" className="block text-xs font-medium text-[#0B1F3A] mb-1">
                    Subject &amp; Component
                  </label>
                  <select
                    id="stu-mark-select"
                    value={selectedMarkId}
                    onChange={(e) => setSelectedMarkId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {data.marks.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.subjectCode} · {m.componentCode} — {m.marksObtained}/{m.maxMarks}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedMark && (
                  <div className="grid grid-cols-2 gap-3 bg-[#F4F6F9] p-3 rounded-md text-xs">
                    <div>
                      <span className="text-[#55657A]">Existing Marks (read-only)</span>
                      <p className="font-mono font-semibold text-[#0B1F3A] text-sm mt-0.5">
                        {selectedMark.marksObtained} / {selectedMark.maxMarks}
                      </p>
                    </div>
                    <div>
                      <span className="text-[#55657A]">Requests Used</span>
                      <p className="font-mono font-semibold text-[#0F2140] text-sm mt-0.5">
                        {selectedMark.studentRevalRequestsUsed} / {policy?.maxStudentRevalRequestsPerComponent ?? 1}
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="stu-claimed" className="block text-xs font-medium text-[#0B1F3A] mb-1">
                    Claimed Correct Marks
                  </label>
                  <input
                    id="stu-claimed"
                    type="number"
                    required
                    min={0}
                    max={selectedMark?.maxMarks || 100}
                    step="0.5"
                    value={claimedMarks}
                    onChange={(e) => setClaimedMarks(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#DDE3EC] rounded-md"
                  />
                </div>

                <div>
                  <label htmlFor="stu-reason" className="block text-xs font-medium text-[#0B1F3A] mb-1">
                    Predefined Reason
                  </label>
                  <select
                    id="stu-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value as CorrectionReason)}
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
                  >
                    {PREDEFINED_CORRECTION_REASONS.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="stu-exp" className="block text-xs font-medium text-[#0B1F3A] mb-1">
                    Explanation
                  </label>
                  <textarea
                    id="stu-exp"
                    required
                    rows={3}
                    minLength={10}
                    value={explanation}
                    onChange={(e) => setExplanation(e.target.value)}
                    placeholder="Describe the discrepancy clearly (min 10 characters)..."
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md"
                  />
                </div>

                <div>
                  <label htmlFor="stu-doc" className="block text-xs font-medium text-[#0B1F3A] mb-1">
                    Supporting Document Reference (optional)
                  </label>
                  <input
                    id="stu-doc"
                    type="text"
                    value={attachmentNote}
                    onChange={(e) => setAttachmentNote(e.target.value)}
                    placeholder="e.g. Evaluated booklet scan #42"
                    className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || !selectedMark}
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Submitting...' : 'Submit Revaluation Request'}
                </button>
              </form>

              <div className="lg:col-span-7 bg-white border border-[#DDE3EC] rounded-lg p-6">
                <h2 className="text-lg font-semibold text-[#0B1F3A] mb-4">Request Tracking</h2>
                {data.requests.length === 0 ? (
                  <p className="text-sm text-[#55657A]">You have not submitted any correction requests yet.</p>
                ) : (
                  <div className="divide-y divide-[#EEF2F6]">
                    {data.requests.map((r) => (
                      <div key={r.id} className="py-4 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-[#0B1F3A]">
                            {r.id} · {r.subjectCode} ({r.componentCode})
                          </p>
                          <CorrectionStatusText status={r.status} />
                        </div>
                        <p className="text-xs text-[#55657A]">
                          {r.existingMarks}/{r.maxMarks} → Claimed <span className="font-mono font-semibold text-[#0B1F3A]">{r.claimedMarks}</span> · {r.reason}
                        </p>
                        <p className="text-xs text-[#0B1F3A]">{r.explanation}</p>
                        {r.teacherComments && (
                          <p className="text-xs text-[#1D5B9E]">Faculty note: {r.teacherComments}</p>
                        )}
                        {r.adminRemarks && (
                          <p className="text-xs text-[#55657A]">Admin note: {r.adminRemarks}</p>
                        )}
                        {r.coeRemarks && (
                          <p className="text-xs text-[#55657A]">COE note: {r.coeRemarks}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'marksheets' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-semibold text-[#0B1F3A]">Official PDF Marksheets</h2>
                <p className="text-sm text-[#55657A]">
                  Each published marksheet includes a scannable QR code linked to public authenticity verification.
                </p>
              </div>
              {data.marksheets.length === 0 ? (
                <div className="bg-white border border-[#DDE3EC] rounded-lg p-8 text-sm text-[#55657A]">
                  No official published marksheets are available yet for your account.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {data.marksheets.map((ms) => (
                    <div key={ms.marksheetId} className="bg-white border border-[#DDE3EC] rounded-lg p-6 space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-base font-semibold text-[#0B1F3A]">
                            Semester {ms.semester} · {ms.academicYear}
                          </p>
                          <p className="text-xs font-mono text-[#55657A] mt-0.5">{ms.marksheetId}</p>
                        </div>
                        <span className={`text-xs font-semibold uppercase ${ms.status === 'official' ? 'text-emerald-800' : 'text-amber-800'}`}>
                          {ms.status}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-3 text-xs bg-[#F4F6F9] p-3 rounded-md">
                        <div>
                          <span className="text-[#55657A]">SGPA</span>
                          <p className="font-mono font-semibold text-[#0B1F3A] text-sm mt-0.5">{ms.sgpa.toFixed(2)}</p>
                        </div>
                        <div>
                          <span className="text-[#55657A]">Percentage</span>
                          <p className="font-mono font-semibold text-[#0B1F3A] text-sm mt-0.5">{ms.percentage}%</p>
                        </div>
                        <div>
                          <span className="text-[#55657A]">Result</span>
                          <p className="font-semibold text-[#0B1F3A] text-sm mt-0.5">{ms.overallStatus}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => void handleDownloadPdf(ms)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download PDF
                        </button>
                        <button
                          onClick={() => onOpenVerify(ms.marksheetId)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#1D5B9E] bg-[#EBF2FA] rounded-md hover:bg-[#DCE8F6] cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          Verify Authenticity
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'profile' && (
            <div className="bg-white border border-[#DDE3EC] rounded-lg p-6 max-w-2xl">
              <h2 className="text-lg font-semibold text-[#0B1F3A] mb-5">Student Academic Profile</h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-y-4 gap-x-6 text-sm">
                <div><dt className="text-xs text-[#55657A]">Full Name</dt><dd className="font-medium mt-0.5">{user.name}</dd></div>
                <div><dt className="text-xs text-[#55657A]">USN / Registration</dt><dd className="font-mono mt-0.5">{user.identifier}</dd></div>
                <div><dt className="text-xs text-[#55657A]">Official Email</dt><dd className="mt-0.5">{user.email}</dd></div>
                <div><dt className="text-xs text-[#55657A]">Department</dt><dd className="mt-0.5">{user.departmentName}</dd></div>
                <div><dt className="text-xs text-[#55657A]">Course &amp; Section</dt><dd className="mt-0.5">{user.course} · Section {user.section}</dd></div>
                <div><dt className="text-xs text-[#55657A]">Academic Year / Sem</dt><dd className="mt-0.5">{user.academicYear} · Semester {user.semester}</dd></div>
              </dl>
            </div>
          )}
        </>
      ) : null}
    </DashboardShell>
  );
}
