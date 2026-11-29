import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Router} from 'express';
import {
  ALL_ASSISTANT_PERMISSIONS,
  assertActiveSubscriptionTx,
  authenticateRequest,
  checkRateLimit,
  hashOpaqueToken,
  hashPassword,
  isFiniteNonNegative,
  isFinitePositive,
  isValidEmail,
  requireTeacherScope,
} from '../auth.ts';
import {cairoMonthPrefix, cairoNowTime, cairoTodayDate, getDb, writeAuditLog} from '../db.ts';

export const teacherRouter = Router();

teacherRouter.use(authenticateRequest, requireTeacherScope());

const UPLOADS_ROOT = path.resolve(process.cwd(), 'data', 'uploads');
const VALID_CHARGE_TYPES = new Set(['monthly', 'session', 'booklet', 'exam_fee', 'other']);
const VALID_PAYMENT_METHODS = new Set(['cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other']);

function ensureActiveSub(db: ReturnType<typeof getDb>, teacherId: string, res: import('express').Response): boolean {
  try {
    assertActiveSubscriptionTx(db, teacherId);
    return true;
  } catch (err) {
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
    return false;
  }
}

function mapLimitOrSubError(err: unknown): {status: number; error: string; message: string} {
  const code = err instanceof Error ? err.message : 'UNKNOWN';
  switch (code) {
    case 'SUBSCRIPTION_NOT_FOUND':
      return {status: 403, error: code, message: 'لا يوجد اشتراك مفعّل لهذا الحساب.'};
    case 'ACCOUNT_SUSPENDED':
      return {status: 403, error: code, message: 'الحساب موقوف إداريًا؛ تواصل مع إدارة المنصة.'};
    case 'SUBSCRIPTION_EXPIRED':
      return {
        status: 403,
        error: code,
        message: 'انتهت مدة الباقة. يمكنك القراءة وتصدير البيانات، ويرجى التجديد لإضافة سجلات جديدة.',
      };
    case 'LIMIT_REACHED_STUDENTS':
      return {
        status: 403,
        error: code,
        message: 'تم بلوغ الحد الأقصى لعدد الطلاب في باقتك الحالية. تواصل مع المالك للترقية.',
      };
    case 'LIMIT_REACHED_GROUPS':
      return {
        status: 403,
        error: code,
        message: 'تم بلوغ الحد الأقصى لعدد المجموعات في باقتك الحالية.',
      };
    case 'LIMIT_REACHED_ASSISTANTS':
      return {
        status: 403,
        error: code,
        message: 'تم بلوغ الحد الأقصى لعدد المساعدين في باقتك الحالية.',
      };
    case 'LIMIT_REACHED_MONTHLY_EXAMS':
      return {
        status: 403,
        error: code,
        message: 'تم بلوغ الحد الشهري لعدد الامتحانات في باقتك الحالية.',
      };
    default:
      return {status: 500, error: 'SERVER_ERROR', message: 'حدث خطأ أثناء تنفيذ العملية.'};
  }
}

function getStudentBalancePiastres(db: ReturnType<typeof getDb>, teacherId: string, studentId: string): number {
  const charges = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres - discount_piastres), 0) AS total
       FROM student_charges WHERE teacher_id = ? AND student_id = ? AND status <> 'void'`,
    )
    .get(teacherId, studentId) as {total: number};
  const paid = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres), 0) AS total
       FROM payments WHERE teacher_id = ? AND student_id = ?`,
    )
    .get(teacherId, studentId) as {total: number};
  return charges.total - paid.total;
}

function addMinutesToTime(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + mins;
  const nh = Math.floor(total / 60) % 24;
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`;
}

// ============================================================================
// Dashboard & Subscription Info
// ============================================================================
teacherRouter.get('/dashboard', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const today = cairoTodayDate();
  const monthPrefix = cairoMonthPrefix();
  const groupIdFilter = typeof req.query.groupId === 'string' && req.query.groupId !== 'all'
    ? req.query.groupId
    : null;

  const teacher = db
    .prepare('SELECT id, center_name, subject, status FROM teachers WHERE id = ?')
    .get(teacherId) as Record<string, unknown>;

  const sub = db
    .prepare(
      `SELECT s.*, p.name AS plan_name
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id
       WHERE s.teacher_id = ?`,
    )
    .get(teacherId) as Record<string, unknown> | undefined;

  const activeStudentsRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM students WHERE teacher_id = ? AND status = 'active'")
    .get(teacherId) as {cnt: number};
  const activeGroupsRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM groups WHERE teacher_id = ? AND status = 'active'")
    .get(teacherId) as {cnt: number};
  const activeAssistantsRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM tenant_members WHERE teacher_id = ? AND role = 'assistant' AND status = 'active'",
    )
    .get(teacherId) as {cnt: number};
  const monthlyExamsRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM exams WHERE teacher_id = ? AND substr(created_at, 1, 7) = ?')
    .get(teacherId, monthPrefix) as {cnt: number};

  // Today's attendance stats
  const todaySessions = db
    .prepare(
      `SELECT id, group_id, start_time, end_time, status
       FROM group_sessions
       WHERE teacher_id = ? AND session_date = ? AND status <> 'cancelled'
       ${groupIdFilter ? 'AND group_id = ?' : ''}`,
    )
    .all(...(groupIdFilter ? [teacherId, today, groupIdFilter] : [teacherId, today])) as Array<{
    id: string;
    group_id: string;
  }>;

  let enrolledToday = 0;
  let presentToday = 0;
  if (todaySessions.length > 0) {
    const groupIds = [...new Set(todaySessions.map((s) => s.group_id))];
    const placeholders = groupIds.map(() => '?').join(',');
    const enrolledRow = db
      .prepare(
        `SELECT COUNT(DISTINCT student_id) AS cnt
         FROM group_students
         WHERE teacher_id = ? AND effective_to IS NULL AND group_id IN (${placeholders})`,
      )
      .get(teacherId, ...groupIds) as {cnt: number};
    enrolledToday = enrolledRow.cnt;

    const sessIds = todaySessions.map((s) => s.id);
    const sPlaceholders = sessIds.map(() => '?').join(',');
    const presentRow = db
      .prepare(
        `SELECT COUNT(DISTINCT a.student_id) AS cnt FROM attendance a
         WHERE a.teacher_id = ? AND a.status IN ('present', 'late') AND a.session_id IN (${sPlaceholders})`,
      )
      .get(teacherId, ...sessIds) as {cnt: number};
    presentToday = presentRow.cnt;
  }

  // Period collections & arrears (visible if finance_collect or finance_profit_reports)
  const canSeeCollections =
    req.auth!.permissions.finance_collect || req.auth!.permissions.finance_profit_reports;

  let monthCollectedEgp: number | null = null;
  let totalArrearsEgp: number | null = null;

  if (canSeeCollections) {
    const collectedRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount_piastres), 0) AS total
         FROM payments WHERE teacher_id = ? AND substr(paid_at, 1, 7) = ?`,
      )
      .get(teacherId, monthPrefix) as {total: number};
    monthCollectedEgp = collectedRow.total / 100;

    const totalChargesRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount_piastres - discount_piastres), 0) AS total
         FROM student_charges WHERE teacher_id = ? AND status <> 'void'`,
      )
      .get(teacherId) as {total: number};
    const totalPaidRow = db
      .prepare('SELECT COALESCE(SUM(amount_piastres), 0) AS total FROM payments WHERE teacher_id = ?')
      .get(teacherId) as {total: number};
    totalArrearsEgp = Math.max(0, totalChargesRow.total - totalPaidRow.total) / 100;
  }

  // Daily student attendance & payment rows
  const recentRows = db
    .prepare(
      `SELECT a.id, a.status AS attendance_status, a.method, a.server_recorded_at, a.note,
              s.id AS student_id, s.numeric_code, s.name AS student_name, s.guardian_phone,
              g.name AS group_name, gs.session_date, gs.start_time
       FROM attendance a
       JOIN students s ON s.id = a.student_id
       JOIN group_sessions gs ON gs.id = a.session_id
       JOIN groups g ON g.id = gs.group_id
       WHERE a.teacher_id = ? AND gs.session_date = ? AND gs.status <> 'cancelled'
       ${groupIdFilter ? 'AND gs.group_id = ?' : ''}
       ORDER BY a.server_recorded_at DESC
       LIMIT 100`,
    )
    .all(...(groupIdFilter ? [teacherId, today, groupIdFilter] : [teacherId, today])) as Array<
    Record<string, unknown>
  >;

  const rowsWithFinance = recentRows.map((r) => ({
    ...r,
    balance_egp: canSeeCollections
      ? getStudentBalancePiastres(db, teacherId, String(r.student_id)) / 100
      : null,
  }));

  const notifications = db
    .prepare(
      `SELECT id, title, body, is_read, created_at FROM notifications
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 15`,
    )
    .all(req.auth!.userId);

  res.json({
    today,
    teacher,
    subscription: sub
      ? {
          ...sub,
          is_expired:
            sub.status === 'expired' ||
            sub.status === 'suspended' ||
            new Date(String(sub.ends_at)).getTime() < Date.now(),
        }
      : null,
    usage: {
      students: activeStudentsRow.cnt,
      groups: activeGroupsRow.cnt,
      assistants: activeAssistantsRow.cnt,
      monthlyExams: monthlyExamsRow.cnt,
    },
    kpis: {
      totalStudents: activeStudentsRow.cnt,
      presentToday,
      enrolledToday,
      monthCollectedEgp,
      totalArrearsEgp,
    },
    todayActivity: rowsWithFinance,
    notifications,
  });
});

teacherRouter.post('/notifications/read', (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(
    req.auth!.userId,
  );
  res.json({ok: true});
});

// ============================================================================
// Groups, Schedules & Concrete Sessions
// ============================================================================
teacherRouter.get('/groups', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const groups = db
    .prepare(
      `SELECT g.*,
              (SELECT COUNT(*) FROM group_students gs WHERE gs.group_id = g.id AND gs.effective_to IS NULL) AS students_count
       FROM groups g WHERE g.teacher_id = ? ORDER BY g.created_at DESC`,
    )
    .all(teacherId) as Array<Record<string, unknown>>;

  const schedules = db
    .prepare('SELECT * FROM group_schedules WHERE teacher_id = ? ORDER BY day_of_week ASC, start_time ASC')
    .all(teacherId) as Array<Record<string, unknown>>;

  res.json({
    groups: groups.map((g) => ({
      ...g,
      schedules: schedules.filter((s) => s.group_id === g.id),
    })),
  });
});

teacherRouter.post('/groups', requireTeacherScope('groups_manage'), (req, res) => {
  const {name, subject, grade, capacity} = req.body ?? {};
  if (
    typeof name !== 'string' ||
    name.trim().length < 2 ||
    (capacity !== undefined && capacity !== null && !isFinitePositive(capacity))
  ) {
    res.status(400).json({error: 'INVALID_INPUT', message: 'يرجى كتابة اسم المجموعة وسعة صحيحة.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  try {
    const id = db.transaction(() => {
      const sub = assertActiveSubscriptionTx(db, teacherId);
      if (sub.max_groups !== null) {
        const cntRow = db
          .prepare("SELECT COUNT(*) AS cnt FROM groups WHERE teacher_id = ? AND status = 'active'")
          .get(teacherId) as {cnt: number};
        if (cntRow.cnt >= sub.max_groups) {
          throw new Error('LIMIT_REACHED_GROUPS');
        }
      }
      const groupId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO groups (id, teacher_id, name, subject, grade, capacity, status)
         VALUES (?, ?, ?, ?, ?, ?, 'active')`,
      ).run(groupId, teacherId, name.trim(), subject || null, grade || null, capacity ? Math.round(capacity) : null);
      return groupId;
    })();
    res.status(201).json({id});
  } catch (err) {
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
  }
});

teacherRouter.post('/groups/:id/schedules', requireTeacherScope('groups_manage'), (req, res) => {
  const {id: groupId} = req.params;
  const {dayOfWeek, startTime, endTime, graceMinutes = 15} = req.body ?? {};
  if (
    typeof dayOfWeek !== 'number' ||
    !Number.isInteger(dayOfWeek) ||
    dayOfWeek < 0 ||
    dayOfWeek > 6 ||
    typeof startTime !== 'string' ||
    typeof endTime !== 'string' ||
    !isFiniteNonNegative(graceMinutes)
  ) {
    res.status(400).json({error: 'INVALID_SCHEDULE', message: 'بيانات الموعد غير صحيحة.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const group = db
    .prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?')
    .get(groupId, teacherId);
  if (!group) {
    res.status(404).json({error: 'NOT_FOUND', message: 'المجموعة غير موجودة.'});
    return;
  }

  const schedId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO group_schedules (id, teacher_id, group_id, day_of_week, start_time, end_time, grace_minutes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(schedId, teacherId, groupId, dayOfWeek, startTime, endTime, Math.round(graceMinutes));
  res.status(201).json({id: schedId});
});

teacherRouter.get('/sessions', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const dateFilter = typeof req.query.date === 'string' ? req.query.date : null;
  const sessions = db
    .prepare(
      `SELECT gs.*, g.name AS group_name,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = gs.id AND a.status IN ('present', 'late')) AS present_count
       FROM group_sessions gs
       JOIN groups g ON g.id = gs.group_id
       WHERE gs.teacher_id = ?
       ${dateFilter ? 'AND gs.session_date = ?' : ''}
       ORDER BY gs.session_date DESC, gs.start_time DESC
       LIMIT 100`,
    )
    .all(...(dateFilter ? [teacherId, dateFilter] : [teacherId]));
  res.json({sessions});
});

// Idempotent session creation or generation from today's schedule
teacherRouter.post('/sessions', (req, res) => {
  if (!req.auth!.permissions.groups_manage && !req.auth!.permissions.attendance_scan) {
    res.status(403).json({error: 'FORBIDDEN', message: 'ليست لديك صلاحية إنشاء جلسة حصة.'});
    return;
  }
  const {groupId, sessionDate, startTime, endTime, graceMinutes = 15} = req.body ?? {};
  if (!isFiniteNonNegative(graceMinutes)) {
    res.status(400).json({error: 'INVALID_INPUT', message: 'فترة السماح غير صالحة.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const group = db
    .prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?')
    .get(groupId, teacherId);
  if (!group) {
    res.status(404).json({error: 'NOT_FOUND', message: 'المجموعة غير موجودة.'});
    return;
  }

  const dateVal = typeof sessionDate === 'string' && sessionDate ? sessionDate : cairoTodayDate();
  const startVal = typeof startTime === 'string' && startTime ? startTime : cairoNowTime();
  const endVal = typeof endTime === 'string' && endTime ? endTime : addMinutesToTime(startVal, 90);

  const existing = db
    .prepare(
      `SELECT * FROM group_sessions
       WHERE teacher_id = ? AND group_id = ? AND session_date = ? AND start_time = ?`,
    )
    .get(teacherId, groupId, dateVal, startVal) as Record<string, unknown> | undefined;

  if (existing) {
    res.json({session: existing, existed: true});
    return;
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO group_sessions (id, teacher_id, group_id, session_date, start_time, end_time, grace_minutes, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
  ).run(id, teacherId, groupId, dateVal, startVal, endVal, Math.round(graceMinutes));

  const created = db.prepare('SELECT * FROM group_sessions WHERE id = ?').get(id);
  res.status(201).json({session: created, existed: false});
});

teacherRouter.patch('/sessions/:id', requireTeacherScope('groups_manage'), (req, res) => {
  const {id} = req.params;
  const {status} = req.body ?? {};
  if (!['scheduled', 'active', 'completed', 'cancelled'].includes(status)) {
    res.status(400).json({error: 'INVALID_STATUS', message: 'حالة الجلسة غير صالحة.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const info = db
    .prepare('UPDATE group_sessions SET status = ? WHERE id = ? AND teacher_id = ?')
    .run(status, id, teacherId);
  if (info.changes === 0) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الجلسة غير موجودة.'});
    return;
  }
  res.json({ok: true});
});

// ============================================================================
// Students, Multi-Group Enrollments & Revocable QR Tokens
// ============================================================================
teacherRouter.get('/students', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'active';
  const canSeeBalance =
    req.auth!.permissions.finance_collect || req.auth!.permissions.finance_profit_reports;

  const students = db
    .prepare(
      `SELECT s.*, qr.token_value AS qr_token
       FROM students s
       LEFT JOIN student_qr_tokens qr ON qr.student_id = s.id AND qr.is_active = 1
       WHERE s.teacher_id = ?
       ORDER BY s.joined_at DESC`,
    )
    .all(teacherId) as Array<Record<string, unknown>>;

  const memberships = db
    .prepare(
      `SELECT gs.student_id, gs.group_id, g.name AS group_name, gs.effective_from
       FROM group_students gs
       JOIN groups g ON g.id = gs.group_id
       WHERE gs.teacher_id = ? AND gs.effective_to IS NULL`,
    )
    .all(teacherId) as Array<{student_id: string; group_id: string; group_name: string; effective_from: string}>;

  const filtered = students
    .filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        String(s.name).toLowerCase().includes(q) ||
        String(s.numeric_code).toLowerCase().includes(q)
      );
    })
    .map((s) => ({
      ...s,
      groups: memberships.filter((m) => m.student_id === s.id),
      balance_egp: canSeeBalance ? getStudentBalancePiastres(db, teacherId, String(s.id)) / 100 : null,
    }));

  res.json({students: filtered});
});

teacherRouter.post('/students', requireTeacherScope('students_manage'), (req, res) => {
  const {numericCode, name, grade, guardianPhone, notes, groupIds = []} = req.body ?? {};
  if (
    typeof numericCode !== 'string' ||
    !/^[0-9]+$/.test(numericCode.trim()) ||
    typeof name !== 'string' ||
    name.trim().length < 2 ||
    typeof grade !== 'string' ||
    !grade.trim()
  ) {
    res.status(400).json({
      error: 'INVALID_INPUT',
      message: 'يرجى إدخال اسم الطالب والصف وكود رقمي صحيح (أرقام فقط).',
    });
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const cleanCode = numericCode.trim();

  try {
    const created = db.transaction(() => {
      const sub = assertActiveSubscriptionTx(db, teacherId);
      if (sub.max_students !== null) {
        const cntRow = db
          .prepare("SELECT COUNT(*) AS cnt FROM students WHERE teacher_id = ? AND status = 'active'")
          .get(teacherId) as {cnt: number};
        if (cntRow.cnt >= sub.max_students) {
          throw new Error('LIMIT_REACHED_STUDENTS');
        }
      }

      const dup = db
        .prepare('SELECT id FROM students WHERE teacher_id = ? AND numeric_code = ?')
        .get(teacherId, cleanCode);
      if (dup) throw new Error('CODE_EXISTS');

      const studentId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO students (id, teacher_id, numeric_code, name, grade, guardian_phone, notes, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      ).run(
        studentId,
        teacherId,
        cleanCode,
        name.trim(),
        grade.trim(),
        guardianPhone || null,
        notes || null,
        req.auth!.userId,
      );

      // Issue random non-guessable QR token (contains zero PII)
      const qrToken = crypto.randomBytes(16).toString('hex');
      db.prepare(
        `INSERT INTO student_qr_tokens (id, teacher_id, student_id, token_value, is_active)
         VALUES (?, ?, ?, ?, 1)`,
      ).run(crypto.randomUUID(), teacherId, studentId, qrToken);

      if (Array.isArray(groupIds)) {
        for (const gid of groupIds) {
          const validGroup = db
            .prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?')
            .get(gid, teacherId);
          if (validGroup) {
            db.prepare(
              `INSERT INTO group_students (id, teacher_id, group_id, student_id, created_by)
               VALUES (?, ?, ?, ?, ?)`,
            ).run(crypto.randomUUID(), teacherId, gid, studentId, req.auth!.userId);
          }
        }
      }

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        tenantId: teacherId,
        action: 'student_create',
        entity: 'students',
        entityId: studentId,
        metadata: {numericCode: cleanCode},
      });

      return {id: studentId, qrToken};
    })();

    res.status(201).json(created);
  } catch (err) {
    if (err instanceof Error && err.message === 'CODE_EXISTS') {
      res.status(409).json({
        error: 'CODE_EXISTS',
        message: 'كود الطالب مستخدم بالفعل لطالب آخر في مساحتك.',
      });
      return;
    }
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
  }
});

teacherRouter.patch('/students/:id', requireTeacherScope('students_manage'), (req, res) => {
  const {id} = req.params;
  const {name, grade, guardianPhone, notes} = req.body ?? {};
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const info = db
    .prepare(
      `UPDATE students
       SET name = COALESCE(?, name),
           grade = COALESCE(?, grade),
           guardian_phone = ?,
           notes = ?,
           updated_at = datetime('now')
       WHERE id = ? AND teacher_id = ?`,
    )
    .run(
      typeof name === 'string' && name.trim() ? name.trim() : null,
      typeof grade === 'string' && grade.trim() ? grade.trim() : null,
      guardianPhone ?? null,
      notes ?? null,
      id,
      teacherId,
    );

  if (info.changes === 0) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  writeAuditLog(db, {
    actorId: req.auth!.userId,
    actorRole: req.auth!.role,
    tenantId: teacherId,
    action: 'student_update',
    entity: 'students',
    entityId: id,
  });

  res.json({ok: true});
});

teacherRouter.post('/students/:id/archive', requireTeacherScope('students_manage'), (req, res) => {
  const {id} = req.params;
  const {status = 'archived', reason} = req.body ?? {};
  if (!['active', 'archived'].includes(status)) {
    res.status(400).json({error: 'INVALID_STATUS', message: 'الحالة غير صالحة.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const info = db
    .prepare("UPDATE students SET status = ?, updated_at = datetime('now') WHERE id = ? AND teacher_id = ?")
    .run(status, id, teacherId);

  if (info.changes === 0) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  writeAuditLog(db, {
    actorId: req.auth!.userId,
    actorRole: req.auth!.role,
    tenantId: teacherId,
    action: status === 'archived' ? 'student_archive' : 'student_restore',
    entity: 'students',
    entityId: id,
    reason: reason || null,
  });

  res.json({ok: true});
});

// Multi-group assignment & transfer with effective_from (preserves history)
teacherRouter.post('/students/:id/groups', requireTeacherScope('students_manage'), (req, res) => {
  const {id: studentId} = req.params;
  const {groupIds} = req.body ?? {};
  if (!Array.isArray(groupIds)) {
    res.status(400).json({error: 'INVALID_INPUT', message: 'يرجى تحديد المجموعات.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  db.transaction(() => {
    const current = db
      .prepare('SELECT id, group_id FROM group_students WHERE teacher_id = ? AND student_id = ? AND effective_to IS NULL')
      .all(teacherId, studentId) as {id: string; group_id: string}[];

    const targetSet = new Set(groupIds.map(String));
    const currentSet = new Set(current.map((c) => c.group_id));

    for (const c of current) {
      if (!targetSet.has(c.group_id)) {
        db.prepare("UPDATE group_students SET effective_to = datetime('now') WHERE id = ?").run(c.id);
      }
    }

    for (const gid of targetSet) {
      if (!currentSet.has(gid)) {
        const g = db.prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?').get(gid, teacherId);
        if (g) {
          db.prepare(
            `INSERT INTO group_students (id, teacher_id, group_id, student_id, effective_from, created_by)
             VALUES (?, ?, ?, ?, datetime('now'), ?)`,
          ).run(crypto.randomUUID(), teacherId, gid, studentId, req.auth!.userId);
        }
      }
    }

    writeAuditLog(db, {
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      tenantId: teacherId,
      action: 'student_groups_transfer',
      entity: 'group_students',
      entityId: studentId,
      metadata: {groupIds: [...targetSet]},
    });
  })();

  res.json({ok: true});
});

// Revoke old QR token and issue a fresh opaque token
teacherRouter.post('/students/:id/qr-reissue', requireTeacherScope('students_manage'), (req, res) => {
  const {id: studentId} = req.params;
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  const newToken = crypto.randomBytes(16).toString('hex');
  db.transaction(() => {
    db.prepare(
      "UPDATE student_qr_tokens SET is_active = 0, revoked_at = datetime('now') WHERE teacher_id = ? AND student_id = ? AND is_active = 1",
    ).run(teacherId, studentId);
    db.prepare(
      `INSERT INTO student_qr_tokens (id, teacher_id, student_id, token_value, is_active)
       VALUES (?, ?, ?, ?, 1)`,
    ).run(crypto.randomUUID(), teacherId, studentId, newToken);
    writeAuditLog(db, {
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      tenantId: teacherId,
      action: 'student_qr_reissue',
      entity: 'student_qr_tokens',
      entityId: studentId,
    });
  })();

  res.json({qrToken: newToken});
});

// ============================================================================
// Card Template Editor (Relative % coordinates + confined upload)
// ============================================================================
teacherRouter.get('/card-template', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  let row = db
    .prepare('SELECT * FROM card_templates WHERE teacher_id = ?')
    .get(teacherId) as {id: string; template_name: string; asset_path: string | null; element_positions_json: string} | undefined;

  if (!row) {
    const defaultPos = {
      name: {x: 50, y: 24, fontSize: 18, color: '#FFFFFF', align: 'center'},
      code: {x: 50, y: 84, fontSize: 14, color: '#073D32', align: 'center'},
      group: {x: 50, y: 34, fontSize: 13, color: '#EAF4EF', align: 'center'},
      qr: {x: 50, y: 57, size: 36},
    };
    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO card_templates (id, teacher_id, template_name, element_positions_json) VALUES (?, ?, ?, ?)',
    ).run(id, teacherId, 'القالب الافتراضي', JSON.stringify(defaultPos));
    row = {id, template_name: 'القالب الافتراضي', asset_path: null, element_positions_json: JSON.stringify(defaultPos)};
  }

  res.json({
    template: {
      id: row.id,
      templateName: row.template_name,
      hasCustomBackground: Boolean(row.asset_path),
      positions: JSON.parse(row.element_positions_json),
    },
  });
});

teacherRouter.put('/card-template', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'تعديل قالب الكارت متاح للمعلم فقط.'});
    return;
  }
  const {templateName, positions, clearBackground} = req.body ?? {};
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  db.prepare(
    `UPDATE card_templates
     SET template_name = COALESCE(?, template_name),
         element_positions_json = COALESCE(?, element_positions_json),
         asset_path = CASE WHEN ? = 1 THEN NULL ELSE asset_path END,
         updated_at = datetime('now')
     WHERE teacher_id = ?`,
  ).run(
    typeof templateName === 'string' ? templateName.trim() : null,
    positions ? JSON.stringify(positions) : null,
    clearBackground ? 1 : 0,
    teacherId,
  );
  res.json({ok: true});
});

teacherRouter.post('/card-template/upload', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'رفع خلفية الكارت متاح للمعلم فقط.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const {dataUrl} = req.body ?? {};
  if (typeof dataUrl !== 'string') {
    res.status(400).json({error: 'INVALID_IMAGE', message: 'يرجى اختيار صورة صالحة.'});
    return;
  }

  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({error: 'UNSUPPORTED_FORMAT', message: 'الصيغ المدعومة هي PNG وJPG وWebP فقط.'});
    return;
  }

  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 1_500_000) {
    res.status(400).json({error: 'FILE_TOO_LARGE', message: 'حجم الصورة يجب ألا يتجاوز 1.5 ميجابايت.'});
    return;
  }

  const tenantDir = path.resolve(UPLOADS_ROOT, teacherId);
  fs.mkdirSync(tenantDir, {recursive: true});
  const fileName = `card-bg-${Date.now()}.${ext}`;
  const targetPath = path.resolve(tenantDir, fileName);

  // Strict path confinement check
  if (!targetPath.startsWith(tenantDir + path.sep)) {
    res.status(400).json({error: 'INVALID_PATH', message: 'مسار غير صالح.'});
    return;
  }

  fs.writeFileSync(targetPath, buffer);
  const relativePath = `${teacherId}/${fileName}`;

  db.prepare("UPDATE card_templates SET asset_path = ?, updated_at = datetime('now') WHERE teacher_id = ?").run(
    relativePath,
    teacherId,
  );
  res.json({ok: true});
});

teacherRouter.get('/card-template/asset', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const row = db
    .prepare('SELECT asset_path FROM card_templates WHERE teacher_id = ?')
    .get(teacherId) as {asset_path: string | null} | undefined;
  if (!row || !row.asset_path) {
    res.status(404).json({error: 'NO_ASSET'});
    return;
  }
  const tenantDir = path.resolve(UPLOADS_ROOT, teacherId);
  const fullPath = path.resolve(UPLOADS_ROOT, row.asset_path);
  if (!fullPath.startsWith(tenantDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({error: 'NOT_FOUND'});
    return;
  }
  res.sendFile(fullPath);
});

// ============================================================================
// Attendance Scanner, Manual Lookup & Offline Queue Sync
// ============================================================================
function resolveStudentForScan(
  db: ReturnType<typeof getDb>,
  teacherId: string,
  opts: {qrToken?: string; numericCode?: string; studentId?: string},
) {
  if (opts.studentId) {
    return db
      .prepare('SELECT * FROM students WHERE id = ? AND teacher_id = ?')
      .get(opts.studentId, teacherId) as Record<string, unknown> | undefined;
  }
  if (opts.qrToken) {
    return db
      .prepare(
        `SELECT s.* FROM student_qr_tokens qr
         JOIN students s ON s.id = qr.student_id AND s.teacher_id = qr.teacher_id
         WHERE qr.token_value = ? AND qr.teacher_id = ? AND qr.is_active = 1`,
      )
      .get(opts.qrToken.trim(), teacherId) as Record<string, unknown> | undefined;
  }
  if (opts.numericCode) {
    return db
      .prepare('SELECT * FROM students WHERE teacher_id = ? AND numeric_code = ?')
      .get(teacherId, opts.numericCode.trim()) as Record<string, unknown> | undefined;
  }
  return undefined;
}

function processSingleAttendanceScan(
  db: ReturnType<typeof getDb>,
  params: {
    teacherId: string;
    actorId: string;
    actorRole: string;
    sessionId: string;
    qrToken?: string;
    numericCode?: string;
    studentId?: string;
    method: 'qr' | 'manual';
    allowCrossGroupOverride?: boolean;
    allowInactiveOverride?: boolean;
    clientActionId?: string;
    clientScannedAt?: string;
    canSeeFinance: boolean;
  },
) {
  if (params.clientActionId) {
    const prevSync = db
      .prepare('SELECT status, result_payload FROM sync_actions WHERE teacher_id = ? AND client_action_id = ?')
      .get(params.teacherId, params.clientActionId) as {status: string; result_payload: string | null} | undefined;
    if (prevSync) {
      return {
        outcome: 'already_synced',
        syncStatus: prevSync.status,
        payload: prevSync.result_payload ? JSON.parse(prevSync.result_payload) : null,
      };
    }
  }

  const session = db
    .prepare(
      `SELECT gs.*, g.name AS group_name
       FROM group_sessions gs
       JOIN groups g ON g.id = gs.group_id
       WHERE gs.id = ? AND gs.teacher_id = ?`,
    )
    .get(params.sessionId, params.teacherId) as
    | {
        id: string;
        group_id: string;
        group_name: string;
        session_date: string;
        start_time: string;
        grace_minutes: number;
        status: string;
      }
    | undefined;

  if (!session || session.status === 'cancelled') {
    if (params.clientActionId) {
      db.prepare(
        `INSERT INTO sync_actions (id, teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
         VALUES (?, ?, ?, 'attendance', ?, ?, 'conflict', ?)`,
      ).run(
        crypto.randomUUID(),
        params.teacherId,
        params.clientActionId,
        params.sessionId,
        params.studentId ?? null,
        JSON.stringify({reason: 'SESSION_INVALID_OR_CANCELLED'}),
      );
    }
    return {outcome: 'conflict', message: 'الجلسة غير موجودة أو تم إلغاؤها.'};
  }

  const student = resolveStudentForScan(db, params.teacherId, {
    qrToken: params.qrToken,
    numericCode: params.numericCode,
    studentId: params.studentId,
  });

  if (!student) {
    return {outcome: 'not_found', message: 'لم يتم العثور على طالب مطابق لهذا الكود.'};
  }

  const studentId = String(student.id);
  const studentGroups = db
    .prepare(
      `SELECT g.id, g.name FROM group_students gs
       JOIN groups g ON g.id = gs.group_id
       WHERE gs.teacher_id = ? AND gs.student_id = ? AND gs.effective_to IS NULL`,
    )
    .all(params.teacherId, studentId) as {id: string; name: string}[];

  const balancePiastres = getStudentBalancePiastres(db, params.teacherId, studentId);
  const financialAlert = {
    hasArrears: balancePiastres > 0,
    balanceEgp: params.canSeeFinance ? balancePiastres / 100 : null,
  };

  // Inactive student check
  if (student.status !== 'active' && !params.allowInactiveOverride) {
    return {
      outcome: 'inactive_student',
      message: 'هذا الطالب مؤرشف أو غير نشط حاليًا ويحتاج لمراجعة.',
      student: {id: studentId, name: student.name, numeric_code: student.numeric_code, status: student.status},
      studentGroups,
      financialAlert,
    };
  }

  // Already recorded check
  const existing = db
    .prepare('SELECT * FROM attendance WHERE session_id = ? AND student_id = ?')
    .get(session.id, studentId) as Record<string, unknown> | undefined;
  if (existing) {
    if (params.clientActionId) {
      db.prepare(
        `INSERT INTO sync_actions (id, teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
         VALUES (?, ?, ?, 'attendance', ?, ?, 'synced', ?)`,
      ).run(
        crypto.randomUUID(),
        params.teacherId,
        params.clientActionId,
        session.id,
        studentId,
        JSON.stringify({outcome: 'already_present'}),
      );
    }
    return {
      outcome: 'already_present',
      message: 'مسجل مسبقًا في هذه الجلسة.',
      student: {id: studentId, name: student.name, numeric_code: student.numeric_code},
      studentGroups,
      record: existing,
      financialAlert,
    };
  }

  // Different group check
  const belongsToSessionGroup = studentGroups.some((g) => g.id === session.group_id);
  if (!belongsToSessionGroup && !params.allowCrossGroupOverride) {
    if (params.clientActionId) {
      db.prepare(
        `INSERT INTO sync_actions (id, teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
         VALUES (?, ?, ?, 'attendance', ?, ?, 'conflict', ?)`,
      ).run(
        crypto.randomUUID(),
        params.teacherId,
        params.clientActionId,
        session.id,
        studentId,
        JSON.stringify({reason: 'DIFFERENT_GROUP'}),
      );
    }
    return {
      outcome: 'different_group',
      message: `الطالب مسجل في مجموعة أخرى (${studentGroups.map((g) => g.name).join('، ') || 'بدون مجموعة'}).`,
      student: {id: studentId, name: student.name, numeric_code: student.numeric_code},
      studentGroups,
      sessionGroupName: session.group_name,
      financialAlert,
    };
  }

  // Present vs Late using Africa/Cairo server time
  let computedStatus: 'present' | 'late' = 'present';
  const nowDate = cairoTodayDate();
  const nowTime = cairoNowTime();
  if (nowDate === session.session_date) {
    const lateThreshold = addMinutesToTime(session.start_time, session.grace_minutes);
    if (nowTime > lateThreshold) {
      computedStatus = 'late';
    }
  }

  const attendanceId = crypto.randomUUID();
  const note = !belongsToSessionGroup ? `تحويل حضور مؤقت من مجموعة أخرى` : null;

  db.prepare(
    `INSERT INTO attendance (id, teacher_id, session_id, student_id, status, method, client_scanned_at, recorded_by, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    attendanceId,
    params.teacherId,
    session.id,
    studentId,
    computedStatus,
    params.method,
    params.clientScannedAt || null,
    params.actorId,
    note,
  );

  if (params.clientActionId) {
    db.prepare(
      `INSERT INTO sync_actions (id, teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
       VALUES (?, ?, ?, 'attendance', ?, ?, 'synced', ?)`,
    ).run(
      crypto.randomUUID(),
      params.teacherId,
      params.clientActionId,
      session.id,
      studentId,
      JSON.stringify({attendanceId, status: computedStatus}),
    );
  }

  const record = db.prepare('SELECT * FROM attendance WHERE id = ?').get(attendanceId);
  return {
    outcome: computedStatus === 'late' ? 'recorded_late' : 'recorded',
    message: computedStatus === 'late' ? 'تم تسجيل الحضور (متأخر).' : 'تم تسجيل الحضور بنجاح.',
    student: {id: studentId, name: student.name, numeric_code: student.numeric_code, guardian_phone: student.guardian_phone},
    studentGroups,
    record,
    financialAlert,
  };
}

teacherRouter.post('/attendance/scan', requireTeacherScope('attendance_scan'), (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`scan:${req.auth!.teacherId}:${clientIp}`, 120, 60_000)) {
    res.status(429).json({error: 'RATE_LIMITED', message: 'محاولات مسح كثيرة جدًا.'});
    return;
  }

  const {
    sessionId,
    qrToken,
    numericCode,
    studentId,
    method = 'qr',
    allowCrossGroupOverride = false,
    allowInactiveOverride = false,
    clientActionId,
    clientScannedAt,
  } = req.body ?? {};

  if (typeof sessionId !== 'string' || !sessionId) {
    res.status(400).json({error: 'SESSION_REQUIRED', message: 'يرجى اختيار جلسة الحصة أولًا.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const canSeeFinance =
    Boolean(req.auth!.permissions.finance_collect) ||
    Boolean(req.auth!.permissions.finance_profit_reports);

  try {
    const result = db.transaction(() => {
      assertActiveSubscriptionTx(db, teacherId);
      return processSingleAttendanceScan(db, {
        teacherId,
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        sessionId,
        qrToken,
        numericCode,
        studentId,
        method: method === 'manual' ? 'manual' : 'qr',
        allowCrossGroupOverride: Boolean(allowCrossGroupOverride),
        allowInactiveOverride: Boolean(allowInactiveOverride && req.auth!.permissions.students_manage),
        clientActionId: typeof clientActionId === 'string' && clientActionId.trim() ? clientActionId.trim() : undefined,
        clientScannedAt,
        canSeeFinance,
      });
    })();

    res.json(result);
  } catch (err) {
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
  }
});

teacherRouter.post('/attendance/sync', requireTeacherScope('attendance_scan'), (req, res) => {
  const {actions} = req.body ?? {};
  if (!Array.isArray(actions) || actions.length > 500) {
    res.status(400).json({error: 'INVALID_PAYLOAD', message: 'قائمة المزامنة غير صالحة أو تتجاوز الحد المسموح (500).'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const canSeeFinance =
    Boolean(req.auth!.permissions.finance_collect) ||
    Boolean(req.auth!.permissions.finance_profit_reports);

  try {
    const results = db.transaction(() => {
      assertActiveSubscriptionTx(db, teacherId);
      return actions.map((item) => {
        const cid = typeof item?.clientActionId === 'string' ? item.clientActionId.trim() : '';
        if (!cid) {
          return {
            clientActionId: item?.clientActionId ?? null,
            outcome: 'conflict',
            message: 'معرف العملية (clientActionId) مفقود.',
          };
        }
        const outcome = processSingleAttendanceScan(db, {
          teacherId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          sessionId: String(item.sessionId || ''),
          qrToken: item.qrToken,
          numericCode: item.numericCode,
          studentId: item.studentId,
          method: item.method === 'manual' ? 'manual' : 'qr',
          clientActionId: cid,
          clientScannedAt: item.clientScannedAt,
          canSeeFinance,
        });
        return {clientActionId: cid, ...outcome};
      });
    })();

    res.json({results});
  } catch (err) {
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
  }
});

teacherRouter.get('/attendance', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : null;
  const rows = db
    .prepare(
      `SELECT a.*, s.name AS student_name, s.numeric_code, s.guardian_phone,
              g.name AS group_name, gs.session_date, gs.start_time, u.display_name AS recorded_by_name
       FROM attendance a
       JOIN students s ON s.id = a.student_id
       JOIN group_sessions gs ON gs.id = a.session_id
       JOIN groups g ON g.id = gs.group_id
       JOIN users u ON u.id = a.recorded_by
       WHERE a.teacher_id = ?
       ${sessionId ? 'AND a.session_id = ?' : ''}
       ORDER BY a.server_recorded_at DESC
       LIMIT 300`,
    )
    .all(...(sessionId ? [teacherId, sessionId] : [teacherId]));
  res.json({records: rows});
});

teacherRouter.patch('/attendance/:id', requireTeacherScope('attendance_edit'), (req, res) => {
  const {id} = req.params;
  const {status, reason} = req.body ?? {};
  if (!['present', 'late', 'absent', 'excused'].includes(status) || typeof reason !== 'string' || !reason.trim()) {
    res.status(400).json({
      error: 'INVALID_EDIT',
      message: 'يرجى تحديد الحالة الصحيحة وكتابة سبب التعديل لسجل التدقيق.',
    });
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const existing = db
    .prepare('SELECT * FROM attendance WHERE id = ? AND teacher_id = ?')
    .get(id, teacherId) as {id: string; status: string} | undefined;
  if (!existing) {
    res.status(404).json({error: 'NOT_FOUND', message: 'سجل الحضور غير موجود.'});
    return;
  }

  db.transaction(() => {
    db.prepare('UPDATE attendance SET status = ?, note = ? WHERE id = ?').run(
      status,
      `تعديل يدوي: ${reason.trim()}`,
      id,
    );
    writeAuditLog(db, {
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      tenantId: teacherId,
      action: 'attendance_manual_edit',
      entity: 'attendance',
      entityId: id,
      reason: reason.trim(),
      metadata: {previousStatus: existing.status, newStatus: status},
    });
  })();

  res.json({ok: true});
});

// ============================================================================
// Financials: Charges, Payments, Atomic Reversals, Expenses & Daily Closures
// ============================================================================
teacherRouter.get('/charges', requireTeacherScope('finance_collect'), (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const studentId = typeof req.query.studentId === 'string' ? req.query.studentId : null;
  const charges = db
    .prepare(
      `SELECT c.*, s.name AS student_name, s.numeric_code
       FROM student_charges c
       JOIN students s ON s.id = c.student_id
       WHERE c.teacher_id = ?
       ${studentId ? 'AND c.student_id = ?' : ''}
       ORDER BY c.created_at DESC
       LIMIT 300`,
    )
    .all(...(studentId ? [teacherId, studentId] : [teacherId])) as Array<Record<string, unknown>>;

  res.json({
    charges: charges.map((c) => ({
      ...c,
      amount_egp: Number(c.amount_piastres) / 100,
      discount_egp: Number(c.discount_piastres) / 100,
    })),
  });
});

teacherRouter.post('/charges', requireTeacherScope('finance_collect'), (req, res) => {
  const {studentId, groupId, chargeType = 'monthly', title, amountEgp, discountEgp = 0, dueDate, periodLabel} =
    req.body ?? {};
  if (
    typeof studentId !== 'string' ||
    !VALID_CHARGE_TYPES.has(String(chargeType)) ||
    typeof title !== 'string' ||
    !title.trim() ||
    !isFinitePositive(amountEgp) ||
    !isFiniteNonNegative(discountEgp) ||
    discountEgp > amountEgp
  ) {
    res.status(400).json({error: 'INVALID_CHARGE', message: 'بيانات المطالبة المالية أو قيمة الخصم غير صالحة.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  if (typeof groupId === 'string' && groupId) {
    const grp = db.prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?').get(groupId, teacherId);
    if (!grp) {
      res.status(404).json({error: 'GROUP_NOT_FOUND', message: 'المجموعة غير موجودة.'});
      return;
    }
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO student_charges (id, teacher_id, student_id, group_id, charge_type, title, amount_piastres, discount_piastres, due_date, period_label, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
  ).run(
    id,
    teacherId,
    studentId,
    groupId || null,
    chargeType,
    title.trim(),
    Math.round(amountEgp * 100),
    Math.round(discountEgp * 100),
    dueDate || cairoTodayDate(),
    periodLabel || null,
    req.auth!.userId,
  );
  res.status(201).json({id});
});

teacherRouter.get('/payments', requireTeacherScope('finance_collect'), (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const payments = db
    .prepare(
      `SELECT p.*, s.name AS student_name, s.numeric_code, u.display_name AS recorded_by_name,
              EXISTS(SELECT 1 FROM payments r WHERE r.reversed_payment_id = p.id) AS has_been_reversed
       FROM payments p
       JOIN students s ON s.id = p.student_id
       JOIN users u ON u.id = p.recorded_by
       WHERE p.teacher_id = ?
       ORDER BY p.paid_at DESC
       LIMIT 300`,
    )
    .all(teacherId) as Array<Record<string, unknown>>;

  res.json({
    payments: payments.map((p) => ({
      ...p,
      amount_egp: Number(p.amount_piastres) / 100,
      is_reversal: p.is_reversal === 1,
      has_been_reversed: p.has_been_reversed === 1,
    })),
  });
});

teacherRouter.post('/payments', requireTeacherScope('finance_collect'), (req, res) => {
  const {studentId, amountEgp, paymentMethod = 'cash', reference, notes, chargeId} = req.body ?? {};
  if (
    typeof studentId !== 'string' ||
    !isFinitePositive(amountEgp) ||
    !VALID_PAYMENT_METHODS.has(String(paymentMethod))
  ) {
    res.status(400).json({error: 'INVALID_PAYMENT', message: 'يرجى تحديد الطالب ومبلغ ووسيلة دفع صحيحة.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  const amountPiastres = Math.round(amountEgp * 100);
  try {
    const paymentId = db.transaction(() => {
      let targetCharge: {id: string; amount_piastres: number; discount_piastres: number; status: string} | undefined;
      if (typeof chargeId === 'string' && chargeId) {
        targetCharge = db
          .prepare('SELECT id, amount_piastres, discount_piastres, status FROM student_charges WHERE id = ? AND teacher_id = ? AND student_id = ?')
          .get(chargeId, teacherId, studentId) as
          | {id: string; amount_piastres: number; discount_piastres: number; status: string}
          | undefined;
        if (!targetCharge || targetCharge.status === 'void') {
          throw new Error('INVALID_CHARGE_TARGET');
        }
      }

      const pid = crypto.randomUUID();
      db.prepare(
        `INSERT INTO payments (id, teacher_id, student_id, amount_piastres, payment_method, reference, notes, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(pid, teacherId, studentId, amountPiastres, paymentMethod, reference || null, notes || null, req.auth!.userId);

      if (targetCharge) {
        db.prepare(
          'INSERT INTO payment_allocations (id, teacher_id, payment_id, charge_id, allocated_piastres) VALUES (?, ?, ?, ?, ?)',
        ).run(crypto.randomUUID(), teacherId, pid, targetCharge.id, amountPiastres);
        const allocatedSum = db
          .prepare('SELECT COALESCE(SUM(allocated_piastres), 0) AS total FROM payment_allocations WHERE charge_id = ?')
          .get(targetCharge.id) as {total: number};
        const net = targetCharge.amount_piastres - targetCharge.discount_piastres;
        const nextStatus = allocatedSum.total >= net ? 'paid' : allocatedSum.total > 0 ? 'partial' : 'open';
        db.prepare('UPDATE student_charges SET status = ? WHERE id = ?').run(nextStatus, targetCharge.id);
      }

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        tenantId: teacherId,
        action: 'payment_record',
        entity: 'payments',
        entityId: pid,
        metadata: {studentId, amountEgp, paymentMethod},
      });
      return pid;
    })();

    const newBalanceEgp = getStudentBalancePiastres(db, teacherId, studentId) / 100;
    res.status(201).json({id: paymentId, newBalanceEgp});
  } catch (err) {
    if (err instanceof Error && err.message === 'INVALID_CHARGE_TARGET') {
      res.status(400).json({error: 'INVALID_CHARGE', message: 'المطالبة المحددة غير صالحة أو ملغاة.'});
      return;
    }
    res.status(500).json({error: 'PAYMENT_FAILED', message: 'تعذر تسجيل الدفعة المالية.'});
  }
});

teacherRouter.post('/payments/:id/reverse', requireTeacherScope('finance_collect'), (req, res) => {
  const {id} = req.params;
  const {reason} = req.body ?? {};
  if (typeof reason !== 'string' || !reason.trim()) {
    res.status(400).json({error: 'REASON_REQUIRED', message: 'يجب كتابة سبب عكس الدفعة.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  try {
    const rev = db.transaction(() => {
      const orig = db
        .prepare('SELECT * FROM payments WHERE id = ? AND teacher_id = ?')
        .get(id, teacherId) as Record<string, unknown> | undefined;
      if (!orig || orig.is_reversal === 1) throw new Error('NOT_REVERSIBLE');

      const already = db
        .prepare('SELECT id FROM payments WHERE reversed_payment_id = ?')
        .get(id);
      if (already) throw new Error('ALREADY_REVERSED');

      const revId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO payments (
           id, teacher_id, student_id, amount_piastres, payment_method, reference, notes,
           is_reversal, reversed_payment_id, reversal_reason, recorded_by
         ) VALUES (?, ?, ?, ?, ?, ?, 'عكس حركة مالية', 1, ?, ?, ?)`,
      ).run(
        revId,
        teacherId,
        orig.student_id,
        -Number(orig.amount_piastres),
        orig.payment_method,
        orig.reference,
        id,
        reason.trim(),
        req.auth!.userId,
      );

      // Recompute each affected charge's remaining allocated amount accurately
      const allocs = db
        .prepare('SELECT charge_id, allocated_piastres FROM payment_allocations WHERE payment_id = ?')
        .all(id) as {charge_id: string; allocated_piastres: number}[];
      for (const a of allocs) {
        db.prepare(
          'INSERT INTO payment_allocations (id, teacher_id, payment_id, charge_id, allocated_piastres) VALUES (?, ?, ?, ?, ?)',
        ).run(crypto.randomUUID(), teacherId, revId, a.charge_id, -a.allocated_piastres);

        const ch = db
          .prepare('SELECT amount_piastres, discount_piastres, status FROM student_charges WHERE id = ?')
          .get(a.charge_id) as {amount_piastres: number; discount_piastres: number; status: string} | undefined;
        if (ch && ch.status !== 'void') {
          const remaining = db
            .prepare('SELECT COALESCE(SUM(allocated_piastres), 0) AS total FROM payment_allocations WHERE charge_id = ?')
            .get(a.charge_id) as {total: number};
          const net = ch.amount_piastres - ch.discount_piastres;
          const nextStatus = remaining.total >= net ? 'paid' : remaining.total > 0 ? 'partial' : 'open';
          db.prepare('UPDATE student_charges SET status = ? WHERE id = ?').run(nextStatus, a.charge_id);
        }
      }

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        tenantId: teacherId,
        action: 'payment_reverse',
        entity: 'payments',
        entityId: id,
        reason: reason.trim(),
        metadata: {reversalId: revId, amountEgp: Number(orig.amount_piastres) / 100},
      });

      return {reversalId: revId, studentId: String(orig.student_id)};
    })();

    const newBalanceEgp = getStudentBalancePiastres(db, teacherId, rev.studentId) / 100;
    res.status(201).json({id: rev.reversalId, newBalanceEgp});
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN';
    if (code === 'ALREADY_REVERSED' || code === 'NOT_REVERSIBLE') {
      res.status(400).json({error: code, message: 'لا يمكن عكس هذه الدفعة أو تم عكسها مسبقًا.'});
      return;
    }
    res.status(500).json({error: 'REVERSE_FAILED', message: 'تعذر عكس الحركة المالية.'});
  }
});

// Expenses (Gated by finance_expenses — hidden from assistants without explicit permission)
teacherRouter.get('/expenses', requireTeacherScope('finance_expenses'), (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const rows = db
    .prepare(
      `SELECT e.*, u.display_name AS created_by_name
       FROM expenses e JOIN users u ON u.id = e.created_by
       WHERE e.teacher_id = ? ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 200`,
    )
    .all(teacherId) as Array<Record<string, unknown>>;
  res.json({
    expenses: rows.map((r) => ({...r, amount_egp: Number(r.amount_piastres) / 100})),
  });
});

teacherRouter.post('/expenses', requireTeacherScope('finance_expenses'), (req, res) => {
  const {category, title, amountEgp, expenseDate, notes} = req.body ?? {};
  if (
    typeof category !== 'string' ||
    !category.trim() ||
    typeof title !== 'string' ||
    !title.trim() ||
    !isFinitePositive(amountEgp)
  ) {
    res.status(400).json({error: 'INVALID_EXPENSE', message: 'بيانات المصروف غير مكتملة.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO expenses (id, teacher_id, category, title, amount_piastres, expense_date, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    teacherId,
    category.trim(),
    title.trim(),
    Math.round(amountEgp * 100),
    expenseDate || cairoTodayDate(),
    notes || null,
    req.auth!.userId,
  );
  res.status(201).json({id});
});

// Daily Closures
teacherRouter.get('/daily-closures', requireTeacherScope('finance_daily_close'), (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const today = cairoTodayDate();
  const expectedRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres), 0) AS total
       FROM payments WHERE teacher_id = ? AND payment_method = 'cash' AND substr(paid_at, 1, 10) = ?`,
    )
    .get(teacherId, today) as {total: number};

  const rows = db
    .prepare(
      `SELECT dc.*, u.display_name AS closed_by_name
       FROM daily_closures dc JOIN users u ON u.id = dc.closed_by
       WHERE dc.teacher_id = ? ORDER BY dc.closure_date DESC LIMIT 60`,
    )
    .all(teacherId) as Array<Record<string, unknown>>;

  res.json({
    todayDate: today,
    todayExpectedCashEgp: expectedRow.total / 100,
    closures: rows.map((r) => ({
      ...r,
      expected_egp: Number(r.expected_piastres) / 100,
      counted_egp: Number(r.counted_piastres) / 100,
      difference_egp: Number(r.difference_piastres) / 100,
    })),
  });
});

teacherRouter.post('/daily-closures', requireTeacherScope('finance_daily_close'), (req, res) => {
  const {countedCashEgp, closureDate, notes} = req.body ?? {};
  if (!isFiniteNonNegative(countedCashEgp)) {
    res.status(400).json({error: 'INVALID_AMOUNT', message: 'يرجى إدخال قيمة الجرد الفعلي.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const targetDate = typeof closureDate === 'string' && closureDate ? closureDate : cairoTodayDate();
  const expectedRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres), 0) AS total
       FROM payments WHERE teacher_id = ? AND payment_method = 'cash' AND substr(paid_at, 1, 10) = ?`,
    )
    .get(teacherId, targetDate) as {total: number};

  const countedPiastres = Math.round(countedCashEgp * 100);
  const diffPiastres = countedPiastres - expectedRow.total;

  try {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO daily_closures (id, teacher_id, closure_date, expected_piastres, counted_piastres, difference_piastres, notes, closed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, teacherId, targetDate, expectedRow.total, countedPiastres, diffPiastres, notes || null, req.auth!.userId);

    writeAuditLog(db, {
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      tenantId: teacherId,
      action: 'daily_closure',
      entity: 'daily_closures',
      entityId: id,
      metadata: {targetDate, expectedEgp: expectedRow.total / 100, countedEgp: countedCashEgp, diffEgp: diffPiastres / 100},
    });

    res.status(201).json({id, differenceEgp: diffPiastres / 100});
  } catch {
    res.status(409).json({error: 'ALREADY_CLOSED', message: 'تم إغلاق يومية هذا التاريخ مسبقًا.'});
  }
});

// Teacher Profit Reports (Strictly gated by finance_profit_reports!)
teacherRouter.get('/finance-summary', requireTeacherScope('finance_profit_reports'), (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const monthPrefix = cairoMonthPrefix();

  const monthIncome = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres), 0) AS total
       FROM payments WHERE teacher_id = ? AND substr(paid_at, 1, 7) = ?`,
    )
    .get(teacherId, monthPrefix) as {total: number};

  const monthExpenses = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres), 0) AS total
       FROM expenses WHERE teacher_id = ? AND substr(expense_date, 1, 7) = ?`,
    )
    .get(teacherId, monthPrefix) as {total: number};

  res.json({
    monthPrefix,
    monthIncomeEgp: monthIncome.total / 100,
    monthExpensesEgp: monthExpenses.total / 100,
    netProfitEgp: (monthIncome.total - monthExpenses.total) / 100,
  });
});

// ============================================================================
// Exams (MCQ & Essay ONLY), Scores & Homework
// ============================================================================
teacherRouter.get('/exams', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const exams = db
    .prepare(
      `SELECT e.*, g.name AS group_name,
              (SELECT COUNT(*) FROM exam_scores es WHERE es.exam_id = e.id) AS graded_count,
              (SELECT AVG(es.score) FROM exam_scores es WHERE es.exam_id = e.id) AS avg_score
       FROM exams e
       JOIN groups g ON g.id = e.group_id
       WHERE e.teacher_id = ?
       ORDER BY e.exam_date DESC, e.created_at DESC`,
    )
    .all(teacherId);
  res.json({exams});
});

teacherRouter.post('/exams', requireTeacherScope('exams_manage'), (req, res) => {
  const {groupId, title, examType, examDate, maxScore, notes} = req.body ?? {};
  if (
    typeof groupId !== 'string' ||
    typeof title !== 'string' ||
    !title.trim() ||
    !['mcq', 'essay'].includes(examType) ||
    !isFinitePositive(maxScore)
  ) {
    res.status(400).json({
      error: 'INVALID_EXAM',
      message: 'يرجى تحديد المجموعة واسم الامتحان ونوعه (اختيار من متعدد أو مقالي) والدرجة النهائية.',
    });
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const monthPrefix = cairoMonthPrefix();

  try {
    const id = db.transaction(() => {
      const sub = assertActiveSubscriptionTx(db, teacherId);
      if (sub.max_monthly_exams !== null) {
        const cntRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM exams WHERE teacher_id = ? AND substr(created_at, 1, 7) = ?')
          .get(teacherId, monthPrefix) as {cnt: number};
        if (cntRow.cnt >= sub.max_monthly_exams) {
          throw new Error('LIMIT_REACHED_MONTHLY_EXAMS');
        }
      }

      const validGroup = db
        .prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?')
        .get(groupId, teacherId);
      if (!validGroup) throw new Error('GROUP_NOT_FOUND');

      const examId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO exams (id, teacher_id, group_id, title, exam_type, exam_date, max_score, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(examId, teacherId, groupId, title.trim(), examType, examDate || cairoTodayDate(), maxScore, notes || null, req.auth!.userId);
      return examId;
    })();

    res.status(201).json({id});
  } catch (err) {
    if (err instanceof Error && err.message === 'GROUP_NOT_FOUND') {
      res.status(404).json({error: 'GROUP_NOT_FOUND', message: 'المجموعة غير موجودة.'});
      return;
    }
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
  }
});

teacherRouter.get('/exams/:id/scores', (req, res) => {
  const {id: examId} = req.params;
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const exam = db
    .prepare('SELECT * FROM exams WHERE id = ? AND teacher_id = ?')
    .get(examId, teacherId) as {id: string; group_id: string; max_score: number; title: string} | undefined;
  if (!exam) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الامتحان غير موجود.'});
    return;
  }

  const students = db
    .prepare(
      `SELECT s.id AS student_id, s.name, s.numeric_code, es.score, es.note
       FROM group_students gs
       JOIN students s ON s.id = gs.student_id
       LEFT JOIN exam_scores es ON es.exam_id = ? AND es.student_id = s.id
       WHERE gs.teacher_id = ? AND gs.group_id = ? AND gs.effective_to IS NULL AND s.status = 'active'
       ORDER BY s.name ASC`,
    )
    .all(examId, teacherId, exam.group_id);

  res.json({exam, rows: students});
});

teacherRouter.post('/exams/:id/scores', requireTeacherScope('exams_manage'), (req, res) => {
  const {id: examId} = req.params;
  const {studentId, score, note} = req.body ?? {};
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const exam = db
    .prepare('SELECT id, max_score FROM exams WHERE id = ? AND teacher_id = ?')
    .get(examId, teacherId) as {id: string; max_score: number} | undefined;
  if (!exam) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الامتحان غير موجود.'});
    return;
  }

  if (!isFiniteNonNegative(score) || score > exam.max_score) {
    res.status(400).json({
      error: 'SCORE_OUT_OF_RANGE',
      message: `الدرجة يجب أن تكون بين 0 و ${exam.max_score}.`,
    });
    return;
  }

  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  db.prepare(
    `INSERT INTO exam_scores (id, teacher_id, exam_id, student_id, score, note, recorded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (exam_id, student_id)
     DO UPDATE SET score = excluded.score, note = excluded.note, recorded_by = excluded.recorded_by, updated_at = datetime('now')`,
  ).run(crypto.randomUUID(), teacherId, examId, studentId, score, note || null, req.auth!.userId);

  res.json({ok: true});
});

// Homework
teacherRouter.get('/homework', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const items = db
    .prepare(
      `SELECT h.*, g.name AS group_name
       FROM homework h JOIN groups g ON g.id = h.group_id
       WHERE h.teacher_id = ? ORDER BY h.due_date DESC`,
    )
    .all(teacherId);
  res.json({homework: items});
});

teacherRouter.post('/homework', requireTeacherScope('homework_manage'), (req, res) => {
  const {groupId, title, assignedDate, dueDate, description} = req.body ?? {};
  if (typeof groupId !== 'string' || typeof title !== 'string' || !title.trim()) {
    res.status(400).json({error: 'INVALID_HOMEWORK', message: 'يرجى تحديد المجموعة وعنوان الواجب.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const group = db
    .prepare('SELECT id FROM groups WHERE id = ? AND teacher_id = ?')
    .get(groupId, teacherId);
  if (!group) {
    res.status(404).json({error: 'NOT_FOUND', message: 'المجموعة غير موجودة.'});
    return;
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO homework (id, teacher_id, group_id, title, assigned_date, due_date, description, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    teacherId,
    groupId,
    title.trim(),
    assignedDate || cairoTodayDate(),
    dueDate || cairoTodayDate(),
    description || null,
    req.auth!.userId,
  );
  res.status(201).json({id});
});

teacherRouter.get('/homework/:id/submissions', (req, res) => {
  const {id: homeworkId} = req.params;
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const hw = db
    .prepare('SELECT * FROM homework WHERE id = ? AND teacher_id = ?')
    .get(homeworkId, teacherId) as {id: string; group_id: string} | undefined;
  if (!hw) {
    res.status(404).json({error: 'NOT_FOUND'});
    return;
  }
  const rows = db
    .prepare(
      `SELECT s.id AS student_id, s.name, s.numeric_code,
              COALESCE(hs.status, 'not_submitted') AS status, hs.note
       FROM group_students gs
       JOIN students s ON s.id = gs.student_id
       LEFT JOIN homework_submissions hs ON hs.homework_id = ? AND hs.student_id = s.id
       WHERE gs.teacher_id = ? AND gs.group_id = ? AND gs.effective_to IS NULL AND s.status = 'active'
       ORDER BY s.name ASC`,
    )
    .all(homeworkId, teacherId, hw.group_id);
  res.json({homework: hw, rows});
});

teacherRouter.post('/homework/:id/submissions', requireTeacherScope('homework_manage'), (req, res) => {
  const {id: homeworkId} = req.params;
  const {studentId, status, note} = req.body ?? {};
  if (typeof studentId !== 'string' || !['not_submitted', 'submitted', 'graded'].includes(status)) {
    res.status(400).json({error: 'INVALID_STATUS'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const hw = db
    .prepare('SELECT id FROM homework WHERE id = ? AND teacher_id = ?')
    .get(homeworkId, teacherId);
  if (!hw) {
    res.status(404).json({error: 'HOMEWORK_NOT_FOUND', message: 'الواجب غير موجود.'});
    return;
  }
  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'STUDENT_NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  db.prepare(
    `INSERT INTO homework_submissions (id, teacher_id, homework_id, student_id, status, note, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (homework_id, student_id)
     DO UPDATE SET status = excluded.status, note = excluded.note, updated_by = excluded.updated_by, updated_at = datetime('now')`,
  ).run(crypto.randomUUID(), teacherId, homeworkId, studentId, status, note || null, req.auth!.userId);
  res.json({ok: true});
});

// ============================================================================
// Assistants & Granular Permissions (Teacher Admin ONLY)
// ============================================================================
teacherRouter.get('/assistants', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'إدارة المساعدين متاحة للمعلم فقط.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const members = db
    .prepare(
      `SELECT tm.id AS member_id, tm.status, tm.created_at, u.id AS user_id, u.display_name, u.email, u.phone
       FROM tenant_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.teacher_id = ? AND tm.role = 'assistant'
       ORDER BY tm.created_at DESC`,
    )
    .all(teacherId) as Array<{member_id: string} & Record<string, unknown>>;

  const permsRows = db
    .prepare(
      `SELECT ap.member_id, ap.permission_key, ap.enabled
       FROM assistant_permissions ap
       JOIN tenant_members tm ON tm.id = ap.member_id
       WHERE tm.teacher_id = ?`,
    )
    .all(teacherId) as {member_id: string; permission_key: string; enabled: number}[];

  res.json({
    assistants: members.map((m) => {
      const permMap: Record<string, boolean> = {};
      for (const p of ALL_ASSISTANT_PERMISSIONS) permMap[p] = false;
      for (const row of permsRows) {
        if (row.member_id === m.member_id) permMap[row.permission_key] = row.enabled === 1;
      }
      return {...m, permissions: permMap};
    }),
  });
});

teacherRouter.post('/assistants', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'إضافة المساعدين متاحة للمعلم فقط.'});
    return;
  }
  const {displayName, email, password, phone, permissions = {}} = req.body ?? {};
  if (
    typeof displayName !== 'string' ||
    displayName.trim().length < 2 ||
    !isValidEmail(email) ||
    typeof password !== 'string' ||
    password.length < 8
  ) {
    res.status(400).json({error: 'INVALID_INPUT', message: 'يرجى إدخال الاسم والبريد وكلمة مرور 8 أحرف على الأقل.'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  try {
    const memberId = db.transaction(() => {
      const sub = assertActiveSubscriptionTx(db, teacherId);
      if (sub.max_assistants !== null) {
        const cntRow = db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM tenant_members WHERE teacher_id = ? AND role = 'assistant' AND status = 'active'",
          )
          .get(teacherId) as {cnt: number};
        if (cntRow.cnt >= sub.max_assistants) {
          throw new Error('LIMIT_REACHED_ASSISTANTS');
        }
      }

      const normEmail = email.trim().toLowerCase();
      if (db.prepare('SELECT id FROM users WHERE email = ?').get(normEmail)) {
        throw new Error('EMAIL_EXISTS');
      }

      const userId = crypto.randomUUID();
      const memId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO users (id, email, password_hash, display_name, phone, role, status)
         VALUES (?, ?, ?, ?, ?, 'assistant', 'active')`,
      ).run(userId, normEmail, hashPassword(password), displayName.trim(), phone || null);

      db.prepare(
        `INSERT INTO tenant_members (id, teacher_id, user_id, role, status)
         VALUES (?, ?, ?, 'assistant', 'active')`,
      ).run(memId, teacherId, userId);

      for (const key of ALL_ASSISTANT_PERMISSIONS) {
        const enabled = Boolean((permissions as Record<string, unknown>)[key]) ? 1 : 0;
        db.prepare(
          'INSERT INTO assistant_permissions (id, member_id, permission_key, enabled) VALUES (?, ?, ?, ?)',
        ).run(crypto.randomUUID(), memId, key, enabled);
      }

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        tenantId: teacherId,
        action: 'assistant_create',
        entity: 'tenant_members',
        entityId: memId,
      });
      return memId;
    })();
    res.status(201).json({memberId});
  } catch (err) {
    if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
      res.status(409).json({error: 'EMAIL_EXISTS', message: 'البريد الإلكتروني مسجل مسبقًا.'});
      return;
    }
    const mapped = mapLimitOrSubError(err);
    res.status(mapped.status).json(mapped);
  }
});

teacherRouter.patch('/assistants/:memberId', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'تعديل صلاحيات المساعد متاح للمعلم فقط.'});
    return;
  }
  const {memberId} = req.params;
  const {permissions, status} = req.body ?? {};
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const member = db
    .prepare("SELECT id, user_id FROM tenant_members WHERE id = ? AND teacher_id = ? AND role = 'assistant'")
    .get(memberId, teacherId) as {id: string; user_id: string} | undefined;
  if (!member) {
    res.status(404).json({error: 'NOT_FOUND', message: 'المساعد غير موجود.'});
    return;
  }

  db.transaction(() => {
    if (status === 'active' || status === 'suspended') {
      db.prepare('UPDATE tenant_members SET status = ? WHERE id = ?').run(status, memberId);
      db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, member.user_id);
    }
    if (permissions && typeof permissions === 'object') {
      for (const key of ALL_ASSISTANT_PERMISSIONS) {
        if (key in permissions) {
          const val = (permissions as Record<string, boolean>)[key] ? 1 : 0;
          db.prepare(
            `INSERT INTO assistant_permissions (id, member_id, permission_key, enabled)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (member_id, permission_key)
             DO UPDATE SET enabled = excluded.enabled, updated_at = datetime('now')`,
          ).run(crypto.randomUUID(), memberId, key, val);
        }
      }
    }
    writeAuditLog(db, {
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      tenantId: teacherId,
      action: 'assistant_permissions_update',
      entity: 'tenant_members',
      entityId: memberId,
      metadata: {status, permissions},
    });
  })();

  res.json({ok: true});
});

// ============================================================================
// WhatsApp Templates, Opt-In Consents & Manual Link Builder
// ============================================================================
const DEFAULT_WHATSAPP_TEMPLATES: Record<'attendance' | 'absence' | 'grades' | 'dues', string> = {
  attendance: 'السلام عليكم، تم تسجيل حضور الطالب {{student_name}} (كود {{student_code}}) في مجموعة {{group_name}} بتاريخ {{date}} الساعة {{time}}.',
  absence: 'السلام عليكم، نحيطكم علمًا بغياب الطالب {{student_name}} عن حصة {{group_name}} بتاريخ {{date}}. يرجى التواصل عند الحاجة.',
  grades: 'السلام عليكم، نتيجة الطالب {{student_name}} في {{exam_title}}: {{score}} من {{max_score}}.',
  dues: 'السلام عليكم، تنويه مالي بخصوص الطالب {{student_name}}: الرصيد المستحق الحالي {{balance}} ج.م. شكرًا لتعاونكم.',
};

teacherRouter.get('/whatsapp/templates', (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const rows = db
    .prepare('SELECT category, template_body FROM message_templates WHERE teacher_id = ?')
    .all(teacherId) as {category: keyof typeof DEFAULT_WHATSAPP_TEMPLATES; template_body: string}[];

  const templates = {...DEFAULT_WHATSAPP_TEMPLATES};
  for (const r of rows) templates[r.category] = r.template_body;
  res.json({templates});
});

teacherRouter.put('/whatsapp/templates', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'تعديل القوالب متاح للمعلم فقط.'});
    return;
  }
  const {category, templateBody} = req.body ?? {};
  if (!['attendance', 'absence', 'grades', 'dues'].includes(category) || typeof templateBody !== 'string') {
    res.status(400).json({error: 'INVALID_TEMPLATE'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  db.prepare(
    `INSERT INTO message_templates (id, teacher_id, category, template_body)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (teacher_id, category)
     DO UPDATE SET template_body = excluded.template_body, updated_at = datetime('now')`,
  ).run(crypto.randomUUID(), teacherId, category, templateBody);
  res.json({ok: true});
});

teacherRouter.get('/whatsapp/consents/:studentId', requireTeacherScope('whatsapp_prepare'), (req, res) => {
  const {studentId} = req.params;
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const rows = db
    .prepare("SELECT category, status, recorded_at FROM message_consents WHERE teacher_id = ? AND student_id = ? AND channel = 'whatsapp'")
    .all(teacherId, studentId) as {category: string; status: string; recorded_at: string}[];
  res.json({consents: rows});
});

teacherRouter.put('/whatsapp/consents/:studentId', requireTeacherScope('whatsapp_prepare'), (req, res) => {
  const {studentId} = req.params;
  const {category, status, source = 'guardian_request'} = req.body ?? {};
  if (
    !['attendance', 'absence', 'grades', 'dues'].includes(category) ||
    !['opted_in', 'opted_out'].includes(status)
  ) {
    res.status(400).json({error: 'INVALID_CONSENT'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const student = db
    .prepare('SELECT id FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId);
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  db.prepare(
    `INSERT INTO message_consents (id, teacher_id, student_id, channel, category, status, source)
     VALUES (?, ?, ?, 'whatsapp', ?, ?, ?)
     ON CONFLICT (student_id, channel, category)
     DO UPDATE SET status = excluded.status, source = excluded.source, recorded_at = datetime('now')`,
  ).run(crypto.randomUUID(), teacherId, studentId, category, status, source);
  res.json({ok: true});
});

teacherRouter.post('/whatsapp/prepare', requireTeacherScope('whatsapp_prepare'), (req, res) => {
  const {studentId, category, customText} = req.body ?? {};
  if (typeof studentId !== 'string' || !['attendance', 'absence', 'grades', 'dues'].includes(category)) {
    res.status(400).json({error: 'INVALID_INPUT'});
    return;
  }

  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const student = db
    .prepare('SELECT id, name, numeric_code, guardian_phone FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId) as
    | {id: string; name: string; numeric_code: string; guardian_phone: string | null}
    | undefined;
  if (!student || !student.guardian_phone) {
    res.status(400).json({error: 'NO_PHONE', message: 'لا يوجد رقم هاتف مسجل لولي أمر هذا الطالب.'});
    return;
  }

  const consent = db
    .prepare(
      "SELECT status FROM message_consents WHERE teacher_id = ? AND student_id = ? AND channel = 'whatsapp' AND category = ?",
    )
    .get(teacherId, studentId, category) as {status: string} | undefined;

  if (consent?.status === 'opted_out') {
    res.status(403).json({
      error: 'OPTED_OUT',
      message: 'طلب ولي الأمر إيقاف هذا النوع من الرسائل. يرجى احترام رغبته وعدم الإرسال.',
    });
    return;
  }

  const cleanDigits = student.guardian_phone.replace(/[^0-9]/g, '');
  const intlPhone = cleanDigits.startsWith('0') ? `2${cleanDigits}` : cleanDigits;

  let text: string;
  if (typeof customText === 'string' && customText.trim()) {
    text = customText.trim();
  } else {
    const savedTemplate = db
      .prepare('SELECT template_body FROM message_templates WHERE teacher_id = ? AND category = ?')
      .get(teacherId, category) as {template_body: string} | undefined;
    const rawTemplate =
      savedTemplate?.template_body ||
      DEFAULT_WHATSAPP_TEMPLATES[category as keyof typeof DEFAULT_WHATSAPP_TEMPLATES];

    const groups = db
      .prepare(
        `SELECT g.name FROM group_students gs
         JOIN groups g ON g.id = gs.group_id
         WHERE gs.teacher_id = ? AND gs.student_id = ? AND gs.effective_to IS NULL`,
      )
      .all(teacherId, studentId) as {name: string}[];
    const groupNames = groups.map((g) => g.name).join('، ') || '—';

    const balanceEgp = Math.max(0, getStudentBalancePiastres(db, teacherId, studentId) / 100);
    const latestExam = db
      .prepare(
        `SELECT e.title, es.score, e.max_score
         FROM exam_scores es
         JOIN exams e ON e.id = es.exam_id
         WHERE es.teacher_id = ? AND es.student_id = ?
         ORDER BY e.exam_date DESC, es.updated_at DESC
         LIMIT 1`,
      )
      .get(teacherId, studentId) as {title: string; score: number; max_score: number} | undefined;

    text = rawTemplate
      .replaceAll('{{student_name}}', student.name)
      .replaceAll('{{student_code}}', student.numeric_code)
      .replaceAll('{{group_name}}', groupNames)
      .replaceAll('{{balance}}', String(balanceEgp))
      .replaceAll('{{date}}', cairoTodayDate())
      .replaceAll('{{time}}', cairoNowTime())
      .replaceAll('{{exam_title}}', latestExam?.title ?? '—')
      .replaceAll('{{score}}', latestExam ? String(latestExam.score) : '—')
      .replaceAll('{{max_score}}', latestExam ? String(latestExam.max_score) : '—');
  }

  const url = `https://wa.me/${intlPhone}?text=${encodeURIComponent(text)}`;
  res.json({previewText: text, whatsappUrl: url});
});

// ============================================================================
// Guardian Portal One-Time Invites & Links
// ============================================================================
teacherRouter.get('/portal-invites', requireTeacherScope('portal_invites'), (req, res) => {
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const links = db
    .prepare(
      `SELECT gl.*, s.name AS student_name, s.numeric_code, u.display_name AS guardian_name, u.email AS guardian_email
       FROM guardian_links gl
       JOIN students s ON s.id = gl.student_id
       JOIN users u ON u.id = gl.guardian_user_id
       WHERE gl.teacher_id = ?
       ORDER BY gl.linked_at DESC`,
    )
    .all(teacherId);
  const invites = db
    .prepare(
      `SELECT pi.id, pi.student_id, s.name AS student_name, s.numeric_code, pi.expires_at, pi.redeemed_at, pi.revoked_at, pi.created_at
       FROM portal_invites pi
       JOIN students s ON s.id = pi.student_id
       WHERE pi.teacher_id = ?
       ORDER BY pi.created_at DESC
       LIMIT 100`,
    )
    .all(teacherId);
  res.json({links, invites});
});

teacherRouter.post('/portal-invites', requireTeacherScope('portal_invites'), (req, res) => {
  const {studentId, validHours = 48} = req.body ?? {};
  if (!isFinitePositive(validHours)) {
    res.status(400).json({error: 'INVALID_HOURS', message: 'مدة صلاحية الدعوة غير صالحة.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const student = db
    .prepare('SELECT id, name FROM students WHERE id = ? AND teacher_id = ?')
    .get(studentId, teacherId) as {id: string; name: string} | undefined;
  if (!student) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الطالب غير موجود.'});
    return;
  }

  // Generate 10-character readable one-time invite code (never derived from student numeric_code!)
  const rawCode = crypto.randomBytes(5).toString('hex').toUpperCase();
  const expiresAt = new Date(Date.now() + Math.max(1, validHours) * 3600_000).toISOString();
  const id = crypto.randomUUID();

  db.prepare(
    `INSERT INTO portal_invites (id, teacher_id, student_id, invite_code_hash, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, teacherId, studentId, hashOpaqueToken(rawCode), expiresAt, req.auth!.userId);

  writeAuditLog(db, {
    actorId: req.auth!.userId,
    actorRole: req.auth!.role,
    tenantId: teacherId,
    action: 'portal_invite_create',
    entity: 'portal_invites',
    entityId: id,
    metadata: {studentId},
  });

  res.status(201).json({id, inviteCode: rawCode, expiresAt});
});

teacherRouter.delete('/portal-links/:linkId', requireTeacherScope('portal_invites'), (req, res) => {
  const {linkId} = req.params;
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  if (!ensureActiveSub(db, teacherId, res)) return;

  const info = db
    .prepare("UPDATE guardian_links SET status = 'revoked', revoked_at = datetime('now') WHERE id = ? AND teacher_id = ?")
    .run(linkId, teacherId);
  if (info.changes === 0) {
    res.status(404).json({error: 'NOT_FOUND'});
    return;
  }
  res.json({ok: true});
});

// ============================================================================
// Tenant JSON Backup Export (Free-tier safety — always works read-only)
// ============================================================================
teacherRouter.get('/export/backup', (req, res) => {
  if (req.auth!.memberRole !== 'teacher_admin') {
    res.status(403).json({error: 'FORBIDDEN', message: 'تصدير النسخة الاحتياطية متاح للمعلم فقط.'});
    return;
  }
  const db = getDb();
  const teacherId = req.auth!.teacherId!;
  const backup = {
    exportedAt: new Date().toISOString(),
    teacherId,
    students: db.prepare('SELECT * FROM students WHERE teacher_id = ?').all(teacherId),
    studentQrTokens: db.prepare('SELECT id, student_id, is_active, issued_at, revoked_at FROM student_qr_tokens WHERE teacher_id = ?').all(teacherId),
    groups: db.prepare('SELECT * FROM groups WHERE teacher_id = ?').all(teacherId),
    groupSchedules: db.prepare('SELECT * FROM group_schedules WHERE teacher_id = ?').all(teacherId),
    groupStudents: db.prepare('SELECT * FROM group_students WHERE teacher_id = ?').all(teacherId),
    sessions: db.prepare('SELECT * FROM group_sessions WHERE teacher_id = ?').all(teacherId),
    attendance: db.prepare('SELECT * FROM attendance WHERE teacher_id = ?').all(teacherId),
    charges: db.prepare('SELECT * FROM student_charges WHERE teacher_id = ?').all(teacherId),
    payments: db.prepare('SELECT * FROM payments WHERE teacher_id = ?').all(teacherId),
    paymentAllocations: db.prepare('SELECT * FROM payment_allocations WHERE teacher_id = ?').all(teacherId),
    expenses: db.prepare('SELECT * FROM expenses WHERE teacher_id = ?').all(teacherId),
    dailyClosures: db.prepare('SELECT * FROM daily_closures WHERE teacher_id = ?').all(teacherId),
    exams: db.prepare('SELECT * FROM exams WHERE teacher_id = ?').all(teacherId),
    examScores: db.prepare('SELECT * FROM exam_scores WHERE teacher_id = ?').all(teacherId),
    homework: db.prepare('SELECT * FROM homework WHERE teacher_id = ?').all(teacherId),
    homeworkSubmissions: db.prepare('SELECT * FROM homework_submissions WHERE teacher_id = ?').all(teacherId),
    messageTemplates: db.prepare('SELECT * FROM message_templates WHERE teacher_id = ?').all(teacherId),
    messageConsents: db.prepare('SELECT * FROM message_consents WHERE teacher_id = ?').all(teacherId),
  };
  res.setHeader('Content-Disposition', `attachment; filename="faslawy-backup-${cairoTodayDate()}.json"`);
  res.json(backup);
});
