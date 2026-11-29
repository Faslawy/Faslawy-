import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Shield, MessageSquare, KeyRound, Download, Copy, Ban} from 'lucide-react';
import {ApiError} from '../../lib/api';
import {
  createAssistant,
  createPortalInvite,
  exportTeacherBackupJson,
  fetchPortalInvitesAndLinks,
  fetchWhatsappConsents,
  fetchWhatsappTemplates,
  listAssistants,
  prepareWhatsappMessage,
  revokePortalLink,
  updateAssistant,
  upsertWhatsappConsent,
  upsertWhatsappTemplate,
} from '../../lib/supabaseApi';
import type {StudentItem} from './types';

const PERMISSION_LABELS: Record<string, string> = {
  attendance_scan: 'مسح الحضور بالكاميرا والكود',
  attendance_edit: 'تعديل سجل الحضور يدويًا',
  students_manage: 'إضافة وتعديل الطلاب وأرشفتهم',
  groups_manage: 'إدارة المجموعات والجلسات',
  finance_collect: 'تحصيل المدفوعات والمطالبات',
  finance_expenses: 'عرض وتسجيل مصروفات السنتر',
  finance_daily_close: 'إغلاق اليومية وجرد الخزينة',
  finance_profit_reports: 'عرض صافي الأرباح والتقارير المالية',
  exams_manage: 'إدارة الامتحانات ورصد الدرجات',
  homework_manage: 'إدارة الواجبات والتسليمات',
  whatsapp_prepare: 'تجهيز رسائل واتساب لأولياء الأمور',
  portal_invites: 'إصدار دعوات بوابة ولي الأمر',
};

interface AssistantRow {
  member_id: string;
  display_name: string;
  email: string;
  status: string;
  permissions: Record<string, boolean>;
}

interface InviteRow {
  id: string;
  student_name: string;
  numeric_code: string;
  expires_at: string;
  redeemed_at: string | null;
}

interface LinkRow {
  id: string;
  student_name: string;
  numeric_code: string;
  guardian_name: string;
  guardian_email: string;
  status: string;
}

interface AssistantsAndSettingsTabProps {
  teacherId: string;
  students: StudentItem[];
  isTeacherAdmin: boolean;
  canWhatsApp: boolean;
  canPortalInvites: boolean;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function AssistantsAndSettingsTab({
  teacherId,
  students,
  isTeacherAdmin,
  canWhatsApp,
  canPortalInvites,
  onNotify,
}: AssistantsAndSettingsTabProps) {
  const [assistants, setAssistants] = useState<AssistantRow[]>([]);
  const [aName, setAName] = useState('');
  const [aEmail, setAEmail] = useState('');
  const [aPass, setAPass] = useState('');
  const [aPerms, setAPerms] = useState<Record<string, boolean>>({
    attendance_scan: true,
    students_manage: true,
  });

  // WhatsApp
  const [templates, setTemplates] = useState<Record<string, string>>({});
  const [waStudentId, setWaStudentId] = useState('');
  const [waCategory, setWaCategory] = useState<'attendance' | 'absence' | 'grades' | 'dues'>('attendance');
  const [waPreview, setWaPreview] = useState<{previewText: string; whatsappUrl: string} | null>(null);
  const [optStatus, setOptStatus] = useState<'opted_in' | 'opted_out'>('opted_in');

  // Portal Invites
  const [inviteStudentId, setInviteStudentId] = useState('');
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [links, setLinks] = useState<LinkRow[]>([]);

  const loadAll = useCallback(async () => {
    if (!teacherId) return;
    try {
      if (isTeacherAdmin) {
        const list = await listAssistants(teacherId);
        setAssistants(list);
      }
      if (canWhatsApp || isTeacherAdmin) {
        const tpls = await fetchWhatsappTemplates(teacherId);
        setTemplates(tpls);
      }
      if (canPortalInvites) {
        const pRes = await fetchPortalInvitesAndLinks(teacherId);
        setInvites(pRes.invites);
        setLinks(pRes.links);
      }
    } catch {
      // ignore
    }
  }, [teacherId, isTeacherAdmin, canWhatsApp, canPortalInvites]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!canWhatsApp || !teacherId) return;
    const sid = waStudentId || students[0]?.id;
    if (!sid) return;
    let active = true;
    fetchWhatsappConsents(teacherId, sid)
      .then((consents) => {
        if (!active) return;
        const match = consents.find((c) => c.category === waCategory);
        setOptStatus(match?.status === 'opted_out' ? 'opted_out' : 'opted_in');
        setWaPreview(null);
      })
      .catch(() => {
        // ignore fetch error
      });
    return () => {
      active = false;
    };
  }, [teacherId, canWhatsApp, waStudentId, waCategory, students]);

  const handleCreateAssistant = async (e: FormEvent) => {
    e.preventDefault();
    if (!teacherId) return;
    try {
      await createAssistant(teacherId, {
        displayName: aName.trim(),
        email: aEmail.trim(),
        password: aPass,
        permissions: aPerms,
      });
      setAName('');
      setAEmail('');
      setAPass('');
      onNotify('ok', 'تم إنشاء حساب المساعد وتطبيق صلاحياته.');
      await loadAll();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إضافة المساعد.');
    }
  };

  const toggleAssistantPerm = async (a: AssistantRow, permKey: string) => {
    if (!teacherId) return;
    const nextVal = !a.permissions[permKey];
    try {
      await updateAssistant(teacherId, a.member_id, {permissions: {[permKey]: nextVal}});
      await loadAll();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تعديل الصلاحية.');
    }
  };

  const handlePrepareWhatsApp = async () => {
    const sid = waStudentId || students[0]?.id;
    if (!sid || !teacherId) return;
    try {
      const res = await prepareWhatsappMessage(teacherId, sid, waCategory);
      setWaPreview(res);
    } catch (err) {
      setWaPreview(null);
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تجهيز الرسالة.');
    }
  };

  const handleSaveConsent = async (nextStatus: 'opted_in' | 'opted_out') => {
    const sid = waStudentId || students[0]?.id;
    if (!sid || !teacherId) return;
    try {
      await upsertWhatsappConsent(teacherId, sid, waCategory, nextStatus);
      setOptStatus(nextStatus);
      onNotify('ok', nextStatus === 'opted_out' ? 'تم تسجيل رفض ولي الأمر لهذا النوع من الرسائل.' : 'تم تفعيل الموافقة.');
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تحديث الموافقة.');
    }
  };

  const handleSaveTemplate = async (cat: string) => {
    if (!teacherId) return;
    try {
      await upsertWhatsappTemplate(teacherId, cat, templates[cat] || '');
      onNotify('ok', 'تم حفظ قالب الرسالة.');
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر حفظ القالب.');
    }
  };

  const handleGenerateInvite = async (e: FormEvent) => {
    e.preventDefault();
    const sid = inviteStudentId || students[0]?.id;
    if (!sid || !teacherId) return;
    try {
      const inviteCode = await createPortalInvite(teacherId, sid);
      setGeneratedInvite(inviteCode);
      onNotify('ok', 'تم إصدار رمز دعوة لمرة واحدة.');
      await loadAll();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إصدار الدعوة.');
    }
  };

  const handleDownloadBackup = async () => {
    if (!teacherId) return;
    try {
      const data = await exportTeacherBackupJson(teacherId);
      const blob = new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `faslawy-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تصدير النسخة الاحتياطية.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Assistants Management (Teacher Admin ONLY) */}
      {isTeacherAdmin && (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
                <Shield className="h-4 w-4 text-[#0B8060]" />
                <span>المساعدون وصلاحياتهم الدقيقة</span>
              </h2>
              <p className="text-xs text-[#64736D]">
                لا يرى أي مساعد أرباح المعلم أو مصروفاته إلا إذا فعّلت الصلاحية له صراحةً.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#073D32]/15 px-3.5 text-xs font-bold text-[#073D32]"
            >
              <Download className="h-4 w-4" />
              <span>نسخة احتياطية كاملة (JSON)</span>
            </button>
          </div>

          <form onSubmit={handleCreateAssistant} className="mt-4 rounded-2xl bg-[#F5F8F6] p-4">
            <h3 className="text-xs font-extrabold text-[#073D32]">إضافة مساعد جديد</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                required
                value={aName}
                onChange={(e) => setAName(e.target.value)}
                placeholder="اسم المساعد"
                className="min-h-[40px] rounded-xl border bg-white px-3 text-xs"
              />
              <input
                required
                type="email"
                dir="ltr"
                value={aEmail}
                onChange={(e) => setAEmail(e.target.value)}
                placeholder="assistant@example.com"
                className="min-h-[40px] rounded-xl border bg-white px-3 text-left text-xs"
              />
              <input
                required
                type="password"
                dir="ltr"
                minLength={8}
                value={aPass}
                onChange={(e) => setAPass(e.target.value)}
                placeholder="كلمة مرور (8+ أحرف)"
                className="min-h-[40px] rounded-xl border bg-white px-3 text-left text-xs"
              />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(PERMISSION_LABELS).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(aPerms[key])}
                    onChange={(e) => setAPerms({...aPerms, [key]: e.target.checked})}
                    className="accent-[#075B45]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <button type="submit" className="mt-4 min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white">
              إنشاء حساب المساعد
            </button>
          </form>

          <div className="mt-4 space-y-3">
            {assistants.map((a) => (
              <div key={a.member_id} className="rounded-2xl border border-[#073D32]/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold text-[#073D32]">{a.display_name}</p>
                    <p dir="ltr" className="text-xs text-[#64736D]">{a.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!teacherId) return;
                      await updateAssistant(teacherId, a.member_id, {
                        status: a.status === 'active' ? 'suspended' : 'active',
                      });
                      await loadAll();
                    }}
                    className={`min-h-[34px] cursor-pointer rounded-xl px-3 text-xs font-bold ${
                      a.status === 'active' ? 'bg-[#B94B4B]/15 text-[#B94B4B]' : 'bg-[#1D8A5A]/15 text-[#1D8A5A]'
                    }`}
                  >
                    {a.status === 'active' ? 'تعليق الحساب' : 'إعادة التفعيل'}
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(PERMISSION_LABELS).map(([key, label]) => (
                    <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg bg-[#F5F8F6] px-2.5 py-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={Boolean(a.permissions[key])}
                        onChange={() => toggleAssistantPerm(a, key)}
                        className="accent-[#075B45]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* WhatsApp Templates & Manual Link Builder */}
      {canWhatsApp && (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
            <MessageSquare className="h-4 w-4 text-[#1D8A5A]" />
            <span>رسائل واتساب وموافقات أولياء الأمور</span>
          </h2>
          <p className="mt-1 text-xs text-[#64736D]">
            تجهيز الرسالة للمراجعة والفتح اليدوي عبر تطبيق واتساب مع احترام رغبة ولي الأمر في الإيقاف.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-2xl bg-[#F5F8F6] p-4">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={waStudentId || students[0]?.id || ''}
                  onChange={(e) => setWaStudentId(e.target.value)}
                  className="min-h-[40px] rounded-xl border bg-white px-3 text-xs font-bold"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (#{s.numeric_code})
                    </option>
                  ))}
                </select>
                <select
                  value={waCategory}
                  onChange={(e) => setWaCategory(e.target.value as typeof waCategory)}
                  className="min-h-[40px] rounded-xl border bg-white px-3 text-xs font-bold"
                >
                  <option value="attendance">إشعار حضور</option>
                  <option value="absence">إشعار غياب</option>
                  <option value="grades">نتائج درجات</option>
                  <option value="dues">تذكير مصروفات</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={handlePrepareWhatsApp} className="min-h-[38px] cursor-pointer rounded-xl bg-[#1D8A5A] px-4 text-xs font-bold text-white">
                  تجهيز ومعاينة الرسالة
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveConsent(optStatus === 'opted_in' ? 'opted_out' : 'opted_in')}
                  className="min-h-[38px] cursor-pointer rounded-xl border border-[#073D32]/20 bg-white px-3 text-xs font-bold"
                >
                  {optStatus === 'opted_in' ? 'تسجيل رفض ولي الأمر (Opt-out)' : 'تفعيل موافقة ولي الأمر'}
                </button>
              </div>

              {waPreview && (
                <div className="rounded-xl border border-[#1D8A5A]/30 bg-white p-3 text-xs">
                  <p className="leading-relaxed text-[#1B2E28]">{waPreview.previewText}</p>
                  <a
                    href={waPreview.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex min-h-[36px] items-center rounded-xl bg-[#1D8A5A] px-4 font-bold text-white"
                  >
                    فتح في واتساب للمراجعة والإرسال
                  </a>
                </div>
              )}
            </div>

            {isTeacherAdmin && (
              <div className="space-y-2">
                {(['attendance', 'absence', 'grades', 'dues'] as const).map((cat) => (
                  <div key={cat} className="flex gap-2">
                    <input
                      value={templates[cat] || ''}
                      onChange={(e) => setTemplates({...templates, [cat]: e.target.value})}
                      className="min-h-[38px] flex-1 rounded-xl border px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveTemplate(cat)}
                      className="min-h-[38px] cursor-pointer rounded-xl bg-[#073D32] px-3 text-xs font-bold text-white"
                    >
                      حفظ
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Guardian Portal Invites */}
      {canPortalInvites && (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
            <KeyRound className="h-4 w-4 text-[#D4A63A]" />
            <span>دعوات بوابة الطالب وولي الأمر (لمرة واحدة)</span>
          </h2>
          <form onSubmit={handleGenerateInvite} className="mt-3 flex flex-wrap gap-2">
            <select
              value={inviteStudentId || students[0]?.id || ''}
              onChange={(e) => setInviteStudentId(e.target.value)}
              className="min-h-[42px] flex-1 rounded-xl border bg-white px-3 text-xs font-bold"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (#{s.numeric_code})
                </option>
              ))}
            </select>
            <button type="submit" disabled={students.length === 0} className="min-h-[42px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white">
              إصدار رمز دعوة
            </button>
          </form>

          {generatedInvite && (
            <div className="mt-3 flex items-center justify-between rounded-xl border border-[#D4A63A] bg-[#D4A63A]/15 px-4 py-3">
              <div>
                <p className="text-xs font-bold text-[#073D32]">رمز الدعوة الصالح لمدة 48 ساعة:</p>
                <p dir="ltr" className="mt-0.5 text-lg font-extrabold tracking-widest text-[#073D32]">
                  {generatedInvite}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(generatedInvite);
                  onNotify('ok', 'تم نسخ رمز الدعوة.');
                }}
                className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl bg-white px-3 text-xs font-bold"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>نسخ</span>
              </button>
            </div>
          )}

          {links.length > 0 && (
            <div className="mt-4 space-y-2 text-xs">
              <h3 className="font-bold text-[#64736D]">الحسابات المرتبطة بالبوابة:</h3>
              {links.map((lk) => (
                <div key={lk.id} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                  <div>
                    <span className="font-bold text-[#073D32]">{lk.guardian_name}</span> ← الطالب{' '}
                    <strong>{lk.student_name}</strong> ({lk.status === 'active' ? 'مفعل' : 'ملغى'})
                  </div>
                  {lk.status === 'active' && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!teacherId) return;
                        await revokePortalLink(teacherId, lk.id);
                        await loadAll();
                      }}
                      className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#B94B4B]/30 px-2.5 text-[11px] font-bold text-[#B94B4B]"
                    >
                      <Ban className="h-3 w-3" />
                      <span>إلغاء الربط</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {invites.length > 0 && (
            <div className="mt-3 text-[11px] text-[#64736D]">
              أحدث الدعوات الصادرة: {invites.slice(0, 5).map((i) => `${i.student_name} (${i.redeemed_at ? 'مستخدمة' : 'قيد الانتظار'})`).join(' · ')}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
