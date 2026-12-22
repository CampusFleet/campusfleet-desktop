import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Armchair,
  ArrowLeftRight,
  Bell,
  Bug,
  Building2,
  BusFront,
  CalendarDays,
  Cpu,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquare,
  QrCode,
  ReceiptIndianRupee,
  Search,
  Settings,
  ShieldAlert,
  Siren,
  TicketCheck,
  Users,
  Wallet,
} from "lucide-react";
import { BrandMark, Modal } from "./components/ui";
import { formatRoleLabel, initialsOf } from "./lib/format";
import type { DesktopUser, ThemeMode, ViewId } from "./lib/types";
import { LoginView } from "./views/LoginView";
import { AlertsView, ChatView, SettingsView } from "./views/SharedViews";
import { StudentHomeView, StudentLeaveEarlyView, StudentPassView, StudentRadarView, StudentWalletView } from "./views/StudentViews";
import { CrewDutyView, CrewHaltsView, CrewMapView, CrewSeatsView } from "./views/CrewViews";
import { TeacherCommuteView, TeacherGatePassesView, TeacherHomeView, TeacherScheduleView } from "./views/TeacherViews";
import {
  AdminUsersView,
  AdminZonesView,
  DeveloperErrorsView,
  EngineerHardwareView,
  ManagerFleetView,
  ManagerPaymentsView,
  ManagerSecurityView,
  SuperAdminCampusesView,
  SuperAdminTripsView,
} from "./views/OpsViews";

interface NavItem {
  id: ViewId;
  label: string;
  section: string;
  icon: React.ComponentType<{ size?: number }>;
}

function navForRole(role: string): NavItem[] {
  const shared: NavItem[] = [
    { id: "chat", label: "Messages", section: "Workspace", icon: MessageSquare },
    { id: "alerts", label: "Alerts", section: "Workspace", icon: Bell },
    { id: "settings", label: "Settings", section: "Workspace", icon: Settings },
  ];

  if (role === "student") {
    return [
      { id: "home", label: "My Commute", section: "Commute", icon: BusFront },
      { id: "radar", label: "Live Map", section: "Commute", icon: MapPin },
      { id: "pass", label: "Backup Pass", section: "Commute", icon: QrCode },
      { id: "wallet", label: "Pass & Wallet", section: "Commute", icon: Wallet },
      { id: "leave-early", label: "Leave Early", section: "Commute", icon: LogOut },
      ...shared,
    ];
  }
  if (role === "teacher" || role === "faculty") {
    return [
      { id: "teacher-home", label: "Class Arrivals", section: "Teaching", icon: LayoutDashboard },
      { id: "teacher-gates", label: "Gate Passes", section: "Teaching", icon: TicketCheck },
      { id: "teacher-schedule", label: "Schedule", section: "Teaching", icon: CalendarDays },
      { id: "teacher-commute", label: "My Commute", section: "Teaching", icon: MapPin },
      ...shared,
    ];
  }
  if (role === "driver" || role === "conductor") {
    return [
      { id: "crew-duty", label: "Duty & Manifest", section: "On Duty", icon: BusFront },
      { id: "crew-map", label: "Live Route Map", section: "On Duty", icon: MapPin },
      { id: "crew-seats", label: "Seat Map", section: "On Duty", icon: Armchair },
      { id: "crew-halts", label: "Halts & SOS", section: "On Duty", icon: Siren },
      ...shared,
    ];
  }
  if (role === "super_admin") {
    return [
      { id: "campuses", label: "Campuses", section: "Super Admin", icon: Building2 },
      { id: "inter-campus-trips", label: "Inter-Campus Trips", section: "Super Admin", icon: ArrowLeftRight },
      { id: "admin-users", label: "Accounts & Roles", section: "Super Admin", icon: Users },
      ...shared,
    ];
  }
  if (role === "admin") {
    return [
      { id: "admin-users", label: "Accounts & Roles", section: "Administration", icon: Users },
      { id: "admin-zones", label: "Zones & Payroll", section: "Administration", icon: ReceiptIndianRupee },
      { id: "campuses", label: "Campus", section: "Administration", icon: Building2 },
      ...shared,
    ];
  }
  if (role === "transport_engineer") {
    return [
      { id: "engineer-hardware", label: "Hardware & Locks", section: "Engineering", icon: Cpu },
      ...shared,
    ];
  }
  if (role === "developer") {
    return [
      { id: "developer-errors", label: "Error Inbox", section: "Developer", icon: Bug },
      ...shared,
    ];
  }
  // transport_manager / transport_admin
  return [
    { id: "manager-fleet", label: "Live Fleet Map", section: "Operations", icon: MapPin },
    { id: "manager-security", label: "Security Alerts", section: "Operations", icon: ShieldAlert },
    { id: "crew-duty", label: "Dispatch & Duty", section: "Operations", icon: BusFront },
    { id: "crew-seats", label: "Seat Maps", section: "Operations", icon: Armchair },
    { id: "manager-payments", label: "Fee Inbox", section: "Operations", icon: ReceiptIndianRupee },
    ...(role === "transport_admin"
      ? [
          { id: "admin-users" as ViewId, label: "Accounts & Roles", section: "Administration", icon: Users },
          { id: "admin-zones" as ViewId, label: "Zones & Payroll", section: "Administration", icon: ReceiptIndianRupee },
        ]
      : []),
    ...shared,
  ];
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<DesktopUser | null>(null);
  const [view, setView] = useState<ViewId>("home");
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [systemDark, setSystemDark] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);

  const isDark = themeMode === "dark" ? true : themeMode === "light" ? false : systemDark;
  const isMac = window.campusfleetDesktop.platform === "darwin";

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  }, [isDark]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      window.campusfleetDesktop.getSessionUser(),
      window.campusfleetDesktop.getTheme(),
      window.campusfleetDesktop.getSystemDark(),
    ]).then(([u, t, sd]) => {
      if (!active) return;
      setThemeMode(t);
      setSystemDark(sd);
      if (u) {
        setUser(u);
        const list = navForRole(u.role);
        setView(list[0].id);
      }
      setBooting(false);
    });

    const offAuth = window.campusfleetDesktop.onAuthChanged((u) => {
      setUser(u);
      if (u) setView(navForRole(u.role)[0].id);
    });
    const offSys = window.campusfleetDesktop.onSystemThemeChanged(setSystemDark);
    const offCmd = window.campusfleetDesktop.onCommandPalette(() => setCmdOpen((v) => !v));
    const offRef = window.campusfleetDesktop.onRefresh(() => setRefreshNonce((n) => n + 1));
    const offNav = window.campusfleetDesktop.onNavigate((v) => {
      if (v === "home" && user) setView(navForRole(user.role)[0].id);
    });

    return () => {
      active = false;
      offAuth();
      offSys();
      offCmd();
      offRef();
      offNav();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSetTheme = useCallback(async (next: ThemeMode) => {
    setThemeMode(next);
    await window.campusfleetDesktop.setTheme(next);
  }, []);

  const handleAuth = useCallback((nextUser: DesktopUser) => {
    setUser(nextUser);
    setView(navForRole(nextUser.role)[0].id);
  }, []);

  const handleLogout = useCallback(async () => {
    await window.campusfleetDesktop.logout();
    setUser(null);
  }, []);

  const navItems = useMemo(() => (user ? navForRole(user.role) : []), [user]);
  const sections = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of navItems) {
      const arr = map.get(item.section) ?? [];
      arr.push(item);
      map.set(item.section, arr);
    }
    return Array.from(map.entries());
  }, [navItems]);

  const activeNav = navItems.find((i) => i.id === view) ?? navItems[0];

  if (booting) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <BrandMark />
      </div>
    );
  }

  if (!user) {
    return <LoginView isDark={isDark} onToggleTheme={handleSetTheme} onAuthenticated={handleAuth} />;
  }

  const renderView = () => {
    switch (view) {
      case "home": return <StudentHomeView key={refreshNonce} onNavigate={setView} />;
      case "radar": return <StudentRadarView key={refreshNonce} isDark={isDark} />;
      case "pass": return <StudentPassView key={refreshNonce} />;
      case "wallet": return <StudentWalletView key={refreshNonce} />;
      case "leave-early": return <StudentLeaveEarlyView key={refreshNonce} />;
      case "crew-duty": return <CrewDutyView key={refreshNonce} user={user} />;
      case "crew-map": return <CrewMapView key={refreshNonce} isDark={isDark} />;
      case "crew-seats": return <CrewSeatsView key={refreshNonce} user={user} />;
      case "crew-halts": return <CrewHaltsView key={refreshNonce} />;
      case "teacher-home": return <TeacherHomeView key={refreshNonce} />;
      case "teacher-gates": return <TeacherGatePassesView key={refreshNonce} />;
      case "teacher-schedule": return <TeacherScheduleView key={refreshNonce} />;
      case "teacher-commute": return <TeacherCommuteView key={refreshNonce} isDark={isDark} />;
      case "manager-fleet": return <ManagerFleetView key={refreshNonce} isDark={isDark} />;
      case "manager-security": return <ManagerSecurityView key={refreshNonce} />;
      case "manager-payments": return <ManagerPaymentsView key={refreshNonce} />;
      case "admin-users": return <AdminUsersView key={refreshNonce} user={user} />;
      case "admin-zones": return <AdminZonesView key={refreshNonce} user={user} />;
      case "campuses": return <SuperAdminCampusesView key={refreshNonce} user={user} isDark={isDark} />;
      case "inter-campus-trips": return <SuperAdminTripsView key={refreshNonce} />;
      case "engineer-hardware": return <EngineerHardwareView key={refreshNonce} user={user} />;
      case "developer-errors": return <DeveloperErrorsView key={refreshNonce} />;
      case "chat": return <ChatView key={refreshNonce} />;
      case "alerts": return <AlertsView key={refreshNonce} />;
      case "settings": return <SettingsView user={user} themeMode={themeMode} onSetTheme={handleSetTheme} onSignOut={() => void handleLogout()} />;
      default: return <StudentHomeView key={refreshNonce} onNavigate={setView} />;
    }
  };

  const filteredCmd = navItems.filter((n) => !cmdQuery.trim() || n.label.toLowerCase().includes(cmdQuery.toLowerCase()));

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className={`sidebar-top${isMac ? " is-mac" : ""}`}>
          <BrandMark />
        </div>

        <nav className="sidebar-nav" aria-label="Primary">
          <button type="button" className="cmd-trigger" onClick={() => setCmdOpen(true)} style={{ marginBottom: 6 }}>
            <span className="row" style={{ gap: 6 }}><Search size={14} /> Jump to…</span>
            <span className="kbd">{isMac ? "⌘K" : "Ctrl K"}</span>
          </button>

          {sections.map(([section, items]) => (
            <div key={section} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <div className="nav-section">{section}</div>
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item${activeNav?.id === item.id ? " active" : ""}`}
                    onClick={() => setView(item.id)}
                  >
                    <Icon size={16} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <button type="button" className="nav-item" style={{ padding: 6, minHeight: 48 }} onClick={() => setView("settings")}>
            {user.photoUrl ? (
              <img src={user.photoUrl} alt="" className="avatar" />
            ) : (
              <div className="avatar">{initialsOf(user.fullName)}</div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="truncate" style={{ fontWeight: 600, color: "var(--fg)" }}>{user.fullName}</div>
              <div className="text-xs muted truncate">{formatRoleLabel(user.role)}</div>
            </div>
          </button>
        </div>
      </aside>

      <div className="main-col">
        <header className="titlebar">
          <h1 className="page-title truncate">{activeNav?.label || "CampusFleet"}</h1>
          <div className="titlebar-actions">
            <span className="text-xs muted">v{window.campusfleetDesktop.version}</span>
          </div>
        </header>
        {renderView()}
      </div>

      {cmdOpen ? (
        <Modal title="Quick jump" onClose={() => { setCmdOpen(false); setCmdQuery(""); }}>
          <input className="input" autoFocus placeholder="Type a screen name…" value={cmdQuery} onChange={(e) => setCmdQuery(e.target.value)} />
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {filteredCmd.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    setView(item.id);
                    setCmdOpen(false);
                    setCmdQuery("");
                  }}
                >
                  <Icon size={16} />
                  <span>{item.label}</span>
                  <span className="text-xs muted" style={{ marginLeft: "auto" }}>{item.section}</span>
                </button>
              );
            })}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
