import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  if (process.env.FASLAWY_DB_PATH) {
    return process.env.FASLAWY_DB_PATH;
  }
  return path.resolve(process.cwd(), 'data', 'faslawy.local.db');
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dbPath = getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), {recursive: true});
  }

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }

  initSchema(db);
  dbInstance = db;
  return db;
}

export function resetDbForTests(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      phone TEXT,
      role TEXT NOT NULL CHECK (role IN ('super_admin', 'teacher_admin', 'assistant', 'guardian')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      center_name TEXT NOT NULL,
      subject TEXT,
      contact_phone TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tenant_members (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('teacher_admin', 'assistant')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (teacher_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS assistant_permissions (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES tenant_members(id) ON DELETE CASCADE,
      permission_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (member_id, permission_key)
    );

    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      price_egp_piastres INTEGER NOT NULL DEFAULT 0 CHECK (price_egp_piastres >= 0),
      duration_days INTEGER NOT NULL CHECK (duration_days > 0),
      max_students INTEGER,
      max_groups INTEGER,
      max_assistants INTEGER,
      max_monthly_exams INTEGER,
      is_public INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL UNIQUE REFERENCES teachers(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expiring_soon', 'expired', 'suspended')),
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      max_students INTEGER,
      max_groups INTEGER,
      max_assistants INTEGER,
      max_monthly_exams INTEGER,
      grace_expiry_notice_days INTEGER NOT NULL DEFAULT 7,
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS platform_payments (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
      subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
      amount_piastres INTEGER NOT NULL CHECK (amount_piastres >= 0),
      payment_method TEXT NOT NULL,
      reference TEXT,
      notes TEXT,
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      recorded_by TEXT NOT NULL REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      numeric_code TEXT NOT NULL,
      name TEXT NOT NULL,
      grade TEXT NOT NULL,
      guardian_phone TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (teacher_id, numeric_code),
      UNIQUE (id, teacher_id)
    );

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      subject TEXT,
      grade TEXT,
      capacity INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (id, teacher_id)
    );

    CREATE TABLE IF NOT EXISTS group_students (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      effective_from TEXT NOT NULL DEFAULT (datetime('now')),
      effective_to TEXT,
      created_by TEXT REFERENCES users(id),
      FOREIGN KEY (group_id, teacher_id) REFERENCES groups(id, teacher_id) ON DELETE CASCADE,
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_group_students_active
      ON group_students(group_id, student_id)
      WHERE effective_to IS NULL;

    CREATE TABLE IF NOT EXISTS group_schedules (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      grace_minutes INTEGER NOT NULL DEFAULT 15,
      FOREIGN KEY (group_id, teacher_id) REFERENCES groups(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_sessions (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      session_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      grace_minutes INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'completed', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (id, teacher_id),
      UNIQUE (teacher_id, group_id, session_date, start_time),
      FOREIGN KEY (group_id, teacher_id) REFERENCES groups(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_qr_tokens (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      token_value TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT,
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS card_templates (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL UNIQUE REFERENCES teachers(id) ON DELETE CASCADE,
      template_name TEXT NOT NULL DEFAULT 'القالب الافتراضي',
      asset_path TEXT,
      element_positions_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
      method TEXT NOT NULL CHECK (method IN ('qr', 'manual')),
      server_recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
      client_scanned_at TEXT,
      recorded_by TEXT NOT NULL REFERENCES users(id),
      note TEXT,
      UNIQUE (session_id, student_id),
      FOREIGN KEY (session_id, teacher_id) REFERENCES group_sessions(id, teacher_id) ON DELETE CASCADE,
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_charges (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      group_id TEXT,
      charge_type TEXT NOT NULL CHECK (charge_type IN ('monthly', 'session', 'booklet', 'exam_fee', 'other')),
      title TEXT NOT NULL,
      amount_piastres INTEGER NOT NULL CHECK (amount_piastres > 0),
      discount_piastres INTEGER NOT NULL DEFAULT 0 CHECK (discount_piastres >= 0 AND discount_piastres <= amount_piastres),
      due_date TEXT NOT NULL,
      period_label TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'paid', 'void')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (id, teacher_id),
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      amount_piastres INTEGER NOT NULL CHECK (amount_piastres <> 0),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other')),
      reference TEXT,
      notes TEXT,
      is_reversal INTEGER NOT NULL DEFAULT 0 CHECK (is_reversal IN (0, 1)),
      reversed_payment_id TEXT REFERENCES payments(id),
      reversal_reason TEXT,
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      recorded_by TEXT NOT NULL REFERENCES users(id),
      UNIQUE (id, teacher_id),
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      payment_id TEXT NOT NULL,
      charge_id TEXT NOT NULL,
      allocated_piastres INTEGER NOT NULL,
      FOREIGN KEY (payment_id, teacher_id) REFERENCES payments(id, teacher_id) ON DELETE CASCADE,
      FOREIGN KEY (charge_id, teacher_id) REFERENCES student_charges(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      amount_piastres INTEGER NOT NULL CHECK (amount_piastres > 0),
      expense_date TEXT NOT NULL,
      notes TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS daily_closures (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      closure_date TEXT NOT NULL,
      expected_piastres INTEGER NOT NULL,
      counted_piastres INTEGER NOT NULL CHECK (counted_piastres >= 0),
      difference_piastres INTEGER NOT NULL,
      notes TEXT,
      closed_by TEXT NOT NULL REFERENCES users(id),
      closed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (teacher_id, closure_date)
    );

    CREATE TABLE IF NOT EXISTS exams (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      title TEXT NOT NULL,
      exam_type TEXT NOT NULL CHECK (exam_type IN ('mcq', 'essay')),
      exam_date TEXT NOT NULL,
      max_score REAL NOT NULL CHECK (max_score > 0),
      notes TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (id, teacher_id),
      FOREIGN KEY (group_id, teacher_id) REFERENCES groups(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_scores (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      exam_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      score REAL NOT NULL CHECK (score >= 0),
      note TEXT,
      recorded_by TEXT NOT NULL REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (exam_id, student_id),
      FOREIGN KEY (exam_id, teacher_id) REFERENCES exams(id, teacher_id) ON DELETE CASCADE,
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS homework (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      title TEXT NOT NULL,
      assigned_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      description TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (id, teacher_id),
      FOREIGN KEY (group_id, teacher_id) REFERENCES groups(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS homework_submissions (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      homework_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_submitted' CHECK (status IN ('not_submitted', 'submitted', 'graded')),
      note TEXT,
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (homework_id, student_id),
      FOREIGN KEY (homework_id, teacher_id) REFERENCES homework(id, teacher_id) ON DELETE CASCADE,
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS portal_invites (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      invite_code_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      redeemed_at TEXT,
      redeemed_by TEXT REFERENCES users(id),
      revoked_at TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS guardian_links (
      id TEXT PRIMARY KEY,
      guardian_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
      linked_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT,
      UNIQUE (guardian_user_id, student_id),
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_templates (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK (category IN ('attendance', 'absence', 'grades', 'dues')),
      template_body TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (teacher_id, category)
    );

    CREATE TABLE IF NOT EXISTS message_consents (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      category TEXT NOT NULL CHECK (category IN ('attendance', 'absence', 'grades', 'dues')),
      status TEXT NOT NULL DEFAULT 'opted_in' CHECK (status IN ('opted_in', 'opted_out')),
      source TEXT NOT NULL DEFAULT 'guardian_request',
      recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (student_id, channel, category),
      FOREIGN KEY (student_id, teacher_id) REFERENCES students(id, teacher_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sync_actions (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      client_action_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      session_id TEXT,
      student_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('synced', 'conflict', 'rejected')),
      result_payload TEXT,
      processed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (teacher_id, client_action_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT REFERENCES users(id),
      actor_role TEXT,
      tenant_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT,
      reason TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT REFERENCES teachers(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_teachers_owner ON teachers(owner_user_id);
    CREATE INDEX IF NOT EXISTS idx_tenant_members_user ON tenant_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_tenant_members_teacher ON tenant_members(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_students_teacher_status ON students(teacher_id, status);
    CREATE INDEX IF NOT EXISTS idx_students_teacher_name ON students(teacher_id, name);
    CREATE INDEX IF NOT EXISTS idx_groups_teacher ON groups(teacher_id, status);
    CREATE INDEX IF NOT EXISTS idx_group_students_student ON group_students(teacher_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_teacher_date ON group_sessions(teacher_id, session_date DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_qr_active_student ON student_qr_tokens(student_id) WHERE is_active = 1;
    CREATE INDEX IF NOT EXISTS idx_attendance_teacher_session ON attendance(teacher_id, session_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_teacher_student ON attendance(teacher_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_charges_teacher_student ON student_charges(teacher_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_payments_teacher_paid_at ON payments(teacher_id, paid_at DESC);
    CREATE INDEX IF NOT EXISTS idx_expenses_teacher_date ON expenses(teacher_id, expense_date DESC);
    CREATE INDEX IF NOT EXISTS idx_exams_teacher_date ON exams(teacher_id, exam_date DESC);
    CREATE INDEX IF NOT EXISTS idx_guardian_links_user ON guardian_links(guardian_user_id, status);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
  `);
}

export function cairoTodayDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  const d = parts.find((p) => p.type === 'day')!.value;
  return `${y}-${m}-${d}`;
}

export function cairoNowTime(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const hh = parts.find((p) => p.type === 'hour')!.value;
  const mm = parts.find((p) => p.type === 'minute')!.value;
  return `${hh}:${mm}`;
}

export function cairoMonthPrefix(): string {
  return cairoTodayDate().slice(0, 7); // YYYY-MM
}

export function writeAuditLog(
  db: Database.Database,
  params: {
    actorId: string | null;
    actorRole: string | null;
    tenantId?: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  },
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, actor_role, tenant_id, action, entity, entity_id, reason, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    crypto.randomUUID(),
    params.actorId,
    params.actorRole,
    params.tenantId ?? null,
    params.action,
    params.entity,
    params.entityId ?? null,
    params.reason ?? null,
    params.metadata ? JSON.stringify(params.metadata) : null,
  );
}
