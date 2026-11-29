-- ============================================================================
-- FASLAWY v2.0 — Strict Row Level Security (RLS) & Role Grants
-- Deny-by-default isolation per teacher_id + granular assistant permissions
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS app;

-- Helper: Is current authenticated user an active Super Admin?
CREATE OR REPLACE FUNCTION app.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.role = 'super_admin'
      AND p.status = 'active'
  );
$$;

-- Helper: All teacher_ids where current user is an active member (teacher_admin or assistant)
CREATE OR REPLACE FUNCTION app.user_teacher_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT tm.teacher_id
  FROM public.tenant_members tm
  JOIN public.profiles p ON p.user_id = tm.user_id
  WHERE tm.user_id = auth.uid()
    AND tm.status = 'active'
    AND p.status = 'active';
$$;

-- Helper: Is current user the Teacher Admin of the given teacher_id?
CREATE OR REPLACE FUNCTION app.is_teacher_admin(target_teacher_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenant_members tm
    JOIN public.profiles p ON p.user_id = tm.user_id
    WHERE tm.teacher_id = target_teacher_id
      AND tm.user_id = auth.uid()
      AND tm.role = 'teacher_admin'
      AND tm.status = 'active'
      AND p.status = 'active'
  );
$$;

-- Helper: Does user have Teacher Admin OR explicit Assistant permission?
CREATE OR REPLACE FUNCTION app.has_tenant_permission(target_teacher_id UUID, perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenant_members tm
    JOIN public.profiles p ON p.user_id = tm.user_id
    LEFT JOIN public.assistant_permissions ap
      ON ap.member_id = tm.id AND ap.permission_key = perm_key
    WHERE tm.teacher_id = target_teacher_id
      AND tm.user_id = auth.uid()
      AND tm.status = 'active'
      AND p.status = 'active'
      AND (tm.role = 'teacher_admin' OR (tm.role = 'assistant' AND ap.enabled = true))
  );
$$;

-- Helper: Student IDs linked to current guardian user (active links only)
CREATE OR REPLACE FUNCTION app.guardian_student_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT gl.student_id
  FROM public.guardian_links gl
  JOIN public.profiles p ON p.user_id = gl.guardian_user_id
  WHERE gl.guardian_user_id = auth.uid()
    AND gl.status = 'active'
    AND p.status = 'active';
$$;

-- Revoke broad defaults and re-grant explicitly
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Public plans table: anon & authenticated may read active public plans only
GRANT SELECT ON public.plans TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.plans TO authenticated;

-- Operational tables: authenticated only (controlled by RLS below)
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.profiles,
  public.teachers,
  public.tenant_members,
  public.assistant_permissions,
  public.subscriptions,
  public.platform_payments,
  public.students,
  public.groups,
  public.group_students,
  public.group_schedules,
  public.group_sessions,
  public.student_qr_tokens,
  public.card_templates,
  public.attendance,
  public.student_charges,
  public.payments,
  public.payment_allocations,
  public.expenses,
  public.daily_closures,
  public.exams,
  public.exam_scores,
  public.homework,
  public.homework_submissions,
  public.portal_invites,
  public.guardian_links,
  public.message_templates,
  public.message_consents,
  public.sync_actions,
  public.notifications
TO authenticated;

-- Audit logs: append-only via SECURITY DEFINER RPCs only (read-only via Data API)
GRANT SELECT ON public.audit_logs TO authenticated;

-- Enable RLS on EVERY exposed table
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_qr_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homework ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homework_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guardian_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Profiles
CREATE POLICY profiles_select ON public.profiles FOR SELECT
  USING (user_id = auth.uid() OR app.is_super_admin());
CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE
  USING (user_id = auth.uid() OR app.is_super_admin())
  WITH CHECK (
    (user_id = auth.uid() AND role = (SELECT p.role FROM public.profiles p WHERE p.user_id = auth.uid()))
    OR app.is_super_admin()
  );

-- Plans
CREATE POLICY plans_public_read ON public.plans FOR SELECT
  USING ((is_public = true AND is_active = true) OR app.is_super_admin());
CREATE POLICY plans_owner_write ON public.plans FOR ALL
  USING (app.is_super_admin()) WITH CHECK (app.is_super_admin());

-- Teachers & Subscriptions (Super Admin manages; Teacher reads own)
CREATE POLICY teachers_select ON public.teachers FOR SELECT
  USING (app.is_super_admin() OR id IN (SELECT app.user_teacher_ids()));
CREATE POLICY teachers_owner_all ON public.teachers FOR ALL
  USING (app.is_super_admin()) WITH CHECK (app.is_super_admin());

CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT
  USING (app.is_super_admin() OR app.is_teacher_admin(teacher_id));
CREATE POLICY subscriptions_owner_all ON public.subscriptions FOR ALL
  USING (app.is_super_admin()) WITH CHECK (app.is_super_admin());

CREATE POLICY platform_payments_owner_only ON public.platform_payments FOR ALL
  USING (app.is_super_admin()) WITH CHECK (app.is_super_admin());

-- Tenant Members & Assistant Permissions
CREATE POLICY tenant_members_select ON public.tenant_members FOR SELECT
  USING (app.is_super_admin() OR user_id = auth.uid() OR app.is_teacher_admin(teacher_id));
CREATE POLICY tenant_members_owner_all ON public.tenant_members FOR ALL
  USING (app.is_super_admin())
  WITH CHECK (app.is_super_admin());
CREATE POLICY tenant_members_teacher_assistants ON public.tenant_members FOR ALL
  USING (app.is_teacher_admin(teacher_id) AND role = 'assistant')
  WITH CHECK (app.is_teacher_admin(teacher_id) AND role = 'assistant');

CREATE POLICY assistant_perms_select ON public.assistant_permissions FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.tenant_members tm
      WHERE tm.id = assistant_permissions.member_id
        AND (tm.user_id = auth.uid() OR app.is_teacher_admin(tm.teacher_id))
    )
  );
CREATE POLICY assistant_perms_write ON public.assistant_permissions FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.tenant_members tm
      WHERE tm.id = assistant_permissions.member_id AND app.is_teacher_admin(tm.teacher_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tenant_members tm
      WHERE tm.id = assistant_permissions.member_id AND app.is_teacher_admin(tm.teacher_id)
    )
  );

-- Students (Tenant isolated + Guardian read-only)
CREATE POLICY students_select ON public.students FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR id IN (SELECT app.guardian_student_ids()));
CREATE POLICY students_insert ON public.students FOR INSERT
  WITH CHECK (app.has_tenant_permission(teacher_id, 'students_manage'));
CREATE POLICY students_update ON public.students FOR UPDATE
  USING (app.has_tenant_permission(teacher_id, 'students_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'students_manage'));

-- Groups, Group Students, Schedules, Sessions
CREATE POLICY groups_select ON public.groups FOR SELECT
  USING (
    teacher_id IN (SELECT app.user_teacher_ids())
    OR id IN (SELECT gs.group_id FROM public.group_students gs WHERE gs.student_id IN (SELECT app.guardian_student_ids()))
  );
CREATE POLICY groups_write ON public.groups FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'groups_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'groups_manage'));

CREATE POLICY group_students_select ON public.group_students FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY group_students_write ON public.group_students FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'students_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'students_manage'));

CREATE POLICY group_schedules_select ON public.group_schedules FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()));
CREATE POLICY group_schedules_write ON public.group_schedules FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'groups_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'groups_manage'));

CREATE POLICY group_sessions_select ON public.group_sessions FOR SELECT
  USING (
    teacher_id IN (SELECT app.user_teacher_ids())
    OR id IN (SELECT a.session_id FROM public.attendance a WHERE a.student_id IN (SELECT app.guardian_student_ids()))
  );
CREATE POLICY group_sessions_write ON public.group_sessions FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'groups_manage') OR app.has_tenant_permission(teacher_id, 'attendance_scan'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'groups_manage') OR app.has_tenant_permission(teacher_id, 'attendance_scan'));

-- QR Tokens & Card Templates
CREATE POLICY qr_tokens_select ON public.student_qr_tokens FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY qr_tokens_write ON public.student_qr_tokens FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'students_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'students_manage'));

CREATE POLICY card_templates_select ON public.card_templates FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()));
CREATE POLICY card_templates_write ON public.card_templates FOR ALL
  USING (app.is_teacher_admin(teacher_id))
  WITH CHECK (app.is_teacher_admin(teacher_id));

-- Attendance
CREATE POLICY attendance_select ON public.attendance FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY attendance_insert ON public.attendance FOR INSERT
  WITH CHECK (app.has_tenant_permission(teacher_id, 'attendance_scan'));
CREATE POLICY attendance_update ON public.attendance FOR UPDATE
  USING (app.has_tenant_permission(teacher_id, 'attendance_edit'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'attendance_edit'));

-- Student Charges, Payments, Allocations
CREATE POLICY charges_select ON public.student_charges FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY charges_write ON public.student_charges FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'finance_collect'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'finance_collect'));

CREATE POLICY payments_select ON public.payments FOR SELECT
  USING (
    app.has_tenant_permission(teacher_id, 'finance_collect')
    OR app.has_tenant_permission(teacher_id, 'finance_profit_reports')
    OR student_id IN (SELECT app.guardian_student_ids())
  );
CREATE POLICY payments_insert ON public.payments FOR INSERT
  WITH CHECK (app.has_tenant_permission(teacher_id, 'finance_collect'));

CREATE POLICY allocations_select ON public.payment_allocations FOR SELECT
  USING (app.has_tenant_permission(teacher_id, 'finance_collect') OR app.has_tenant_permission(teacher_id, 'finance_profit_reports'));
CREATE POLICY allocations_insert ON public.payment_allocations FOR INSERT
  WITH CHECK (app.has_tenant_permission(teacher_id, 'finance_collect'));

-- Teacher Expenses & Daily Closures (Assistants CANNOT view teacher expenses/profits unless granted)
CREATE POLICY expenses_select ON public.expenses FOR SELECT
  USING (app.has_tenant_permission(teacher_id, 'finance_expenses') OR app.has_tenant_permission(teacher_id, 'finance_profit_reports'));
CREATE POLICY expenses_write ON public.expenses FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'finance_expenses'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'finance_expenses'));

CREATE POLICY daily_closures_select ON public.daily_closures FOR SELECT
  USING (app.has_tenant_permission(teacher_id, 'finance_daily_close') OR app.has_tenant_permission(teacher_id, 'finance_profit_reports'));
CREATE POLICY daily_closures_insert ON public.daily_closures FOR INSERT
  WITH CHECK (app.has_tenant_permission(teacher_id, 'finance_daily_close'));

-- Exams, Scores & Homework
CREATE POLICY exams_select ON public.exams FOR SELECT
  USING (
    teacher_id IN (SELECT app.user_teacher_ids())
    OR id IN (SELECT es.exam_id FROM public.exam_scores es WHERE es.student_id IN (SELECT app.guardian_student_ids()))
  );
CREATE POLICY exams_write ON public.exams FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'exams_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'exams_manage'));

CREATE POLICY exam_scores_select ON public.exam_scores FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY exam_scores_write ON public.exam_scores FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'exams_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'exams_manage'));

CREATE POLICY homework_select ON public.homework FOR SELECT
  USING (
    teacher_id IN (SELECT app.user_teacher_ids())
    OR id IN (SELECT hs.homework_id FROM public.homework_submissions hs WHERE hs.student_id IN (SELECT app.guardian_student_ids()))
  );
CREATE POLICY homework_write ON public.homework FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'homework_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'homework_manage'));

CREATE POLICY homework_submissions_select ON public.homework_submissions FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY homework_submissions_write ON public.homework_submissions FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'homework_manage'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'homework_manage'));

-- Portal Invites & Guardian Links
CREATE POLICY portal_invites_tenant ON public.portal_invites FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'portal_invites'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'portal_invites'));

CREATE POLICY guardian_links_select ON public.guardian_links FOR SELECT
  USING (guardian_user_id = auth.uid() OR app.has_tenant_permission(teacher_id, 'portal_invites'));
CREATE POLICY guardian_links_write ON public.guardian_links FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'portal_invites'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'portal_invites'));

-- WhatsApp Templates, Consents & Sync Actions
CREATE POLICY message_templates_select ON public.message_templates FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()));
CREATE POLICY message_templates_write ON public.message_templates FOR ALL
  USING (app.is_teacher_admin(teacher_id)) WITH CHECK (app.is_teacher_admin(teacher_id));

CREATE POLICY message_consents_select ON public.message_consents FOR SELECT
  USING (teacher_id IN (SELECT app.user_teacher_ids()) OR student_id IN (SELECT app.guardian_student_ids()));
CREATE POLICY message_consents_write ON public.message_consents FOR ALL
  USING (app.has_tenant_permission(teacher_id, 'whatsapp_prepare'))
  WITH CHECK (app.has_tenant_permission(teacher_id, 'whatsapp_prepare'));

CREATE POLICY sync_actions_tenant ON public.sync_actions FOR ALL
  USING (teacher_id IN (SELECT app.user_teacher_ids()))
  WITH CHECK (teacher_id IN (SELECT app.user_teacher_ids()));

-- Audit Logs (Read-only for Owner and Teacher Admin of their tenant; inserts performed by SECURITY DEFINER RPCs)
CREATE POLICY audit_logs_select ON public.audit_logs FOR SELECT
  USING (app.is_super_admin() OR app.is_teacher_admin(tenant_id));

-- Notifications
CREATE POLICY notifications_self ON public.notifications FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
