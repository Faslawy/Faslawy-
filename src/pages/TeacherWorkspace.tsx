import {lazy, Suspense, useCallback, useEffect, useState} from 'react';
import {
  LayoutDashboard,
  QrCode,
  Users,
  CalendarClock,
  Wallet,
  GraduationCap,
  Shield,
  LogOut,
  Bell,
  Download,
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageSquare,
  Menu,
  X,
  Calendar,
} from 'lucide-react';
import {BrandLogo} from '../components/BrandLogo';
import {PWAInstallButton} from '../components/PWAInstallButton';
import type {GroupItem, SessionItem, StudentItem, TeacherDashboardData} from '../components/teacher/types';
import {ApiError, downloadCsv, type AuthUser} from '../lib/api';
import {
  fetchTeacherDashboard,
  fetchTeacherGroups,
  fetchTeacherSessions,
  fetchTeacherStudents,
  markNotificationsRead,
  prepareWhatsappMessage,
} from '../lib/supabaseApi';

const ScannerTab = lazy(() =>
  import('../components/teacher/ScannerTab').then((m) => ({default: m.ScannerTab})),
);
const StudentsAndCardsTab = lazy(() =>
  import('../components/teacher/StudentsAndCardsTab').then((m) => ({default: m.StudentsAndCardsTab})),
);
const GroupsTab = lazy(() =>
  import('../components/teacher/GroupsTab').then((m) => ({default: m.GroupsTab})),
);
const FinanceTab = lazy(() =>
  import('../components/teacher/FinanceTab').then((m) => ({default: m.FinanceTab})),
);
const ExamsHomeworkTab = lazy(() =>
  import('../components/teacher/ExamsHomeworkTab').then((m) => ({default: m.ExamsHomeworkTab})),
);
const AssistantsAndSettingsTab = lazy(() =>
  import('../components/teacher/AssistantsAndSettingsTab').then((m) => ({
    default: m.AssistantsAndSettingsTab,
  })),
);

type TeacherTab =
  | 'overview'
  | 'scanner'
  | 'students'
  | 'groups'
  | 'finance'
  | 'exams'
  | 'settings';

interface TeacherWorkspaceProps {
  user: AuthUser;
  onLogout: () => void;
}

export function TeacherWorkspace({user, onLogout}: TeacherWorkspaceProps) {
  const [tab, setTab] = useState<TeacherTab>('overview');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);

  const [selectedGroupId, setSelectedGroupId] = useState<string>(() => {
    try {
      return localStorage.getItem('faslawy_last_group') || 'all';
    } catch {
      return 'all';
    }
  });
  const [selectedSessionId, setSelectedSessionId] = useState<string>(() => {
    try {
      return localStorage.getItem('faslawy_last_session') || '';
    } catch {
      return '';
    }
  });

  const [dashboard, setDashboard] = useState<TeacherDashboardData | null>(null);
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [activityFilter, setActivityFilter] = useState<'all' | 'present' | 'late' | 'arrears'>('all');
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [quickWaModal, setQuickWaModal] = useState<{
    studentName: string;
    previewText: string;
    whatsappUrl: string;
  } | null>(null);

  const isTeacherAdmin = user.role === 'super_admin' || user.memberRole === 'teacher_admin';
  const perms = user.permissions || {};

  const canScan = Boolean(perms.attendance_scan);
  const canEditAttendance = Boolean(perms.attendance_edit);
  const canManageStudents = Boolean(perms.students_manage);
  const canManageGroups = Boolean(perms.groups_manage);
  const canCollect = Boolean(perms.finance_collect);
  const canExpenses = Boolean(perms.finance_expenses);
  const canDailyClose = Boolean(perms.finance_daily_close);
  const canProfitReports = Boolean(perms.finance_profit_reports);
  const canManageExams = Boolean(perms.exams_manage);
  const canManageHomework = Boolean(perms.homework_manage);
  const canWhatsApp = Boolean(perms.whatsapp_prepare);
  const canPortalInvites = Boolean(perms.portal_invites);
  const hasAnyFinance = canCollect || canExpenses || canDailyClose || canProfitReports;
  const hasSettings = isTeacherAdmin || canWhatsApp || canPortalInvites;

  const teacherId = dashboard?.teacher.id || user.teacherId || '';

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setFeedback({type, text});
    window.setTimeout(() => setFeedback(null), 5000);
  }, []);

  const loadWorkspace = useCallback(async () => {
    const activeTeacherId = user.teacherId;
    if (!activeTeacherId) return;
    try {
      const [dashRes, grpRes, sessRes, stRes] = await Promise.all([
        fetchTeacherDashboard(activeTeacherId, selectedGroupId),
        fetchTeacherGroups(activeTeacherId),
        fetchTeacherSessions(activeTeacherId),
        fetchTeacherStudents(activeTeacherId, 'all'),
      ]);
      setDashboard(dashRes);
      setGroups(grpRes);
      setSessions(sessRes);
      setStudents(stRes);
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر تحميل مساحة المعلم.');
    }
  }, [user.teacherId, selectedGroupId, notify]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleGroupSelect = (gid: string) => {
    setSelectedGroupId(gid);
    try {
      localStorage.setItem('faslawy_last_group', gid);
    } catch {
      // ignore
    }
  };

  const handleSessionSelect = (sid: string) => {
    setSelectedSessionId(sid);
    try {
      localStorage.setItem('faslawy_last_session', sid);
    } catch {
      // ignore
    }
  };

  const handleQuickWhatsApp = async (studentId: string, studentName: string) => {
    if (!teacherId) return;
    try {
      const res = await prepareWhatsappMessage(teacherId, studentId, 'attendance');
      setQuickWaModal({
        studentName,
        previewText: res.previewText,
        whatsappUrl: res.whatsappUrl,
      });
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر تجهيز رسالة واتساب.');
    }
  };

  const handleToggleNotifications = async () => {
    const nextOpen = !showNotifications;
    setShowNotifications(nextOpen);
    const hasUnread = (dashboard?.notifications ?? []).some((n) => !n.is_read);
    if (nextOpen && hasUnread && teacherId) {
      try {
        await markNotificationsRead(teacherId);
        setDashboard((prev) =>
          prev
            ? {
                ...prev,
                notifications: prev.notifications.map((n) => ({...n, is_read: true})),
              }
            : prev,
        );
      } catch {
        // ignore read sync error
      }
    }
  };

  const navItems: Array<{id: TeacherTab; label: string; icon: typeof LayoutDashboard; show: boolean}> = [
    {id: 'overview', label: 'الرئيسية', icon: LayoutDashboard, show: true},
    {id: 'scanner', label: 'الماسح والحضور', icon: QrCode, show: canScan || canEditAttendance},
    {id: 'students', label: 'الطلاب والكروت', icon: Users, show: true},
    {id: 'groups', label: 'المجموعات والمواعيد', icon: CalendarClock, show: true},
    {id: 'finance', label: 'المصاريف والحسابات', icon: Wallet, show: hasAnyFinance},
    {id: 'exams', label: 'الدرجات والواجبات', icon: GraduationCap, show: true},
    {id: 'settings', label: 'المساعدون والتواصل', icon: Shield, show: hasSettings},
  ];

  const visibleNav = navItems.filter((n) => n.show);
  const activityRows = (dashboard?.todayActivity ?? []).filter((row) => {
    if (activityFilter === 'present') return row.attendance_status === 'present';
    if (activityFilter === 'late') return row.attendance_status === 'late';
    if (activityFilter === 'arrears') return (row.balance_egp ?? 0) > 0;
    return true;
  });

  const todayDisplay = new Intl.DateTimeFormat('ar-EG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  return (
    <div dir="rtl" className="flex min-h-screen bg-[#F5F8F6] pb-16 text-[#1B2E28] lg:pb-0">
      {/* Desktop Fixed Right Sidebar (Matches Reference Image 1795851101381_2a7b5427.jpg) */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between bg-[#073D32] text-white lg:flex print:hidden">
        <div>
          <div className="border-b border-white/10 px-5 py-5">
            <BrandLogo variant="dark" subtitle={dashboard?.teacher.center_name || 'لوحة تحكم المعلم'} />
          </div>
          <nav className="space-y-1.5 px-3 py-5" aria-label="تنقل المعلم">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex min-h-[46px] w-full cursor-pointer items-center gap-3 rounded-xl px-4 text-sm font-bold transition-colors ${
                    active
                      ? 'bg-[#0B8060]/45 text-white ring-1 ring-[#D4A63A]/40'
                      : 'text-[#EAF4EF]/80 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'text-[#D4A63A]' : ''}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t border-white/10 p-4">
          <div className="rounded-xl bg-white/8 p-3">
            <p className="text-sm font-bold">{user.displayName}</p>
            <p className="text-xs text-[#D4A63A]">
              {isTeacherAdmin ? 'معلم معتمد' : 'مساعد'} {dashboard?.teacher.subject ? `· ${dashboard.teacher.subject}` : ''}
            </p>
            {dashboard?.subscription && (
              <p className="mt-1 text-[11px] text-[#EAF4EF]/80">
                الباقة: {dashboard.subscription.plan_name}
              </p>
            )}
          </div>
          <PWAInstallButton variant="dark" />
          <button
            type="button"
            onClick={onLogout}
            className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 text-xs font-bold text-white hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Mobile Slide Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileDrawerOpen(false)} />
          <aside className="relative z-10 flex w-72 flex-col justify-between bg-[#073D32] p-4 text-white">
            <div>
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <BrandLogo variant="dark" subtitle={dashboard?.teacher.center_name || 'فصلاوي'} />
                <button type="button" onClick={() => setMobileDrawerOpen(false)} className="cursor-pointer p-1">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1.5">
                {visibleNav.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTab(item.id);
                        setMobileDrawerOpen(false);
                      }}
                      className={`flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-xl px-4 text-sm font-bold ${
                        tab === item.id ? 'bg-[#0B8060]/50 text-white' : 'text-[#EAF4EF]/80'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/20 text-xs font-bold"
            >
              <LogOut className="h-4 w-4" />
              <span>تسجيل الخروج</span>
            </button>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 border-b border-[#073D32]/10 bg-white/92 px-4 py-3 backdrop-blur-md sm:px-6 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-[#073D32]/15 text-[#073D32] lg:hidden"
                aria-label="فتح القائمة"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div>
                <h1 className="text-base font-extrabold text-[#073D32] sm:text-xl">
                  لوحة تحكم المعلم • {visibleNav.find((n) => n.id === tab)?.label}
                </h1>
                <p className="flex items-center gap-1.5 text-xs text-[#64736D]">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{todayDisplay}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedGroupId}
                onChange={(e) => handleGroupSelect(e.target.value)}
                aria-label="تصفية حسب المجموعة"
                className="min-h-[40px] max-w-[200px] rounded-xl border border-[#073D32]/15 bg-[#F5F8F6] px-3 text-xs font-bold text-[#073D32]"
              >
                <option value="all">جميع المجموعات</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>

              <div className="relative">
                <button
                  type="button"
                  onClick={handleToggleNotifications}
                  className="relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-[#073D32]/15 bg-white text-[#073D32]"
                  aria-label="التنبيهات"
                >
                  <Bell className="h-4 w-4" />
                  {(dashboard?.notifications ?? []).some((n) => !n.is_read) && (
                    <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#D4A63A]" />
                  )}
                </button>
                {showNotifications && (
                  <div className="absolute left-0 mt-2 w-72 rounded-2xl border border-[#073D32]/15 bg-white p-3 shadow-xl">
                    <div className="flex items-center justify-between border-b pb-2">
                      <p className="text-xs font-extrabold text-[#073D32]">التنبيهات</p>
                      <button
                        type="button"
                        onClick={() => setShowNotifications(false)}
                        className="cursor-pointer rounded-lg p-1 text-[#64736D] hover:bg-[#F5F8F6]"
                        aria-label="إغلاق التنبيهات"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-2 max-h-60 space-y-2 overflow-y-auto text-xs">
                      {(dashboard?.notifications ?? []).length === 0 ? (
                        <p className="py-3 text-center text-[#64736D]">لا توجد تنبيهات جديدة</p>
                      ) : (
                        dashboard!.notifications.map((n) => (
                          <div key={n.id} className="rounded-xl bg-[#F5F8F6] p-2.5">
                            <p className="font-bold text-[#073D32]">{n.title}</p>
                            <p className="mt-0.5 text-[11px] text-[#64736D]">{n.body}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {canScan && (
                <button
                  type="button"
                  onClick={() => setTab('scanner')}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border-2 border-[#D4A63A] bg-gradient-to-l from-[#075B45] to-[#073D32] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:opacity-95"
                >
                  <QrCode className="h-4 w-4 text-[#D4A63A]" />
                  <span>فتح ماسح QR للحضور</span>
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 space-y-6 p-4 sm:p-6">
          {/* Expired Subscription Banner (Preserves all data) */}
          {dashboard?.subscription?.is_expired && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#B94B4B]/35 bg-[#B94B4B]/10 p-4 text-xs font-bold text-[#B94B4B]">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <span>
                  انتهت صلاحية الباقة أو الحساب موقوف مؤقتًا. بياناتك محفوظة بالكامل ويمكنك القراءة
                  والتصدير، ويرجى التواصل مع المالك للتجديد لإضافة سجلات جديدة.
                </span>
              </div>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`rounded-2xl border px-4 py-3 text-xs font-bold ${
                feedback.type === 'ok'
                  ? 'border-[#1D8A5A]/30 bg-[#1D8A5A]/10 text-[#1D8A5A]'
                  : 'border-[#B94B4B]/30 bg-[#B94B4B]/10 text-[#B94B4B]'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Overview Tab */}
          {tab === 'overview' && (
            <>
              {/* 4 KPI Cards matching Reference Image */}
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl bg-gradient-to-br from-[#073D32] to-[#075B45] p-5 text-white shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#EAF4EF]">إجمالي الطلاب</span>
                    <Users className="h-5 w-5 text-[#D4A63A]" />
                  </div>
                  <p className="mt-3 text-3xl font-extrabold tabular-nums">
                    {dashboard?.kpis.totalStudents ?? 0} طالب
                  </p>
                  <p className="mt-1 text-[11px] text-[#EAF4EF]/80">
                    الحد المتاح: {dashboard?.subscription?.max_students ?? 'مفتوح'}
                  </p>
                </div>

                <div className="rounded-2xl bg-gradient-to-br from-[#075B45] to-[#0B8060] p-5 text-white shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#EAF4EF]">حضور اليوم</span>
                    <CheckCircle2 className="h-5 w-5 text-[#D4A63A]" />
                  </div>
                  <p className="mt-3 text-3xl font-extrabold tabular-nums">
                    {dashboard?.kpis.presentToday ?? 0} / {dashboard?.kpis.enrolledToday ?? 0}
                  </p>
                  <p className="mt-1 text-[11px] text-[#EAF4EF]/85">
                    نسبة الحضور:{' '}
                    {dashboard?.kpis.enrolledToday
                      ? Math.round((dashboard.kpis.presentToday / dashboard.kpis.enrolledToday) * 100)
                      : 0}
                    %
                  </p>
                </div>

                {canCollect || canProfitReports ? (
                  <div className="rounded-2xl bg-gradient-to-br from-[#073D32] to-[#075B45] p-5 text-white shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#EAF4EF]">المصاريف المحصلة (الشهر)</span>
                      <Wallet className="h-5 w-5 text-[#D4A63A]" />
                    </div>
                    <p className="mt-3 text-3xl font-extrabold tabular-nums">
                      {(dashboard?.kpis.monthCollectedEgp ?? 0).toLocaleString('ar-EG')} ج.م
                    </p>
                    <p className="mt-1 text-[11px] text-[#EAF4EF]/80">دفتر المدفوعات الفعلي</p>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                    <span className="text-xs font-bold text-[#64736D]">المجموعات النشطة</span>
                    <p className="mt-3 text-3xl font-extrabold text-[#073D32] tabular-nums">
                      {dashboard?.usage.groups ?? 0}
                    </p>
                    <p className="mt-1 text-[11px] text-[#64736D]">مجموعة دراسية</p>
                  </div>
                )}

                {canCollect || canProfitReports ? (
                  <div className="rounded-2xl bg-gradient-to-br from-[#B77A19] to-[#D4A63A] p-5 text-[#073D32] shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold">متأخرات الدفع</span>
                      <AlertTriangle className="h-5 w-5" />
                    </div>
                    <p className="mt-3 text-3xl font-extrabold tabular-nums">
                      {(dashboard?.kpis.totalArrearsEgp ?? 0).toLocaleString('ar-EG')} ج.م
                    </p>
                    <p className="mt-1 text-[11px] font-bold">
                      لا تمنع تسجيل الحضور تلقائيًا
                    </p>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                    <span className="text-xs font-bold text-[#64736D]">جلسات اليوم</span>
                    <p className="mt-3 text-3xl font-extrabold text-[#073D32] tabular-nums">
                      {sessions.filter((s) => s.session_date === dashboard?.today).length}
                    </p>
                    <p className="mt-1 text-[11px] text-[#64736D]">جلسة مفتوحة</p>
                  </div>
                )}
              </section>

              {/* Daily Attendance & Payments Table */}
              <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-[#073D32]">سجل حضور ومدفوعات الطلاب اليوم</h2>
                    <p className="text-xs text-[#64736D]">
                      إجمالي المسجلين اليوم: {dashboard?.todayActivity.length ?? 0} طالب
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {[
                      {id: 'all', label: 'الكل'},
                      {id: 'present', label: 'حاضر'},
                      {id: 'late', label: 'متأخر'},
                      ...(canCollect ? [{id: 'arrears', label: 'عليه متأخرات'}] : []),
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setActivityFilter(f.id as typeof activityFilter)}
                        className={`min-h-[34px] cursor-pointer rounded-full px-3.5 text-xs font-bold ${
                          activityFilter === f.id ? 'bg-[#073D32] text-white' : 'bg-[#F5F8F6] text-[#64736D]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          `faslawy-today-${dashboard?.today || 'log'}.csv`,
                          ['الكود', 'اسم الطالب', 'المجموعة', 'الحالة', 'الطريقة', 'الرصيد المتبقي'],
                          activityRows.map((r) => [
                            r.numeric_code,
                            r.student_name,
                            r.group_name,
                            r.attendance_status === 'present'
                              ? 'حاضر'
                              : r.attendance_status === 'late'
                                ? 'متأخر'
                                : r.attendance_status === 'excused'
                                  ? 'غائب بعذر'
                                  : 'غائب',
                            r.method === 'qr' ? 'QR' : 'يدوي',
                            r.balance_egp ?? '',
                          ]),
                        )
                      }
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#073D32]/15 px-3 text-xs font-bold text-[#073D32]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>تصدير Excel</span>
                    </button>
                  </div>
                </div>

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[680px] text-right text-xs">
                    <thead>
                      <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                        <th className="px-3 py-3 font-bold">كود الطالب</th>
                        <th className="px-3 py-3 font-bold">اسم الطالب</th>
                        <th className="px-3 py-3 font-bold">المجموعة</th>
                        <th className="px-3 py-3 font-bold">حالة الحضور</th>
                        {canCollect && <th className="px-3 py-3 font-bold">الحالة المالية</th>}
                        {canWhatsApp && <th className="px-3 py-3 font-bold">إشعار ولي الأمر</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#073D32]/8">
                      {activityRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#64736D]">
                            لم يتم تسجيل حضور اليوم بعد. افتح الماسح لتسجيل أول طالب.
                          </td>
                        </tr>
                      ) : (
                        activityRows.map((r) => (
                          <tr key={r.id}>
                            <td dir="ltr" className="px-3 py-3 text-right font-extrabold text-[#073D32] tabular-nums">
                              {r.numeric_code}
                            </td>
                            <td className="px-3 py-3 font-bold">{r.student_name}</td>
                            <td className="px-3 py-3 text-[#64736D]">{r.group_name}</td>
                            <td className="px-3 py-3">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                  r.attendance_status === 'present'
                                    ? 'bg-[#1D8A5A]/15 text-[#1D8A5A]'
                                    : r.attendance_status === 'late'
                                      ? 'bg-[#B77A19]/15 text-[#B77A19]'
                                      : 'bg-[#B94B4B]/15 text-[#B94B4B]'
                                }`}
                              >
                                {r.attendance_status === 'late' && <Clock className="h-3 w-3" />}
                                <span>
                                  {r.attendance_status === 'present'
                                    ? `حاضر (${r.method === 'qr' ? 'QR' : 'يدوي'})`
                                    : r.attendance_status === 'late'
                                      ? 'متأخر'
                                      : r.attendance_status === 'excused'
                                        ? 'غائب بعذر'
                                        : 'غائب'}
                                </span>
                              </span>
                            </td>
                            {canCollect && (
                              <td className="px-3 py-3">
                                {r.balance_egp !== null && r.balance_egp > 0 ? (
                                  <span className="rounded-full bg-[#B77A19]/15 px-2.5 py-0.5 font-bold text-[#8A5A10] tabular-nums">
                                    متأخرات {r.balance_egp.toLocaleString('ar-EG')} ج.م
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-[#1D8A5A]/15 px-2.5 py-0.5 font-bold text-[#1D8A5A]">
                                    مسدد
                                  </span>
                                )}
                              </td>
                            )}
                            {canWhatsApp && (
                              <td className="px-3 py-3">
                                <button
                                  type="button"
                                  onClick={() => handleQuickWhatsApp(r.student_id, r.student_name)}
                                  className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg bg-[#1D8A5A]/12 px-2.5 text-[11px] font-bold text-[#1D8A5A]"
                                >
                                  <MessageSquare className="h-3 w-3" />
                                  <span>إشعار</span>
                                </button>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <Suspense
            fallback={
              <div className="rounded-2xl border border-[#073D32]/10 bg-white p-6 text-center text-xs font-bold text-[#64736D]">
                جارٍ تحميل القسم...
              </div>
            }
          >
            {tab === 'scanner' && (
              <ScannerTab
                teacherId={teacherId}
                groups={groups}
                sessions={sessions}
                students={students}
                selectedSessionId={selectedSessionId}
                onSelectSessionId={handleSessionSelect}
                canScan={canScan}
                canEditAttendance={canEditAttendance}
                canManageStudents={canManageStudents}
                onRefreshDashboard={loadWorkspace}
                onNotify={notify}
              />
            )}

            {tab === 'students' && (
              <StudentsAndCardsTab
                teacherId={teacherId}
                students={students}
                groups={groups}
                centerName={dashboard?.teacher.center_name || 'فصلاوي'}
                canManageStudents={canManageStudents}
                isTeacherAdmin={isTeacherAdmin}
                onRefresh={loadWorkspace}
                onNotify={notify}
              />
            )}

            {tab === 'groups' && (
              <GroupsTab
                teacherId={teacherId}
                groups={groups}
                sessions={sessions}
                canManage={canManageGroups}
                canScan={canScan}
                onRefresh={loadWorkspace}
                onOpenScannerWithSession={(sid) => {
                  handleSessionSelect(sid);
                  setTab('scanner');
                }}
                onNotify={notify}
              />
            )}

            {tab === 'finance' && hasAnyFinance && (
              <FinanceTab
                teacherId={teacherId}
                students={students}
                canCollect={canCollect}
                canExpenses={canExpenses}
                canDailyClose={canDailyClose}
                canProfitReports={canProfitReports}
                onRefreshDashboard={loadWorkspace}
                onNotify={notify}
              />
            )}

            {tab === 'exams' && (
              <ExamsHomeworkTab
                teacherId={teacherId}
                groups={groups}
                canManageExams={canManageExams}
                canManageHomework={canManageHomework}
                onNotify={notify}
              />
            )}

            {tab === 'settings' && hasSettings && (
              <AssistantsAndSettingsTab
                teacherId={teacherId}
                students={students}
                isTeacherAdmin={isTeacherAdmin}
                canWhatsApp={canWhatsApp}
                canPortalInvites={canPortalInvites}
                onNotify={notify}
              />
            )}
          </Suspense>

          {quickWaModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[#073D32]/10 pb-3">
                  <h3 className="text-base font-extrabold text-[#073D32]">
                    معاينة رسالة واتساب — {quickWaModal.studentName}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setQuickWaModal(null)}
                    className="cursor-pointer p-1 text-[#64736D]"
                    aria-label="إغلاق"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <p className="mt-4 rounded-2xl bg-[#F5F8F6] p-4 text-xs leading-relaxed text-[#1B2E28]">
                  {quickWaModal.previewText}
                </p>
                <div className="mt-5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickWaModal(null)}
                    className="min-h-[40px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
                  >
                    إلغاء
                  </button>
                  <a
                    href={quickWaModal.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setQuickWaModal(null)}
                    className="inline-flex min-h-[40px] items-center rounded-xl bg-[#1D8A5A] px-5 text-xs font-bold text-white"
                  >
                    فتح في واتساب
                  </a>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Sticky Bottom Navigation (<=15% height, Scanner prominent) */}
      <nav
        aria-label="التنقل السفلي"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-white/15 bg-[#073D32] px-1 py-1.5 text-white lg:hidden print:hidden"
      >
        <button
          type="button"
          onClick={() => setTab('overview')}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-bold ${
            tab === 'overview' ? 'text-[#D4A63A]' : 'text-[#EAF4EF]/80'
          }`}
        >
          <LayoutDashboard className="h-4 w-4" />
          <span>الرئيسية</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('students')}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-bold ${
            tab === 'students' ? 'text-[#D4A63A]' : 'text-[#EAF4EF]/80'
          }`}
        >
          <Users className="h-4 w-4" />
          <span>الطلاب</span>
        </button>
        {canScan ? (
          <button
            type="button"
            onClick={() => setTab('scanner')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-xl bg-[#D4A63A] py-1 text-[10px] font-extrabold text-[#073D32] shadow-sm"
          >
            <QrCode className="h-5 w-5" />
            <span>الماسح</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setTab('groups')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-bold ${
              tab === 'groups' ? 'text-[#D4A63A]' : 'text-[#EAF4EF]/80'
            }`}
          >
            <CalendarClock className="h-4 w-4" />
            <span>المجموعات</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab(hasAnyFinance ? 'finance' : 'groups')}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-bold ${
            tab === 'finance' ? 'text-[#D4A63A]' : 'text-[#EAF4EF]/80'
          }`}
        >
          <Wallet className="h-4 w-4" />
          <span>{hasAnyFinance ? 'المالية' : 'المجموعات'}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('exams')}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-bold ${
            tab === 'exams' ? 'text-[#D4A63A]' : 'text-[#EAF4EF]/80'
          }`}
        >
          <GraduationCap className="h-4 w-4" />
          <span>الدرجات</span>
        </button>
      </nav>
    </div>
  );
}
