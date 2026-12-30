import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  Users,
  GitPullRequest,
  Building2,
  Download,
  Palette,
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
  Course,
  Department,
  InstitutionSettings,
  NotificationItem,
  Subject,
  TeacherCorrectionRecommendation,
  UserPublic,
} from '../../shared/types';
import { apiRequest, downloadMarksCsv, downloadUserManualPdf } from '../lib/api';
import { DashboardShell, type NavItem } from './DashboardShell';
import { CorrectionStatusText } from './StatusText';
import { SvgLayerStudio } from './SvgLayerStudio';

interface AdminOverview {
  metrics: Record<string, number>;
  deptStats: Array<{ department: string; name: string; total: number; finalized: number; draft: number }>;
  users: UserPublic[];
  departments: Department[];
  courses: Course[];
  subjects: Subject[];
  teacherRecommendations: TeacherCorrectionRecommendation[];
}

interface AdminDashboardProps {
  user: UserPublic;
  institution: InstitutionSettings;
  notifications: Array<NotificationItem & { read: boolean }>;
  onMarkRead: (id: string) => void;
  onInstitutionUpdated: (next: InstitutionSettings) => void;
  onLogout: () => void;
}

export function AdminDashboard({
  user,
  institution,
  notifications,
  onMarkRead,
  onInstitutionUpdated,
  onLogout,
}: AdminDashboardProps) {
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});

  // Create account form
  const [newRole, setNewRole] = useState<'student' | 'teacher'>('student');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newId, setNewId] = useState('');
  const [newDept, setNewDept] = useState('dept-cse');
  const [newPassword, setNewPassword] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      const res = await apiRequest<AdminOverview>('/api/admin/overview');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load administration overview.');
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDecision = async (recId: string, action: 'approve' | 'reject' | 'escalate' | 'request_info') => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/recommendations/${recId}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          remarks: remarksMap[recId] || '',
        }),
      });
      setNotice(`Recommendation ${recId} marked as ${action}. Audit entry recorded.`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Decision could not be processed.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          role: newRole,
          name: newName,
          email: newEmail,
          identifier: newId,
          departmentId: newDept,
          course: newRole === 'student' ? 'B.E. CSE' : undefined,
          semester: newRole === 'student' ? 5 : undefined,
          section: newRole === 'student' ? 'A' : undefined,
          tempPassword: newPassword,
        }),
      });
      setNotice(`Provisioned ${newRole} account ${newId}.`);
      setNewName('');
      setNewEmail('');
      setNewId('');
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Unable to create account.');
    }
  };

  const handleToggleActive = async (target: UserPublic) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/users/${target.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !target.active }),
      });
      setNotice(`${!target.active ? 'Activated' : 'Deactivated'} account ${target.name} (${target.identifier}).`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Unable to change account status.');
    }
  };

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    {
      id: 'corrections',
      label: 'Correction Reviews',
      Icon: GitPullRequest,
      badge: data?.teacherRecommendations.filter((r) => r.status === 'pending_admin').length,
    },
    { id: 'accounts', label: 'Account Management', Icon: Users },
    { id: 'academics', label: 'Academic Master', Icon: Building2 },
    { id: 'studio', label: 'SVG Crest Studio', Icon: Palette },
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

      {tab === 'overview' && data && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#0B1F3A]">Academic Operations</h2>
              <p className="text-sm text-[#55657A]">
                Result publication permission is <span className="font-semibold">{user.canPublishResults ? 'enabled by COE' : 'disabled by default'}</span>.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => void downloadUserManualPdf().catch((e) => setError(e.message))}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#0B1F3A] bg-white border border-[#DDE3EC] rounded-md hover:bg-[#F1F5F9] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                User Manual (PDF)
              </button>
              <button
                onClick={() => void downloadMarksCsv().catch((e) => setError(e.message))}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Marks CSV
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Students', value: data.metrics.totalStudents },
              { label: 'Faculty Members', value: data.metrics.totalTeachers },
              { label: 'Marks Records', value: data.metrics.totalMarksRecords },
              { label: 'Pending Corrections', value: data.metrics.pendingCorrections },
              { label: 'Approved Corrections', value: data.metrics.approvedCorrections },
              { label: 'Incomplete Drafts', value: data.metrics.incompleteSubmissions },
              { label: 'Published Results', value: data.metrics.publishedResults },
              { label: 'Security Alerts', value: data.metrics.securityAlerts },
            ].map((k) => (
              <div key={k.label} className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                <p className="text-xs text-[#55657A]">{k.label}</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0B1F3A] mt-1">{k.value}</p>
              </div>
            ))}
          </div>

          <div className="bg-white border border-[#DDE3EC] rounded-lg p-6">
            <h3 className="text-base font-semibold text-[#0B1F3A] mb-4">Department Marks Finalization</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.deptStats}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="department" tick={{ fill: '#55657A', fontSize: 12 }} />
                  <YAxis tick={{ fill: '#55657A', fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="finalized" name="Finalized" fill="#0F2140" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="draft" name="Draft" fill="#B8923A" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {tab === 'corrections' && data && (
        <div className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold text-[#0B1F3A]">Correction Verification Dashboard</h2>
            <p className="text-sm text-[#55657A]">
              Approve routine pre-publication recommendations or escalate exceptional/post-publication cases to the COE.
            </p>
          </div>
          {data.teacherRecommendations.length === 0 ? (
            <div className="bg-white border border-[#E5DCCB] rounded-lg p-6 text-sm text-[#5A6475]">
              No correction recommendations are awaiting review right now.
            </div>
          ) : data.teacherRecommendations.map((rec) => (
            <div key={rec.id} className="bg-white border border-[#DDE3EC] rounded-lg p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[#0B1F3A]">
                    {rec.id} · {rec.studentName} ({rec.studentUsn}) — {rec.subjectCode} {rec.componentCode}
                  </p>
                  <p className="text-xs text-[#55657A]">
                    By {rec.teacherName} ({rec.teacherIdentifier}) · Attempt {rec.attemptNumber}/{rec.maxAttemptsAllowed} · {rec.reason}
                  </p>
                </div>
                <CorrectionStatusText status={rec.status} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#F4F6F9] p-3 rounded-md text-xs">
                <div><span className="text-[#55657A]">Original Score</span><p className="font-mono font-semibold text-[#0B1F3A]">{rec.originalMarks}/{rec.maxMarks}</p></div>
                <div><span className="text-[#55657A]">Proposed Score</span><p className="font-mono font-semibold text-[#1D5B9E]">{rec.proposedMarks}/{rec.maxMarks}</p></div>
                <div><span className="text-[#55657A]">Stage</span><p className="font-medium text-[#0B1F3A]">{rec.isPostPublication ? 'Post-Publication (COE Only)' : 'Pre-Publication'}</p></div>
              </div>
              <p className="text-sm text-[#0B1F3A]">{rec.explanation}</p>

              {rec.status === 'pending_admin' && (
                <div className="flex flex-col sm:flex-row gap-2 pt-2">
                  <input
                    type="text"
                    value={remarksMap[rec.id] || ''}
                    onChange={(e) => setRemarksMap((p) => ({ ...p, [rec.id]: e.target.value }))}
                    placeholder="Verification remarks or rejection reason..."
                    className="flex-1 px-3 py-2 text-xs border border-[#DDE3EC] rounded-md"
                  />
                  {!rec.isPostPublication && (
                    <button
                      onClick={() => void handleDecision(rec.id, 'approve')}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                    >
                      Approve
                    </button>
                  )}
                  <button
                    onClick={() => void handleDecision(rec.id, 'reject')}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 cursor-pointer"
                  >
                    Reject
                  </button>
                  <button
                    onClick={() => void handleDecision(rec.id, 'escalate')}
                    className="px-3.5 py-2 text-xs font-medium text-[#0B1F3A] bg-[#EBF2FA] rounded-md hover:bg-[#DCE8F6] cursor-pointer"
                  >
                    Escalate to COE
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'accounts' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleCreateUser} className="lg:col-span-4 bg-white border border-[#DDE3EC] rounded-lg p-5 space-y-3 h-fit">
            <h3 className="text-base font-semibold text-[#0B1F3A]">Provision Account</h3>
            <p className="text-xs text-[#55657A]">Admins can provision Student and Teacher accounts only (never COE).</p>
            <select
              aria-label="Account role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'student' | 'teacher')}
              className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white"
            >
              <option value="student">Student</option>
              <option value="teacher">Teacher / Faculty</option>
            </select>
            <input required placeholder="Full Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md" />
            <input required placeholder={newRole === 'student' ? 'USN (e.g. 1BM22CS099)' : 'Teacher ID (e.g. FAC-205)'} value={newId} onChange={(e) => setNewId(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-[#DDE3EC] rounded-md" />
            <input required type="email" placeholder="Official Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md" />
            <select aria-label="Department" value={newDept} onChange={(e) => setNewDept(e.target.value)} className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md bg-white">
              {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <input required type="password" minLength={8} placeholder="Temporary Password (min 8 characters)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md" />
            <button type="submit" className="w-full py-2 text-xs font-semibold text-white bg-[#0F2140] rounded-sm hover:bg-[#193561] cursor-pointer">
              Create Account
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-[#DDE3EC] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#F4F6F9] text-xs font-semibold text-[#55657A] border-b border-[#DDE3EC]">
                  <tr>
                    <th className="px-4 py-3">ID</th>
                    <th className="px-4 py-3">Name / Email</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3 font-mono text-xs">{u.identifier}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#0B1F3A]">{u.name}</p>
                        <p className="text-xs text-[#55657A]">{u.email}</p>
                      </td>
                      <td className="px-4 py-3 capitalize text-xs">{u.role}</td>
                      <td className="px-4 py-3 text-xs">{u.active ? 'Active' : 'Inactive'}</td>
                      <td className="px-4 py-3 text-right">
                        {(u.role === 'student' || u.role === 'teacher') && (
                          <button
                            onClick={() => void handleToggleActive(u)}
                            className="text-xs font-medium text-[#1D5B9E] hover:underline cursor-pointer"
                          >
                            {u.active ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'academics' && data && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {data.departments.map((d) => (
              <div key={d.id} className="bg-white border border-[#DDE3EC] rounded-lg p-5">
                <p className="font-mono text-xs text-[#1D5B9E]">{d.code}</p>
                <h3 className="font-semibold text-[#0B1F3A] mt-1">{d.name}</h3>
                <p className="text-xs text-[#55657A] mt-1">HOD: {d.hodName}</p>
              </div>
            ))}
          </div>
          <div className="bg-white border border-[#DDE3EC] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DDE3EC]">
              <h3 className="text-sm font-semibold text-[#0B1F3A]">Configured Subjects &amp; Credit Weights</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#F4F6F9] text-xs font-semibold text-[#55657A] border-b border-[#DDE3EC]">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Subject</th>
                    <th className="px-4 py-3 text-right">Sem</th>
                    <th className="px-4 py-3 text-right">Credits</th>
                    <th className="px-4 py-3 text-right">Int / Ext</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {data.subjects.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-mono text-xs">{s.code}</td>
                      <td className="px-4 py-3 font-medium text-[#0B1F3A]">{s.name}</td>
                      <td className="px-4 py-3 text-right font-mono">{s.semester}</td>
                      <td className="px-4 py-3 text-right font-mono">{s.credits}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs">{s.internalWeight}/{s.externalWeight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'studio' && (
        <SvgLayerStudio institution={institution} onInstitutionUpdated={onInstitutionUpdated} />
      )}
    </DashboardShell>
  );
}
