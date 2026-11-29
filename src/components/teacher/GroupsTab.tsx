import {useState, type FormEvent} from 'react';
import {CalendarClock, Plus, Ban, Clock} from 'lucide-react';
import {ApiError} from '../../lib/api';
import {
  cancelGroupSession,
  createGroup,
  createGroupSchedule,
  upsertGroupSession,
} from '../../lib/supabaseApi';
import type {GroupItem, SessionItem} from './types';

const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

interface GroupsTabProps {
  teacherId: string;
  groups: GroupItem[];
  sessions: SessionItem[];
  canManage: boolean;
  canScan: boolean;
  onRefresh: () => Promise<void>;
  onOpenScannerWithSession: (sessionId: string) => void;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function GroupsTab({
  teacherId,
  groups,
  sessions,
  canManage,
  canScan,
  onRefresh,
  onOpenScannerWithSession,
  onNotify,
}: GroupsTabProps) {
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [grade, setGrade] = useState('');
  const [capacity, setCapacity] = useState('');

  const [schedGroupId, setSchedGroupId] = useState('');
  const [dayOfWeek, setDayOfWeek] = useState('6');
  const [startTime, setStartTime] = useState('16:00');
  const [endTime, setEndTime] = useState('17:30');
  const [graceMinutes, setGraceMinutes] = useState('15');

  const [sessGroupId, setSessGroupId] = useState('');
  const [sessDate, setSessDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sessStart, setSessStart] = useState('16:00');
  const [sessEnd, setSessEnd] = useState('17:30');
  const [submitting, setSubmitting] = useState(false);

  const handleCreateGroup = async (e: FormEvent) => {
    e.preventDefault();
    if (!teacherId) return;
    setSubmitting(true);
    try {
      await createGroup(teacherId, {
        name: name.trim(),
        subject: subject.trim() || undefined,
        grade: grade.trim() || undefined,
        capacity: capacity ? Number(capacity) : undefined,
      });
      setName('');
      setSubject('');
      setGrade('');
      setCapacity('');
      onNotify('ok', 'تم إنشاء المجموعة بنجاح.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إنشاء المجموعة.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddSchedule = async (e: FormEvent) => {
    e.preventDefault();
    const targetId = schedGroupId || groups[0]?.id;
    if (!targetId || !teacherId) return;
    setSubmitting(true);
    try {
      await createGroupSchedule(teacherId, targetId, {
        dayOfWeek: Number(dayOfWeek),
        startTime,
        endTime,
        graceMinutes: Number(graceMinutes) || 15,
      });
      onNotify('ok', 'تمت إضافة الموعد الأسبوعي.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إضافة الموعد.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSession = async (e: FormEvent) => {
    e.preventDefault();
    const targetId = sessGroupId || groups[0]?.id;
    if (!targetId || !teacherId) return;
    setSubmitting(true);
    try {
      const res = await upsertGroupSession(teacherId, {
        groupId: targetId,
        sessionDate: sessDate,
        startTime: sessStart,
        endTime: sessEnd,
      });
      onNotify('ok', res.existed ? 'تم فتح الجلسة الموجودة بالفعل.' : 'تم إنشاء جلسة الحصة بنجاح.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إنشاء الجلسة.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelSession = async (sessionId: string) => {
    if (!teacherId) return;
    try {
      await cancelGroupSession(teacherId, sessionId);
      onNotify('ok', 'تم إلغاء الجلسة.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إلغاء الجلسة.');
    }
  };

  return (
    <div className="space-y-6">
      {canManage && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Create Group */}
          <form onSubmit={handleCreateGroup} className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
              <Plus className="h-4 w-4 text-[#0B8060]" />
              <span>إنشاء مجموعة دراسية جديدة</span>
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">اسم المجموعة</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: 3 ثانوي - السبت والثلاثاء 4م"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الصف الدراسي</label>
                <input
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  placeholder="الصف الثالث الثانوي"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">السعة القصوى (اختياري)</label>
                <input
                  type="number"
                  min="1"
                  dir="ltr"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  placeholder="100"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">المادة</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="فيزياء"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="mt-4 min-h-[42px] w-full cursor-pointer rounded-xl bg-[#075B45] text-xs font-bold text-white"
            >
              إضافة المجموعة
            </button>
          </form>

          {/* Weekly Schedule + Concrete Session */}
          <div className="space-y-5">
            <form onSubmit={handleAddSchedule} className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
                <CalendarClock className="h-4 w-4 text-[#0B8060]" />
                <span>إضافة موعد أسبوعي لمجموعة</span>
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-bold">المجموعة</label>
                  <select
                    value={schedGroupId || groups[0]?.id || ''}
                    onChange={(e) => setSchedGroupId(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 bg-white px-2.5 text-xs"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-bold">اليوم</label>
                  <select
                    value={dayOfWeek}
                    onChange={(e) => setDayOfWeek(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 bg-white px-2.5 text-xs"
                  >
                    {DAY_NAMES.map((d, idx) => (
                      <option key={d} value={idx}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold">من</label>
                  <input
                    type="time"
                    dir="ltr"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 px-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold">إلى</label>
                  <input
                    type="time"
                    dir="ltr"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 px-2 text-xs"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-bold">فترة السماح للتأخير (دقيقة)</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={graceMinutes}
                    onChange={(e) => setGraceMinutes(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 px-2.5 text-left text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting || groups.length === 0}
                className="mt-3 min-h-[40px] w-full cursor-pointer rounded-xl border border-[#075B45] text-xs font-bold text-[#075B45] hover:bg-[#EAF4EF]"
              >
                حفظ الموعد الأسبوعي
              </button>
            </form>

            {(canManage || canScan) && (
              <form onSubmit={handleCreateSession} className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
                  <Clock className="h-4 w-4 text-[#D4A63A]" />
                  <span>فتح جلسة حضور فعلية الآن / بتاريخ محدد</span>
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs font-bold">المجموعة</label>
                    <select
                      value={sessGroupId || groups[0]?.id || ''}
                      onChange={(e) => setSessGroupId(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 bg-white px-2.5 text-xs"
                    >
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs font-bold">التاريخ</label>
                    <input
                      type="date"
                      dir="ltr"
                      value={sessDate}
                      onChange={(e) => setSessDate(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold">بداية الحصة</label>
                    <input
                      type="time"
                      dir="ltr"
                      value={sessStart}
                      onChange={(e) => setSessStart(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 px-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold">نهاية الحصة</label>
                    <input
                      type="time"
                      dir="ltr"
                      value={sessEnd}
                      onChange={(e) => setSessEnd(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 px-2 text-xs"
                    />
                  </div>
                  <div className="col-span-2 flex items-end">
                    <button
                      type="submit"
                      disabled={submitting || groups.length === 0}
                      className="min-h-[40px] w-full cursor-pointer rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] text-xs font-bold text-white"
                    >
                      إنشاء / فتح الجلسة
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Groups List */}
      <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
        <h2 className="text-base font-extrabold text-[#073D32]">المجموعات الدراسية ({groups.length})</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.length === 0 ? (
            <p className="text-xs text-[#64736D]">لا توجد مجموعات مضافة بعد.</p>
          ) : (
            groups.map((g) => (
              <div key={g.id} className="rounded-2xl border border-[#073D32]/10 bg-[#F5F8F6] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#073D32]">{g.name}</h3>
                    <p className="text-xs text-[#64736D]">
                      {[g.grade, g.subject].filter(Boolean).join(' · ') || 'مجموعة عامة'}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#EAF4EF] px-2.5 py-0.5 text-[11px] font-bold text-[#075B45] tabular-nums">
                    {g.students_count} طالب
                  </span>
                </div>
                <div className="mt-3 space-y-1">
                  {g.schedules.length === 0 ? (
                    <p className="text-[11px] text-[#64736D]">لم يتم تحديد مواعيد أسبوعية</p>
                  ) : (
                    g.schedules.map((sc) => (
                      <p key={sc.id} className="text-[11px] font-medium text-[#1B2E28]">
                        {DAY_NAMES[sc.day_of_week]} ·{' '}
                        <span dir="ltr">
                          {sc.start_time} - {sc.end_time}
                        </span>{' '}
                        (سماح {sc.grace_minutes} د)
                      </p>
                    ))
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Concrete Sessions Table */}
      <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
        <h2 className="text-base font-extrabold text-[#073D32]">الجلسات الفعلية للحضور</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[600px] text-right text-xs">
            <thead>
              <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                <th className="px-3 py-3 font-bold">المجموعة</th>
                <th className="px-3 py-3 font-bold">التاريخ</th>
                <th className="px-3 py-3 font-bold">الوقت</th>
                <th className="px-3 py-3 font-bold">الحاضرون</th>
                <th className="px-3 py-3 font-bold">الحالة</th>
                <th className="px-3 py-3 font-bold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#073D32]/8">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#64736D]">
                    لا توجد جلسات حضور مفتوحة بعد.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-3 font-bold text-[#073D32]">{s.group_name}</td>
                    <td dir="ltr" className="px-3 py-3 text-right tabular-nums">
                      {s.session_date}
                    </td>
                    <td dir="ltr" className="px-3 py-3 text-right tabular-nums">
                      {s.start_time} - {s.end_time}
                    </td>
                    <td className="px-3 py-3 font-bold text-[#0B8060] tabular-nums">{s.present_count}</td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          s.status === 'cancelled'
                            ? 'bg-[#B94B4B]/15 text-[#B94B4B]'
                            : 'bg-[#1D8A5A]/15 text-[#1D8A5A]'
                        }`}
                      >
                        {s.status === 'cancelled' ? 'ملغاة' : 'نشطة'}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        {s.status !== 'cancelled' && canScan && (
                          <button
                            type="button"
                            onClick={() => onOpenScannerWithSession(s.id)}
                            className="min-h-[32px] cursor-pointer rounded-lg bg-[#075B45] px-3 text-[11px] font-bold text-white"
                          >
                            مسح الحضور
                          </button>
                        )}
                        {s.status !== 'cancelled' && canManage && (
                          <button
                            type="button"
                            onClick={() => handleCancelSession(s.id)}
                            className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[#B94B4B]/30 px-2.5 text-[11px] font-bold text-[#B94B4B]"
                          >
                            <Ban className="h-3 w-3" />
                            <span>إلغاء</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
