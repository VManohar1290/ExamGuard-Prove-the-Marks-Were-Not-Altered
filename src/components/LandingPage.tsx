import {
  GraduationCap,
  BookOpen,
  UserCog,
  ShieldCheck,
  ArrowRight,
  QrCode,
  Phone,
  Mail,
  MapPin,
  FileText,
  Calendar,
  ExternalLink,
} from 'lucide-react';
import type { InstitutionSettings, UserRole } from '../../shared/types';
import { BmsCrest } from './BmsCrest';

interface LandingPageProps {
  institution: InstitutionSettings;
  onSelectRoleLogin: (role: UserRole) => void;
  onOpenVerify: (initialId?: string) => void;
}

const ROLE_CARDS: Array<{
  role: UserRole;
  code: string;
  title: string;
  description: string;
  Icon: typeof GraduationCap;
}> = [
  {
    role: 'student',
    code: 'PORTAL 01',
    title: 'Student Portal',
    description:
      'Access internal assessment scores, published semester results, PDF marksheets, and revaluation requests.',
    Icon: GraduationCap,
  },
  {
    role: 'teacher',
    code: 'PORTAL 02',
    title: 'Faculty Portal',
    description:
      'Manage assigned classes, submit internal and semester marks, review student queries, and track submissions.',
    Icon: BookOpen,
  },
  {
    role: 'admin',
    code: 'PORTAL 03',
    title: 'Administration',
    description:
      'Administer student and faculty accounts, department curricula, subject mapping, and routine correction approvals.',
    Icon: UserCog,
  },
  {
    role: 'coe',
    code: 'PORTAL 04',
    title: 'Controller of Examinations',
    description:
      'Oversee examination cycles, verify consolidated results, publish official marksheets, and manage institutional policies.',
    Icon: ShieldCheck,
  },
];

const NOTICES = [
  {
    date: 'Academic Year 2026–27',
    title: 'Odd Semester Internal Assessment Marks Entry Window',
    detail: 'Faculty members are requested to review and finalize IA scores for assigned sections before the notified deadline.',
  },
  {
    date: 'Semester 4 Results',
    title: 'Official Digitally Signed Marksheets Available',
    detail: 'Students can download official PDF statements of marks through the Student Portal and verify copies via QR code.',
  },
  {
    date: 'Revaluation Policy',
    title: 'Online Correction & Revaluation Request Submission',
    detail: 'Submit assessment review requests directly from your Student Portal within the permitted revaluation window.',
  },
];

export function LandingPage({
  institution,
  onSelectRoleLogin,
  onOpenVerify,
}: LandingPageProps) {
  return (
    <div className="min-h-screen bg-[#F8F5EF] text-[#0F2140] flex flex-col">
      {/* Top Institutional Utility Bar */}
      <div className="bg-[#0F2140] text-slate-200 text-xs border-b border-[#B8923A]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-9 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0 truncate">
            <span className="inline-flex items-center gap-1.5 truncate">
              <MapPin className="w-3.5 h-3.5 text-[#D4B062] shrink-0" />
              <span className="truncate">{institution.address}</span>
            </span>
          </div>
          <div className="hidden md:flex items-center gap-5 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-[#D4B062]" />
              <span>{institution.contactPhone}</span>
            </span>
            <a
              href={`mailto:${institution.contactEmail}`}
              className="inline-flex items-center gap-1.5 hover:text-white transition-colors"
            >
              <Mail className="w-3.5 h-3.5 text-[#D4B062]" />
              <span>{institution.contactEmail}</span>
            </a>
          </div>
        </div>
      </div>

      {/* Main College Header with Gold Rule */}
      <header className="sticky top-0 z-30 bg-white border-b-2 border-[#B8923A] shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-20 flex items-center justify-between gap-6">
          <a href="#top" className="flex items-center gap-3.5 min-w-0">
            <BmsCrest customSvg={institution.activeCrestSvg} className="w-11 h-11 shrink-0" />
            <div className="min-w-0">
              <p className="font-serif text-lg sm:text-xl font-bold text-[#0F2140] leading-tight truncate">
                {institution.name}
              </p>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#8C6D27] truncate">
                Office of the Controller of Examinations · {institution.shortName}
              </p>
            </div>
          </a>

          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-[#3D4B5F]">
            <a href="#top" className="hover:text-[#0F2140] transition-colors whitespace-nowrap">
              Home
            </a>
            <a href="#portals" className="hover:text-[#0F2140] transition-colors whitespace-nowrap">
              Examination Portals
            </a>
            <a href="#notices" className="hover:text-[#0F2140] transition-colors whitespace-nowrap">
              Circulars
            </a>
            <button
              type="button"
              onClick={() => onOpenVerify()}
              className="hover:text-[#0F2140] transition-colors whitespace-nowrap cursor-pointer"
            >
              Verify Marksheet
            </button>
          </nav>

          <button
            type="button"
            onClick={() => onSelectRoleLogin('student')}
            className="px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white bg-[#0F2140] rounded-sm hover:bg-[#19325C] transition-colors whitespace-nowrap shrink-0 cursor-pointer border border-[#0F2140]"
          >
            Portal Sign In
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Dignified Campus Hero */}
        <section className="relative bg-[#0F2140] text-white overflow-hidden">
          <img
            src="/src/assets/images/bms_university_campus_1798539892432.jpg"
            alt={`${institution.name} campus`}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-40"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0F2140]/95 via-[#0F2140]/80 to-[#0F2140]/45" />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-20 md:py-28">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2.5 border-l-2 border-[#D4B062] pl-3.5 mb-5">
                <span className="text-xs font-semibold uppercase tracking-[0.16em] text-[#E6CB88]">
                  Autonomous Examination Portal
                </span>
              </div>
              <h1 className="font-serif text-4xl sm:text-5xl md:text-6xl font-bold tracking-tight leading-[1.1] mb-4">
                WELCOME TO {institution.shortName}
              </h1>
              <p className="text-lg sm:text-xl text-slate-100 font-medium mb-2">
                Secure Student Marks Management System
              </p>
              <p className="text-sm text-[#E6CB88] tracking-wide mb-9">
                {institution.tagline}
              </p>

              <div className="flex flex-wrap items-center gap-3.5">
                <a
                  href="#portals"
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#0F2140] bg-[#E6CB88] rounded-sm hover:bg-[#D4B062] transition-colors whitespace-nowrap"
                >
                  Select Role Portal
                  <ArrowRight className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => onOpenVerify()}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-white border border-white/40 rounded-sm hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  Verify Official Marksheet
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Subtle Academic Highlight Strip */}
        <section className="bg-white border-b border-[#E5DCCB]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-2 md:grid-cols-4 gap-6 text-center md:text-left">
            {[
              { label: 'Academic Year', value: '2026 – 2027' },
              { label: 'Role Portals', value: '4 Dedicated' },
              { label: 'Result Format', value: 'Official PDF & QR' },
              { label: 'Support Hours', value: 'Mon – Sat · 9 AM–5 PM' },
            ].map((item) => (
              <div key={item.label} className="md:border-l md:first:border-l-0 border-[#E5DCCB] md:pl-6 md:first:pl-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D27]">
                  {item.label}
                </p>
                <p className="font-serif text-lg font-semibold text-[#0F2140] mt-0.5">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Four Role Portals Grid */}
        <section id="portals" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 md:py-20">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#8C6D27] mb-2">
              Examination Services
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-bold text-[#0F2140] mb-3">
              Online Login Portals
            </h2>
            <div className="w-16 h-0.5 bg-[#B8923A] mx-auto mb-4" />
            <p className="text-sm text-[#5A6475]">
              Select your designated institutional role below to sign in with your official credentials.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
            {ROLE_CARDS.map(({ role, code, title, description, Icon }) => (
              <div
                key={role}
                className="group bg-white border border-[#E5DCCB] border-t-4 border-t-[#0F2140] hover:border-t-[#B8923A] rounded-sm p-6 flex flex-col justify-between transition-all shadow-xs hover:shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between mb-5">
                    <div className="w-11 h-11 rounded-sm bg-[#FAF5E8] border border-[#E5DCCB] text-[#0F2140] flex items-center justify-center group-hover:bg-[#0F2140] group-hover:text-[#E6CB88] transition-colors">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] font-semibold tracking-widest text-[#8C6D27]">
                      {code}
                    </span>
                  </div>
                  <h3 className="font-serif text-xl font-semibold text-[#0F2140] mb-2.5">
                    {title}
                  </h3>
                  <p className="text-sm text-[#5A6475] leading-relaxed mb-6">
                    {description}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectRoleLogin(role)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-white bg-[#0F2140] rounded-sm hover:bg-[#19325C] transition-colors cursor-pointer"
                >
                  Login to Portal
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Examination Notices & Quick Verification */}
        <section id="notices" className="bg-white border-t border-[#E5DCCB]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-8">
              <div className="flex items-center gap-2.5 mb-2">
                <FileText className="w-4 h-4 text-[#B8923A]" />
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8C6D27]">
                  Examination Circulars
                </span>
              </div>
              <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[#0F2140] mb-6">
                Latest Announcements
              </h2>
              <div className="divide-y divide-[#E5DCCB] border-y border-[#E5DCCB]">
                {NOTICES.map((notice) => (
                  <div key={notice.title} className="py-5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-6">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8C6D27] whitespace-nowrap sm:w-44 shrink-0 pt-0.5">
                      <Calendar className="w-3.5 h-3.5 shrink-0" />
                      {notice.date}
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold text-[#0F2140] mb-1">
                        {notice.title}
                      </h3>
                      <p className="text-xs text-[#5A6475] leading-relaxed">
                        {notice.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 bg-[#FAF7F2] border border-[#E5DCCB] rounded-sm p-6">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8C6D27] mb-2">
                Public Service
              </p>
              <h3 className="font-serif text-xl font-bold text-[#0F2140] mb-2">
                Marksheet Verification
              </h3>
              <p className="text-sm text-[#5A6475] leading-relaxed mb-5">
                Employers, universities, and students can verify the authenticity of an issued PDF marksheet using its Marksheet ID or printed QR code.
              </p>
              <button
                type="button"
                onClick={() => onOpenVerify()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[#0F2140] bg-white border border-[#B8923A] rounded-sm hover:bg-[#FAF5E8] transition-colors cursor-pointer"
              >
                <QrCode className="w-4 h-4 text-[#8C6D27]" />
                Open Verification Portal
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
              <p className="text-[11px] text-[#5A6475] mt-4 pt-4 border-t border-[#E5DCCB]">
                For login or examination record queries, contact the Examination Office at{' '}
                <a href={`mailto:${institution.contactEmail}`} className="font-medium text-[#0F2140] hover:underline">
                  {institution.contactEmail}
                </a>
                .
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Prestigious Navy & Gold Footer */}
      <footer className="bg-[#0F2140] text-slate-300 border-t-4 border-[#B8923A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8 text-sm">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <BmsCrest customSvg={institution.activeCrestSvg} variant="white" className="w-9 h-9" />
              <div>
                <p className="font-serif font-bold text-white text-base">{institution.name}</p>
                <p className="text-[11px] text-[#E6CB88] uppercase tracking-wider">Examination Cell</p>
              </div>
            </div>
            <p className="text-slate-400 text-xs leading-relaxed">{institution.address}</p>
          </div>
          <div>
            <p className="font-semibold text-white mb-3 text-xs uppercase tracking-wider">
              Contact Examination Office
            </p>
            <p className="text-xs text-slate-300 mb-1.5">{institution.contactEmail}</p>
            <p className="text-xs text-slate-300">{institution.contactPhone}</p>
          </div>
          <div>
            <p className="font-semibold text-white mb-3 text-xs uppercase tracking-wider">
              Privacy &amp; Portal Policy
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Access to academic records is restricted to authorized institutional accounts. Contact the Office of the Controller of Examinations for account provisioning or assistance.
            </p>
          </div>
        </div>
        <div className="bg-[#0A172D] border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>{institution.copyrightText}</span>
            <span className="text-[#E6CB88]/90">
              Every Mark Matters. Every Change Is Verified. Every Result Is Trusted.
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
