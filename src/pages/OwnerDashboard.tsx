import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  LayoutDashboard,
  Building2,
  PackageCheck,
  CreditCard,
  ShieldCheck,
  Search,
  Plus,
  Download,
  LogOut,
  Users,
  Award,
  TrendingUp,
  UserCheck,
  RefreshCw,
  SlidersHorizontal,
  Headset,
  X,
  Menu,
  Calendar,
} from 'lucide-react';
import {BrandLogo} from '../components/BrandLogo';
import {PWAInstallButton} from '../components/PWAInstallButton';
import {ApiError, downloadCsv, type AuthUser} from '../lib/api';
import {
  createOwnerTeacher,
  fetchOwnerAuditLogs,
  fetchOwnerOverview,
  fetchOwnerPlans,
  fetchOwnerTeachers,
  fetchPlatformPayments,
  getMyAuthContext,
  renewTeacherSubscription,
  saveOwnerPlan,
  startSupportSession,
  updateTeacherLimits,
} from '../lib/supabaseApi';

type OwnerTab = 'overview' | 'teachers' | 'plans' | 'payments' | 'audit';

interface OwnerOverview {
  kpis: {
    totalTeachers: number;
    activeSubscriptions: number;
    expiringSoonCount: number;
    expiredCount: number;
    suspendedCount: number;
    totalActiveStudentsPlatform: number;
    monthlyPlatformRevenueEgp: number;
    totalPlatformRevenueEgp: number;
  };
  growthSeries: Array<{month: string; new_teachers: number}>;
}

interface PlanRow {
  id: string;
  name: string;
  description: string | null;
  price_egp: number;
  duration_days: number;
  max_students: number | null;
  max_groups: number | null;
  max_assistants: number | null;
  max_monthly_exams: number | null;
  is_public: boolean;
  is_active: boolean;
  discount_type: 'none' | 'percent' | 'fixed';
  discount_value: number;
}

interface TeacherRow {
  id: string;
  center_name: string;
  subject: string | null;
  contact_phone: string | null;
  teacher_status: string;
  display_name: string;
  email: string;
  plan_id: string | null;
  plan_name: string | null;
  ends_at: string | null;
  effective_status: 'active' | 'expiring_soon' | 'expired' | 'suspended';
  max_students: number | null;
  max_groups: number | null;
  max_assistants: number | null;
  max_monthly_exams: number | null;
  students_count: number;
  groups_count: number;
  assistants_count: number;
  monthly_exams_count: number;
}

interface PlatformPaymentRow {
  id: string;
  teacher_name: string;
  center_name: string;
  amount_egp: number;
  payment_method: string;
  reference: string | null;
  notes: string | null;
  paid_at: string;
}

interface AuditLogRow {
  id: string;
  actor_name: string | null;
  actor_role: string;
  center_name: string | null;
  action: string;
  entity: string;
  reason: string | null;
  created_at: string;
}

interface OwnerDashboardProps {
  user: AuthUser;
  onLogout: () => void;
  onStartSupportSession: (nextUser: AuthUser) => void;
}

const STATUS_BADGE: Record<TeacherRow['effective_status'], {label: string; cls: string}> = {
  active: {label: 'نشط', cls: 'bg-[#1D8A5A]/15 text-[#1D8A5A]'},
  expiring_soon: {label: 'قريب الانتهاء', cls: 'bg-[#B77A19]/15 text-[#B77A19]'},
  expired: {label: 'منتهي', cls: 'bg-[#B94B4B]/15 text-[#B94B4B]'},
  suspended: {label: 'موقوف', cls: 'bg-[#64736D]/20 text-[#1B2E28]'},
};

export function OwnerDashboard({user, onLogout, onStartSupportSession}: OwnerDashboardProps) {
  const [tab, setTab] = useState<OwnerTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [overview, setOverview] = useState<OwnerOverview | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const [payments, setPayments] = useState<PlatformPaymentRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  // Modals
  const [showAddTeacher, setShowAddTeacher] = useState(false);
  const [showPlanModal, setShowPlanModal] = useState<PlanRow | 'new' | null>(null);
  const [renewTeacher, setRenewTeacher] = useState<TeacherRow | null>(null);
  const [editTeacher, setEditTeacher] = useState<TeacherRow | null>(null);
  const [supportTarget, setSupportTarget] = useState<TeacherRow | null>(null);

  // Form states
  const [tName, setTName] = useState('');
  const [tEmail, setTEmail] = useState('');
  const [tPass, setTPass] = useState('');
  const [tPhone, setTPhone] = useState('');
  const [tCenter, setTCenter] = useState('');
  const [tSubject, setTSubject] = useState('');
  const [tPlanId, setTPlanId] = useState('');
  const [tInitPay, setTInitPay] = useState('');

  const [pName, setPName] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pPrice, setPPrice] = useState('350');
  const [pDays, setPDays] = useState('30');
  const [pMaxStudents, setPMaxStudents] = useState('250');
  const [pMaxGroups, setPMaxGroups] = useState('15');
  const [pMaxAssistants, setPMaxAssistants] = useState('3');
  const [pMaxExams, setPMaxExams] = useState('20');
  const [pPublic, setPPublic] = useState(true);
  const [pDiscountType, setPDiscountType] = useState<'none' | 'percent' | 'fixed'>('none');
  const [pDiscountValue, setPDiscountValue] = useState('0');

  const [renewDays, setRenewDays] = useState('30');
  const [renewAmount, setRenewAmount] = useState('');
  const [renewMethod, setRenewMethod] = useState('cash');
  const [renewNotes, setRenewNotes] = useState('');

  const [editStatus, setEditStatus] = useState<'active' | 'suspended'>('active');
  const [editPlanId, setEditPlanId] = useState('');
  const [editMaxStudents, setEditMaxStudents] = useState('');
  const [editMaxGroups, setEditMaxGroups] = useState('');
  const [editMaxAssistants, setEditMaxAssistants] = useState('');
  const [editMaxExams, setEditMaxExams] = useState('');
  const [editReason, setEditReason] = useState('');

  const [supportReason, setSupportReason] = useState('');
  const [saving, setSaving] = useState(false);

  const loadTeachers = useCallback(async () => {
    try {
      const list = await fetchOwnerTeachers(statusFilter, searchQuery);
      setTeachers(list);
    } catch {
      // ignore filter fetch failure; surfaced on full refresh
    }
  }, [searchQuery, statusFilter]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ovRes, plRes, tcRes, pyRes, auRes] = await Promise.all([
        fetchOwnerOverview(),
        fetchOwnerPlans(),
        fetchOwnerTeachers(statusFilter, searchQuery),
        fetchPlatformPayments(),
        fetchOwnerAuditLogs(),
      ]);
      setOverview(ovRes);
      setPlans(plRes);
      setTeachers(tcRes);
      setPayments(pyRes);
      setAuditLogs(auRes);
      if (plRes.length > 0) {
        setTPlanId((prev) => prev || plRes[0].id);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'تعذر تحميل بيانات لوحة المالك.',
      });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadTeachers();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [loadTeachers]);

  const notify = (type: 'ok' | 'err', text: string) => {
    setFeedback({type, text});
    window.setTimeout(() => setFeedback(null), 5000);
  };

  const openPlanEditor = (plan: PlanRow | 'new') => {
    setShowPlanModal(plan);
    if (plan === 'new') {
      setPName('');
      setPDesc('');
      setPPrice('350');
      setPDays('30');
      setPMaxStudents('250');
      setPMaxGroups('15');
      setPMaxAssistants('3');
      setPMaxExams('20');
      setPPublic(true);
      setPDiscountType('none');
      setPDiscountValue('0');
    } else {
      setPName(plan.name);
      setPDesc(plan.description || '');
      setPPrice(String(plan.price_egp));
      setPDays(String(plan.duration_days));
      setPMaxStudents(plan.max_students === null ? '' : String(plan.max_students));
      setPMaxGroups(plan.max_groups === null ? '' : String(plan.max_groups));
      setPMaxAssistants(plan.max_assistants === null ? '' : String(plan.max_assistants));
      setPMaxExams(plan.max_monthly_exams === null ? '' : String(plan.max_monthly_exams));
      setPPublic(plan.is_public);
      setPDiscountType(plan.discount_type || 'none');
      setPDiscountValue(String(plan.discount_value || 0));
    }
  };

  const handleSavePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!showPlanModal) return;
    const discountValue = Number(pDiscountValue);
    if (!Number.isFinite(discountValue) || discountValue < 0 || (pDiscountType === 'percent' && discountValue > 100)) {
      notify('err', 'قيمة الخصم غير صحيحة. النسبة يجب ألا تتجاوز 100%.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: pName.trim(),
        description: pDesc.trim() || null,
        priceEgp: Number(pPrice) || 0,
        durationDays: Number(pDays) || 30,
        maxStudents: pMaxStudents.trim() === '' ? null : Number(pMaxStudents),
        maxGroups: pMaxGroups.trim() === '' ? null : Number(pMaxGroups),
        maxAssistants: pMaxAssistants.trim() === '' ? null : Number(pMaxAssistants),
        maxMonthlyExams: pMaxExams.trim() === '' ? null : Number(pMaxExams),
        isPublic: pPublic,
        discountType: pDiscountType,
        discountValue,
      };
      await saveOwnerPlan(showPlanModal === 'new' ? null : showPlanModal.id, payload);
      notify('ok', showPlanModal === 'new' ? 'تم إنشاء الباقة بنجاح.' : 'تم تحديث الباقة بنجاح.');
      setShowPlanModal(null);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر حفظ الباقة.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTeacher = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await createOwnerTeacher({
        displayName: tName.trim(),
        email: tEmail.trim(),
        password: tPass,
        phone: tPhone.trim() || undefined,
        centerName: tCenter.trim(),
        subject: tSubject.trim() || undefined,
        planId: tPlanId,
        initialPaymentEgp: tInitPay ? Number(tInitPay) : undefined,
      });
      setShowAddTeacher(false);
      setTName('');
      setTEmail('');
      setTPass('');
      setTPhone('');
      setTCenter('');
      setTSubject('');
      setTInitPay('');
      notify('ok', 'تم إنشاء حساب المعلم ومساحته المستقلة بنجاح.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر إنشاء حساب المعلم.');
    } finally {
      setSaving(false);
    }
  };

  const handleRenew = async (e: FormEvent) => {
    e.preventDefault();
    if (!renewTeacher) return;
    setSaving(true);
    try {
      await renewTeacherSubscription(renewTeacher.id, {
        extendDays: Number(renewDays) || 30,
        amountEgp: renewAmount ? Number(renewAmount) : undefined,
        paymentMethod: renewMethod,
        notes: renewNotes.trim() || undefined,
      });
      setRenewTeacher(null);
      setRenewAmount('');
      setRenewNotes('');
      notify('ok', 'تم تجديد الاشتراك وتسجيل الحركة.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر تجديد الاشتراك.');
    } finally {
      setSaving(false);
    }
  };

  const openEditTeacher = (t: TeacherRow) => {
    setEditTeacher(t);
    setEditStatus(t.teacher_status === 'suspended' ? 'suspended' : 'active');
    setEditPlanId(t.plan_id || '');
    setEditMaxStudents(t.max_students === null ? '' : String(t.max_students));
    setEditMaxGroups(t.max_groups === null ? '' : String(t.max_groups));
    setEditMaxAssistants(t.max_assistants === null ? '' : String(t.max_assistants));
    setEditMaxExams(t.max_monthly_exams === null ? '' : String(t.max_monthly_exams));
    setEditReason('');
  };

  const handleUpdateTeacher = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTeacher) return;
    setSaving(true);
    try {
      await updateTeacherLimits(editTeacher.id, {
        status: editStatus,
        planId: editPlanId || undefined,
        maxStudents: editMaxStudents.trim() === '' ? null : Number(editMaxStudents),
        maxGroups: editMaxGroups.trim() === '' ? null : Number(editMaxGroups),
        maxAssistants: editMaxAssistants.trim() === '' ? null : Number(editMaxAssistants),
        maxMonthlyExams: editMaxExams.trim() === '' ? null : Number(editMaxExams),
        reason: editReason.trim(),
      });
      setEditTeacher(null);
      notify('ok', 'تم تحديث حدود وصلاحية حساب المعلم في سجل التدقيق.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر تحديث الحساب.');
    } finally {
      setSaving(false);
    }
  };

  const handleStartSupport = async (e: FormEvent) => {
    e.preventDefault();
    if (!supportTarget) return;
    setSaving(true);
    try {
      const targetId = supportTarget.id;
      const supportSession = await startSupportSession(targetId, supportReason.trim());
      const refreshed = await getMyAuthContext().catch(() => null);
      setSupportTarget(null);
      setSupportReason('');
      onStartSupportSession(
        refreshed || {
          ...user,
          teacherId: targetId,
          memberRole: 'teacher_admin',
          supportSession,
        },
      );
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'تعذر بدء جلسة الدعم.');
    } finally {
      setSaving(false);
    }
  };

  const exportTeachersCsv = () => {
    downloadCsv(
      `faslawy-teachers-${new Date().toISOString().slice(0, 10)}.csv`,
      ['المعلم', 'السنتر', 'المادة', 'الباقة', 'الطلاب', 'المجموعات', 'المساعدون', 'انتهاء الاشتراك', 'الحالة'],
      teachers.map((t) => [
        t.display_name,
        t.center_name,
        t.subject || '',
        t.plan_name || '',
        `${t.students_count} / ${t.max_students ?? 'مفتوح'}`,
        `${t.groups_count} / ${t.max_groups ?? 'مفتوح'}`,
        `${t.assistants_count} / ${t.max_assistants ?? 'مفتوح'}`,
        t.ends_at ? t.ends_at.slice(0, 10) : '',
        STATUS_BADGE[t.effective_status].label,
      ]),
    );
  };

  const navItems: Array<{id: OwnerTab; label: string; icon: typeof LayoutDashboard}> = [
    {id: 'overview', label: 'الرئيسية', icon: LayoutDashboard},
    {id: 'teachers', label: 'المعلمون والسناتر', icon: Building2},
    {id: 'plans', label: 'الباقات والاشتراكات', icon: PackageCheck},
    {id: 'payments', label: 'مدفوعات المنصة', icon: CreditCard},
    {id: 'audit', label: 'سجل التدقيق', icon: ShieldCheck},
  ];

  const todayFormatted = new Intl.DateTimeFormat('ar-EG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  return (
    <div dir="rtl" className="flex min-h-screen bg-[#F5F8F6] text-[#1B2E28]">
      {/* Fixed Dark Emerald Sidebar (Desktop) */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between bg-[#073D32] text-white lg:flex">
        <div>
          <div className="border-b border-white/10 px-5 py-5">
            <BrandLogo variant="dark" subtitle="لوحة تحكم المالك • Super Admin" />
          </div>
          <nav className="space-y-1.5 px-3 py-5" aria-label="تنقل المالك">
            {navItems.map((item) => {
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
            <p className="text-xs font-bold text-[#D4A63A]">المالك • Super Admin</p>
            <p className="mt-0.5 truncate text-sm font-bold">{user.displayName}</p>
            <p className="truncate text-[11px] text-[#EAF4EF]/75">{user.email}</p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <PWAInstallButton variant="dark" />
          </div>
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

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 flex w-72 flex-col justify-between bg-[#073D32] p-4 text-white">
            <div>
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <BrandLogo variant="dark" subtitle="لوحة المالك" />
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-white/10"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTab(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-xl px-4 text-sm font-bold ${
                        active ? 'bg-[#0B8060]/50 text-white' : 'text-[#EAF4EF]/80'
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
        <header className="sticky top-0 z-30 border-b border-[#073D32]/10 bg-white/90 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-[#073D32]/15 text-[#073D32] lg:hidden"
                aria-label="فتح القائمة"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div>
                <h1 className="text-lg font-extrabold text-[#073D32] sm:text-xl">
                  لوحة تحكم المالك • إدارة المنصة
                </h1>
                <p className="flex items-center gap-1.5 text-xs text-[#64736D]">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{todayFormatted}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث عن معلم أو سنتر..."
                  className="min-h-[40px] w-48 rounded-xl border border-[#073D32]/15 bg-[#F5F8F6] pr-9 pl-3 text-xs focus:border-[#075B45] focus:bg-white focus:outline-none sm:w-64"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowAddTeacher(true)}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-l from-[#B77A19] to-[#D4A63A] px-4 py-2 text-xs font-extrabold text-[#073D32] shadow-xs hover:opacity-95"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة معلم جديد</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 space-y-6 p-4 sm:p-6">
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

          {/* Overview KPIs */}
          {(tab === 'overview' || tab === 'teachers') && overview && (
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl border-2 border-[#0B8060]/30 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#64736D]">إجمالي المعلمين والسناتر</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF4EF] text-[#075B45]">
                    <Building2 className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-3 text-3xl font-extrabold text-[#073D32] tabular-nums">
                  {overview.kpis.totalTeachers}
                </p>
                <p className="mt-1 text-xs text-[#64736D]">مساحة عمل مستقلة مسجلة</p>
              </div>

              <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#64736D]">الاشتراكات النشطة</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#D4A63A]/15 text-[#B77A19]">
                    <Award className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-3 text-3xl font-extrabold text-[#073D32] tabular-nums">
                  {overview.kpis.activeSubscriptions}
                </p>
                <p className="mt-1 text-xs text-[#B77A19]">
                  {overview.kpis.expiringSoonCount} قريب الانتهاء · {overview.kpis.expiredCount} منتهي
                </p>
              </div>

              <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#64736D]">إيرادات اشتراكات المنصة (الشهر)</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF4EF] text-[#1D8A5A]">
                    <TrendingUp className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-3 text-3xl font-extrabold text-[#073D32] tabular-nums">
                  {overview.kpis.monthlyPlatformRevenueEgp.toLocaleString('ar-EG')} ج.م
                </p>
                <p className="mt-1 text-xs text-[#64736D]">
                  الإجمالي التراكمي: {overview.kpis.totalPlatformRevenueEgp.toLocaleString('ar-EG')} ج.م
                </p>
              </div>

              <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#64736D]">إجمالي الطلاب النشطين بالمنصة</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF4EF] text-[#075B45]">
                    <Users className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-3 text-3xl font-extrabold text-[#073D32] tabular-nums">
                  {overview.kpis.totalActiveStudentsPlatform.toLocaleString('ar-EG')}
                </p>
                <p className="mt-1 text-xs text-[#64736D]">عدد إجمالي بدون كشف تفاصيل الطلاب</p>
              </div>
            </section>
          )}

          {/* Overview Growth + Quick Status Strip */}
          {tab === 'overview' && overview && (
            <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs lg:col-span-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-[#073D32]">نمو حسابات المعلمين شهريًا</h2>
                  <span className="text-xs text-[#64736D]">حسب تواريخ التأسيس الفعلية</span>
                </div>
                {overview.growthSeries.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#64736D]">
                    لا توجد بيانات معلمين مسجلة بعد. استخدم زر «إضافة معلم جديد» لبدء التفعيل.
                  </p>
                ) : (
                  <div className="mt-5 flex h-44 items-end gap-4 border-b border-[#073D32]/10 pb-2">
                    {overview.growthSeries.map((pt) => {
                      const maxVal = Math.max(...overview.growthSeries.map((x) => x.new_teachers), 1);
                      const pct = Math.max(18, Math.round((pt.new_teachers / maxVal) * 100));
                      return (
                        <div key={pt.month} className="flex flex-1 flex-col items-center gap-2">
                          <span className="text-xs font-bold text-[#073D32] tabular-nums">
                            {pt.new_teachers}
                          </span>
                          <div
                            style={{height: `${pct}%`}}
                            className="w-full max-w-[44px] rounded-t-xl bg-gradient-to-t from-[#073D32] to-[#0B8060]"
                          />
                          <span dir="ltr" className="text-[11px] text-[#64736D]">
                            {pt.month}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                <h2 className="text-base font-extrabold text-[#073D32]">حالة الاشتراكات بالمنصة</h2>
                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between rounded-xl bg-[#EAF4EF] px-4 py-3">
                    <span className="text-xs font-bold text-[#073D32]">حسابات نشطة</span>
                    <span className="text-sm font-extrabold text-[#1D8A5A] tabular-nums">
                      {overview.kpis.activeSubscriptions}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#B77A19]/10 px-4 py-3">
                    <span className="text-xs font-bold text-[#B77A19]">قريبة الانتهاء</span>
                    <span className="text-sm font-extrabold text-[#B77A19] tabular-nums">
                      {overview.kpis.expiringSoonCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#B94B4B]/10 px-4 py-3">
                    <span className="text-xs font-bold text-[#B94B4B]">منتهية الصلاحية</span>
                    <span className="text-sm font-extrabold text-[#B94B4B] tabular-nums">
                      {overview.kpis.expiredCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-4 py-3">
                    <span className="text-xs font-bold text-[#64736D]">موقوفة إداريًا</span>
                    <span className="text-sm font-extrabold text-[#1B2E28] tabular-nums">
                      {overview.kpis.suspendedCount}
                    </span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Teachers Management Table */}
          {(tab === 'overview' || tab === 'teachers') && (
            <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-[#073D32]">إدارة المعلمين والسناتر</h2>
                  <p className="text-xs text-[#64736D]">
                    تحكم كامل في الباقات والحدود التشغيلية وجلسات الدعم الموثقة — دون التدخل في الحصص أو بيانات الطلاب.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    {id: 'all', label: 'الكل'},
                    {id: 'active', label: 'نشط'},
                    {id: 'expiring_soon', label: 'قريب الانتهاء'},
                    {id: 'expired', label: 'منتهي'},
                    {id: 'suspended', label: 'موقوف'},
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`min-h-[34px] cursor-pointer rounded-full px-3.5 text-xs font-bold transition-colors ${
                        statusFilter === f.id
                          ? 'bg-[#073D32] text-white'
                          : 'bg-[#F5F8F6] text-[#64736D] hover:bg-[#EAF4EF]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={exportTeachersCsv}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#073D32]/15 bg-white px-3 text-xs font-bold text-[#073D32] hover:bg-[#EAF4EF]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>تصدير Excel</span>
                  </button>
                </div>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[760px] text-right text-xs">
                  <thead>
                    <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                      <th className="px-3 py-3 font-bold">المعلم / السنتر</th>
                      <th className="px-3 py-3 font-bold">الباقة</th>
                      <th className="px-3 py-3 font-bold">الاستهلاك / الحدود</th>
                      <th className="px-3 py-3 font-bold">التجديد</th>
                      <th className="px-3 py-3 font-bold">الحالة</th>
                      <th className="px-3 py-3 font-bold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#073D32]/8">
                    {loading && teachers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#64736D]">
                          جارٍ تحميل حسابات المعلمين...
                        </td>
                      </tr>
                    ) : teachers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#64736D]">
                          لا توجد حسابات معلمين مطابقة للبحث الحالي.
                        </td>
                      </tr>
                    ) : (
                      teachers.map((t) => {
                        const badge = STATUS_BADGE[t.effective_status];
                        const studentPct =
                          t.max_students && t.max_students > 0
                            ? Math.min(100, Math.round((t.students_count / t.max_students) * 100))
                            : 0;
                        return (
                          <tr key={t.id} className="hover:bg-[#F5F8F6]/60">
                            <td className="px-3 py-3">
                              <p className="font-bold text-[#073D32]">{t.display_name}</p>
                              <p className="text-[11px] text-[#64736D]">
                                {t.center_name} {t.subject ? `· ${t.subject}` : ''}
                              </p>
                              <p dir="ltr" className="text-[11px] text-[#64736D]">
                                {t.email}
                              </p>
                            </td>
                            <td className="px-3 py-3 font-bold text-[#1B2E28]">{t.plan_name || '—'}</td>
                            <td className="px-3 py-3">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-3 text-[11px]">
                                  <span>الطلاب</span>
                                  <span className="font-bold tabular-nums">
                                    {t.students_count} / {t.max_students ?? 'مفتوح'}
                                  </span>
                                </div>
                                {t.max_students !== null && (
                                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-[#EAF4EF]">
                                    <div
                                      style={{width: `${studentPct}%`}}
                                      className={`h-full rounded-full ${
                                        studentPct >= 90 ? 'bg-[#B94B4B]' : 'bg-[#0B8060]'
                                      }`}
                                    />
                                  </div>
                                )}
                                <p className="text-[10px] text-[#64736D] tabular-nums">
                                  مجموعات: {t.groups_count}/{t.max_groups ?? '∞'} · مساعدون:{' '}
                                  {t.assistants_count}/{t.max_assistants ?? '∞'}
                                </p>
                              </div>
                            </td>
                            <td dir="ltr" className="px-3 py-3 text-right tabular-nums text-[#64736D]">
                              {t.ends_at ? t.ends_at.slice(0, 10) : '—'}
                            </td>
                            <td className="px-3 py-3">
                              <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSupportTarget(t)}
                                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#075B45] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#073D32]"
                                >
                                  <Headset className="h-3.5 w-3.5" />
                                  <span>دخول كمعلم</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenewTeacher(t)}
                                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#D4A63A]/20 px-2.5 py-1 text-[11px] font-bold text-[#8A5A10] hover:bg-[#D4A63A]/30"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  <span>تجديد</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditTeacher(t)}
                                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[#073D32]/15 bg-white px-2.5 py-1 text-[11px] font-bold text-[#073D32] hover:bg-[#EAF4EF]"
                                >
                                  <SlidersHorizontal className="h-3.5 w-3.5" />
                                  <span>الحدود</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Plans Management Tab */}
          {tab === 'plans' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold text-[#073D32]">إدارة الباقات والحدود</h2>
                  <p className="text-xs text-[#64736D]">
                    كل باقة تفرض حدودها برمجيًا من الخادم وقاعدة البيانات وتظهر العامة منها تلقائيًا في الصفحة الرئيسية.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openPlanEditor('new')}
                  className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white"
                >
                  <Plus className="h-4 w-4" />
                  <span>باقة جديدة</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-base font-extrabold text-[#073D32]">{p.name}</h3>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            p.is_public ? 'bg-[#EAF4EF] text-[#075B45]' : 'bg-[#F5F8F6] text-[#64736D]'
                          }`}
                        >
                          {p.is_public ? 'عامة بالواجهة' : 'خاصة'}
                        </span>
                      </div>
                      <p className="mt-2 text-2xl font-extrabold text-[#0B8060] tabular-nums">
                        {p.price_egp === 0 ? 'مجانية' : `${p.price_egp.toLocaleString('ar-EG')} ج.م`}
                        <span className="mr-1.5 text-xs font-medium text-[#64736D]">
                          / {p.duration_days} يوم
                        </span>
                      </p>
                      {p.description && <p className="mt-2 text-xs text-[#64736D]">{p.description}</p>}
                      <dl className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-[#F5F8F6] p-3 text-xs">
                        <div>
                          <dt className="text-[#64736D]">الطلاب</dt>
                          <dd className="font-bold text-[#073D32]">{p.max_students ?? 'غير محدود'}</dd>
                        </div>
                        <div>
                          <dt className="text-[#64736D]">المجموعات</dt>
                          <dd className="font-bold text-[#073D32]">{p.max_groups ?? 'غير محدود'}</dd>
                        </div>
                        <div>
                          <dt className="text-[#64736D]">المساعدون</dt>
                          <dd className="font-bold text-[#073D32]">{p.max_assistants ?? 'غير محدود'}</dd>
                        </div>
                        <div>
                          <dt className="text-[#64736D]">الامتحانات/شهر</dt>
                          <dd className="font-bold text-[#073D32]">{p.max_monthly_exams ?? 'غير محدود'}</dd>
                        </div>
                      </dl>
                    </div>
                    <button
                      type="button"
                      onClick={() => openPlanEditor(p)}
                      className="mt-4 min-h-[40px] w-full cursor-pointer rounded-xl border border-[#073D32]/15 bg-white text-xs font-bold text-[#073D32] hover:bg-[#EAF4EF]"
                    >
                      تعديل الباقة والحدود
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Platform Subscription Payments Tab */}
          {tab === 'payments' && (
            <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-[#073D32]">سجل مدفوعات اشتراكات المنصة</h2>
                  <p className="text-xs text-[#64736D]">
                    إيرادات اشتراكات المعلمين فقط — مفصولة تمامًا عن مصروفات طلاب المعلمين.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'faslawy-platform-payments.csv',
                      ['التاريخ', 'المعلم', 'السنتر', 'المبلغ (ج.م)', 'طريقة الدفع', 'ملاحظات'],
                      payments.map((p) => [
                        p.paid_at.slice(0, 10),
                        p.teacher_name,
                        p.center_name,
                        p.amount_egp,
                        p.payment_method,
                        p.notes || '',
                      ]),
                    )
                  }
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#073D32]/15 px-3 text-xs font-bold text-[#073D32]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>تصدير CSV</span>
                </button>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[600px] text-right text-xs">
                  <thead>
                    <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                      <th className="px-3 py-3 font-bold">التاريخ</th>
                      <th className="px-3 py-3 font-bold">المعلم / السنتر</th>
                      <th className="px-3 py-3 font-bold">المبلغ</th>
                      <th className="px-3 py-3 font-bold">الوسيلة</th>
                      <th className="px-3 py-3 font-bold">ملاحظات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#073D32]/8">
                    {payments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[#64736D]">
                          لا توجد مدفوعات اشتراكات مسجلة حتى الآن.
                        </td>
                      </tr>
                    ) : (
                      payments.map((p) => (
                        <tr key={p.id}>
                          <td dir="ltr" className="px-3 py-3 text-right tabular-nums">
                            {p.paid_at.slice(0, 10)}
                          </td>
                          <td className="px-3 py-3 font-bold text-[#073D32]">
                            {p.teacher_name} · <span className="font-normal text-[#64736D]">{p.center_name}</span>
                          </td>
                          <td className="px-3 py-3 font-extrabold text-[#1D8A5A] tabular-nums">
                            {p.amount_egp.toLocaleString('ar-EG')} ج.م
                          </td>
                          <td className="px-3 py-3">{p.payment_method}</td>
                          <td className="px-3 py-3 text-[#64736D]">{p.notes || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Audit Logs Tab */}
          {tab === 'audit' && (
            <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
              <h2 className="text-base font-extrabold text-[#073D32]">سجل التدقيق الإداري والأمني</h2>
              <p className="text-xs text-[#64736D]">
                توثيق تلقائي لكل عملية إنشاء أو تعديل حدود أو تجديد باقة أو دخول جلسة دعم.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[640px] text-right text-xs">
                  <thead>
                    <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                      <th className="px-3 py-3 font-bold">الوقت</th>
                      <th className="px-3 py-3 font-bold">المنفذ</th>
                      <th className="px-3 py-3 font-bold">العملية</th>
                      <th className="px-3 py-3 font-bold">السنتر</th>
                      <th className="px-3 py-3 font-bold">السبب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#073D32]/8">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td dir="ltr" className="px-3 py-2.5 text-right tabular-nums text-[#64736D]">
                          {log.created_at.replace('T', ' ').slice(0, 16)}
                        </td>
                        <td className="px-3 py-2.5 font-bold">{log.actor_name || log.actor_role}</td>
                        <td dir="ltr" className="px-3 py-2.5 text-right font-mono text-[11px] text-[#075B45]">
                          {log.action}
                        </td>
                        <td className="px-3 py-2.5">{log.center_name || 'المنصة'}</td>
                        <td className="px-3 py-2.5 text-[#64736D]">{log.reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </main>
      </div>

      {/* Modal: Add Teacher */}
      {showAddTeacher && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateTeacher}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#073D32]/10 pb-3">
              <h3 className="text-lg font-extrabold text-[#073D32]">إنشاء حساب معلم جديد</h3>
              <button type="button" onClick={() => setShowAddTeacher(false)} className="cursor-pointer p-1">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">اسم المعلم</label>
                <input
                  required
                  value={tName}
                  onChange={(e) => setTName(e.target.value)}
                  placeholder="أ. محمد عبد الرحمن"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">اسم السنتر / المساحة</label>
                <input
                  required
                  value={tCenter}
                  onChange={(e) => setTCenter(e.target.value)}
                  placeholder="سنتر الأوائل"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">المادة الدراسية</label>
                <input
                  value={tSubject}
                  onChange={(e) => setTSubject(e.target.value)}
                  placeholder="الفيزياء"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">البريد الإلكتروني</label>
                <input
                  required
                  type="email"
                  dir="ltr"
                  value={tEmail}
                  onChange={(e) => setTEmail(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">كلمة المرور (8+ أحرف)</label>
                <input
                  required
                  type="password"
                  dir="ltr"
                  minLength={8}
                  value={tPass}
                  onChange={(e) => setTPass(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الهاتف</label>
                <input
                  dir="ltr"
                  value={tPhone}
                  onChange={(e) => setTPhone(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الباقة</label>
                <select
                  required
                  value={tPlanId}
                  onChange={(e) => setTPlanId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-sm"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.price_egp} ج.م / {p.duration_days} يوم)
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">دفعة اشتراك أولية (ج.م - اختياري)</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={tInitPay}
                  onChange={(e) => setTInitPay(e.target.value)}
                  placeholder="0"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddTeacher(false)}
                className="min-h-[42px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white disabled:opacity-60"
              >
                {saving ? 'جارٍ الإنشاء...' : 'تأسيس الحساب وتفعيله'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Plan Create/Edit */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSavePlan}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#073D32]/10 pb-3">
              <h3 className="text-lg font-extrabold text-[#073D32]">
                {showPlanModal === 'new' ? 'إضافة باقة جديدة' : 'تعديل الباقة'}
              </h3>
              <button type="button" onClick={() => setShowPlanModal(null)} className="cursor-pointer p-1">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">اسم الباقة</label>
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">الوصف</label>
                <input
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">السعر (ج.م)</label>
                <input
                  required
                  type="number"
                  min="0"
                  dir="ltr"
                  value={pPrice}
                  onChange={(e) => setPPrice(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">نوع الخصم</label>
                <select value={pDiscountType} onChange={(e) => setPDiscountType(e.target.value as typeof pDiscountType)} className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-sm">
                  <option value="none">بدون خصم</option>
                  <option value="percent">نسبة مئوية (%)</option>
                  <option value="fixed">مبلغ ثابت (ج.م)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">قيمة الخصم</label>
                <input type="number" min="0" max={pDiscountType === 'percent' ? 100 : undefined} step="0.01" dir="ltr" value={pDiscountValue} onChange={(e) => setPDiscountValue(e.target.value)} className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">المدة (بالأيام)</label>
                <input
                  required
                  type="number"
                  min="1"
                  dir="ltr"
                  value={pDays}
                  onChange={(e) => setPDays(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد الطلاب (اتركه فارغًا لغير محدود)</label>
                <input
                  type="number"
                  min="1"
                  dir="ltr"
                  value={pMaxStudents}
                  onChange={(e) => setPMaxStudents(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد المجموعات</label>
                <input
                  type="number"
                  min="1"
                  dir="ltr"
                  value={pMaxGroups}
                  onChange={(e) => setPMaxGroups(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد المساعدين</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={pMaxAssistants}
                  onChange={(e) => setPMaxAssistants(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد الامتحانات شهريًا</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={pMaxExams}
                  onChange={(e) => setPMaxExams(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-bold sm:col-span-2">
                <input
                  type="checkbox"
                  checked={pPublic}
                  onChange={(e) => setPPublic(e.target.checked)}
                  className="h-4 w-4 accent-[#075B45]"
                />
                <span>إظهار الباقة في الصفحة الرئيسية للزوار</span>
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPlanModal(null)}
                className="min-h-[42px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ الباقة'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Renew Subscription */}
      {renewTeacher && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleRenew} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-extrabold text-[#073D32]">
              تجديد اشتراك: {renewTeacher.display_name}
            </h3>
            <p className="mt-1 text-xs text-[#64736D]">{renewTeacher.center_name}</p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold">تمديد لمدة (أيام)</label>
                <input
                  required
                  type="number"
                  min="1"
                  dir="ltr"
                  value={renewDays}
                  onChange={(e) => setRenewDays(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">قيمة الدفعة المستلمة (ج.م - اختياري)</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={renewAmount}
                  onChange={(e) => setRenewAmount(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">وسيلة الدفع</label>
                <select
                  value={renewMethod}
                  onChange={(e) => setRenewMethod(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-sm"
                >
                  <option value="cash">كاش</option>
                  <option value="vodafone_cash">فودافون كاش</option>
                  <option value="instapay">إنستاباي</option>
                  <option value="bank_transfer">تحويل بنكي</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">ملاحظات</label>
                <input
                  value={renewNotes}
                  onChange={(e) => setRenewNotes(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenewTeacher(null)}
                className="min-h-[42px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white"
              >
                تأكيد التجديد
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Teacher Limits & Status */}
      {editTeacher && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleUpdateTeacher}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl"
          >
            <h3 className="text-lg font-extrabold text-[#073D32]">
              ضبط حدود وحالة: {editTeacher.display_name}
            </h3>
            <p className="mt-1 text-xs text-[#64736D]">
              لا يتم حذف أي بيانات تاريخية عند التعليق أو تغيير الحدود.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold">الحالة الإدارية</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'active' | 'suspended')}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-sm"
                >
                  <option value="active">نشط</option>
                  <option value="suspended">موقوف إداريًا</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الباقة</label>
                <select
                  value={editPlanId}
                  onChange={(e) => setEditPlanId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-sm"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الحد الأقصى للطلاب</label>
                <input
                  type="number"
                  min="1"
                  dir="ltr"
                  value={editMaxStudents}
                  onChange={(e) => setEditMaxStudents(e.target.value)}
                  placeholder="مفتوح"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد المجموعات</label>
                <input
                  type="number"
                  min="1"
                  dir="ltr"
                  value={editMaxGroups}
                  onChange={(e) => setEditMaxGroups(e.target.value)}
                  placeholder="مفتوح"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد المساعدين</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={editMaxAssistants}
                  onChange={(e) => setEditMaxAssistants(e.target.value)}
                  placeholder="مفتوح"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">حد الامتحانات شهريًا</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={editMaxExams}
                  onChange={(e) => setEditMaxExams(e.target.value)}
                  placeholder="مفتوح"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">سبب التعديل (إلزامي لسجل التدقيق)</label>
                <input
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="مثال: ترقية استثنائية لزيادة عدد الطلاب"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTeacher(null)}
                className="min-h-[42px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white"
              >
                حفظ التعديلات
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Audited Temporary Support Impersonation */}
      {supportTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleStartSupport} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-[#075B45]">
              <UserCheck className="h-5 w-5" />
              <h3 className="text-lg font-extrabold text-[#073D32]">جلسة دعم فني مؤقتة</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#64736D]">
              سيتم فتح مساحة <strong>{supportTarget.center_name}</strong> ({supportTarget.display_name}) لمدة
              30 دقيقة مع إظهار شريط تنبيه واضح وتسجيل السبب في سجل التدقيق وإشعار المعلم بذلك.
            </p>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-bold">سبب الدخول للدعم (4 أحرف على الأقل)</label>
              <input
                required
                minLength={4}
                value={supportReason}
                onChange={(e) => setSupportReason(e.target.value)}
                placeholder="مثال: مساعدة المعلم في ضبط قالب الكارت"
                className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSupportTarget(null)}
                className="min-h-[42px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white"
              >
                بدء جلسة الدعم
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
