import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {GraduationCap, BookCheck, Download} from 'lucide-react';
import {ApiError, downloadCsv} from '../../lib/api';
import {
  createExam,
  createHomework,
  fetchExams,
  fetchExamScores,
  fetchHomework,
  fetchHomeworkSubmissions,
  upsertExamScore,
  upsertHomeworkSubmission,
} from '../../lib/supabaseApi';
import type {GroupItem} from './types';

interface ExamItem {
  id: string;
  group_id: string;
  group_name: string;
  title: string;
  exam_type: 'mcq' | 'essay';
  exam_date: string;
  max_score: number;
  graded_count: number;
  avg_score: number | null;
}

interface HomeworkItem {
  id: string;
  group_id: string;
  group_name: string;
  title: string;
  due_date: string;
}

interface ExamsHomeworkTabProps {
  teacherId: string;
  groups: GroupItem[];
  canManageExams: boolean;
  canManageHomework: boolean;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function ExamsHomeworkTab({
  teacherId,
  groups,
  canManageExams,
  canManageHomework,
  onNotify,
}: ExamsHomeworkTabProps) {
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [selectedExam, setSelectedExam] = useState<ExamItem | null>(null);
  const [scoreRows, setScoreRows] = useState<
    Array<{student_id: string; name: string; numeric_code: string; score: number | null; note: string | null}>
  >([]);
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, string>>({});

  const [selectedHw, setSelectedHw] = useState<HomeworkItem | null>(null);
  const [hwRows, setHwRows] = useState<
    Array<{student_id: string; name: string; numeric_code: string; status: 'not_submitted' | 'submitted' | 'graded'}>
  >([]);

  // Create forms
  const [exGroupId, setExGroupId] = useState('');
  const [exTitle, setExTitle] = useState('');
  const [exType, setExType] = useState<'mcq' | 'essay'>('mcq');
  const [exMaxScore, setExMaxScore] = useState('20');

  const [hwGroupId, setHwGroupId] = useState('');
  const [hwTitle, setHwTitle] = useState('');
  const [hwDueDate, setHwDueDate] = useState(() => new Date().toISOString().slice(0, 10));

  const loadData = useCallback(async () => {
    if (!teacherId) return;
    try {
      const [exRes, hwRes] = await Promise.all([
        fetchExams(teacherId),
        fetchHomework(teacherId),
      ]);
      setExams(exRes);
      setHomework(hwRes);
    } catch {
      // ignore
    }
  }, [teacherId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openExamGrading = async (ex: ExamItem) => {
    setSelectedExam(ex);
    if (!teacherId) return;
    try {
      const rows = await fetchExamScores(teacherId, ex.group_id, ex.id);
      setScoreRows(rows);
      const drafts: Record<string, string> = {};
      for (const r of rows) drafts[r.student_id] = r.score === null ? '' : String(r.score);
      setScoreDrafts(drafts);
    } catch {
      // ignore
    }
  };

  const handleCreateExam = async (e: FormEvent) => {
    e.preventDefault();
    const gid = exGroupId || groups[0]?.id;
    if (!gid || !teacherId) return;
    try {
      await createExam(teacherId, {
        groupId: gid,
        title: exTitle.trim(),
        examType: exType,
        maxScore: Number(exMaxScore) || 20,
      });
      setExTitle('');
      onNotify('ok', 'تم إنشاء سجل الامتحان بنجاح.');
      await loadData();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إنشاء الامتحان.');
    }
  };

  const saveStudentScore = async (studentId: string) => {
    if (!selectedExam || !teacherId) return;
    const raw = scoreDrafts[studentId];
    const num = Number(raw);
    if (raw === '' || Number.isNaN(num)) return;
    try {
      await upsertExamScore(teacherId, selectedExam.id, studentId, num);
      onNotify('ok', 'تم حفظ الدرجة.');
      await loadData();
      await openExamGrading(selectedExam);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر حفظ الدرجة.');
    }
  };

  const handleCreateHw = async (e: FormEvent) => {
    e.preventDefault();
    const gid = hwGroupId || groups[0]?.id;
    if (!gid || !teacherId) return;
    try {
      await createHomework(teacherId, {groupId: gid, title: hwTitle.trim(), dueDate: hwDueDate});
      setHwTitle('');
      onNotify('ok', 'تم إضافة الواجب.');
      await loadData();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إضافة الواجب.');
    }
  };

  const openHwSubmissions = async (hw: HomeworkItem) => {
    setSelectedHw(hw);
    if (!teacherId) return;
    try {
      const rows = await fetchHomeworkSubmissions(teacherId, hw.group_id, hw.id);
      setHwRows(rows);
    } catch {
      // ignore
    }
  };

  const updateHwStatus = async (studentId: string, status: 'not_submitted' | 'submitted' | 'graded') => {
    if (!selectedHw || !teacherId) return;
    try {
      await upsertHomeworkSubmission(teacherId, selectedHw.id, studentId, status);
      await openHwSubmissions(selectedHw);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تحديث الواجب.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Exams Section (MCQ / Essay ONLY — No Question Bank) */}
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
            <GraduationCap className="h-4 w-4 text-[#0B8060]" />
            <span>سجل الامتحانات والدرجات</span>
          </h2>
          {canManageExams && (
            <form onSubmit={handleCreateExam} className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={exGroupId || groups[0]?.id || ''}
                onChange={(e) => setExGroupId(e.target.value)}
                className="min-h-[40px] rounded-xl border bg-white px-3 text-xs"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <select
                value={exType}
                onChange={(e) => setExType(e.target.value as 'mcq' | 'essay')}
                className="min-h-[40px] rounded-xl border bg-white px-3 text-xs"
              >
                <option value="mcq">اختيار من متعدد (MCQ)</option>
                <option value="essay">مقالي (Essay)</option>
              </select>
              <input
                required
                value={exTitle}
                onChange={(e) => setExTitle(e.target.value)}
                placeholder="اسم الامتحان"
                className="min-h-[40px] rounded-xl border px-3 text-xs"
              />
              <div className="flex gap-2">
                <input
                  required
                  type="number"
                  min="1"
                  dir="ltr"
                  value={exMaxScore}
                  onChange={(e) => setExMaxScore(e.target.value)}
                  placeholder="الدرجة النهائية"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-left text-xs"
                />
                <button type="submit" disabled={groups.length === 0} className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white">
                  إنشاء
                </button>
              </div>
            </form>
          )}

          <div className="mt-4 space-y-2">
            {exams.map((ex) => (
              <div key={ex.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F5F8F6] p-3 text-xs">
                <div>
                  <p className="font-bold text-[#073D32]">{ex.title}</p>
                  <p className="text-[11px] text-[#64736D]">
                    {ex.group_name} · {ex.exam_type === 'mcq' ? 'اختيار من متعدد' : 'مقالي'} · النهاية {ex.max_score}
                    {ex.avg_score !== null ? ` · المتوسط: ${Number(ex.avg_score).toFixed(1)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openExamGrading(ex)}
                  className="min-h-[34px] cursor-pointer rounded-lg bg-[#073D32] px-3 font-bold text-white"
                >
                  رصد الدرجات ({ex.graded_count})
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Homework Section */}
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
            <BookCheck className="h-4 w-4 text-[#D4A63A]" />
            <span>الواجبات المنزلية</span>
          </h2>
          {canManageHomework && (
            <form onSubmit={handleCreateHw} className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <select
                value={hwGroupId || groups[0]?.id || ''}
                onChange={(e) => setHwGroupId(e.target.value)}
                className="min-h-[40px] rounded-xl border bg-white px-3 text-xs"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <input
                required
                value={hwTitle}
                onChange={(e) => setHwTitle(e.target.value)}
                placeholder="عنوان الواجب"
                className="min-h-[40px] rounded-xl border px-3 text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="date"
                  dir="ltr"
                  value={hwDueDate}
                  onChange={(e) => setHwDueDate(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-2 text-xs"
                />
                <button type="submit" disabled={groups.length === 0} className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white">
                  إضافة
                </button>
              </div>
            </form>
          )}

          <div className="mt-4 space-y-2">
            {homework.map((hw) => (
              <div key={hw.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#F5F8F6] p-3 text-xs">
                <div>
                  <p className="font-bold text-[#073D32]">{hw.title}</p>
                  <p className="text-[11px] text-[#64736D]">
                    {hw.group_name} · التسليم: <span dir="ltr">{hw.due_date}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openHwSubmissions(hw)}
                  className="min-h-[34px] cursor-pointer rounded-lg border border-[#075B45] px-3 font-bold text-[#075B45]"
                >
                  متابعة التسليم
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Exam Grading Panel */}
      {selectedExam && (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-[#073D32]">
              رصد درجات: {selectedExam.title} (الدرجة من {selectedExam.max_score})
            </h3>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `exam-${selectedExam.title}.csv`,
                  ['الكود', 'اسم الطالب', 'الدرجة', 'الدرجة النهائية'],
                  scoreRows.map((r) => [r.numeric_code, r.name, r.score ?? '', selectedExam.max_score]),
                )
              }
              className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-bold"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تصدير الدرجات</span>
            </button>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[500px] text-right text-xs">
              <thead>
                <tr className="border-b bg-[#F5F8F6] text-[#64736D]">
                  <th className="px-3 py-2.5 font-bold">الكود</th>
                  <th className="px-3 py-2.5 font-bold">الطالب</th>
                  <th className="px-3 py-2.5 font-bold">الدرجة</th>
                  <th className="px-3 py-2.5 font-bold">حفظ</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {scoreRows.map((r) => (
                  <tr key={r.student_id}>
                    <td dir="ltr" className="px-3 py-2 text-right font-bold tabular-nums">{r.numeric_code}</td>
                    <td className="px-3 py-2 font-bold">{r.name}</td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min="0"
                        max={selectedExam.max_score}
                        step="0.5"
                        dir="ltr"
                        value={scoreDrafts[r.student_id] ?? ''}
                        onChange={(e) => setScoreDrafts({...scoreDrafts, [r.student_id]: e.target.value})}
                        disabled={!canManageExams}
                        className="min-h-[36px] w-24 rounded-lg border px-2 text-left text-xs font-bold"
                      />
                    </td>
                    <td className="px-3 py-2">
                      {canManageExams && (
                        <button
                          type="button"
                          onClick={() => saveStudentScore(r.student_id)}
                          className="min-h-[34px] cursor-pointer rounded-lg bg-[#075B45] px-3 font-bold text-white"
                        >
                          حفظ
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Homework Submissions Panel */}
      {selectedHw && (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <h3 className="text-base font-extrabold text-[#073D32]">تسليمات الواجب: {selectedHw.title}</h3>
          <div className="mt-3 space-y-2">
            {hwRows.map((r) => (
              <div key={r.student_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F5F8F6] px-3 py-2 text-xs">
                <span className="font-bold">
                  {r.name} <span dir="ltr" className="text-[#64736D]">#{r.numeric_code}</span>
                </span>
                <div className="flex gap-1.5">
                  {[
                    {id: 'not_submitted', label: 'لم يسلم'},
                    {id: 'submitted', label: 'تم التسليم'},
                    {id: 'graded', label: 'تم التصحيح'},
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      disabled={!canManageHomework}
                      onClick={() => updateHwStatus(r.student_id, st.id as typeof r.status)}
                      className={`min-h-[32px] cursor-pointer rounded-lg px-2.5 font-bold ${
                        r.status === st.id ? 'bg-[#075B45] text-white' : 'border bg-white text-[#64736D]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
