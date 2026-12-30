import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  ShieldCheck,
  FileCheck2,
  GitBranch,
  AlertTriangle,
  Sliders,
  Download,
  Users,
  CheckCircle2,
  XCircle,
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
import type {
  AuditLogEntry,
  CorrectionPolicy,
  Department,
  InstitutionSettings,
  IntegrityReport,
  NotificationItem,
  ResultPublication,
  SecurityEvent,
  TeacherCorrectionRecommendation,
  UserPublic,
} from '../../shared/types';
import { apiRequest, downloadMarksCsv, downloadUserManualPdf } from '../lib/api';
import { DashboardShell, type NavItem } from './DashboardShell';
import { CorrectionStatusText } from './StatusText';

interface SemesterReadiness {
  semester: number;
  academicYear: string;
  totalRecords: number;
  draftCount: number;
  finalizedCount: number;
  publishedCount: number;
  pendingPrePubCorrections: number;
  alreadyPublished: boolean;
}

interface CoeOverview {
  metrics: Record<string, number>;
  deptStats: Array<{ department: string; name: string; total: number; finalized: number; draft: number }>;
  semesterReadiness?: SemesterReadiness[];
  departments: Department[];
  users: UserPublic[];
  teacherRecommendations: TeacherCorrectionRecommendation[];
  publications: ResultPublication[];
  securityEvents: SecurityEvent[];
}

interface CoeDashboardProps {
  user: UserPublic;
  institution: InstitutionSettings;
  policy: CorrectionPolicy;
  notifications: Array<NotificationItem & { read: boolean }>;
  onMarkRead: (id: string) => void;
  onPolicyUpdated: (next: CorrectionPolicy) => void;
  onLogout: () => void;
}

export function CoeDashboard({
  user,
  institution,
  policy,
  notifications,
  onMarkRead,
  onPolicyUpdated,
  onLogout,
}: CoeDashboardProps) {
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState<CoeOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});

  // Create administrator account form (COE only)
  const [adminName, setAdminName] = useState('');
  const [adminIdentifier, setAdminIdentifier] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminDeptId, setAdminDeptId] = useState('dept-cse');
  const [adminPassword, setAdminPassword] = useState('');

  // Policy form synced with live policy prop
  const [maxTeacher, setMaxTeacher] = useState(policy.maxTeacherCorrectionAttempts);
  const [maxStudent, setMaxStudent] = useState(policy.maxStudentRevalRequestsPerComponent);
  const [revalOpen, setRevalOpen] = useState(policy.revalWindowOpen);
  const [allowAdminPrePub, setAllowAdminPrePub] = useState(policy.allowAdminRoutinePrePubApproval);

  useEffect(() => {
    setMaxTeacher(policy.maxTeacherCorrectionAttempts);
    setMaxStudent(policy.maxStudentRevalRequestsPerComponent);
    setRevalOpen(policy.revalWindowOpen);
    setAllowAdminPrePub(policy.allowAdminRoutinePrePubApproval);
  }, [policy]);

  const loadOverview = useCallback(async () => {
    setError('');
    try {
      const [ov, aud] = await Promise.all([
        apiRequest<CoeOverview>('/api/admin/overview'),
        apiRequest<{ auditLogs: AuditLogEntry[] }>('/api/coe/audit-logs'),
      ]);
      setData(ov);
      setAuditLogs(aud.auditLogs);
      if (ov.departments.length > 0 && !ov.departments.some((d) => d.id === adminDeptId)) {
        setAdminDeptId(ov.departments[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load COE console.');
    }
  }, [adminDeptId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRunIntegrity = async () => {
    setError('');
    setNotice('');
    try {
      const report = await apiRequest<IntegrityReport>('/api/coe/verify-integrity');
      setIntegrity(report);
      if (report.overallValid) {
        const sigLabel = report.publicationsChecked === 1 ? 'signature' : 'signatures';
        setNotice(
          `Verification passed: ${report.marksRecordsChecked} marks hashes, ${report.auditEntriesChecked} audit-chain entries, and ${report.publicationsChecked} ${sigLabel} verified.`
        );
      } else {
        setError('Integrity anomaly detected. Review mismatched entries immediately.');
      }
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Integrity audit failed.');
    }
  };

  const handlePublishSemester = async (semester: number, academicYear: string) => {
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ publication: ResultPublication; issuedMarksheets: number }>(
        '/api/coe/publish-semester',
        {
          method: 'POST',
          body: JSON.stringify({ semester, academicYear }),
        }
      );
      const msLabel = res.issuedMarksheets === 1 ? 'marksheet' : 'marksheets';
      setNotice(
        `Semester ${semester} (${academicYear}) published and digitally signed. Issued ${res.issuedMarksheets} official ${msLabel}.`
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Publication blocked by validation checks.');
    }
  };

  const handleCoeDecision = async (recId: string, action: 'approve' | 'reject') => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/coe/recommendations/${recId}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          remarks: remarksMap[recId] || '',
        }),
      });
      setRemarksMap((prev) => ({ ...prev, [recId]: '' }));
      setNotice(`COE ${action === 'approve' ? 'approved' : 'rejected'} correction ${recId} with versioned audit trail.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Provide a documented reason (at least 5 characters).');
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          role: 'admin',
          name: adminName,
          identifier: adminIdentifier,
          email: adminEmail,
          departmentId: adminDeptId,
          tempPassword: adminPassword,
        }),
      });
      setNotice(`Provisioned Administrator account ${adminIdentifier.toUpperCase()}.`);
      setAdminName('');
      setAdminIdentifier('');
      setAdminEmail('');
      setAdminPassword('');
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Unable to provision Administrator account.');
    }
  };

  const handleToggleAdminPublishPerm = async (admin: UserPublic) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/users/${admin.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ active: admin.active, canPublishResults: !admin.canPublishResults }),
      });
      setNotice(
        `${!admin.canPublishResults ? 'Granted' : 'Revoked'} result publication permission for ${admin.name}.`
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Could not update permission.');
    }
  };

  const handleToggleAdminActive = async (admin: UserPublic) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/users/${admin.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !admin.active, canPublishResults: admin.canPublishResults }),
      });
      setNotice(`${!admin.active ? 'Activated' : 'Deactivated'} Administrator account ${admin.name}.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Could not update account status.');
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ policy: CorrectionPolicy }>('/api/coe/policy', {
        method: 'PUT',
        body: JSON.stringify({
          maxTeacherCorrectionAttempts: maxTeacher,
          maxStudentRevalRequestsPerComponent: maxStudent,
          revalWindowOpen: revalOpen,
          allowAdminRoutinePrePubApproval: allowAdminPrePub,
        }),
      });
      onPolicyUpdated(res.policy);
      setNotice('Correction policy updated and recorded in the audit log.');
    } catch (err: any) {
      setError(err?.message || 'Failed to update policy.');
    }
  };

  const navItems: NavItem[] = [
    { id: 'overview', label: 'COE Overview', Icon: LayoutDashboard },
    { id: 'integrity', label: 'Integrity & Audit Chain', Icon: ShieldCheck },
    { id: 'publish', label: 'Result Publication', Icon: FileCheck2 },
    {
      id: 'escalations',
      label: 'Correction Escalations',
      Icon: GitBranch,
      badge: data?.teacherRecommendations.filter((r) => r.status === 'escalated_to_coe').length,
    },
    { id: 'admins', label: 'Admin Permissions', Icon: Users },
    { id: 'policy', label: 'Correction Policy', Icon: Sliders },
    { id: 'security', label: 'Security Events', Icon: AlertTriangle },
  ];

  const semesterRows = data?.semesterReadiness || [];
  const adminAccounts = data?.users.filter((u) => u.role === 'admin') || [];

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

      {tab === 'overview' && data && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#0F2140]">Office of the Controller of Examinations</h2>
              <p className="text-sm text-[#5A6475]">
                Final authority for official result publication, integrity verification, administrator governance, and post-publication revisions.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void handleRunIntegrity()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F2140] rounded-sm hover:bg-[#193561] cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#E6CB88]" />
                Run Integrity Check
              </button>
              <button
                onClick={() => void downloadMarksCsv().catch((e) => setError(e.message))}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0F2140] bg-white border border-[#E5DCCB] rounded-sm hover:bg-[#F3EDE1] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                onClick={() => void downloadUserManualPdf().catch((e) => setError(e.message))}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0F2140] bg-white border border-[#E5DCCB] rounded-sm hover:bg-[#F3EDE1] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#B8923A]" />
                User Manual (PDF)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Students', value: data.metrics.totalStudents },
              { label: 'Faculty / Admins', value: `${data.metrics.totalTeachers} / ${data.metrics.totalAdmins}` },
              { label: 'Total Marks Entries', value: data.metrics.totalMarksRecords },
              { label: 'Published Results', value: data.metrics.publishedResults },
              { label: 'Pending Corrections', value: data.metrics.pendingCorrections },
              { label: 'Incomplete Drafts', value: data.metrics.incompleteSubmissions },
              { label: 'Post-Pub Escalations', value: data.metrics.postPubPending },
              { label: 'Security Alerts', value: data.metrics.securityAlerts },
            ].map((k) => (
              <div key={k.label} className="bg-white border border-[#E5DCCB] rounded-md p-5">
                <p className="text-xs text-[#5A6475]">{k.label}</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0F2140] mt-1">{k.value}</p>
              </div>
            ))}
          </div>

          <div className="bg-white border border-[#E5DCCB] rounded-md p-6">
            <h3 className="text-base font-semibold text-[#0F2140] mb-4">Submission Readiness by Department</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.deptStats}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EAE2D3" />
                  <XAxis dataKey="department" tick={{ fill: '#5A6475', fontSize: 12 }} />
                  <YAxis tick={{ fill: '#5A6475', fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="finalized" name="Finalized / Published" fill="#0F2140" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="draft" name="Draft Remaining" fill="#B8923A" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {tab === 'integrity' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E5DCCB] rounded-md p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-[#0F2140]">Record Integrity &amp; Audit Verification</h2>
                <p className="text-xs text-[#5A6475] mt-1 max-w-2xl">
                  Recomputes every deterministic SHA-256 marks hash, walks the full hash-chained audit sequence, and checks Ed25519 digital signatures on published results.
                </p>
              </div>
              <button
                onClick={() => void handleRunIntegrity()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2140] rounded-sm hover:bg-[#193561] cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-[#E6CB88]" />
                Verify Now
              </button>
            </div>

            {integrity && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-[#EAE2D3]">
                <div className="bg-[#F8F5EF] p-4 rounded-sm border border-[#E5DCCB]">
                  <p className="text-xs text-[#5A6475]">Marks Hash Verification</p>
                  <p className={`text-sm font-semibold mt-1 inline-flex items-center gap-1.5 ${integrity.marksHashMismatches.length === 0 ? 'text-emerald-800' : 'text-red-800'}`}>
                    {integrity.marksHashMismatches.length === 0 ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                    {integrity.marksRecordsChecked} checked · {integrity.marksHashMismatches.length} mismatch
                  </p>
                </div>
                <div className="bg-[#F8F5EF] p-4 rounded-sm border border-[#E5DCCB]">
                  <p className="text-xs text-[#5A6475]">Audit Chain Continuity</p>
                  <p className={`text-sm font-semibold mt-1 inline-flex items-center gap-1.5 ${integrity.auditChainIntact ? 'text-emerald-800' : 'text-red-800'}`}>
                    {integrity.auditChainIntact ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                    {integrity.auditEntriesChecked} entries · {integrity.auditChainIntact ? 'Intact' : `Broken at #${integrity.brokenAuditIndex}`}
                  </p>
                </div>
                <div className="bg-[#F8F5EF] p-4 rounded-sm border border-[#E5DCCB]">
                  <p className="text-xs text-[#5A6475]">Ed25519 Signatures</p>
                  <p className={`text-sm font-semibold mt-1 inline-flex items-center gap-1.5 ${integrity.invalidSignatures.length === 0 ? 'text-emerald-800' : 'text-red-800'}`}>
                    {integrity.invalidSignatures.length === 0 ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                    {integrity.publicationsChecked} signed · {integrity.publicKeyFingerprint}
                  </p>
                </div>
                <p className="md:col-span-3 text-xs text-[#5A6475] leading-relaxed">
                  <strong>Tamper Evidence Note:</strong> {integrity.tamperEvidenceNote}
                </p>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E5DCCB] rounded-md overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5DCCB]">
              <h3 className="text-sm font-semibold text-[#0F2140]">Append-Only Hash-Chained Audit Log</h3>
            </div>
            {auditLogs.length === 0 ? (
              <p className="p-6 text-xs text-[#5A6475]">No audit records logged yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8F5EF] font-semibold text-[#5A6475] border-b border-[#E5DCCB]">
                    <tr>
                      <th className="px-4 py-3">Audit ID</th>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-4 py-3">Actor</th>
                      <th className="px-4 py-3">Reason / Details</th>
                      <th className="px-4 py-3">Current Hash</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE8DA]">
                    {auditLogs.map((a) => (
                      <tr key={a.auditId}>
                        <td className="px-4 py-3 font-mono whitespace-nowrap">{a.auditId}</td>
                        <td className="px-4 py-3 font-mono font-medium text-[#0F2140] whitespace-nowrap">{a.action}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{a.userName} ({a.userRole})</td>
                        <td className="px-4 py-3 text-[#5A6475] max-w-sm truncate">{a.reason}</td>
                        <td className="px-4 py-3 font-mono text-[#5A6475]">{a.currentAuditHash.slice(0, 14)}...</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'publish' && data && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E5DCCB] rounded-md p-6 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-[#0F2140]">Consolidate &amp; Publish Semester Results</h2>
              <p className="text-sm text-[#5A6475] mt-1">
                Publication is blocked while any draft marks or unresolved pre-publication corrections remain. Publishing locks records, signs the semester root hash, and issues QR-verifiable marksheets.
              </p>
            </div>

            {semesterRows.length === 0 ? (
              <p className="text-xs text-[#5A6475]">No semester marks records available for consolidation.</p>
            ) : (
              <div className="divide-y divide-[#EFE8DA] border border-[#E5DCCB] rounded-sm">
                {semesterRows.map((sem) => {
                  const blocked = sem.draftCount > 0 || sem.pendingPrePubCorrections > 0;
                  return (
                    <div
                      key={`${sem.academicYear}-S${sem.semester}`}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#FCFBF8]"
                    >
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-[#0F2140]">
                          Semester {sem.semester} · {sem.academicYear}
                        </p>
                        <p className="text-xs text-[#5A6475]">
                          {sem.totalRecords} total records · {sem.draftCount} draft · {sem.pendingPrePubCorrections} pending pre-pub correction{sem.pendingPrePubCorrections === 1 ? '' : 's'}
                        </p>
                        {sem.alreadyPublished ? (
                          <p className="text-xs font-medium text-emerald-800">Official results already published and locked.</p>
                        ) : blocked ? (
                          <p className="text-xs font-medium text-amber-800">
                            Blocked: finalize all drafts and resolve pending pre-publication corrections before publishing.
                          </p>
                        ) : (
                          <p className="text-xs font-medium text-emerald-800">Ready for official publication.</p>
                        )}
                      </div>
                      <button
                        disabled={sem.alreadyPublished || blocked}
                        onClick={() => void handlePublishSemester(sem.semester, sem.academicYear)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#0F2140] rounded-sm hover:bg-[#193561] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                      >
                        {sem.alreadyPublished ? 'Published' : `Validate & Publish Sem ${sem.semester}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E5DCCB] rounded-md p-6">
            <h3 className="text-base font-semibold text-[#0F2140] mb-3">Signed Publications Registry</h3>
            {data.publications.length === 0 ? (
              <p className="text-xs text-[#5A6475]">No official result publications recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#EFE8DA]">
                {data.publications.map((p) => (
                  <div key={p.id} className="py-3.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0F2140]">{p.publicationCode}</span>
                      <span className="font-semibold text-emerald-800 uppercase">{p.status}</span>
                    </div>
                    <p className="text-[#5A6475]">
                      {p.academicYear} · Sem {p.semester} · {p.recordCount} records · Signed by {p.publishedByName} · Key {p.publicKeyFingerprint}
                    </p>
                    <p className="font-mono text-[#5A6475] break-all">Root Hash: {p.merkleLikeRootHash}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'escalations' && data && (
        <div className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold text-[#0F2140]">Correction Escalations &amp; Post-Publication Reviews</h2>
            <p className="text-xs text-[#5A6475] mt-1">
              Every approved correction preserves the original score, increments the version, and records a signed audit entry with your documented reason.
            </p>
          </div>
          {data.teacherRecommendations.length === 0 ? (
            <div className="bg-white border border-[#E5DCCB] rounded-md p-6 text-sm text-[#5A6475]">
              No correction recommendations or escalations are currently in the queue.
            </div>
          ) : (
            data.teacherRecommendations.map((rec) => (
              <div key={rec.id} className="bg-white border border-[#E5DCCB] rounded-md p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-[#0F2140]">
                    {rec.id} · {rec.studentName} ({rec.studentUsn}) — {rec.subjectCode} {rec.componentCode}
                  </p>
                  <CorrectionStatusText status={rec.status} />
                </div>
                <p className="text-xs text-[#5A6475]">
                  {rec.originalMarks} → {rec.proposedMarks} / {rec.maxMarks} · {rec.reason} · {rec.isPostPublication ? 'Post-Publication (COE Only)' : 'Pre-Publication'}
                </p>
                <p className="text-sm text-[#0F2140]">{rec.explanation}</p>
                {rec.adminRemarks && (
                  <p className="text-xs text-[#5A6475]">Admin note: {rec.adminRemarks}</p>
                )}
                {rec.coeRemarks && (
                  <p className="text-xs text-[#0F2140]">COE decision note: {rec.coeRemarks}</p>
                )}
                {(rec.status === 'escalated_to_coe' || rec.status === 'pending_admin') && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2">
                    <input
                      type="text"
                      placeholder="Documented COE decision reason (min 5 characters, mandatory)..."
                      value={remarksMap[rec.id] || ''}
                      onChange={(e) => setRemarksMap((p) => ({ ...p, [rec.id]: e.target.value }))}
                      className="flex-1 px-3 py-2 text-xs border border-[#E5DCCB] rounded-sm"
                    />
                    <button
                      onClick={() => void handleCoeDecision(rec.id, 'approve')}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-sm hover:bg-emerald-800 cursor-pointer"
                    >
                      Approve &amp; Version
                    </button>
                    <button
                      onClick={() => void handleCoeDecision(rec.id, 'reject')}
                      className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-sm hover:bg-red-800 cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'admins' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateAdmin}
            className="lg:col-span-4 bg-white border border-[#E5DCCB] rounded-md p-5 space-y-3 h-fit"
          >
            <h2 className="text-base font-semibold text-[#0F2140]">Create Administrator Account</h2>
            <p className="text-xs text-[#5A6475]">
              Only the Controller of Examinations can provision or manage Administrator accounts.
            </p>
            <input
              required
              placeholder="Full Name"
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E5DCCB] rounded-sm"
            />
            <input
              required
              placeholder="Admin ID (e.g. ADM-004)"
              value={adminIdentifier}
              onChange={(e) => setAdminIdentifier(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-[#E5DCCB] rounded-sm"
            />
            <input
              required
              type="email"
              placeholder="Official Email"
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E5DCCB] rounded-sm"
            />
            <select
              aria-label="Department"
              value={adminDeptId}
              onChange={(e) => setAdminDeptId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E5DCCB] rounded-sm bg-white"
            >
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <input
              required
              type="password"
              minLength={8}
              placeholder="Temporary Password (min 8 characters)"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E5DCCB] rounded-sm"
            />
            <button
              type="submit"
              className="w-full py-2 text-xs font-semibold text-white bg-[#0F2140] rounded-sm hover:bg-[#193561] cursor-pointer"
            >
              Provision Administrator
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-[#E5DCCB] rounded-md overflow-hidden h-fit">
            <div className="px-5 py-4 border-b border-[#E5DCCB]">
              <h2 className="text-base font-semibold text-[#0F2140]">Administrator Accounts &amp; Granular Permissions</h2>
            </div>
            {adminAccounts.length === 0 ? (
              <p className="p-6 text-xs text-[#5A6475]">No administrator accounts configured.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#F8F5EF] text-xs font-semibold text-[#5A6475] border-b border-[#E5DCCB]">
                    <tr>
                      <th className="px-4 py-3">Admin ID</th>
                      <th className="px-4 py-3">Name / Email</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Publish Permission</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE8DA]">
                    {adminAccounts.map((adm) => (
                      <tr key={adm.id}>
                        <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">{adm.identifier}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#0F2140]">{adm.name}</p>
                          <p className="text-xs text-[#5A6475]">{adm.email}</p>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                          {adm.active ? (
                            <span className="text-emerald-800">Active</span>
                          ) : (
                            <span className="text-red-800">Inactive</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                          {adm.canPublishResults ? 'Granted' : 'Disabled (Default)'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                          <button
                            onClick={() => void handleToggleAdminPublishPerm(adm)}
                            className="text-xs font-medium text-[#0F2140] hover:underline cursor-pointer"
                          >
                            {adm.canPublishResults ? 'Revoke Publish' : 'Grant Publish'}
                          </button>
                          <button
                            onClick={() => void handleToggleAdminActive(adm)}
                            className={`text-xs font-medium hover:underline cursor-pointer ${adm.active ? 'text-red-700' : 'text-emerald-800'}`}
                          >
                            {adm.active ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'policy' && (
        <form onSubmit={handleSavePolicy} className="bg-white border border-[#E5DCCB] rounded-md p-6 max-w-2xl space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-[#0F2140]">Correction Policy &amp; Limits</h2>
            <p className="text-xs text-[#5A6475]">
              Student revaluation limits and teacher correction limits are enforced separately on the server.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pol-teacher" className="block text-xs font-medium text-[#0F2140] mb-1">
                Max Teacher Corrections per Record
              </label>
              <input
                id="pol-teacher"
                type="number"
                min={1}
                max={10}
                value={maxTeacher}
                onChange={(e) => setMaxTeacher(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E5DCCB] rounded-sm"
              />
            </div>
            <div>
              <label htmlFor="pol-student" className="block text-xs font-medium text-[#0F2140] mb-1">
                Max Student Revaluation Requests
              </label>
              <input
                id="pol-student"
                type="number"
                min={1}
                max={5}
                value={maxStudent}
                onChange={(e) => setMaxStudent(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E5DCCB] rounded-sm"
              />
            </div>
          </div>
          <label className="flex items-center gap-2.5 text-sm text-[#0F2140]">
            <input type="checkbox" checked={revalOpen} onChange={(e) => setRevalOpen(e.target.checked)} />
            Student revaluation request window is open
          </label>
          <label className="flex items-center gap-2.5 text-sm text-[#0F2140]">
            <input type="checkbox" checked={allowAdminPrePub} onChange={(e) => setAllowAdminPrePub(e.target.checked)} />
            Allow Administrators to approve routine pre-publication corrections
          </label>
          <button type="submit" className="px-5 py-2 text-xs font-semibold text-white bg-[#0F2140] rounded-sm hover:bg-[#193561] cursor-pointer">
            Save Policy Settings
          </button>
        </form>
      )}

      {tab === 'security' && data && (
        <div className="bg-white border border-[#E5DCCB] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5DCCB]">
            <h2 className="text-base font-semibold text-[#0F2140]">Security Events Monitor</h2>
          </div>
          {data.securityEvents.length === 0 ? (
            <p className="p-6 text-xs text-[#5A6475]">No security events recorded.</p>
          ) : (
            <div className="divide-y divide-[#EFE8DA]">
              {data.securityEvents.map((ev) => (
                <div key={ev.id} className="px-5 py-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className={`font-semibold uppercase mr-2 ${ev.severity === 'critical' ? 'text-red-800' : ev.severity === 'warning' ? 'text-amber-800' : 'text-[#0F2140]'}`}>
                      {ev.severity}
                    </span>
                    <span className="text-[#0F2140]">{ev.message}</span>
                  </div>
                  <span className="text-[#5A6475] font-mono whitespace-nowrap">{ev.actorLabel}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </DashboardShell>
  );
}
