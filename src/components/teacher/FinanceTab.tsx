import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Wallet, RotateCcw, Receipt, Calculator, TrendingUp, Download} from 'lucide-react';
import {ApiError, downloadCsv} from '../../lib/api';
import {
  createDailyClosure,
  createExpense,
  createStudentCharge,
  fetchDailyClosures,
  fetchExpenses,
  fetchFinanceSummary,
  fetchStudentCharges,
  fetchTeacherPayments,
  recordStudentPayment,
  reverseStudentPayment,
} from '../../lib/supabaseApi';
import type {StudentItem} from './types';

interface ChargeRow {
  id: string;
  student_id: string;
  student_name: string;
  numeric_code: string;
  charge_type: string;
  title: string;
  amount_egp: number;
  discount_egp: number;
  due_date: string;
  status: string;
}

interface PaymentRow {
  id: string;
  student_name: string;
  numeric_code: string;
  amount_egp: number;
  payment_method: string;
  paid_at: string;
  is_reversal: boolean;
  has_been_reversed: boolean;
  reversal_reason: string | null;
  recorded_by_name: string;
}

interface ExpenseRow {
  id: string;
  category: string;
  title: string;
  amount_egp: number;
  expense_date: string;
  created_by_name: string;
}

interface ClosureRow {
  id: string;
  closure_date: string;
  expected_egp: number;
  counted_egp: number;
  difference_egp: number;
  closed_by_name: string;
  notes: string | null;
}

interface FinanceTabProps {
  teacherId: string;
  students: StudentItem[];
  canCollect: boolean;
  canExpenses: boolean;
  canDailyClose: boolean;
  canProfitReports: boolean;
  onRefreshDashboard: () => Promise<void>;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function FinanceTab({
  teacherId,
  students,
  canCollect,
  canExpenses,
  canDailyClose,
  canProfitReports,
  onRefreshDashboard,
  onNotify,
}: FinanceTabProps) {
  const [charges, setCharges] = useState<ChargeRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [closures, setClosures] = useState<ClosureRow[]>([]);
  const [todayExpectedCash, setTodayExpectedCash] = useState<number>(0);
  const [profitSummary, setProfitSummary] = useState<{
    monthPrefix: string;
    monthIncomeEgp: number;
    monthExpensesEgp: number;
    netProfitEgp: number;
  } | null>(null);

  // Forms
  const [chargeStudentId, setChargeStudentId] = useState('');
  const [chargeType, setChargeType] = useState('monthly');
  const [chargeTitle, setChargeTitle] = useState('');
  const [chargeAmount, setChargeAmount] = useState('');
  const [chargeDiscount, setChargeDiscount] = useState('0');

  const [payStudentId, setPayStudentId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [payChargeId, setPayChargeId] = useState('');

  const [expCategory, setExpCategory] = useState('إيجار السنتر');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');

  const [countedCash, setCountedCash] = useState('');
  const [closureNotes, setClosureNotes] = useState('');
  const [reverseTarget, setReverseTarget] = useState<PaymentRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const loadFinance = useCallback(async () => {
    if (!teacherId) return;
    try {
      if (canCollect) {
        const [cRes, pRes] = await Promise.all([
          fetchStudentCharges(teacherId),
          fetchTeacherPayments(teacherId),
        ]);
        setCharges(cRes);
        setPayments(pRes);
      }
      if (canExpenses) {
        const eRes = await fetchExpenses(teacherId);
        setExpenses(eRes);
      }
      if (canDailyClose) {
        const dcRes = await fetchDailyClosures(teacherId);
        setTodayExpectedCash(dcRes.todayExpectedCashEgp);
        setClosures(dcRes.closures);
      }
      if (canProfitReports) {
        const prRes = await fetchFinanceSummary(teacherId);
        setProfitSummary(prRes);
      }
    } catch {
      // handled per route
    }
  }, [teacherId, canCollect, canExpenses, canDailyClose, canProfitReports]);

  useEffect(() => {
    loadFinance();
  }, [loadFinance]);

  const handleCreateCharge = async (e: FormEvent) => {
    e.preventDefault();
    const sid = chargeStudentId || students[0]?.id;
    if (!sid || !teacherId) return;
    try {
      await createStudentCharge(teacherId, {
        studentId: sid,
        chargeType,
        title: chargeTitle.trim(),
        amountEgp: Number(chargeAmount),
        discountEgp: Number(chargeDiscount) || 0,
      });
      setChargeTitle('');
      setChargeAmount('');
      setChargeDiscount('0');
      onNotify('ok', 'تم تسجيل المطالبة المالية للطالب.');
      await Promise.all([loadFinance(), onRefreshDashboard()]);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تسجيل المطالبة.');
    }
  };

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault();
    const sid = payStudentId || students[0]?.id;
    if (!sid || !teacherId) return;
    try {
      await recordStudentPayment(teacherId, {
        studentId: sid,
        amountEgp: Number(payAmount),
        paymentMethod: payMethod,
        chargeId: payChargeId || undefined,
      });
      setPayAmount('');
      setPayChargeId('');
      onNotify('ok', 'تم تسجيل الدفعة وتحديث رصيد الطالب.');
      await Promise.all([loadFinance(), onRefreshDashboard()]);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تسجيل الدفعة.');
    }
  };

  const handleReversePayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!reverseTarget || !teacherId) return;
    try {
      await reverseStudentPayment(teacherId, reverseTarget.id, reverseReason.trim());
      setReverseTarget(null);
      setReverseReason('');
      onNotify('ok', 'تم عكس الحركة المالية في الدفتر بنجاح.');
      await Promise.all([loadFinance(), onRefreshDashboard()]);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر عكس الحركة.');
    }
  };

  const handleAddExpense = async (e: FormEvent) => {
    e.preventDefault();
    if (!teacherId) return;
    try {
      await createExpense(teacherId, {
        category: expCategory,
        title: expTitle.trim(),
        amountEgp: Number(expAmount),
      });
      setExpTitle('');
      setExpAmount('');
      onNotify('ok', 'تم تسجيل المصروف.');
      await loadFinance();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تسجيل المصروف.');
    }
  };

  const handleDailyClose = async (e: FormEvent) => {
    e.preventDefault();
    if (!teacherId) return;
    try {
      await createDailyClosure(teacherId, {
        countedCashEgp: Number(countedCash),
        notes: closureNotes.trim() || undefined,
      });
      setCountedCash('');
      setClosureNotes('');
      onNotify('ok', 'تم إغلاق اليومية وتوثيق الجرد الفعلي.');
      await loadFinance();
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر إغلاق اليومية.');
    }
  };

  const selectedPayStudent = payStudentId || students[0]?.id || '';
  const openStudentCharges = charges.filter(
    (c) => c.student_id === selectedPayStudent && c.status !== 'paid' && c.status !== 'void',
  );

  return (
    <div className="space-y-6">
      {/* Profit Summary — ONLY shown if Teacher Admin or explicitly granted finance_profit_reports */}
      {canProfitReports && profitSummary && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <span className="text-xs font-bold text-[#64736D]">متحصلات الشهر ({profitSummary.monthPrefix})</span>
            <p className="mt-2 text-2xl font-extrabold text-[#1D8A5A] tabular-nums">
              {profitSummary.monthIncomeEgp.toLocaleString('ar-EG')} ج.م
            </p>
          </div>
          <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <span className="text-xs font-bold text-[#64736D]">مصروفات السنتر</span>
            <p className="mt-2 text-2xl font-extrabold text-[#B94B4B] tabular-nums">
              {profitSummary.monthExpensesEgp.toLocaleString('ar-EG')} ج.م
            </p>
          </div>
          <div className="rounded-2xl border-2 border-[#D4A63A] bg-gradient-to-l from-[#073D32] to-[#075B45] p-5 text-white shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#EAF4EF]">صافي الربح الفعلي</span>
              <TrendingUp className="h-4 w-4 text-[#D4A63A]" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-[#D4A63A] tabular-nums">
              {profitSummary.netProfitEgp.toLocaleString('ar-EG')} ج.م
            </p>
          </div>
        </section>
      )}

      {/* Charges & Payments Forms */}
      {canCollect && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <form onSubmit={handleCreateCharge} className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
              <Receipt className="h-4 w-4 text-[#0B8060]" />
              <span>إنشاء مطالبة مالية لطالب</span>
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">الطالب</label>
                <select
                  value={chargeStudentId || students[0]?.id || ''}
                  onChange={(e) => setChargeStudentId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-xs font-bold"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (#{s.numeric_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">النوع</label>
                <select
                  value={chargeType}
                  onChange={(e) => setChargeType(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-xs"
                >
                  <option value="monthly">اشتراك شهري</option>
                  <option value="session">حصة</option>
                  <option value="booklet">مذكرة / كتاب</option>
                  <option value="exam_fee">رسوم امتحان</option>
                  <option value="other">أخرى</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">البيان</label>
                <input
                  required
                  value={chargeTitle}
                  onChange={(e) => setChargeTitle(e.target.value)}
                  placeholder="اشتراك شهر نوفمبر"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">المبلغ (ج.م)</label>
                <input
                  required
                  type="number"
                  min="1"
                  dir="ltr"
                  value={chargeAmount}
                  onChange={(e) => setChargeAmount(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الخصم (ج.م)</label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={chargeDiscount}
                  onChange={(e) => setChargeDiscount(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-xs"
                />
              </div>
            </div>
            <button type="submit" disabled={students.length === 0} className="mt-4 min-h-[42px] w-full cursor-pointer rounded-xl bg-[#075B45] text-xs font-bold text-white">
              إضافة المطالبة للدفتر
            </button>
          </form>

          <form onSubmit={handleRecordPayment} className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
              <Wallet className="h-4 w-4 text-[#D4A63A]" />
              <span>تحصيل دفعة مالية من طالب</span>
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">الطالب</label>
                <select
                  value={selectedPayStudent}
                  onChange={(e) => setPayStudentId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-xs font-bold"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (#{s.numeric_code}) — رصيد: {(s.balance_egp ?? 0).toLocaleString('ar-EG')} ج.م
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">المبلغ المحصل (ج.م)</label>
                <input
                  required
                  type="number"
                  min="1"
                  dir="ltr"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-left text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">الوسيلة</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-xs"
                >
                  <option value="cash">كاش</option>
                  <option value="vodafone_cash">فودافون كاش</option>
                  <option value="instapay">إنستاباي</option>
                  <option value="bank_transfer">تحويل بنكي</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold">توجيه الدفعة لمطالبة مفتوحة (اختياري)</label>
                <select
                  value={payChargeId}
                  onChange={(e) => setPayChargeId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-xs"
                >
                  <option value="">رصيد عام للطالب</option>
                  {openStudentCharges.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.amount_egp - c.discount_egp} ج.م)
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button type="submit" disabled={students.length === 0} className="mt-4 min-h-[42px] w-full cursor-pointer rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] text-xs font-bold text-white">
              تسجيل التحصيل
            </button>
          </form>
        </div>
      )}

      {/* Payments Ledger with Reversal */}
      {canCollect && (
        <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-[#073D32]">سجل المدفوعات وعكس الحركات</h2>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'faslawy-payments.csv',
                  ['التاريخ', 'الكود', 'الطالب', 'المبلغ (ج.م)', 'الوسيلة', 'المسجل'],
                  payments.map((p) => [
                    p.paid_at.slice(0, 10),
                    p.numeric_code,
                    p.student_name,
                    p.amount_egp,
                    p.payment_method,
                    p.recorded_by_name,
                  ]),
                )
              }
              className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-bold text-[#073D32]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تصدير Excel</span>
            </button>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[660px] text-right text-xs">
              <thead>
                <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                  <th className="px-3 py-3 font-bold">التاريخ</th>
                  <th className="px-3 py-3 font-bold">الطالب</th>
                  <th className="px-3 py-3 font-bold">المبلغ</th>
                  <th className="px-3 py-3 font-bold">الوسيلة</th>
                  <th className="px-3 py-3 font-bold">بواسطة</th>
                  <th className="px-3 py-3 font-bold">عكس الحركة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#073D32]/8">
                {payments.map((p) => (
                  <tr key={p.id} className={p.is_reversal ? 'bg-[#B94B4B]/5' : ''}>
                    <td dir="ltr" className="px-3 py-2.5 text-right tabular-nums">
                      {p.paid_at.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-[#073D32]">
                      {p.student_name} (#{p.numeric_code})
                    </td>
                    <td
                      className={`px-3 py-2.5 font-extrabold tabular-nums ${
                        p.amount_egp < 0 ? 'text-[#B94B4B]' : 'text-[#1D8A5A]'
                      }`}
                    >
                      {p.amount_egp.toLocaleString('ar-EG')} ج.م
                    </td>
                    <td className="px-3 py-2.5">{p.payment_method}</td>
                    <td className="px-3 py-2.5 text-[#64736D]">{p.recorded_by_name}</td>
                    <td className="px-3 py-2.5">
                      {p.is_reversal ? (
                        <span className="text-[11px] font-bold text-[#B94B4B]">حركة عكس ({p.reversal_reason})</span>
                      ) : p.has_been_reversed ? (
                        <span className="text-[11px] text-[#64736D]">تم عكسها</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReverseTarget(p)}
                          className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#B94B4B]/30 px-2.5 text-[11px] font-bold text-[#B94B4B]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>عكس</span>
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

      {/* Expenses & Daily Cash Closure */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {canExpenses && (
          <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <h2 className="text-base font-extrabold text-[#073D32]">مصروفات السنتر والتشغيل</h2>
            <form onSubmit={handleAddExpense} className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                required
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                placeholder="البند"
                className="min-h-[40px] rounded-xl border px-3 text-xs"
              />
              <input
                required
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="التفاصيل"
                className="min-h-[40px] rounded-xl border px-3 text-xs"
              />
              <div className="flex gap-2">
                <input
                  required
                  type="number"
                  min="1"
                  dir="ltr"
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="ج.م"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-left text-xs"
                />
                <button type="submit" className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white">
                  إضافة
                </button>
              </div>
            </form>
            <div className="mt-4 max-h-56 space-y-2 overflow-y-auto text-xs">
              {expenses.map((ex) => (
                <div key={ex.id} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                  <div>
                    <span className="font-bold text-[#073D32]">{ex.title}</span>{' '}
                    <span className="text-[#64736D]">({ex.category})</span>
                  </div>
                  <span className="font-extrabold text-[#B94B4B] tabular-nums">
                    {ex.amount_egp.toLocaleString('ar-EG')} ج.م
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {canDailyClose && (
          <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[#073D32]">
              <Calculator className="h-4 w-4 text-[#0B8060]" />
              <span>إغلاق اليومية وجرد الخزينة</span>
            </h2>
            <p className="mt-1 text-xs text-[#64736D]">
              الكاش المتوقع المسجل اليوم: <strong className="text-[#073D32]">{todayExpectedCash} ج.م</strong>
            </p>
            <form onSubmit={handleDailyClose} className="mt-3 flex flex-wrap gap-2">
              <input
                required
                type="number"
                min="0"
                dir="ltr"
                value={countedCash}
                onChange={(e) => setCountedCash(e.target.value)}
                placeholder="النقدية الفعلية بالدرج"
                className="min-h-[40px] flex-1 rounded-xl border px-3 text-left text-xs"
              />
              <input
                value={closureNotes}
                onChange={(e) => setClosureNotes(e.target.value)}
                placeholder="ملاحظات الجرد"
                className="min-h-[40px] flex-1 rounded-xl border px-3 text-xs"
              />
              <button type="submit" className="min-h-[40px] cursor-pointer rounded-xl bg-[#073D32] px-4 text-xs font-bold text-white">
                إغلاق اليومية
              </button>
            </form>
            <div className="mt-4 max-h-48 space-y-2 overflow-y-auto text-xs">
              {closures.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2">
                  <div>
                    <span dir="ltr" className="font-bold">{c.closure_date}</span> · بواسطة {c.closed_by_name}
                  </div>
                  <span
                    className={`font-extrabold tabular-nums ${
                      c.difference_egp === 0 ? 'text-[#1D8A5A]' : 'text-[#B77A19]'
                    }`}
                  >
                    الفعلي: {c.counted_egp} ج.م (فرق: {c.difference_egp})
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Modal: Reverse Payment */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleReversePayment} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#B94B4B]">
              تأكيد عكس دفعة بقيمة {reverseTarget.amount_egp} ج.م
            </h3>
            <p className="mt-1 text-xs text-[#64736D]">
              سيتم إنشاء قيد عكسي سالب في الدفتر وإعادة فتح أي مطالبة مرتبطة دون حذف السجل الأصلي.
            </p>
            <input
              required
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="سبب العكس (إلزامي)"
              className="mt-4 min-h-[42px] w-full rounded-xl border px-3 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setReverseTarget(null)} className="min-h-[40px] cursor-pointer rounded-xl border px-4 text-xs font-bold">
                إلغاء
              </button>
              <button type="submit" className="min-h-[40px] cursor-pointer rounded-xl bg-[#B94B4B] px-5 text-xs font-bold text-white">
                تنفيذ العكس
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
