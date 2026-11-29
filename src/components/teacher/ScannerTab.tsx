import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {Html5Qrcode} from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  RefreshCw,
  DownloadCloud,
  Search,
  Flashlight,
  Edit3,
  Clock,
} from 'lucide-react';
import {ApiError} from '../../lib/api';
import {
  editAttendanceRecord,
  fetchAttendanceRecords,
  scanAttendance,
  syncAttendanceBatch,
  upsertGroupSession,
} from '../../lib/supabaseApi';
import {
  enqueueAttendanceAction,
  listQueueItems,
  loadSessionSnapshot,
  removeQueueItem,
  saveSessionSnapshot,
  updateQueueItem,
  type OfflineQueueItem,
} from '../../lib/offlineQueue';
import {useOnlineStatus} from '../../lib/pwa';
import type {GroupItem, SessionItem, StudentItem} from './types';

interface ScanOutcome {
  outcome:
    | 'recorded'
    | 'recorded_late'
    | 'already_present'
    | 'different_group'
    | 'inactive_student'
    | 'not_found'
    | 'conflict'
    | 'queued_offline';
  message: string;
  student?: {id: string; name: string; numeric_code: string; status?: string};
  studentGroups?: Array<{id: string; name: string}>;
  sessionGroupName?: string;
  financialAlert?: {hasArrears: boolean; balanceEgp: number | null};
  pendingOverride?: {qrToken?: string; numericCode?: string; studentId?: string; method: 'qr' | 'manual'};
}

interface AttendanceRecordRow {
  id: string;
  student_id: string;
  student_name: string;
  numeric_code: string;
  group_name: string;
  status: 'present' | 'late' | 'absent' | 'excused';
  method: string;
  server_recorded_at: string;
  note: string | null;
}

interface ScannerTabProps {
  teacherId: string;
  groups: GroupItem[];
  sessions: SessionItem[];
  students: StudentItem[];
  selectedSessionId: string;
  onSelectSessionId: (id: string) => void;
  canScan: boolean;
  canEditAttendance: boolean;
  canManageStudents: boolean;
  onRefreshDashboard: () => Promise<void>;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function ScannerTab({
  teacherId,
  groups,
  sessions,
  students,
  selectedSessionId,
  onSelectSessionId,
  canScan,
  canEditAttendance,
  canManageStudents,
  onRefreshDashboard,
  onNotify,
}: ScannerTabProps) {
  const isOnline = useOnlineStatus();
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [manualCode, setManualCode] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [lastResult, setLastResult] = useState<ScanOutcome | null>(null);
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [attendanceRows, setAttendanceRows] = useState<AttendanceRecordRow[]>([]);
  const [editingRow, setEditingRow] = useState<AttendanceRecordRow | null>(null);
  const [editStatus, setEditStatus] = useState<'present' | 'late' | 'absent' | 'excused'>('present');
  const [editReason, setEditReason] = useState('');

  // Quick session creator right inside Scanner if none selected
  const [quickGroupId, setQuickGroupId] = useState('');

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastDecodedRef = useRef<{val: string; ts: number}>({val: '', ts: 0});
  const syncInFlightRef = useRef(false);
  const lastAutoSyncSigRef = useRef('');

  const refreshQueue = useCallback(async () => {
    const items = await listQueueItems(teacherId);
    setQueueItems(items);
  }, [teacherId]);

  const loadAttendanceRows = useCallback(async () => {
    if (!isOnline || !teacherId) return;
    try {
      const records = await fetchAttendanceRecords(teacherId, selectedSessionId || undefined);
      setAttendanceRows(records);
    } catch {
      // ignore offline
    }
  }, [isOnline, teacherId, selectedSessionId]);

  useEffect(() => {
    refreshQueue();
    loadAttendanceRows();
  }, [refreshQueue, loadAttendanceRows]);

  const stopCamera = useCallback(async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    setCameraActive(false);
    setTorchSupported(false);
    setTorchOn(false);
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
        await inst.clear();
      } catch {
        // ignore cleanup error
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const submitScan = useCallback(
    async (payload: {
      qrToken?: string;
      numericCode?: string;
      studentId?: string;
      method: 'qr' | 'manual';
      allowCrossGroupOverride?: boolean;
      allowInactiveOverride?: boolean;
    }) => {
      if (!selectedSessionId) {
        onNotify('err', 'يرجى اختيار جلسة الحصة أولًا قبل مسح الكارت.');
        return;
      }

      const clientActionId = crypto.randomUUID();
      const clientScannedAt = new Date().toISOString();

      // Offline queuing path when browser is offline
      if (!navigator.onLine) {
        const snapshot = await loadSessionSnapshot(teacherId, selectedSessionId);
        const matched = snapshot?.students.find(
          (st) =>
            (payload.qrToken && st.qr_token === payload.qrToken) ||
            (payload.numericCode && st.numeric_code === payload.numericCode) ||
            (payload.studentId && st.id === payload.studentId),
        );

        await enqueueAttendanceAction({
          clientActionId,
          teacherId,
          sessionId: selectedSessionId,
          studentId: matched?.id ?? payload.studentId,
          numericCode: matched?.numeric_code ?? payload.numericCode,
          qrToken: payload.qrToken,
          studentName: matched?.name,
          method: payload.method,
          actionType: 'attendance',
          clientScannedAt,
          localStatus: 'pending',
        });
        await refreshQueue();
        setLastResult({
          outcome: 'queued_offline',
          message: matched
            ? `تم حفظ حضور ${matched.name} محليًا وسيتم مزامنته تلقائيًا عند عودة الإنترنت.`
            : 'تم حفظ المسح في قائمة الانتظار دون إنترنت وسيُتحقق منه عند المزامنة.',
          student: matched
            ? {id: matched.id, name: matched.name, numeric_code: matched.numeric_code}
            : undefined,
        });
        return;
      }

      if (!teacherId) return;
      try {
        const res = (await scanAttendance(teacherId, {
          sessionId: selectedSessionId,
          ...payload,
          clientActionId,
          clientScannedAt,
        })) as ScanOutcome;

        setLastResult({
          ...res,
          pendingOverride:
            res.outcome === 'different_group' || res.outcome === 'inactive_student'
              ? {
                  qrToken: payload.qrToken,
                  numericCode: payload.numericCode,
                  studentId: payload.studentId,
                  method: payload.method,
                }
              : undefined,
        });

        if (res.outcome === 'recorded' || res.outcome === 'recorded_late') {
          await Promise.all([loadAttendanceRows(), onRefreshDashboard()]);
        }
      } catch (err) {
        onNotify('err', err instanceof ApiError ? err.message : 'تعذر تسجيل الحضور.');
      }
    },
    [selectedSessionId, teacherId, refreshQueue, loadAttendanceRows, onRefreshDashboard, onNotify],
  );

  const startCamera = async () => {
    if (!selectedSessionId) {
      setCameraError('يرجى اختيار جلسة الحصة أولًا قبل فتح الكاميرا.');
      return;
    }
    setCameraError(null);
    await stopCamera();

    try {
      const html5Qr = new Html5Qrcode('faslawy-qr-reader');
      scannerRef.current = html5Qr;
      await html5Qr.start(
        {facingMode: 'environment'},
        {fps: 10, qrbox: {width: 230, height: 230}},
        (decodedText) => {
          const now = Date.now();
          if (
            lastDecodedRef.current.val === decodedText &&
            now - lastDecodedRef.current.ts < 2500
          ) {
            return;
          }
          lastDecodedRef.current = {val: decodedText, ts: now};
          submitScan({qrToken: decodedText.trim(), method: 'qr'});
        },
        () => {
          // Ignore per-frame decode misses
        },
      );
      setCameraActive(true);
      try {
        const caps = html5Qr.getRunningTrackCapabilities() as {torch?: boolean};
        setTorchSupported(Boolean(caps?.torch));
      } catch {
        setTorchSupported(false);
      }
    } catch {
      setCameraActive(false);
      setCameraError(
        'تعذر فتح الكاميرا (تأكد من منح إذن الكاميرا للمتصفح أو استخدم إدخال الكود اليدوي بالأسفل).',
      );
    }
  };

  const toggleTorch = async () => {
    const inst = scannerRef.current;
    if (!inst) return;
    try {
      const next = !torchOn;
      await inst.applyVideoConstraints({
        advanced: [{torch: next} as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleManualSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    await submitScan({numericCode: manualCode.trim(), method: 'manual'});
    setManualCode('');
  };

  const handleDownloadSnapshot = async () => {
    if (!selectedSessionId) {
      onNotify('err', 'اختر الجلسة أولًا لتحميل قائمة طلابها.');
      return;
    }
    const sess = sessions.find((s) => s.id === selectedSessionId);
    const groupStudents = students
      .filter((s) => !sess || s.groups.some((g) => g.group_id === sess.group_id))
      .map((s) => ({
        id: s.id,
        numeric_code: s.numeric_code,
        name: s.name,
        qr_token: s.qr_token,
        status: s.status,
      }));
    await saveSessionSnapshot({
      key: `${teacherId}:${selectedSessionId}`,
      teacherId,
      sessionId: selectedSessionId,
      groupName: sess?.group_name || 'الجلسة',
      sessionDate: sess?.session_date || '',
      savedAt: new Date().toISOString(),
      students: groupStudents,
    });
    onNotify('ok', `تم تنزيل ${groupStudents.length} طالب للعمل بدون إنترنت على هذا الجهاز.`);
  };

  const handleSyncQueue = useCallback(async () => {
    const pending = queueItems.filter((q) => q.localStatus === 'pending' || q.localStatus === 'failed');
    if (pending.length === 0 || !navigator.onLine || syncInFlightRef.current || !teacherId) return;
    syncInFlightRef.current = true;
    setSyncing(true);
    try {
      const results = await syncAttendanceBatch(teacherId, pending);
      for (const r of results) {
        const orig = pending.find((p) => p.clientActionId === r.clientActionId);
        if (!orig) continue;
        if (r.outcome === 'recorded' || r.outcome === 'recorded_late' || r.outcome === 'already_present' || r.outcome === 'already_synced') {
          await removeQueueItem(orig.clientActionId);
        } else {
          await updateQueueItem({
            ...orig,
            localStatus: 'conflict',
            serverResult: r.message || r.outcome,
          });
        }
      }
      lastAutoSyncSigRef.current = '';
      await refreshQueue();
      await Promise.all([loadAttendanceRows(), onRefreshDashboard()]);
      onNotify('ok', 'تمت مزامنة سجلات الحضور المعلقة.');
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر مزامنة السجلات.');
    } finally {
      syncInFlightRef.current = false;
      setSyncing(false);
    }
  }, [queueItems, teacherId, refreshQueue, loadAttendanceRows, onRefreshDashboard, onNotify]);

  useEffect(() => {
    if (!isOnline) {
      lastAutoSyncSigRef.current = '';
      return;
    }
    const pendingIds = queueItems
      .filter((q) => q.localStatus === 'pending')
      .map((q) => q.clientActionId)
      .sort()
      .join(',');
    if (pendingIds && lastAutoSyncSigRef.current !== pendingIds && !syncInFlightRef.current) {
      lastAutoSyncSigRef.current = pendingIds;
      void handleSyncQueue();
    }
  }, [isOnline, queueItems, handleSyncQueue]);

  const handleQuickCreateSession = async () => {
    const gid = quickGroupId || groups[0]?.id;
    if (!gid) {
      onNotify('err', 'أنشئ مجموعة أولًا من تبويب المجموعات.');
      return;
    }
    if (!teacherId) return;
    try {
      const res = await upsertGroupSession(teacherId, {groupId: gid});
      onSelectSessionId(res.session.id);
      await onRefreshDashboard();
      onNotify('ok', 'تم فتح جلسة حضور جديدة الآن.');
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر فتح الجلسة.');
    }
  };

  const handleManualEditSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRow || !teacherId) return;
    try {
      await editAttendanceRecord(teacherId, editingRow.id, editStatus, editReason.trim());
      setEditingRow(null);
      setEditReason('');
      onNotify('ok', 'تم تحديث حالة الحضور وتوثيق السبب.');
      await Promise.all([loadAttendanceRows(), onRefreshDashboard()]);
    } catch (err) {
      onNotify('err', err instanceof ApiError ? err.message : 'تعذر تعديل السجل.');
    }
  };

  const activeSessions = sessions.filter((s) => s.status !== 'cancelled');
  const matchingStudents = nameFilter.trim()
    ? students
        .filter(
          (s) =>
            s.name.toLowerCase().includes(nameFilter.trim().toLowerCase()) ||
            s.numeric_code.includes(nameFilter.trim()),
        )
        .slice(0, 6)
    : [];

  return (
    <div className="space-y-6">
      {/* Session Selector & Offline Controls */}
      <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[240px] flex-1">
            <label className="mb-1.5 block text-xs font-extrabold text-[#073D32]">
              جلسة الحصة الحالية (إلزامية قبل المسح)
            </label>
            <select
              value={selectedSessionId}
              onChange={(e) => onSelectSessionId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#073D32]/20 bg-[#F5F8F6] px-3 text-sm font-bold text-[#073D32]"
            >
              <option value="">-- اختر الجلسة النشطة --</option>
              {activeSessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.group_name} ({s.session_date} · {s.start_time}) — حاضرون: {s.present_count}
                </option>
              ))}
            </select>
          </div>

          {activeSessions.length === 0 && groups.length > 0 && canScan && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={quickGroupId || groups[0]?.id || ''}
                onChange={(e) => setQuickGroupId(e.target.value)}
                className="min-h-[44px] rounded-xl border border-[#073D32]/20 bg-white px-3 text-xs font-bold"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleQuickCreateSession}
                className="min-h-[44px] cursor-pointer rounded-xl bg-[#075B45] px-4 text-xs font-bold text-white"
              >
                فتح جلسة اليوم الآن
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadSnapshot}
              disabled={!selectedSessionId}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#075B45]/25 bg-[#EAF4EF] px-4 text-xs font-bold text-[#073D32] disabled:opacity-50"
            >
              <DownloadCloud className="h-4 w-4" />
              <span>تنزيل الجلسة للعمل بدون إنترنت</span>
            </button>

            {queueItems.length > 0 && (
              <button
                type="button"
                onClick={handleSyncQueue}
                disabled={syncing || !isOnline}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-[#D4A63A] px-4 text-xs font-extrabold text-[#073D32] disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>مزامنة ({queueItems.length})</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {canScan && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Camera QR Scanner Card */}
          <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs lg:col-span-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-[#073D32]">ماسح الكاميرا (QR)</h2>
              <div className="flex items-center gap-2">
                {torchSupported && cameraActive && (
                  <button
                    type="button"
                    onClick={toggleTorch}
                    className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-bold ${
                      torchOn ? 'bg-[#D4A63A] text-[#073D32]' : 'bg-[#F5F8F6] text-[#1B2E28]'
                    }`}
                  >
                    <Flashlight className="h-4 w-4" />
                    <span>الفلاش</span>
                  </button>
                )}
                {!cameraActive ? (
                  <button
                    type="button"
                    onClick={startCamera}
                    className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] px-4 text-xs font-bold text-white"
                  >
                    <Camera className="h-4 w-4" />
                    <span>تشغيل الكاميرا</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl bg-[#B94B4B] px-4 text-xs font-bold text-white"
                  >
                    <CameraOff className="h-4 w-4" />
                    <span>إيقاف الكاميرا</span>
                  </button>
                )}
              </div>
            </div>

            <div
              id="faslawy-qr-reader"
              className="mt-4 min-h-[240px] overflow-hidden rounded-2xl border-2 border-dashed border-[#075B45]/25 bg-[#F5F8F6]"
            />

            {cameraError && (
              <div className="mt-3 rounded-xl border border-[#B77A19]/30 bg-[#B77A19]/10 p-3 text-xs font-bold text-[#8A5A10]">
                {cameraError}
              </div>
            )}
          </section>

          {/* Manual Fallback + Live Scan Feedback */}
          <section className="space-y-5 lg:col-span-6">
            <div className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
              <h2 className="text-base font-extrabold text-[#073D32]">إدخال الكود يدويًا أو البحث بالاسم</h2>
              <form onSubmit={handleManualSubmit} className="mt-3 flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="أدخل كود الطالب (مثال: 01042)"
                  className="min-h-[46px] flex-1 rounded-xl border border-[#073D32]/15 bg-[#F5F8F6] px-4 text-left text-base font-bold focus:border-[#075B45] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[46px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-sm font-bold text-white"
                >
                  تسجيل
                </button>
              </form>

              <div className="mt-4">
                <div className="relative">
                  <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                  <input
                    type="search"
                    value={nameFilter}
                    onChange={(e) => setNameFilter(e.target.value)}
                    placeholder="أو ابحث باسم الطالب لتسجيله بضغطة واحدة..."
                    className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-9 pl-3 text-xs"
                  />
                </div>
                {matchingStudents.length > 0 && (
                  <div className="mt-2 divide-y divide-[#073D32]/8 rounded-xl border border-[#073D32]/10 bg-[#F5F8F6]">
                    {matchingStudents.map((st) => (
                      <div key={st.id} className="flex items-center justify-between px-3 py-2 text-xs">
                        <div>
                          <span className="font-bold text-[#073D32]">{st.name}</span>{' '}
                          <span dir="ltr" className="text-[#64736D]">
                            #{st.numeric_code}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            submitScan({studentId: st.id, method: 'manual'});
                            setNameFilter('');
                          }}
                          className="min-h-[32px] cursor-pointer rounded-lg bg-[#075B45] px-3 font-bold text-white"
                        >
                          تحضير
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Scan Result Banner */}
            {lastResult && (
              <div
                role="status"
                className={`rounded-2xl border p-5 shadow-xs ${
                  lastResult.outcome === 'recorded' || lastResult.outcome === 'queued_offline'
                    ? 'border-[#1D8A5A]/30 bg-[#1D8A5A]/10'
                    : lastResult.outcome === 'recorded_late' || lastResult.outcome === 'already_present'
                      ? 'border-[#B77A19]/30 bg-[#B77A19]/10'
                      : 'border-[#B94B4B]/30 bg-[#B94B4B]/10'
                }`}
              >
                <div className="flex items-start gap-3">
                  {lastResult.outcome === 'recorded' ? (
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-[#1D8A5A]" />
                  ) : lastResult.outcome === 'queued_offline' ? (
                    <WifiOff className="h-6 w-6 shrink-0 text-[#075B45]" />
                  ) : lastResult.outcome === 'recorded_late' ? (
                    <Clock className="h-6 w-6 shrink-0 text-[#B77A19]" />
                  ) : (
                    <AlertTriangle className="h-6 w-6 shrink-0 text-[#B94B4B]" />
                  )}
                  <div className="flex-1">
                    <p className="text-sm font-extrabold text-[#073D32]">{lastResult.message}</p>
                    {lastResult.student && (
                      <p className="mt-1 text-xs font-bold text-[#1B2E28]">
                        {lastResult.student.name} · كود{' '}
                        <span dir="ltr">#{lastResult.student.numeric_code}</span>
                      </p>
                    )}

                    {/* Separate Financial Alert Badge — never blocks attendance */}
                    {lastResult.financialAlert?.hasArrears && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#B77A19]/40 bg-[#D4A63A]/20 px-3 py-1 text-xs font-extrabold text-[#8A5A10]">
                        <span>تنبيه مالي منفصل: متأخرات مستحقة</span>
                        {lastResult.financialAlert.balanceEgp !== null && (
                          <span className="tabular-nums">
                            ({lastResult.financialAlert.balanceEgp.toLocaleString('ar-EG')} ج.م)
                          </span>
                        )}
                      </div>
                    )}

                    {/* Cross-group or Inactive override button */}
                    {lastResult.outcome === 'different_group' && lastResult.pendingOverride && (
                      <button
                        type="button"
                        onClick={() =>
                          submitScan({
                            ...lastResult.pendingOverride!,
                            allowCrossGroupOverride: true,
                          })
                        }
                        className="mt-3 block min-h-[38px] cursor-pointer rounded-xl bg-[#073D32] px-4 text-xs font-bold text-white"
                      >
                        تأكيد تسجيل الحضور استثنائيًا من مجموعة أخرى
                      </button>
                    )}

                    {lastResult.outcome === 'inactive_student' &&
                      canManageStudents &&
                      lastResult.pendingOverride && (
                        <button
                          type="button"
                          onClick={() =>
                            submitScan({
                              ...lastResult.pendingOverride!,
                              allowInactiveOverride: true,
                            })
                          }
                          className="mt-3 block min-h-[38px] cursor-pointer rounded-xl bg-[#8A5A10] px-4 text-xs font-bold text-white"
                        >
                          تجاوز حالة الأرشفة وتسجيل الحضور
                        </button>
                      )}
                  </div>
                </div>
              </div>
            )}

            {/* Offline Queue Conflicts / Pending List */}
            {queueItems.length > 0 && (
              <div className="rounded-2xl border border-[#B77A19]/30 bg-white p-4">
                <h3 className="text-xs font-extrabold text-[#8A5A10]">
                  قائمة انتظار عدم الاتصال ({queueItems.length})
                </h3>
                <div className="mt-2 space-y-2">
                  {queueItems.map((q) => (
                    <div
                      key={q.clientActionId}
                      className="flex items-center justify-between rounded-xl bg-[#F5F8F6] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-bold">
                          {q.studentName || q.numericCode || 'كارت QR'}
                        </span>
                        {q.serverResult && (
                          <p className="text-[11px] text-[#B94B4B]">تعارض: {q.serverResult}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await removeQueueItem(q.clientActionId);
                          await refreshQueue();
                        }}
                        className="cursor-pointer text-[11px] font-bold text-[#B94B4B]"
                      >
                        إزالة
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Attendance Log Table */}
      <section className="rounded-2xl border border-[#073D32]/12 bg-white p-5 shadow-xs">
        <h2 className="text-base font-extrabold text-[#073D32]">سجل الحضور المسجل</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-right text-xs">
            <thead>
              <tr className="border-b border-[#073D32]/10 bg-[#F5F8F6] text-[#64736D]">
                <th className="px-3 py-3 font-bold">الكود</th>
                <th className="px-3 py-3 font-bold">الطالب</th>
                <th className="px-3 py-3 font-bold">المجموعة</th>
                <th className="px-3 py-3 font-bold">الحالة</th>
                <th className="px-3 py-3 font-bold">الطريقة</th>
                <th className="px-3 py-3 font-bold">ملاحظات</th>
                {canEditAttendance && <th className="px-3 py-3 font-bold">تعديل</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#073D32]/8">
              {attendanceRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[#64736D]">
                    لا توجد حركات حضور مسجلة للجلسة المختارة.
                  </td>
                </tr>
              ) : (
                attendanceRows.map((row) => (
                  <tr key={row.id}>
                    <td dir="ltr" className="px-3 py-2.5 text-right font-bold tabular-nums">
                      {row.numeric_code}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-[#073D32]">{row.student_name}</td>
                    <td className="px-3 py-2.5">{row.group_name}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          row.status === 'present'
                            ? 'bg-[#1D8A5A]/15 text-[#1D8A5A]'
                            : row.status === 'late'
                              ? 'bg-[#B77A19]/15 text-[#B77A19]'
                              : 'bg-[#B94B4B]/15 text-[#B94B4B]'
                        }`}
                      >
                        {row.status === 'present'
                          ? 'حاضر'
                          : row.status === 'late'
                            ? 'متأخر'
                            : row.status === 'excused'
                              ? 'بعذر'
                              : 'غائب'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">{row.method === 'qr' ? 'QR' : 'يدوي'}</td>
                    <td className="px-3 py-2.5 text-[#64736D]">{row.note || '—'}</td>
                    {canEditAttendance && (
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRow(row);
                            setEditStatus(row.status);
                            setEditReason('');
                          }}
                          className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#073D32]/15 px-2.5 text-[11px] font-bold text-[#073D32]"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>تعديل</span>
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

      {/* Modal: Manual Attendance Edit with mandatory audit reason */}
      {editingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleManualEditSave} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#073D32]">
              تعديل حضور: {editingRow.student_name}
            </h3>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold">الحالة الجديدة</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as AttendanceRecordRow['status'])}
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3 text-sm"
                >
                  <option value="present">حاضر</option>
                  <option value="late">متأخر</option>
                  <option value="excused">غائب بعذر</option>
                  <option value="absent">غائب</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold">سبب التعديل (إلزامي)</label>
                <input
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="مثال: تصحيح خطأ مسح"
                  className="min-h-[42px] w-full rounded-xl border border-[#073D32]/15 px-3 text-sm"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="min-h-[40px] cursor-pointer rounded-xl border border-[#073D32]/15 px-4 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="min-h-[40px] cursor-pointer rounded-xl bg-[#075B45] px-5 text-xs font-bold text-white"
              >
                حفظ التعديل
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
