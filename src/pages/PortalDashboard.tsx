import {useCallback, useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {
  Home,
  CalendarCheck,
  GraduationCap,
  Wallet,
  LogOut,
  QrCode,
  CheckCircle2,
  Clock,
  BookCheck,
  Maximize2,
  X,
} from 'lucide-react';
import {BrandLogo} from '../components/BrandLogo';
import {PWAInstallButton} from '../components/PWAInstallButton';
import {ApiError, type AuthUser} from '../lib/api';
import {fetchPortalChildren, fetchStudentPortalBundle} from '../lib/supabaseApi';

type PortalTab = 'home' | 'attendance' | 'exams' | 'finance';

interface ChildSummary {
  id: string;
  name: string;
  numeric_code: string;
  grade: string;
  status: string;
  center_name: string;
  subject: string | null;
}

interface StudentPortalData {
  student: {
    id: string;
    name: string;
    numeric_code: string;
    grade: string;
    status: string;
    center_name: string;
    subject: string | null;
    qr_token: string | null;
    groups: Array<{id: string; name: string; subject: string | null}>;
  };
  summary: {
    attendanceRate: number | null;
    attendedSessions: number;
    totalSessions: number;
    balanceDueEgp: number;
    latestExam: {title: string; score: number; max_score: number} | null;
  };
  attendanceLogs: Array<{
    status: string;
    method: string;
    session_date: string;
    start_time: string;
    group_name: string;
  }>;
  examScores: Array<{
    title: string;
    exam_type: string;
    exam_date: string;
    max_score: number;
    score: number;
  }>;
  charges: Array<{id: string; title: string; amount_egp: number; status: string; due_date: string}>;
  payments: Array<{id: string; amount_egp: number; payment_method: string; paid_at: string; is_reversal: boolean | number}>;
  homework: Array<{title: string; due_date: string; status: string}>;
}

export function PortalDashboard({user, onLogout}: {user: AuthUser; onLogout: () => void}) {
  const [tab, setTab] = useState<PortalTab>('home');
  const [children, setChildren] = useState<ChildSummary[]>([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [portalData, setPortalData] = useState<StudentPortalData | null>(null);
  const [qrUrl, setQrUrl] = useState<string>('');
  const [zoomQr, setZoomQr] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadChildren = useCallback(async () => {
    try {
      const list = await fetchPortalChildren();
      setChildren(list);
      if (list.length > 0 && !selectedChildId) {
        setSelectedChildId(list[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'تعذر تحميل بيانات البوابة.');
    }
  }, [selectedChildId]);

  useEffect(() => {
    loadChildren();
  }, [loadChildren]);

  useEffect(() => {
    if (!selectedChildId) return;
    let active = true;
    fetchStudentPortalBundle(selectedChildId)
      .then(async (raw) => {
        if (!active) return;
        const data = raw as StudentPortalData;
        setPortalData(data);
        if (data.student.qr_token) {
          const url = await QRCode.toDataURL(data.student.qr_token, {width: 320, margin: 1});
          if (active) setQrUrl(url);
        } else if (active) {
          setQrUrl('');
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof ApiError ? err.message : 'تعذر عرض بيانات الطالب.');
        }
      });
    return () => {
      active = false;
    };
  }, [selectedChildId]);

  return (
    <div dir="rtl" className="min-h-screen bg-[#F5F8F6] pb-20 text-[#1B2E28]">
      {/* Emerald Header matching reference image 1795851097619_fba502fc.jpg */}
      <header className="bg-gradient-to-b from-[#073D32] to-[#075B45] px-4 pt-4 pb-6 text-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <BrandLogo variant="dark" subtitle="بوابة الطالب وولي الأمر (قراءة فقط)" />
          <div className="flex items-center gap-2">
            <PWAInstallButton variant="dark" />
            <button
              type="button"
              onClick={onLogout}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-white/10 text-white"
              aria-label="تسجيل الخروج"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {children.length > 1 && (
          <div className="mx-auto mt-3 max-w-2xl">
            <select
              value={selectedChildId}
              onChange={(e) => setSelectedChildId(e.target.value)}
              className="min-h-[40px] w-full rounded-xl bg-white/15 px-3 text-xs font-bold text-white"
            >
              {children.map((c) => (
                <option key={c.id} value={c.id} className="text-[#073D32]">
                  {c.name} — {c.center_name} (#{c.numeric_code})
                </option>
              ))}
            </select>
          </div>
        )}
      </header>

      <main className="mx-auto -mt-3 max-w-2xl space-y-4 px-4">
        {errorMsg && (
          <div className="rounded-2xl border border-[#B94B4B]/30 bg-white p-4 text-xs font-bold text-[#B94B4B]">
            {errorMsg}
          </div>
        )}

        {children.length === 0 && !errorMsg && (
          <div className="rounded-2xl bg-white p-6 text-center text-sm font-bold text-[#64736D] shadow-xs">
            مرحبًا {user.displayName}، لا يوجد طلاب مرتبطون بهذا الحساب حاليًا.
          </div>
        )}

        {portalData && (
          <>
            {/* Student Summary Card */}
            <section className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-[#073D32]/10">
              <div>
                <h1 className="text-base font-extrabold text-[#073D32]">{portalData.student.name}</h1>
                <p className="text-xs text-[#64736D]">
                  {portalData.student.grade} · {portalData.student.center_name}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span dir="ltr" className="rounded-full bg-[#073D32] px-3 py-0.5 text-xs font-extrabold text-[#D4A63A]">
                    #{portalData.student.numeric_code}
                  </span>
                  <span className="rounded-full bg-[#1D8A5A]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#1D8A5A]">
                    {portalData.student.status === 'active' ? 'حساب نشط' : 'مؤرشف'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setZoomQr(true)}
                className="flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl bg-[#EAF4EF] text-[#075B45]"
                aria-label="تكبير كود QR"
              >
                <QrCode className="h-6 w-6" />
              </button>
            </section>

            {/* Digital Attendance QR Card (Matches reference green-gold frame) */}
            {tab === 'home' && (
              <section className="rounded-3xl border-2 border-[#D4A63A] bg-gradient-to-br from-[#073D32] via-[#075B45] to-[#0B8060] p-5 text-center text-white shadow-md">
                <div className="flex items-center justify-between text-xs font-bold text-[#D4A63A]">
                  <span>كارت الحضور الرقمي</span>
                  <button
                    type="button"
                    onClick={() => setZoomQr(true)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] text-white"
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>تكبير</span>
                  </button>
                </div>

                {qrUrl && (
                  <div className="mx-auto mt-4 w-44 rounded-2xl bg-white p-2.5 shadow-lg">
                    <img src={qrUrl} alt="كارت QR للطالب" className="h-full w-full" />
                  </div>
                )}

                <p className="mt-3 text-xs text-[#EAF4EF]">امسح الكود عند الدخول لتسجيل الحضور</p>
                <div
                  dir="ltr"
                  className="mx-auto mt-2 inline-block rounded-full bg-[#D4A63A] px-4 py-1 text-xs font-extrabold text-[#073D32] tabular-nums"
                >
                  كود الطالب: {portalData.student.numeric_code}
                </div>
              </section>
            )}

            {/* 3 KPI Summary Cards */}
            <section className="grid grid-cols-3 gap-2.5">
              <div className="rounded-2xl bg-[#075B45] p-3 text-center text-white shadow-xs">
                <p className="text-[11px] text-[#EAF4EF]">نسبة الحضور</p>
                <p className="mt-1 text-lg font-extrabold tabular-nums">
                  {portalData.summary.attendanceRate === null ? '—' : `${portalData.summary.attendanceRate}%`}
                </p>
                <p className="text-[10px] text-[#EAF4EF]/80 tabular-nums">
                  {portalData.summary.attendedSessions} / {portalData.summary.totalSessions} حصة
                </p>
              </div>

              <div className="rounded-2xl border border-[#D4A63A]/40 bg-white p-3 text-center shadow-xs">
                <p className="text-[11px] text-[#64736D]">آخر اختبار</p>
                <p className="mt-1 text-lg font-extrabold text-[#B77A19] tabular-nums">
                  {portalData.summary.latestExam
                    ? `${portalData.summary.latestExam.score} / ${portalData.summary.latestExam.max_score}`
                    : '—'}
                </p>
                <p className="truncate text-[10px] text-[#64736D]">
                  {portalData.summary.latestExam?.title || 'لا يوجد'}
                </p>
              </div>

              <div className="rounded-2xl bg-[#073D32] p-3 text-center text-white shadow-xs">
                <p className="text-[11px] text-[#EAF4EF]">الحالة المالية</p>
                <p className="mt-1 text-sm font-extrabold text-[#D4A63A] tabular-nums">
                  {portalData.summary.balanceDueEgp > 0
                    ? `${portalData.summary.balanceDueEgp} ج.م`
                    : 'مسدد'}
                </p>
                <p className="text-[10px] text-[#EAF4EF]/80">
                  {portalData.summary.balanceDueEgp > 0 ? 'رصيد مستحق' : 'لا توجد متأخرات'}
                </p>
              </div>
            </section>

            {/* Attendance Section */}
            {(tab === 'home' || tab === 'attendance') && (
              <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-[#073D32]/10">
                <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#073D32]">
                  <CalendarCheck className="h-4 w-4 text-[#0B8060]" />
                  <span>سجل الحضور والغياب</span>
                </h2>
                <div className="mt-3 space-y-2 text-xs">
                  {portalData.attendanceLogs.length === 0 ? (
                    <p className="text-[#64736D]">لا توجد حصص مسجلة بعد.</p>
                  ) : (
                    portalData.attendanceLogs.map((a, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                        <div>
                          <p className="font-bold text-[#073D32]">{a.group_name}</p>
                          <p dir="ltr" className="text-right text-[11px] text-[#64736D]">
                            {a.session_date} · {a.start_time}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            a.status === 'present'
                              ? 'bg-[#1D8A5A]/15 text-[#1D8A5A]'
                              : a.status === 'late'
                                ? 'bg-[#B77A19]/15 text-[#B77A19]'
                                : 'bg-[#B94B4B]/15 text-[#B94B4B]'
                          }`}
                        >
                          {a.status === 'present' ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                          <span>
                            {a.status === 'present'
                              ? 'حاضر'
                              : a.status === 'late'
                                ? 'متأخر'
                                : a.status === 'excused'
                                  ? 'غائب بعذر'
                                  : 'غائب'}
                          </span>
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}

            {/* Exams & Homework Section */}
            {(tab === 'home' || tab === 'exams') && (
              <section className="space-y-4">
                <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-[#073D32]/10">
                  <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#073D32]">
                    <GraduationCap className="h-4 w-4 text-[#0B8060]" />
                    <span>الامتحانات والدرجات</span>
                  </h2>
                  <div className="mt-3 space-y-2 text-xs">
                    {portalData.examScores.length === 0 ? (
                      <p className="text-[#64736D]">لا توجد درجات مرصودة بعد.</p>
                    ) : (
                      portalData.examScores.map((ex, idx) => (
                        <div key={idx} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                          <div>
                            <p className="font-bold text-[#073D32]">{ex.title}</p>
                            <p dir="ltr" className="text-right text-[11px] text-[#64736D]">{ex.exam_date}</p>
                          </div>
                          <span className="rounded-full bg-[#EAF4EF] px-3 py-1 font-extrabold text-[#075B45] tabular-nums">
                            {ex.score} / {ex.max_score}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-[#073D32]/10">
                  <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#073D32]">
                    <BookCheck className="h-4 w-4 text-[#D4A63A]" />
                    <span>الواجبات المنزلية</span>
                  </h2>
                  <div className="mt-3 space-y-2 text-xs">
                    {portalData.homework.length === 0 ? (
                      <p className="text-[#64736D]">لا توجد واجبات مسجلة.</p>
                    ) : (
                      portalData.homework.map((hw, idx) => (
                        <div key={idx} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                          <span className="font-bold">{hw.title}</span>
                          <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#075B45]">
                            {hw.status === 'graded'
                              ? 'تم التصحيح'
                              : hw.status === 'submitted'
                                ? 'تم التسليم'
                                : 'لم يُسلم بعد'}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* Finance Section (Student Ledger ONLY — no teacher profits!) */}
            {(tab === 'home' || tab === 'finance') && (
              <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-[#073D32]/10">
                <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#073D32]">
                  <Wallet className="h-4 w-4 text-[#D4A63A]" />
                  <span>المصاريف والمدفوعات</span>
                </h2>
                <div className="mt-3 space-y-2 text-xs">
                  {portalData.charges.length === 0 && portalData.payments.length === 0 ? (
                    <p className="text-[#64736D]">لا توجد حركات مالية مسجلة.</p>
                  ) : (
                    <>
                      {portalData.charges.map((c) => (
                        <div key={c.id} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                          <div>
                            <p className="font-bold text-[#073D32]">{c.title}</p>
                            <p dir="ltr" className="text-right text-[11px] text-[#64736D]">{c.due_date}</p>
                          </div>
                          <span className="font-extrabold tabular-nums">
                            {c.amount_egp} ج.م ({c.status === 'paid' ? 'مسدد' : 'مفتوح'})
                          </span>
                        </div>
                      ))}
                      {portalData.payments.map((p) => (
                        <div key={p.id} className="flex items-center justify-between rounded-xl bg-[#EAF4EF] px-3 py-2">
                          <span>دفعة ({p.payment_method})</span>
                          <span className="font-extrabold text-[#1D8A5A] tabular-nums">
                            {p.amount_egp} ج.م
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* Fixed Mobile Bottom Nav */}
      <nav
        aria-label="تنقل ولي الأمر"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-white/10 bg-[#073D32] py-1.5 text-white"
      >
        {[
          {id: 'home', label: 'الرئيسية', icon: Home},
          {id: 'attendance', label: 'الحضور', icon: CalendarCheck},
          {id: 'exams', label: 'الدرجات', icon: GraduationCap},
          {id: 'finance', label: 'المالية', icon: Wallet},
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as PortalTab)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-bold ${
                active ? 'text-[#D4A63A]' : 'text-[#EAF4EF]/80'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* QR Zoom Modal */}
      {zoomQr && qrUrl && portalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <h3 className="text-base font-extrabold text-[#073D32]">{portalData.student.name}</h3>
              <button type="button" onClick={() => setZoomQr(false)} className="cursor-pointer p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <img src={qrUrl} alt="كود QR" className="mx-auto w-64" />
            <p dir="ltr" className="mt-3 text-xl font-extrabold tracking-widest text-[#073D32]">
              #{portalData.student.numeric_code}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
