import { useState, useEffect, useCallback } from 'react';
import type {
  CorrectionPolicy,
  ExamComponent,
  InstitutionSettings,
  NotificationItem,
  SmtpStatus,
  Subject,
  UserPublic,
  UserRole,
} from '../shared/types';
import { apiRequest, setSessionToken } from './lib/api';
import { testConnection } from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import { VerifyPage } from './components/VerifyPage';
import { StudentDashboard } from './components/StudentDashboard';
import { TeacherDashboard } from './components/TeacherDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { CoeDashboard } from './components/CoeDashboard';

interface PublicMeta {
  institution: InstitutionSettings;
  smtp: SmtpStatus;
  signing: { algorithm: string; publicKeyFingerprint: string };
}

const DEFAULT_INSTITUTION: InstitutionSettings = {
  name: 'BMS College of Engineering',
  shortName: 'BMS',
  tagline: 'Transparency | Integrity | Security',
  contactEmail: 'coe.office@bms-demo.edu',
  contactPhone: '+91 80 2662 2130',
  address: 'Bull Temple Road, Basavanagudi, Bengaluru, Karnataka 560019',
  copyrightText: '© 2026 BMS College of Engineering · Examination Authority',
  enableDepartmentCoordinatorRole: false,
};

const DEFAULT_SMTP: SmtpStatus = {
  configured: false,
  host: 'smtp.gmail.com',
  port: '465',
  fromName: 'BMS Examination Cell',
  maskedUser: null,
};

export default function App() {
  const [meta, setMeta] = useState<PublicMeta>({
    institution: DEFAULT_INSTITUTION,
    smtp: DEFAULT_SMTP,
    signing: { algorithm: 'Ed25519', publicKeyFingerprint: '' },
  });
  const [user, setUser] = useState<UserPublic | null>(null);
  const [policy, setPolicy] = useState<CorrectionPolicy | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [components, setComponents] = useState<ExamComponent[]>([]);
  const [notifications, setNotifications] = useState<Array<NotificationItem & { read: boolean }>>([]);

  const [authModalRole, setAuthModalRole] = useState<UserRole | null>(null);
  const [resetTokenFromUrl, setResetTokenFromUrl] = useState<string | undefined>(undefined);
  const [verifyId, setVerifyId] = useState<string | null>(null);

  const loadPublicMeta = useCallback(async () => {
    try {
      const data = await apiRequest<PublicMeta>('/api/public/institution');
      setMeta(data);
    } catch (err) {
      console.error('Failed to load institution metadata:', err);
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    const res = await apiRequest<{
      user: UserPublic;
      institution: InstitutionSettings;
      policy: CorrectionPolicy;
      subjects: Subject[];
      components: ExamComponent[];
      notifications: Array<NotificationItem & { read: boolean }>;
      smtp: SmtpStatus;
    }>('/api/bootstrap');
    setUser(res.user);
    setPolicy(res.policy);
    setSubjects(res.subjects);
    setComponents(res.components);
    setNotifications(res.notifications);
    setMeta((prev) => ({ ...prev, institution: res.institution, smtp: res.smtp }));
  }, []);

  useEffect(() => {
    void loadPublicMeta();
    void testConnection();

    const params = new URLSearchParams(window.location.search);
    const v = params.get('verify');
    const rt = params.get('resetToken');
    if (v) {
      setVerifyId(v);
    } else if (rt) {
      setResetTokenFromUrl(rt);
      setAuthModalRole('student');
    }
  }, [loadPublicMeta]);

  const handleAuthSuccess = async (authedUser: UserPublic) => {
    setUser(authedUser);
    setAuthModalRole(null);
    setResetTokenFromUrl(undefined);
    await loadBootstrap();
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setSessionToken(null);
    setUser(null);
    setNotifications([]);
  };

  const handleMarkNotificationRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => {});
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const handleInstitutionUpdated = (next: InstitutionSettings) => {
    setMeta((prev) => ({ ...prev, institution: next }));
  };

  if (verifyId !== null) {
    return (
      <ErrorBoundary>
        <VerifyPage
          initialId={verifyId}
          institutionName={meta.institution.name}
          activeCrestSvg={meta.institution.activeCrestSvg}
          onBack={() => {
            setVerifyId(null);
            window.history.replaceState({}, '', '/');
          }}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      {!user ? (
        <>
          <LandingPage
            institution={meta.institution}
            onSelectRoleLogin={(r) => setAuthModalRole(r)}
            onOpenVerify={(id) => setVerifyId(id || '')}
          />
          {authModalRole && (
            <AuthModal
              initialRole={authModalRole}
              resetToken={resetTokenFromUrl}
              institution={meta.institution}
              smtp={meta.smtp}
              onSuccess={(u) => void handleAuthSuccess(u)}
              onClose={() => {
                setAuthModalRole(null);
                setResetTokenFromUrl(undefined);
              }}
            />
          )}
        </>
      ) : user.role === 'student' ? (
        <StudentDashboard
          user={user}
          institution={meta.institution}
          subjects={subjects}
          policy={policy}
          notifications={notifications}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onLogout={() => void handleLogout()}
          onOpenVerify={(id) => setVerifyId(id)}
        />
      ) : user.role === 'teacher' && policy ? (
        <TeacherDashboard
          user={user}
          institution={meta.institution}
          components={components}
          policy={policy}
          notifications={notifications}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onLogout={() => void handleLogout()}
        />
      ) : user.role === 'admin' ? (
        <AdminDashboard
          user={user}
          institution={meta.institution}
          notifications={notifications}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onInstitutionUpdated={handleInstitutionUpdated}
          onLogout={() => void handleLogout()}
        />
      ) : user.role === 'coe' && policy ? (
        <CoeDashboard
          user={user}
          institution={meta.institution}
          policy={policy}
          notifications={notifications}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onPolicyUpdated={setPolicy}
          onLogout={() => void handleLogout()}
        />
      ) : (
        <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center text-sm text-[#55657A]">
          Loading portal...
        </div>
      )}
    </ErrorBoundary>
  );
}
