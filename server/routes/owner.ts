import crypto from 'node:crypto';
import {Router} from 'express';
import {
  authenticateRequest,
  hashPassword,
  isFiniteNonNegative,
  isFinitePositive,
  isOptionalLimit,
  isValidEmail,
  requireRole,
  setSessionCookie,
  signSessionToken,
} from '../auth.ts';
import {cairoMonthPrefix, getDb, writeAuditLog} from '../db.ts';

export const ownerRouter = Router();

const VALID_PAYMENT_METHODS = new Set(['cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other']);

ownerRouter.use(authenticateRequest, requireRole('super_admin'));

function computeSubscriptionDisplayStatus(sub: {status: string; ends_at: string; grace_expiry_notice_days: number}) {
  if (sub.status === 'suspended') return 'suspended';
  const endsMs = new Date(sub.ends_at).getTime();
  const nowMs = Date.now();
  if (sub.status === 'expired' || endsMs < nowMs) return 'expired';
  const noticeMs = (sub.grace_expiry_notice_days ?? 7) * 86400_000;
  if (endsMs - nowMs <= noticeMs) return 'expiring_soon';
  return 'active';
}

ownerRouter.get('/overview', (_req, res) => {
  const db = getDb();
  const teachers = db
    .prepare(
      `SELECT t.id, t.status AS teacher_status, s.status AS sub_status, s.ends_at, s.grace_expiry_notice_days
       FROM teachers t
       LEFT JOIN subscriptions s ON s.teacher_id = t.id`,
    )
    .all() as {
    id: string;
    teacher_status: string;
    sub_status: string | null;
    ends_at: string | null;
    grace_expiry_notice_days: number | null;
  }[];

  let activeCount = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  let suspendedCount = 0;

  for (const t of teachers) {
    if (t.teacher_status === 'suspended' || t.sub_status === 'suspended') {
      suspendedCount++;
    } else if (t.sub_status && t.ends_at) {
      const effective = computeSubscriptionDisplayStatus({
        status: t.sub_status,
        ends_at: t.ends_at,
        grace_expiry_notice_days: t.grace_expiry_notice_days ?? 7,
      });
      if (effective === 'active') activeCount++;
      else if (effective === 'expiring_soon') expiringSoonCount++;
      else if (effective === 'expired') expiredCount++;
      else suspendedCount++;
    }
  }

  const studentRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM students WHERE status = 'active'")
    .get() as {cnt: number};

  const monthPrefix = cairoMonthPrefix();
  const monthlyRevenueRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_piastres), 0) AS total
       FROM platform_payments
       WHERE substr(paid_at, 1, 7) = ?`,
    )
    .get(monthPrefix) as {total: number};

  const totalPlatformRevenueRow = db
    .prepare('SELECT COALESCE(SUM(amount_piastres), 0) AS total FROM platform_payments')
    .get() as {total: number};

  const growthRows = db
    .prepare(
      `SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS new_teachers
       FROM teachers
       GROUP BY substr(created_at, 1, 7)
       ORDER BY month ASC
       LIMIT 6`,
    )
    .all() as {month: string; new_teachers: number}[];

  res.json({
    kpis: {
      totalTeachers: teachers.length,
      activeSubscriptions: activeCount + expiringSoonCount,
      expiringSoonCount,
      expiredCount,
      suspendedCount,
      totalActiveStudentsPlatform: studentRow.cnt,
      monthlyPlatformRevenueEgp: monthlyRevenueRow.total / 100,
      totalPlatformRevenueEgp: totalPlatformRevenueRow.total / 100,
    },
    growthSeries: growthRows,
  });
});

// Plans CRUD
ownerRouter.get('/plans', (_req, res) => {
  const db = getDb();
  const plans = db.prepare('SELECT * FROM plans ORDER BY price_egp_piastres ASC').all() as {
    id: string;
    name: string;
    description: string | null;
    price_egp_piastres: number;
    duration_days: number;
    max_students: number | null;
    max_groups: number | null;
    max_assistants: number | null;
    max_monthly_exams: number | null;
    is_public: number;
    is_active: number;
    created_at: string;
  }[];
  res.json({
    plans: plans.map((p) => ({
      ...p,
      price_egp: p.price_egp_piastres / 100,
      is_public: p.is_public === 1,
      is_active: p.is_active === 1,
    })),
  });
});

ownerRouter.post('/plans', (req, res) => {
  const {
    name,
    description,
    priceEgp,
    durationDays,
    maxStudents,
    maxGroups,
    maxAssistants,
    maxMonthlyExams,
    isPublic = true,
  } = req.body ?? {};

  if (
    typeof name !== 'string' ||
    name.trim().length < 2 ||
    !isFinitePositive(durationDays) ||
    !isFiniteNonNegative(priceEgp) ||
    (maxStudents !== undefined && !isOptionalLimit(maxStudents)) ||
    (maxGroups !== undefined && !isOptionalLimit(maxGroups)) ||
    (maxAssistants !== undefined && !isOptionalLimit(maxAssistants)) ||
    (maxMonthlyExams !== undefined && !isOptionalLimit(maxMonthlyExams))
  ) {
    res.status(400).json({error: 'INVALID_PLAN', message: 'بيانات الباقة غير مكتملة أو غير صالحة.'});
    return;
  }

  const db = getDb();
  const id = crypto.randomUUID();
  try {
    db.prepare(
      `INSERT INTO plans (id, name, description, price_egp_piastres, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(
      id,
      name.trim(),
      description || null,
      Math.round(priceEgp * 100),
      Math.round(durationDays),
      maxStudents ?? null,
      maxGroups ?? null,
      maxAssistants ?? null,
      maxMonthlyExams ?? null,
      isPublic ? 1 : 0,
    );
    writeAuditLog(db, {
      actorId: req.auth!.userId,
      actorRole: 'super_admin',
      action: 'plan_create',
      entity: 'plans',
      entityId: id,
      metadata: {name: name.trim(), priceEgp, durationDays},
    });
    res.status(201).json({id});
  } catch {
    res.status(409).json({error: 'PLAN_EXISTS', message: 'يوجد باقة بهذا الاسم بالفعل.'});
  }
});

ownerRouter.patch('/plans/:id', (req, res) => {
  const {id} = req.params;
  const {
    name,
    description,
    priceEgp,
    durationDays,
    maxStudents,
    maxGroups,
    maxAssistants,
    maxMonthlyExams,
    isPublic,
    isActive,
  } = req.body ?? {};

  if (
    (priceEgp !== undefined && !isFiniteNonNegative(priceEgp)) ||
    (durationDays !== undefined && !isFinitePositive(durationDays)) ||
    (maxStudents !== undefined && !isOptionalLimit(maxStudents)) ||
    (maxGroups !== undefined && !isOptionalLimit(maxGroups)) ||
    (maxAssistants !== undefined && !isOptionalLimit(maxAssistants)) ||
    (maxMonthlyExams !== undefined && !isOptionalLimit(maxMonthlyExams))
  ) {
    res.status(400).json({error: 'INVALID_PLAN', message: 'قيم الباقة أو الحدود غير صالحة.'});
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({error: 'NOT_FOUND', message: 'الباقة غير موجودة.'});
    return;
  }

  try {
    db.prepare(
      `UPDATE plans
       SET name = COALESCE(?, name),
           description = COALESCE(?, description),
           price_egp_piastres = COALESCE(?, price_egp_piastres),
           duration_days = COALESCE(?, duration_days),
           max_students = ?,
           max_groups = ?,
           max_assistants = ?,
           max_monthly_exams = ?,
           is_public = COALESCE(?, is_public),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`,
    ).run(
      typeof name === 'string' && name.trim().length >= 2 ? name.trim() : null,
      description !== undefined ? description : null,
      isFiniteNonNegative(priceEgp) ? Math.round(priceEgp * 100) : null,
      isFinitePositive(durationDays) ? Math.round(durationDays) : null,
      maxStudents === undefined ? existing.max_students : maxStudents,
      maxGroups === undefined ? existing.max_groups : maxGroups,
      maxAssistants === undefined ? existing.max_assistants : maxAssistants,
      maxMonthlyExams === undefined ? existing.max_monthly_exams : maxMonthlyExams,
      typeof isPublic === 'boolean' ? (isPublic ? 1 : 0) : null,
      typeof isActive === 'boolean' ? (isActive ? 1 : 0) : null,
      id,
    );
  } catch {
    res.status(409).json({error: 'PLAN_EXISTS', message: 'يوجد باقة بهذا الاسم بالفعل.'});
    return;
  }

  writeAuditLog(db, {
    actorId: req.auth!.userId,
    actorRole: 'super_admin',
    action: 'plan_update',
    entity: 'plans',
    entityId: id,
  });

  res.json({ok: true});
});

// Teachers & Centers List with real usage stats
ownerRouter.get('/teachers', (req, res) => {
  const db = getDb();
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
  const monthPrefix = cairoMonthPrefix();

  const rows = db
    .prepare(
      `SELECT
         t.id, t.center_name, t.subject, t.contact_phone, t.status AS teacher_status, t.created_at,
         u.id AS owner_user_id, u.display_name, u.email, u.phone AS user_phone,
         s.id AS subscription_id, s.plan_id, s.status AS sub_status, s.starts_at, s.ends_at,
         s.max_students, s.max_groups, s.max_assistants, s.max_monthly_exams, s.grace_expiry_notice_days,
         p.name AS plan_name,
         (SELECT COUNT(*) FROM students st WHERE st.teacher_id = t.id AND st.status = 'active') AS students_count,
         (SELECT COUNT(*) FROM groups g WHERE g.teacher_id = t.id AND g.status = 'active') AS groups_count,
         (SELECT COUNT(*) FROM tenant_members tm WHERE tm.teacher_id = t.id AND tm.role = 'assistant' AND tm.status = 'active') AS assistants_count,
         (SELECT COUNT(*) FROM exams ex WHERE ex.teacher_id = t.id AND substr(ex.created_at, 1, 7) = ?) AS monthly_exams_count
       FROM teachers t
       JOIN users u ON u.id = t.owner_user_id
       LEFT JOIN subscriptions s ON s.teacher_id = t.id
       LEFT JOIN plans p ON p.id = s.plan_id
       ORDER BY t.created_at DESC`,
    )
    .all(monthPrefix) as Array<
    Record<string, unknown> & {
      display_name: string;
      center_name: string;
      email: string;
      subject: string | null;
      teacher_status: string;
      sub_status: string | null;
      ends_at: string | null;
      grace_expiry_notice_days: number | null;
    }
  >;

  const formatted = rows
    .map((r) => {
      const effectiveStatus =
        r.teacher_status === 'suspended'
          ? 'suspended'
          : r.sub_status && r.ends_at
            ? computeSubscriptionDisplayStatus({
                status: String(r.sub_status),
                ends_at: String(r.ends_at),
                grace_expiry_notice_days: Number(r.grace_expiry_notice_days ?? 7),
              })
            : 'expired';
      return {
        ...r,
        effective_status: effectiveStatus,
      };
    })
    .filter((r) => {
      if (statusFilter !== 'all' && r.effective_status !== statusFilter) return false;
      if (!search) return true;
      return (
        String(r.display_name).toLowerCase().includes(search) ||
        String(r.center_name).toLowerCase().includes(search) ||
        String(r.email).toLowerCase().includes(search) ||
        String(r.subject || '').toLowerCase().includes(search)
      );
    });

  res.json({teachers: formatted});
});

// Create Teacher Account + Independent Tenant + Subscription
ownerRouter.post('/teachers', (req, res) => {
  const {
    displayName,
    email,
    password,
    phone,
    centerName,
    subject,
    planId,
    durationDaysOverride,
    maxStudentsOverride,
    maxGroupsOverride,
    maxAssistantsOverride,
    maxMonthlyExamsOverride,
    initialPaymentEgp,
    paymentMethod = 'cash',
  } = req.body ?? {};

  if (
    typeof displayName !== 'string' ||
    displayName.trim().length < 2 ||
    !isValidEmail(email) ||
    typeof password !== 'string' ||
    password.length < 8 ||
    typeof centerName !== 'string' ||
    centerName.trim().length < 2 ||
    typeof planId !== 'string' ||
    (durationDaysOverride !== undefined && !isFinitePositive(durationDaysOverride)) ||
    (initialPaymentEgp !== undefined && !isFiniteNonNegative(initialPaymentEgp)) ||
    (maxStudentsOverride !== undefined && !isOptionalLimit(maxStudentsOverride)) ||
    (maxGroupsOverride !== undefined && !isOptionalLimit(maxGroupsOverride)) ||
    (maxAssistantsOverride !== undefined && !isOptionalLimit(maxAssistantsOverride)) ||
    (maxMonthlyExamsOverride !== undefined && !isOptionalLimit(maxMonthlyExamsOverride)) ||
    !VALID_PAYMENT_METHODS.has(String(paymentMethod))
  ) {
    res.status(400).json({
      error: 'INVALID_INPUT',
      message: 'يرجى استيفاء اسم المعلم والبريد وكلمة المرور (8 أحرف) واسم السنتر والباقة بقيم صحيحة.',
    });
    return;
  }

  const db = getDb();
  try {
    const created = db.transaction(() => {
      const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(planId) as
        | {
            id: string;
            duration_days: number;
            max_students: number | null;
            max_groups: number | null;
            max_assistants: number | null;
            max_monthly_exams: number | null;
          }
        | undefined;
      if (!plan) throw new Error('PLAN_NOT_FOUND');

      const normEmail = email.trim().toLowerCase();
      const dup = db.prepare('SELECT id FROM users WHERE email = ?').get(normEmail);
      if (dup) throw new Error('EMAIL_EXISTS');

      const userId = crypto.randomUUID();
      const teacherId = crypto.randomUUID();
      const memberId = crypto.randomUUID();
      const subId = crypto.randomUUID();

      db.prepare(
        `INSERT INTO users (id, email, password_hash, display_name, phone, role, status)
         VALUES (?, ?, ?, ?, ?, 'teacher_admin', 'active')`,
      ).run(userId, normEmail, hashPassword(password), displayName.trim(), phone || null);

      db.prepare(
        `INSERT INTO teachers (id, owner_user_id, center_name, subject, contact_phone, status, created_by)
         VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      ).run(teacherId, userId, centerName.trim(), subject || null, phone || null, req.auth!.userId);

      db.prepare(
        `INSERT INTO tenant_members (id, teacher_id, user_id, role, status)
         VALUES (?, ?, ?, 'teacher_admin', 'active')`,
      ).run(memberId, teacherId, userId);

      const days = isFinitePositive(durationDaysOverride)
        ? Math.round(durationDaysOverride)
        : plan.duration_days;
      const startsAt = new Date();
      const endsAt = new Date(startsAt.getTime() + days * 86400_000);

      db.prepare(
        `INSERT INTO subscriptions (
           id, teacher_id, plan_id, status, starts_at, ends_at,
           max_students, max_groups, max_assistants, max_monthly_exams, updated_by
         ) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        subId,
        teacherId,
        plan.id,
        startsAt.toISOString(),
        endsAt.toISOString(),
        maxStudentsOverride === undefined ? plan.max_students : maxStudentsOverride,
        maxGroupsOverride === undefined ? plan.max_groups : maxGroupsOverride,
        maxAssistantsOverride === undefined ? plan.max_assistants : maxAssistantsOverride,
        maxMonthlyExamsOverride === undefined ? plan.max_monthly_exams : maxMonthlyExamsOverride,
        req.auth!.userId,
      );

      // Default card template for the new teacher
      db.prepare(
        `INSERT INTO card_templates (id, teacher_id, template_name, element_positions_json)
         VALUES (?, ?, 'القالب الافتراضي', ?)`,
      ).run(
        crypto.randomUUID(),
        teacherId,
        JSON.stringify({
          name: {x: 50, y: 24, fontSize: 18, color: '#FFFFFF', align: 'center'},
          code: {x: 50, y: 84, fontSize: 14, color: '#073D32', align: 'center'},
          group: {x: 50, y: 34, fontSize: 13, color: '#EAF4EF', align: 'center'},
          qr: {x: 50, y: 57, size: 36},
        }),
      );

      if (isFinitePositive(initialPaymentEgp)) {
        db.prepare(
          `INSERT INTO platform_payments (id, teacher_id, subscription_id, amount_piastres, payment_method, notes, recorded_by)
           VALUES (?, ?, ?, ?, ?, 'اشتراك أولي عند إنشاء الحساب', ?)`,
        ).run(
          crypto.randomUUID(),
          teacherId,
          subId,
          Math.round(initialPaymentEgp * 100),
          paymentMethod,
          req.auth!.userId,
        );
      }

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: 'super_admin',
        tenantId: teacherId,
        action: 'teacher_create',
        entity: 'teachers',
        entityId: teacherId,
        metadata: {centerName: centerName.trim(), planId: plan.id},
      });

      return {teacherId, userId, subId};
    })();

    res.status(201).json(created);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UNKNOWN';
    if (msg === 'EMAIL_EXISTS') {
      res.status(409).json({error: msg, message: 'البريد الإلكتروني مسجل مسبقًا.'});
      return;
    }
    if (msg === 'PLAN_NOT_FOUND') {
      res.status(400).json({error: msg, message: 'الباقة المختارة غير موجودة.'});
      return;
    }
    res.status(500).json({error: 'CREATE_FAILED', message: 'تعذر إنشاء حساب المعلم.'});
  }
});

// Update Teacher Limits / Status (Audited, preserves historical data)
ownerRouter.patch('/teachers/:id', (req, res) => {
  const {id} = req.params;
  const {
    status,
    planId,
    maxStudents,
    maxGroups,
    maxAssistants,
    maxMonthlyExams,
    endsAt,
    reason,
  } = req.body ?? {};

  if (typeof reason !== 'string' || !reason.trim()) {
    res.status(400).json({
      error: 'REASON_REQUIRED',
      message: 'يرجى كتابة سبب التعديل لتسجيله في سجل التدقيق.',
    });
    return;
  }

  if (
    (status !== undefined && status !== 'active' && status !== 'suspended') ||
    (maxStudents !== undefined && !isOptionalLimit(maxStudents)) ||
    (maxGroups !== undefined && !isOptionalLimit(maxGroups)) ||
    (maxAssistants !== undefined && !isOptionalLimit(maxAssistants)) ||
    (maxMonthlyExams !== undefined && !isOptionalLimit(maxMonthlyExams)) ||
    (endsAt !== undefined && (typeof endsAt !== 'string' || Number.isNaN(new Date(endsAt).getTime())))
  ) {
    res.status(400).json({
      error: 'INVALID_INPUT',
      message: 'قيم الحدود أو تاريخ الانتهاء غير صالحة.',
    });
    return;
  }

  const db = getDb();
  try {
    db.transaction(() => {
      const existing = db
        .prepare(
          `SELECT t.id, t.status AS teacher_status, s.id AS sub_id, s.status AS sub_status,
                  s.plan_id, s.max_students, s.max_groups, s.max_assistants, s.max_monthly_exams, s.ends_at
           FROM teachers t
           JOIN subscriptions s ON s.teacher_id = t.id
           WHERE t.id = ?`,
        )
        .get(id) as Record<string, unknown> | undefined;

      if (!existing) throw new Error('NOT_FOUND');

      if (typeof planId === 'string' && planId.trim()) {
        const plan = db.prepare('SELECT id FROM plans WHERE id = ?').get(planId.trim());
        if (!plan) throw new Error('PLAN_NOT_FOUND');
      }

      if (status === 'suspended' || status === 'active') {
        db.prepare("UPDATE teachers SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
          status,
          id,
        );
        db.prepare(
          "UPDATE subscriptions SET status = ?, updated_by = ?, updated_at = datetime('now') WHERE teacher_id = ?",
        ).run(status, req.auth!.userId, id);
      }

      const normalizedEndsAt =
        typeof endsAt === 'string' && endsAt ? new Date(endsAt).toISOString() : null;

      db.prepare(
        `UPDATE subscriptions
         SET plan_id = COALESCE(?, plan_id),
             max_students = ?,
             max_groups = ?,
             max_assistants = ?,
             max_monthly_exams = ?,
             ends_at = COALESCE(?, ends_at),
             updated_by = ?,
             updated_at = datetime('now')
         WHERE teacher_id = ?`,
      ).run(
        typeof planId === 'string' && planId.trim() ? planId.trim() : null,
        maxStudents === undefined ? existing.max_students : maxStudents,
        maxGroups === undefined ? existing.max_groups : maxGroups,
        maxAssistants === undefined ? existing.max_assistants : maxAssistants,
        maxMonthlyExams === undefined ? existing.max_monthly_exams : maxMonthlyExams,
        normalizedEndsAt,
        req.auth!.userId,
        id,
      );

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: 'super_admin',
        tenantId: id,
        action: 'teacher_limits_or_status_update',
        entity: 'subscriptions',
        entityId: String(existing.sub_id),
        reason: reason.trim(),
        metadata: {
          before: {
            status: existing.sub_status,
            max_students: existing.max_students,
            max_groups: existing.max_groups,
            max_assistants: existing.max_assistants,
            max_monthly_exams: existing.max_monthly_exams,
            ends_at: existing.ends_at,
          },
          after: {status, planId, maxStudents, maxGroups, maxAssistants, maxMonthlyExams, endsAt},
        },
      });
    })();

    res.json({ok: true});
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN';
    if (code === 'NOT_FOUND') {
      res.status(404).json({error: 'NOT_FOUND', message: 'حساب المعلم غير موجود.'});
      return;
    }
    if (code === 'PLAN_NOT_FOUND') {
      res.status(400).json({error: 'PLAN_NOT_FOUND', message: 'الباقة المختارة غير موجودة.'});
      return;
    }
    res.status(500).json({error: 'UPDATE_FAILED', message: 'تعذر تحديث بيانات الاشتراك.'});
  }
});

// Renew / Extend Subscription + Optional Platform Payment
ownerRouter.post('/teachers/:id/renew', (req, res) => {
  const {id} = req.params;
  const {extendDays, amountEgp, paymentMethod = 'cash', reference, notes} = req.body ?? {};
  if (
    !isFinitePositive(extendDays) ||
    (amountEgp !== undefined && !isFiniteNonNegative(amountEgp)) ||
    !VALID_PAYMENT_METHODS.has(String(paymentMethod))
  ) {
    res.status(400).json({error: 'INVALID_DAYS', message: 'يرجى تحديد عدد أيام ومبلغ صحيحين.'});
    return;
  }

  const db = getDb();
  try {
    const newEndsAt = db.transaction(() => {
      const sub = db
        .prepare('SELECT id, ends_at FROM subscriptions WHERE teacher_id = ?')
        .get(id) as {id: string; ends_at: string} | undefined;
      if (!sub) throw new Error('NOT_FOUND');

      const baseTime = Math.max(Date.now(), new Date(sub.ends_at).getTime());
      const nextEnds = new Date(baseTime + Math.round(extendDays) * 86400_000).toISOString();

      db.prepare("UPDATE teachers SET status = 'active', updated_at = datetime('now') WHERE id = ?").run(id);
      db.prepare(
        "UPDATE subscriptions SET status = 'active', ends_at = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(nextEnds, req.auth!.userId, sub.id);

      if (isFinitePositive(amountEgp)) {
        db.prepare(
          `INSERT INTO platform_payments (id, teacher_id, subscription_id, amount_piastres, payment_method, reference, notes, recorded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          crypto.randomUUID(),
          id,
          sub.id,
          Math.round(amountEgp * 100),
          paymentMethod,
          reference || null,
          notes || 'تجديد اشتراك',
          req.auth!.userId,
        );
      }

      writeAuditLog(db, {
        actorId: req.auth!.userId,
        actorRole: 'super_admin',
        tenantId: id,
        action: 'subscription_renew',
        entity: 'subscriptions',
        entityId: sub.id,
        reason: notes || 'تجديد باقة',
        metadata: {extendDays, nextEnds, amountEgp: amountEgp ?? 0},
      });

      return nextEnds;
    })();

    res.json({ok: true, endsAt: newEndsAt});
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({error: 'NOT_FOUND', message: 'الاشتراك غير موجود.'});
      return;
    }
    res.status(500).json({error: 'RENEW_FAILED', message: 'تعذر تجديد الاشتراك.'});
  }
});

ownerRouter.get('/platform-payments', (_req, res) => {
  const db = getDb();
  const payments = db
    .prepare(
      `SELECT pp.*, t.center_name, u.display_name AS teacher_name
       FROM platform_payments pp
       JOIN teachers t ON t.id = pp.teacher_id
       JOIN users u ON u.id = t.owner_user_id
       ORDER BY pp.paid_at DESC
       LIMIT 200`,
    )
    .all() as Array<Record<string, unknown>>;

  res.json({
    payments: payments.map((p) => ({
      ...p,
      amount_egp: Number(p.amount_piastres) / 100,
    })),
  });
});

ownerRouter.get('/audit-logs', (_req, res) => {
  const db = getDb();
  const logs = db
    .prepare(
      `SELECT al.*, u.display_name AS actor_name, t.center_name
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_id
       LEFT JOIN teachers t ON t.id = al.tenant_id
       ORDER BY al.created_at DESC
       LIMIT 200`,
    )
    .all();
  res.json({logs});
});

// Audited, temporary Support Impersonation (NO password exposure!)
ownerRouter.post('/support-session/start', (req, res) => {
  const {teacherId, reason} = req.body ?? {};
  if (typeof teacherId !== 'string' || typeof reason !== 'string' || reason.trim().length < 4) {
    res.status(400).json({
      error: 'REASON_REQUIRED',
      message: 'يجب تحديد المعلم وكتابة سبب جلسة الدعم قبل الدخول المساند.',
    });
    return;
  }

  const db = getDb();
  const teacher = db
    .prepare('SELECT id, center_name, owner_user_id FROM teachers WHERE id = ?')
    .get(teacherId) as {id: string; center_name: string; owner_user_id: string} | undefined;
  if (!teacher) {
    res.status(404).json({error: 'NOT_FOUND', message: 'حساب المعلم غير موجود.'});
    return;
  }

  const expiresAt = Date.now() + 30 * 60 * 1000;
  const startedAt = new Date().toISOString();

  writeAuditLog(db, {
    actorId: req.auth!.userId,
    actorRole: 'super_admin',
    tenantId: teacher.id,
    action: 'support_session_start',
    entity: 'teachers',
    entityId: teacher.id,
    reason: reason.trim(),
    metadata: {expiresAt},
  });

  // Notify teacher transparently that support session occurred
  db.prepare(
    `INSERT INTO notifications (id, user_id, tenant_id, title, body)
     VALUES (?, ?, ?, 'دخول دعم فني من إدارة المنصة', ?)`,
  ).run(
    crypto.randomUUID(),
    teacher.owner_user_id,
    teacher.id,
    `بدأ مالك المنصة جلسة دعم مؤقتة للسبب: ${reason.trim()}`,
  );

  const token = signSessionToken({
    uid: req.auth!.userId,
    role: 'super_admin',
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    support: {
      teacherId: teacher.id,
      reason: reason.trim(),
      startedAt,
      expiresAt,
    },
  });
  setSessionCookie(res, token);

  res.json({
    token,
    supportSession: {
      active: true,
      teacherId: teacher.id,
      centerName: teacher.center_name,
      reason: reason.trim(),
      expiresAt,
    },
  });
});

ownerRouter.post('/support-session/end', (req, res) => {
  const db = getDb();
  if (req.auth?.supportSession) {
    writeAuditLog(db, {
      actorId: req.auth.userId,
      actorRole: 'super_admin',
      tenantId: req.auth.supportSession.teacherId,
      action: 'support_session_end',
      entity: 'teachers',
      entityId: req.auth.supportSession.teacherId,
    });
  }

  const token = signSessionToken({
    uid: req.auth!.userId,
    role: 'super_admin',
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  setSessionCookie(res, token);
  res.json({token, supportSession: null});
});
