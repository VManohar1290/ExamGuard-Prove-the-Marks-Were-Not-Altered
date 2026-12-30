import { useState } from 'react';
import { Bell, LogOut, Menu, X, Check } from 'lucide-react';
import type { InstitutionSettings, NotificationItem, UserPublic } from '../../shared/types';
import { BmsCrest } from './BmsCrest';

export interface NavItem {
  id: string;
  label: string;
  Icon: typeof Bell;
  badge?: number;
}

interface DashboardShellProps {
  user: UserPublic;
  institution: InstitutionSettings;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  notifications: Array<NotificationItem & { read: boolean }>;
  onMarkNotificationRead: (id: string) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export function DashboardShell({
  user,
  institution,
  navItems,
  activeTab,
  onSelectTab,
  notifications,
  onMarkNotificationRead,
  onLogout,
  children,
}: DashboardShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const activeLabel = navItems.find((n) => n.id === activeTab)?.label || 'Overview';
  const roleTitle =
    user.role === 'coe'
      ? 'Controller of Examinations'
      : user.role === 'admin'
        ? 'Administrator'
        : user.role === 'teacher'
          ? 'Faculty'
          : 'Student';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2140] text-white">
      <div className="px-5 h-16 flex items-center gap-3 border-b border-[#B8923A]/40 shrink-0">
        <BmsCrest customSvg={institution.activeCrestSvg} variant="white" className="w-8 h-8" />
        <div className="min-w-0">
          <p className="font-serif text-sm font-bold truncate">{institution.shortName} Portal</p>
          <p className="text-[11px] text-[#E6CB88] truncate">{roleTitle}</p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Dashboard navigation">
        {navItems.map(({ id, label, Icon, badge }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              onClick={() => {
                onSelectTab(id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-sm transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#B8923A] text-[#0F2140] font-semibold'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </span>
              {typeof badge === 'number' && badge > 0 && (
                <span className="text-xs font-mono tabular-nums text-blue-100">{badge}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 shrink-0">
        <div className="mb-3">
          <p className="text-sm font-medium text-white truncate">{user.name}</p>
          <p className="text-xs text-blue-200 font-mono truncate">
            {user.identifier}
          </p>
        </div>
        <button
          onClick={onLogout}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-white/10 rounded-md hover:bg-white/20 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F5EF] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full shadow-xl">{SidebarContent}</div>
          <button
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
            className="flex-1 bg-black/40 cursor-pointer"
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b-2 border-[#B8923A] h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-[#0B1F3A] rounded-md hover:bg-[#F4F6F9] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex items-center gap-2 text-sm">
              <span className="hidden sm:inline text-[#55657A] whitespace-nowrap">{roleTitle}</span>
              <span className="hidden sm:inline text-[#DDE3EC]">/</span>
              <h1 className="font-semibold text-[#0B1F3A] truncate">{activeLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 relative">
            <button
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Toggle notifications"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B1F3A] border border-[#DDE3EC] rounded-md hover:bg-[#F4F6F9] cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-4 h-4 text-[#1D5B9E]" />
              <span className="hidden sm:inline">Notifications</span>
              {unreadCount > 0 && (
                <span className="font-mono tabular-nums text-[#1D5B9E] font-semibold">({unreadCount})</span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 sm:w-96 bg-white border border-[#DDE3EC] rounded-lg shadow-lg z-40">
                <div className="px-4 py-3 border-b border-[#DDE3EC] flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#0B1F3A]">Notifications</span>
                  <button
                    onClick={() => setNotifOpen(false)}
                    aria-label="Close notifications"
                    className="text-[#55657A] hover:text-[#0B1F3A] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[#EEF2F6]">
                  {notifications.length === 0 ? (
                    <p className="p-4 text-xs text-[#55657A]">No notifications yet.</p>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className={`p-3.5 text-xs ${n.read ? 'bg-white' : 'bg-[#F4F8FD]'}`}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-[#0B1F3A]">{n.title}</p>
                          {!n.read && (
                            <button
                              onClick={() => onMarkNotificationRead(n.id)}
                              title="Mark as read"
                              aria-label={`Mark ${n.title} as read`}
                              className="text-[#1D5B9E] hover:text-[#0B1F3A] shrink-0 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="text-[#55657A] mt-1 leading-relaxed">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
