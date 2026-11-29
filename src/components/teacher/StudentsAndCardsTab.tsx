import {useCallback, useEffect, useState, type ChangeEvent, type FormEvent} from 'react';
import QRCode from 'qrcode';
import {
  UserPlus,
  QrCode,
  RefreshCw,
  Archive,
  ArchiveRestore,
  Users,
  Printer,
  Upload,
  Search,
  Edit3,
  X,
} from 'lucide-react';
import {ApiError} from '../../lib/api';
import {
  archiveStudent,
  createStudent,
  fetchCardTemplate,
  reissueStudentQr,
  saveCardTemplate,
  transferStudentGroups,
  updateStudent,
  uploadCardTemplateBackground,
} from '../../lib/supabaseApi';
import type {CardTemplateData, GroupItem, StudentItem} from './types';

interface StudentsAndCardsTabProps {
  teacherId: string;
  students: StudentItem[];
  groups: GroupItem[];
  centerName: string;
  canManageStudents: boolean;
  isTeacherAdmin: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function StudentsAndCardsTab({
  teacherId,
  students,
  groups,
  centerName,
  canManageStudents,
  isTeacherAdmin,
  onRefresh,
  onNotify,
}: StudentsAndCardsTabProps) {
  const [subTab, setSubTab] = useState<'students' | 'template'>('students');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active');

  // Add/Edit student modal
  const [showAdd, setShowAdd] = useState(false);
  const [editStudent, setEditStudent] = useState<StudentItem | null>(null);
  const [transferStudent, setTransferStudent] = useState<StudentItem | null>(null);
  const [cardPreviewStudent, setCardPreviewStudent] = useState<StudentItem | null>(null);
  const [qrDataUrls, setQrDataUrls] = useState<Record<string, string>>({});

  // Student form fields
  const [numericCode, setNumericCode] = useState('');
  const [name, setName] = useState('');
  const [grade, setGrade] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Card Template Editor state
  const [template, setTemplate] = useState<CardTemplateData | null>(null);
  const [bgUrl, setBgUrl] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState(false);

  const loadTemplate = useCallback(async () => {
    if (!teacherId) return;
    try {
      const res = await fetchCardTemplate(teacherId);
      setTemplate(res.template);
      setBgUrl(res.backgroundUrl);
    } catch {
      // ignore
    }
  }, [teacherId]);

  useEffect(() => {
    loadTemplate();
  }, [loadTemplate]);

  useEffect(() => {
    let active = true;
    const generateQrs = async () => {
      const entries: Record<string, string> = {};
      for (const s of students) {
        if (!active) return;
        if (s.qr_token) {
          try {
            entries[s.id] = await QRCode.toDataURL(s.qr_token, {width: 240, margin: 1});
          } catch {
            // skip
          }
        }
      }
      if (active) setQrDataUrls(entries);
    };
    generateQrs();
    return () => {
      active = false;
    };
  }, [students]);

  const handleCreateStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!teacherId) return;
    setSaving(true);
    try {
      await createStudent(teacherId, {
        numericCode: numericCode.trim(),
        name: name.trim(),
        grade: grade.trim(),
        guardianPhone: guardianPhone.trim() || undefined,
        notes: notes.trim() || undefined,
        groupIds: selectedGroupIds,
      });
      setShowAdd(false);
      setNumericCode('');
      setName('');
      setGrade('');
      setGuardianPhone('');
      setNotes('');
      setSelectedGroupIds([]);
      onNotify('ok', 'تم إضافة الطالب وإصدار كارت QR بنجاح.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إضافة الطالب.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!editStudent || !teacherId) return;
    setSaving(true);
    try {
      await updateStudent(teacherId, editStudent.id, {
        name: name.trim(),
        grade: grade.trim(),
        guardianPhone: guardianPhone.trim() || null,
        notes: notes.trim() || null,
      });
      setEditStudent(null);
      onNotify('ok', 'تم تحديث بيانات الطالب.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تحديث الطالب.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async (s: StudentItem) => {
    if (!teacherId) return;
    const nextStatus = s.status === 'active' ? 'archived' : 'active';
    try {
      await archiveStudent(teacherId, s.id, nextStatus);
      onNotify('ok', nextStatus === 'archived' ? 'تم أرشفة الطالب دون حذف تاريخه.' : 'تم استعادة الطالب.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تغيير حالة الطالب.');
    }
  };

  const handleSaveTransfer = async (e: FormEvent) => {
    e.preventDefault();
    if (!transferStudent || !teacherId) return;
    setSaving(true);
    try {
      await transferStudentGroups(teacherId, transferStudent.id, selectedGroupIds);
      setTransferStudent(null);
      onNotify('ok', 'تم تحديث مجموعات الطالب.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تحديث المجموعات.');
    } finally {
      setSaving(false);
    }
  };

  const handleReissueQr = async (studentId: string) => {
    if (!teacherId) return;
    try {
      await reissueStudentQr(teacherId, studentId);
      onNotify('ok', 'تم إبطال الرمز القديم وإصدار رمز QR جديد.');
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إعادة إصدار الرمز.');
    }
  };

  const handleUploadTemplateBg = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !teacherId) return;
    try {
      await uploadCardTemplateBackground(teacherId, file);
      onNotify('ok', 'تم رفع خلفية الكارت المخصصة.');
      await loadTemplate();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر رفع الصورة.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveTemplate = async () => {
    if (!template || !teacherId) return;
    setSaving(true);
    try {
      await saveCardTemplate(teacherId, {
        templateName: template.templateName,
        positions: template.positions,
      });
      onNotify('ok', 'تم حفظ تصميم ومواقع عناصر الكارت.');
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر حفظ القالب.');
    } finally {
      setSaving(false);
    }
  };

  const filteredStudents = students.filter((s) => {
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return s.name.toLowerCase().includes(q) || s.numeric_code.toLowerCase().includes(q);
  });

  const renderCardCanvas = (student: StudentItem, compact = false) => {
    const pos = template?.positions ?? {
      name: {x: 50, y: 24, fontSize: 18, color: '#FFFFFF', align: 'center'},
      code: {x: 50, y: 84, fontSize: 14, color: '#073D32', align: 'center'},
      group: {x: 50, y: 34, fontSize: 13, color: '#EAF4EF', align: 'center'},
      qr: {x: 50, y: 57, size: 36},
    };
    const qrSrc = qrDataUrls[student.id];
    return (
      <div
        className={`relative overflow-hidden rounded-2xl border-2 border-[#D4A63A] shadow-md ${
          compact ? 'h-56 w-full' : 'mx-auto h-64 w-full max-w-sm'
        }`}
        style={{
          background: bgUrl
            ? `url(${bgUrl}) center/cover no-repeat`
            : 'linear-gradient(135deg, #073D32 0%, #075B45 60%, #0B8060 100%)',
        }}
      >
        {!bgUrl && (
          <div className="absolute inset-x-0 top-2 flex items-center justify-between px-4 text-[10px] font-bold text-[#D4A63A]">
            <span>فصلاوي | FASLAWY</span>
            <span>{centerName}</span>
          </div>
        )}
        <div
          style={{
            left: `${pos.name.x}%`,
            top: `${pos.name.y}%`,
            color: pos.name.color,
            fontSize: `${pos.name.fontSize}px`,
            transform: 'translate(-50%, -50%)',
          }}
          className="absolute whitespace-nowrap font-extrabold drop-shadow-xs"
        >
          {student.name}
        </div>
        <div
          style={{
            left: `${pos.group.x}%`,
            top: `${pos.group.y}%`,
            color: pos.group.color,
            fontSize: `${pos.group.fontSize}px`,
            transform: 'translate(-50%, -50%)',
          }}
          className="absolute whitespace-nowrap font-bold"
        >
          {student.groups.map((g) => g.group_name).join(' · ') || student.grade}
        </div>
        {qrSrc && (
          <div
            style={{
              left: `${pos.qr.x}%`,
              top: `${pos.qr.y}%`,
              width: `${pos.qr.size}%`,
              transform: 'translate(-50%, -50%)',
            }}
            className="absolute aspect-square rounded-xl bg-white p-1.5 shadow-sm"
          >
            <img src={qrSrc} alt={`QR ${student.name}`} className="h-full w-full object-contain" />
          </div>
        )}
        <div
          dir="ltr"
          style={{
            left: `${pos.code.x}%`,
            top: `${pos.code.y}%`,
            color: pos.code.color,
            fontSize: `${pos.code.fontSize}px`,
            transform: 'translate(-50%, -50%)',
          }}
          className="absolute rounded-full bg-[#D4A63A] px-3 py-0.5 font-extrabold tabular-nums shadow-xs"
        >
          #{student.numeric_code}
        </div>
      </div>
    );
  };

  if (printMode) {
    return (
      <div className="space-y-4 bg-white p-4">
        <div className="flex items-center justify-between print:hidden">
          <h2 className="text-base font-extrabold text-[#073D32]">
            معاينة طباعة الكروت ({filteredStudents.length} طالب)
          </h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white"
            >
              طباعة / حفظ PDF
            </button>
            <button
              type="button"
              onClick={() => setPrintMode(false)}
              className="min-h-[40px] cursor-pointer rounded-xl border border-[#073D32]/20 px-4 text-xs font-bold"
            >
              عودة
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredStudents.map((st) => (
            <div key={st.id} className="break-inside-avoid">
              {renderCardCanvas(st, true)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-white p-1 shadow-xs ring-1 ring-[#073D32]/10">
          <button
            type="button"
            onClick={() => setSubTab('students')}
            className={`min-h-[38px] cursor-pointer rounded-lg px-4 text-xs font-bold ${
              subTab === 'students' ? 'bg-[#073D32] text-white' : 'text-[#64736D]'
            }`}
          >
            دليل الطلاب والكروت ({students.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('template')}
            className={`min-h-[38px] cursor-pointer rounded-lg px-4 text-xs font-bold ${
              subTab === 'template' ? 'bg-[#073D32] text-white' : 'text-[#64736D]'
            }`}
          >
            محرر قالب الكارت المخصص
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPrintMode(true)}
            disabled={filteredStudents.length === 0}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#073D32]/15 bg-white px-4 text-xs font-bold text-[#073D32]"
          >
            <Printer className="h-4 w-4" />
            <span>طباعة الكروت دفعة واحدة</span>
          </button>
          {canManageStudents && (
            <button
              type="button"
              onClick={() => {
                setNumericCode('');
                setName('');
                setGrade('');
                setGuardianPhone('');
                setNotes('');
                setSelectedGroupIds(groups[0] ? [groups[0].id] : []);
                setShowAdd(true);
              }}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white"
            >
              <UserPlus className="h-4 w-4" />
              <span>إضافة طالب جديد</span>
            </button>
          )}
        </div>
      </div>

      {subTab === 'students' ? (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث باسم الطالب أو الكود الرقمي..."
                className="min-h-[40px] w-full rounded-xl border border-[#073D32]/15 bg-[#F5F8F6] pr-9 pl-3 text-xs"
              />
            </div>

            <div className="flex gap-1.5">
              {[
                {id: 'active', label: 'النشطون'},
                {id: 'archived', label: 'المؤرشفون'},
                {id: 'all', label: 'الكل'},
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id as typeof statusFilter)}
                  className={`min-h-[34px] cursor-pointer rounded-full px-3 text-xs font-bold ${
                    statusFilter === f.id ? 'bg-[#073D32] text-white' : 'bg-[#F5F8F6] text-[#64736D]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-right text-xs">
              <thead>
                <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                  <th className="px-3 py-3 font-bold">الكود</th>
                  <th className="px-3 py-3 font-bold">اسم الطالب</th>
                  <th className="px-3 py-3 font-bold">الصف</th>
                  <th className="px-3 py-3 font-bold">المجموعات</th>
                  <th className="px-3 py-3 font-bold">الرصيد المالي</th>
                  <th className="px-3 py-3 font-bold">كارت QR</th>
                  {canManageStudents && <th className="px-3 py-3 font-bold">إدارة</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#073D32]/8">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#64736D]">
                      لا يوجد طلاب مطابقون للبحث.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((s) => (
                    <tr key={s.id}>
                      <td dir="ltr" className="px-3 py-3 text-right font-extrabold text-[#073D32] tabular-nums">
                        {s.numeric_code}
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-bold text-[#073D32]">{s.name}</p>
                        {s.guardian_phone && (
                          <p dir="ltr" className="text-right text-[11px] text-[#64736D]">
                            {s.guardian_phone}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3">{s.grade}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {s.groups.length === 0 ? (
                            <span className="text-[#64736D]">بدون مجموعة</span>
                          ) : (
                            s.groups.map((g) => (
                              <span
                                key={g.group_id}
                                className="rounded-full bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-bold text-[#075B45]"
                              >
                                {g.group_name}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        {s.balance_egp === null ? (
                          <span className="text-[#64736D]">—</span>
                        ) : s.balance_egp > 0 ? (
                          <span className="rounded-full bg-[#B77A19]/15 px-2.5 py-0.5 font-bold text-[#8A5A10] tabular-nums">
                            عليه {s.balance_egp.toLocaleString('ar-EG')} ج.م
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#1D8A5A]/15 px-2.5 py-0.5 font-bold text-[#1D8A5A]">
                            مسدد
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => setCardPreviewStudent(s)}
                          className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#EAF4EF] px-2.5 text-[11px] font-bold text-[#073D32]"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          <span>عرض الكارت</span>
                        </button>
                      </td>
                      {canManageStudents && (
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditStudent(s);
                                setName(s.name);
                                setGrade(s.grade);
                                setGuardianPhone(s.guardian_phone || '');
                                setNotes(s.notes || '');
                              }}
                              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#073D32]/15 px-2 text-[11px] font-bold"
                            >
                              <Edit3 className="h-3 w-3" />
                              <span>تعديل</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTransferStudent(s);
                                setSelectedGroupIds(s.groups.map((g) => g.group_id));
                              }}
                              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#073D32]/15 px-2 text-[11px] font-bold"
                            >
                              <Users className="h-3 w-3" />
                              <span>المجموعات</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReissueQr(s.id)}
                              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#B77A19]/30 px-2 text-[11px] font-bold text-[#8A5A10]"
                              title="إبطال QR القديم وإصدار رمز جديد"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>تغيير QR</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleArchiveToggle(s)}
                              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#073D32]/15 px-2 text-[11px] font-bold text-[#64736D]"
                            >
                              {s.status === 'active' ? (
                                <>
                                  <Archive className="h-3 w-3" />
                                  <span>أرشفة</span>
                                </>
                              ) : (
                                <>
                                  <ArchiveRestore className="h-3 w-3" />
                                  <span>استعادة</span>
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        /* Card Template Editor */
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs lg:col-span-6">
            <h2 className="text-base font-extrabold text-[#073D32]">معاينة حية لقالب الكارت</h2>
            <p className="mt-1 text-xs text-[#64736D]">
              يُستخدم هذا التصميم في جميع الكروت الرقمية والمطبوعة لطلابك.
            </p>
            <div className="mt-5">
              {renderCardCanvas(
                students[0] ?? {
                  id: 'preview',
                  numeric_code: '01042',
                  name: 'أحمد محمود علي',
                  grade: 'الصف الثالث الثانوي',
                  guardian_phone: null,
                  notes: null,
                  status: 'active',
                  qr_token: 'FASLAWY-SAMPLE',
                  groups: [{student_id: 'preview', group_id: '1', group_name: '3 ثانوي - السبت', effective_from: ''}],
                  balance_egp: 0,
                },
              )}
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs lg:col-span-6">
            <h2 className="text-base font-extrabold text-[#073D32]">تخصيص التصميم ومواقع البيانات</h2>
            {!isTeacherAdmin ? (
              <p className="text-xs text-[#64736D]">تعديل قالب الكارت متاح لصاحب المساحة (المعلم) فقط.</p>
            ) : (
              template && (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[#075B45] bg-[#EAF4EF] px-4 text-xs font-bold text-[#073D32]">
                      <Upload className="h-4 w-4" />
                      <span>رفع خلفية كارت (PNG/JPG)</span>
                      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleUploadTemplateBg} className="hidden" />
                    </label>
                    {template.hasCustomBackground && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!teacherId) return;
                          await saveCardTemplate(teacherId, {clearBackground: true});
                          await loadTemplate();
                        }}
                        className="min-h-[40px] cursor-pointer rounded-xl border border-[#B94B4B]/30 px-3 text-xs font-bold text-[#B94B4B]"
                      >
                        العودة للخلفية الافتراضية
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="font-bold">موقع الاسم عموديًا (%): {template.positions.name.y}</label>
                      <input
                        type="range"
                        min="10"
                        max="90"
                        value={template.positions.name.y}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            positions: {
                              ...template.positions,
                              name: {...template.positions.name, y: Number(e.target.value)},
                            },
                          })
                        }
                        className="w-full accent-[#075B45]"
                      />
                    </div>
                    <div>
                      <label className="font-bold">موقع الاسم أفقيًا (%): {template.positions.name.x}</label>
                      <input
                        type="range"
                        min="10"
                        max="90"
                        value={template.positions.name.x}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            positions: {
                              ...template.positions,
                              name: {...template.positions.name, x: Number(e.target.value)},
                            },
                          })
                        }
                        className="w-full accent-[#075B45]"
                      />
                    </div>
                    <div>
                      <label className="font-bold">موقع QR عموديًا (%): {template.positions.qr.y}</label>
                      <input
                        type="range"
                        min="20"
                        max="85"
                        value={template.positions.qr.y}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            positions: {
                              ...template.positions,
                              qr: {...template.positions.qr, y: Number(e.target.value)},
                            },
                          })
                        }
                        className="w-full accent-[#075B45]"
                      />
                    </div>
                    <div>
                      <label className="font-bold">حجم QR (%): {template.positions.qr.size}</label>
                      <input
                        type="range"
                        min="22"
                        max="52"
                        value={template.positions.qr.size}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            positions: {
                              ...template.positions,
                              qr: {...template.positions.qr, size: Number(e.target.value)},
                            },
                          })
                        }
                        className="w-full accent-[#075B45]"
                      />
                    </div>
                    <div>
                      <label className="font-bold">موقع الكود عموديًا (%): {template.positions.code.y}</label>
                      <input
                        type="range"
                        min="15"
                        max="92"
                        value={template.positions.code.y}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            positions: {
                              ...template.positions,
                              code: {...template.positions.code, y: Number(e.target.value)},
                            },
                          })
                        }
                        className="w-full accent-[#075B45]"
                      />
                    </div>
                    <div>
                      <label className="font-bold">لون اسم الطالب</label>
                      <input
                        type="color"
                        value={template.positions.name.color}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            positions: {
                              ...template.positions,
                              name: {...template.positions.name, color: e.target.value},
                            },
                          })
                        }
                        className="mt-1 block h-9 w-full cursor-pointer rounded-lg border border-[#073D32]/15"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveTemplate}
                    disabled={saving}
                    className="min-h-[44px] w-full cursor-pointer rounded-xl bg-[#075B45] text-xs font-bold text-white"
                  >
                    {saving ? 'جارٍ الحفظ...' : 'حفظ إعدادات القالب'}
                  </button>
                </>
              )
            )}
          </div>
        </section>
      )}

      {/* Modal: Add Student */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleCreateStudent} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#073D32]/10 pb-3">
              <h3 className="text-lg font-extrabold text-[#073D32]">إضافة طالب جديد</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="cursor-pointer p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold">الكود الرقمي (يحفظ الأصفار)</label>
                <input
                  required
                  dir="ltr"
                  pattern="[0-9]+"
                  value={numericCode}
                  onChange={(e) => setNumericCode(e.target.value)}
                  placeholder="01042"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الصف الدراسي</label>
                <input
                  required
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  placeholder="الصف الثالث الثانوي"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">اسم الطالب</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">هاتف ولي الأمر (لواتساب)</label>
                <input
                  dir="ltr"
                  value={guardianPhone}
                  onChange={(e) => setGuardianPhone(e.target.value)}
                  placeholder="01001234567"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">المجموعات (يمكن اختيار أكثر من مجموعة)</label>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {groups.map((g) => (
                    <label
                      key={g.id}
                      className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#073D32]/10 bg-[#F5F8F6] px-3 py-2 text-xs font-bold"
                    >
                      <input
                        type="checkbox"
                        checked={selectedGroupIds.includes(g.id)}
                        onChange={(e) =>
                          setSelectedGroupIds((prev) =>
                            e.target.checked ? [...prev, g.id] : prev.filter((id) => id !== g.id),
                          )
                        }
                        className="accent-[#075B45]"
                      />
                      <span>{g.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="min-h-[40px] cursor-pointer rounded-xl border px-4 text-xs font-bold">
                إلغاء
              </button>
              <button type="submit" disabled={saving} className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white">
                حفظ وإصدار QR
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Student */}
      {editStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleUpdateStudent} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-extrabold text-[#073D32]">تعديل بيانات: {editStudent.name}</h3>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold">الاسم</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className="min-h-[42px] w-full rounded-xl border px-3 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الصف</label>
                <input required value={grade} onChange={(e) => setGrade(e.target.value)} className="min-h-[42px] w-full rounded-xl border px-3 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">هاتف ولي الأمر</label>
                <input dir="ltr" value={guardianPhone} onChange={(e) => setGuardianPhone(e.target.value)} className="min-h-[42px] w-full rounded-xl border px-3 text-left text-sm" />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setEditStudent(null)} className="min-h-[40px] cursor-pointer rounded-xl border px-4 text-xs font-bold">
                إلغاء
              </button>
              <button type="submit" disabled={saving} className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white">
                حفظ
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Multi-group assignment / transfer */}
      {transferStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleSaveTransfer} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-extrabold text-[#073D32]">مجموعات الطالب: {transferStudent.name}</h3>
            <p className="mt-1 text-xs text-[#64736D]">يتم حفظ تاريخ الانتقال دون المساس بسجلات الحضور السابقة.</p>
            <div className="mt-4 space-y-2">
              {groups.map((g) => (
                <label
                  key={g.id}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#073D32]/10 bg-[#F5F8F6] px-3 py-2.5 text-xs font-bold"
                >
                  <input
                    type="checkbox"
                    checked={selectedGroupIds.includes(g.id)}
                    onChange={(e) =>
                      setSelectedGroupIds((prev) =>
                        e.target.checked ? [...prev, g.id] : prev.filter((id) => id !== g.id),
                      )
                    }
                    className="accent-[#075B45]"
                  />
                  <span>{g.name}</span>
                </label>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setTransferStudent(null)} className="min-h-[40px] cursor-pointer rounded-xl border px-4 text-xs font-bold">
                إلغاء
              </button>
              <button type="submit" disabled={saving} className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white">
                حفظ التغييرات
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Card Preview */}
      {cardPreviewStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <h3 className="text-base font-extrabold text-[#073D32]">كارت حضور الطالب الرقمي</h3>
              <button type="button" onClick={() => setCardPreviewStudent(null)} className="cursor-pointer p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderCardCanvas(cardPreviewStudent)}
            <div className="mt-4 flex justify-between gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[42px] flex-1 cursor-pointer rounded-xl bg-[#075B45] text-xs font-bold text-white"
              >
                طباعة الكارت
              </button>
              <button
                type="button"
                onClick={() => setCardPreviewStudent(null)}
                className="min-h-[42px] cursor-pointer rounded-xl border px-4 text-xs font-bold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
