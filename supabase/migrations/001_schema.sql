-- ============================================================================
-- FASLAWY v2.0 — Complete PostgreSQL Schema (New Supabase Project Only)
-- Timezone reference for reporting & monthly limits: Asia/Cairo
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Profiles (linked 1:1 to auth.users; NEVER stores manual passwords)
CREATE TABLE IF NOT EXISTS public.profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) >= 2),
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'teacher_admin', 'assistant', 'guardian')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Teachers / Educational Centers (Tenant root)
CREATE TABLE IF NOT EXISTS public.teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  center_name TEXT NOT NULL,
  subject TEXT,
  contact_phone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  created_by UUID REFERENCES public.profiles(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_teachers_owner ON public.teachers(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_teachers_status ON public.teachers(status);

-- 3. Tenant Members (Links teacher_admin & assistants to a single teacher_id)
CREATE TABLE IF NOT EXISTS public.tenant_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('teacher_admin', 'assistant')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_members_user ON public.tenant_members(user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_members_teacher ON public.tenant_members(teacher_id);

-- 4. Granular Assistant Permissions (Denied by default)
CREATE TABLE IF NOT EXISTS public.assistant_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.tenant_members(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL CHECK (permission_key IN (
    'attendance_scan',
    'attendance_edit',
    'students_manage',
    'groups_manage',
    'finance_collect',
    'finance_expenses',
    'finance_daily_close',
    'finance_profit_reports',
    'exams_manage',
    'homework_manage',
    'whatsapp_prepare',
    'portal_invites'
  )),
  enabled BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (member_id, permission_key)
);

-- 5. Plans & Subscriptions (Controlled exclusively by Super Admin)
CREATE TABLE IF NOT EXISTS public.plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  price_egp NUMERIC(12, 2) NOT NULL CHECK (price_egp >= 0),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  max_students INTEGER CHECK (max_students IS NULL OR max_students >= 0),
  max_groups INTEGER CHECK (max_groups IS NULL OR max_groups >= 0),
  max_assistants INTEGER CHECK (max_assistants IS NULL OR max_assistants >= 0),
  max_monthly_exams INTEGER CHECK (max_monthly_exams IS NULL OR max_monthly_exams >= 0),
  is_public BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL UNIQUE REFERENCES public.teachers(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expiring_soon', 'expired', 'suspended')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at TIMESTAMPTZ NOT NULL,
  max_students INTEGER CHECK (max_students IS NULL OR max_students >= 0),
  max_groups INTEGER CHECK (max_groups IS NULL OR max_groups >= 0),
  max_assistants INTEGER CHECK (max_assistants IS NULL OR max_assistants >= 0),
  max_monthly_exams INTEGER CHECK (max_monthly_exams IS NULL OR max_monthly_exams >= 0),
  grace_expiry_notice_days INTEGER NOT NULL DEFAULT 7,
  updated_by UUID REFERENCES public.profiles(user_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_ends_at ON public.subscriptions(ends_at);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.subscriptions(status);

-- 6. Platform Revenue (STRICTLY separated from teachers' student fees)
CREATE TABLE IF NOT EXISTS public.platform_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE RESTRICT,
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE RESTRICT,
  amount_egp NUMERIC(12, 2) NOT NULL CHECK (amount_egp >= 0),
  payment_method TEXT NOT NULL,
  reference TEXT,
  notes TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by UUID NOT NULL REFERENCES public.profiles(user_id)
);

CREATE INDEX IF NOT EXISTS idx_platform_payments_teacher ON public.platform_payments(teacher_id, paid_at DESC);

-- 7. Students (Preserves leading zeros via TEXT numeric_code)
CREATE TABLE IF NOT EXISTS public.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  numeric_code TEXT NOT NULL CHECK (numeric_code ~ '^[0-9]+$'),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  grade TEXT NOT NULL,
  guardian_phone TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(user_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, numeric_code),
  UNIQUE (id, teacher_id)
);

CREATE INDEX IF NOT EXISTS idx_students_teacher_status ON public.students(teacher_id, status);
CREATE INDEX IF NOT EXISTS idx_students_teacher_name ON public.students(teacher_id, name);

-- 8. Groups & Many-to-Many Group Enrollments
CREATE TABLE IF NOT EXISTS public.groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  subject TEXT,
  grade TEXT,
  capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, teacher_id)
);

CREATE INDEX IF NOT EXISTS idx_groups_teacher ON public.groups(teacher_id, status);

CREATE TABLE IF NOT EXISTS public.group_students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  group_id UUID NOT NULL,
  student_id UUID NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(user_id),
  FOREIGN KEY (group_id, teacher_id) REFERENCES public.groups(id, teacher_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_group_students_active
  ON public.group_students(group_id, student_id)
  WHERE effective_to IS NULL;

CREATE INDEX IF NOT EXISTS idx_group_students_student ON public.group_students(teacher_id, student_id);

-- 9. Schedules & Concrete Class Sessions
CREATE TABLE IF NOT EXISTS public.group_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  group_id UUID NOT NULL,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  grace_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes >= 0),
  FOREIGN KEY (group_id, teacher_id) REFERENCES public.groups(id, teacher_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.group_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  group_id UUID NOT NULL,
  session_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  grace_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes >= 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, teacher_id),
  UNIQUE (teacher_id, group_id, session_date, start_time),
  FOREIGN KEY (group_id, teacher_id) REFERENCES public.groups(id, teacher_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_teacher_date ON public.group_sessions(teacher_id, session_date DESC);

-- 10. Opaque QR Tokens (Random non-guessable token, revocable, zero PII)
CREATE TABLE IF NOT EXISTS public.student_qr_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  student_id UUID NOT NULL,
  token_value TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_qr_active_student
  ON public.student_qr_tokens(student_id)
  WHERE is_active = true;

-- 11. Card Templates (Relative percentage coordinates)
CREATE TABLE IF NOT EXISTS public.card_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL UNIQUE REFERENCES public.teachers(id) ON DELETE CASCADE,
  template_name TEXT NOT NULL DEFAULT 'القالب الافتراضي',
  asset_path TEXT,
  element_positions JSONB NOT NULL DEFAULT '{
    "name": {"x": 50, "y": 24, "fontSize": 18, "color": "#FFFFFF", "align": "center"},
    "code": {"x": 50, "y": 82, "fontSize": 14, "color": "#073D32", "align": "center"},
    "group": {"x": 50, "y": 34, "fontSize": 13, "color": "#EAF4EF", "align": "center"},
    "qr": {"x": 50, "y": 56, "size": 36}
  }'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. Attendance (Strict UNIQUE (session_id, student_id) prevents double scanning)
CREATE TABLE IF NOT EXISTS public.attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  session_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  method TEXT NOT NULL CHECK (method IN ('qr', 'manual')),
  server_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_scanned_at TIMESTAMPTZ,
  recorded_by UUID NOT NULL REFERENCES public.profiles(user_id),
  note TEXT,
  UNIQUE (session_id, student_id),
  FOREIGN KEY (session_id, teacher_id) REFERENCES public.group_sessions(id, teacher_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attendance_teacher_session ON public.attendance(teacher_id, session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_teacher_student ON public.attendance(teacher_id, student_id);

-- 13. Student Financial Ledger (Immutable — reversals only, no silent deletion)
CREATE TABLE IF NOT EXISTS public.student_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  student_id UUID NOT NULL,
  group_id UUID,
  charge_type TEXT NOT NULL CHECK (charge_type IN ('monthly', 'session', 'booklet', 'exam_fee', 'other')),
  title TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0 AND discount_amount <= amount),
  due_date DATE NOT NULL,
  period_label TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'paid', 'void')),
  created_by UUID NOT NULL REFERENCES public.profiles(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, teacher_id),
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_charges_teacher_student ON public.student_charges(teacher_id, student_id, status);

CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  student_id UUID NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount <> 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other')),
  reference TEXT,
  notes TEXT,
  is_reversal BOOLEAN NOT NULL DEFAULT false,
  reversed_payment_id UUID REFERENCES public.payments(id),
  reversal_reason TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by UUID NOT NULL REFERENCES public.profiles(user_id),
  UNIQUE (id, teacher_id),
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_payments_teacher_paid_at ON public.payments(teacher_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS public.payment_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  payment_id UUID NOT NULL,
  charge_id UUID NOT NULL,
  allocated_amount NUMERIC(12, 2) NOT NULL CHECK (allocated_amount <> 0),
  FOREIGN KEY (payment_id, teacher_id) REFERENCES public.payments(id, teacher_id) ON DELETE CASCADE,
  FOREIGN KEY (charge_id, teacher_id) REFERENCES public.student_charges(id, teacher_id) ON DELETE CASCADE
);

-- 14. Teacher Center Expenses & Daily Cash Closures
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_teacher_date ON public.expenses(teacher_id, expense_date DESC);

CREATE TABLE IF NOT EXISTS public.daily_closures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  closure_date DATE NOT NULL,
  expected_cash NUMERIC(12, 2) NOT NULL,
  counted_cash NUMERIC(12, 2) NOT NULL CHECK (counted_cash >= 0),
  difference NUMERIC(12, 2) NOT NULL,
  notes TEXT,
  closed_by UUID NOT NULL REFERENCES public.profiles(user_id),
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, closure_date)
);

-- 15. Exams (MCQ & Essay records ONLY — no question bank), Scores, Homework
CREATE TABLE IF NOT EXISTS public.exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  group_id UUID NOT NULL,
  title TEXT NOT NULL,
  exam_type TEXT NOT NULL CHECK (exam_type IN ('mcq', 'essay')),
  exam_date DATE NOT NULL,
  max_score NUMERIC(8, 2) NOT NULL CHECK (max_score > 0),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, teacher_id),
  FOREIGN KEY (group_id, teacher_id) REFERENCES public.groups(id, teacher_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_exams_teacher_date ON public.exams(teacher_id, exam_date DESC);

CREATE TABLE IF NOT EXISTS public.exam_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  exam_id UUID NOT NULL,
  student_id UUID NOT NULL,
  score NUMERIC(8, 2) NOT NULL CHECK (score >= 0),
  note TEXT,
  recorded_by UUID NOT NULL REFERENCES public.profiles(user_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, student_id),
  FOREIGN KEY (exam_id, teacher_id) REFERENCES public.exams(id, teacher_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.homework (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  group_id UUID NOT NULL,
  title TEXT NOT NULL,
  assigned_date DATE NOT NULL,
  due_date DATE NOT NULL,
  description TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, teacher_id),
  FOREIGN KEY (group_id, teacher_id) REFERENCES public.groups(id, teacher_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.homework_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  homework_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_submitted' CHECK (status IN ('not_submitted', 'submitted', 'graded')),
  note TEXT,
  updated_by UUID REFERENCES public.profiles(user_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (homework_id, student_id),
  FOREIGN KEY (homework_id, teacher_id) REFERENCES public.homework(id, teacher_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

-- 16. Guardian / Student Portal Invites & Links (Read-only portal)
CREATE TABLE IF NOT EXISTS public.portal_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  student_id UUID NOT NULL,
  invite_code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  redeemed_by UUID REFERENCES public.profiles(user_id),
  revoked_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES public.profiles(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.guardian_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guardian_user_id UUID NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (guardian_user_id, student_id),
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_guardian_links_user ON public.guardian_links(guardian_user_id, status);

-- 17. WhatsApp Templates, Consents & Offline Sync Idempotency
CREATE TABLE IF NOT EXISTS public.message_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('attendance', 'absence', 'grades', 'dues')),
  template_body TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, category)
);

CREATE TABLE IF NOT EXISTS public.message_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL,
  student_id UUID NOT NULL,
  channel TEXT NOT NULL DEFAULT 'whatsapp',
  category TEXT NOT NULL CHECK (category IN ('attendance', 'absence', 'grades', 'dues')),
  status TEXT NOT NULL DEFAULT 'opted_in' CHECK (status IN ('opted_in', 'opted_out')),
  source TEXT NOT NULL DEFAULT 'guardian_request',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, channel, category),
  FOREIGN KEY (student_id, teacher_id) REFERENCES public.students(id, teacher_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.sync_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  client_action_id UUID NOT NULL,
  action_type TEXT NOT NULL,
  session_id UUID,
  student_id UUID,
  status TEXT NOT NULL CHECK (status IN ('synced', 'conflict', 'rejected')),
  result_payload JSONB,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, client_action_id)
);

-- 18. Immutable Audit Logs & Notifications
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(user_id),
  actor_role TEXT,
  tenant_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  reason TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON public.audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES public.teachers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read, created_at DESC);
