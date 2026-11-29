-- ============================================================================
-- FASLAWY v2.0 — Migration 008: Static Browser-to-Supabase RLS Fixes & RPCs
-- Additive & idempotent ONLY (safe over 001..007; never drops tables or data).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Support Sessions Table (Timed Super Admin -> Teacher Impersonation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.support_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 3),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_support_sessions_active
  ON public.support_sessions(admin_user_id, ended_at, expires_at DESC);

GRANT SELECT ON public.support_sessions TO authenticated;
ALTER TABLE public.support_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_sessions_owner_select ON public.support_sessions;
CREATE POLICY support_sessions_owner_select ON public.support_sessions FOR SELECT
  USING (app.is_super_admin() AND admin_user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 2. Update app.* Helper Functions to Support Active Support Sessions
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.user_teacher_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
  SELECT tm.teacher_id
  FROM public.tenant_members tm
  JOIN public.profiles p ON p.user_id = tm.user_id
  WHERE tm.user_id = auth.uid()
    AND tm.status = 'active'
    AND p.status = 'active'
  UNION
  SELECT ss.teacher_id
  FROM public.support_sessions ss
  JOIN public.profiles p ON p.user_id = ss.admin_user_id
  WHERE ss.admin_user_id = auth.uid()
    AND p.role = 'super_admin'
    AND p.status = 'active'
    AND ss.ended_at IS NULL
    AND ss.expires_at > now();
$$;

CREATE OR REPLACE FUNCTION app.is_teacher_admin(target_teacher_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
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
  )
  OR EXISTS (
    SELECT 1
    FROM public.support_sessions ss
    JOIN public.profiles p ON p.user_id = ss.admin_user_id
    WHERE ss.teacher_id = target_teacher_id
      AND ss.admin_user_id = auth.uid()
      AND p.role = 'super_admin'
      AND p.status = 'active'
      AND ss.ended_at IS NULL
      AND ss.expires_at > now()
  );
$$;

CREATE OR REPLACE FUNCTION app.has_tenant_permission(target_teacher_id UUID, perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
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
  )
  OR EXISTS (
    SELECT 1
    FROM public.support_sessions ss
    JOIN public.profiles p ON p.user_id = ss.admin_user_id
    WHERE ss.teacher_id = target_teacher_id
      AND ss.admin_user_id = auth.uid()
      AND p.role = 'super_admin'
      AND p.status = 'active'
      AND ss.ended_at IS NULL
      AND ss.expires_at > now()
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. RLS Policy Hardening & Fixes for Direct Browser Queries
-- ----------------------------------------------------------------------------

-- Allow co-tenant staff display_name joins and guardian names for portal_invites
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles FOR SELECT
  USING (
    user_id = auth.uid()
    OR app.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.tenant_members tm
      WHERE tm.user_id = profiles.user_id
        AND tm.teacher_id IN (SELECT app.user_teacher_ids())
    )
    OR EXISTS (
      SELECT 1 FROM public.guardian_links gl
      WHERE gl.guardian_user_id = profiles.user_id
        AND app.has_tenant_permission(gl.teacher_id, 'portal_invites')
    )
  );

-- Allow linked active guardians to read teacher center_name / subject
DROP POLICY IF EXISTS teachers_select ON public.teachers;
CREATE POLICY teachers_select ON public.teachers FOR SELECT
  USING (
    app.is_super_admin()
    OR id IN (SELECT app.user_teacher_ids())
    OR EXISTS (
      SELECT 1 FROM public.guardian_links gl
      WHERE gl.teacher_id = teachers.id
        AND gl.guardian_user_id = auth.uid()
        AND gl.status = 'active'
    )
  );

-- Hide student_charges from assistants who lack finance_collect or finance_profit_reports
DROP POLICY IF EXISTS charges_select ON public.student_charges;
CREATE POLICY charges_select ON public.student_charges FOR SELECT
  USING (
    app.has_tenant_permission(teacher_id, 'finance_collect')
    OR app.has_tenant_permission(teacher_id, 'finance_profit_reports')
    OR student_id IN (SELECT app.guardian_student_ids())
  );

-- Allow linked guardians to read homework assigned to their child's active groups
DROP POLICY IF EXISTS homework_select ON public.homework;
CREATE POLICY homework_select ON public.homework FOR SELECT
  USING (
    teacher_id IN (SELECT app.user_teacher_ids())
    OR id IN (
      SELECT hs.homework_id
      FROM public.homework_submissions hs
      WHERE hs.student_id IN (SELECT app.guardian_student_ids())
    )
    OR EXISTS (
      SELECT 1
      FROM public.group_students gs
      WHERE gs.group_id = homework.group_id
        AND gs.teacher_id = homework.teacher_id
        AND gs.effective_to IS NULL
        AND gs.student_id IN (SELECT app.guardian_student_ids())
    )
  );

-- Allow super_admin during active support session to see notifications if needed (already self)
-- Note: storage.objects policies already use app.user_teacher_ids() and app.is_teacher_admin()

-- ----------------------------------------------------------------------------
-- 4. Active Subscription Enforcement Triggers Across All Operational Tables
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.assert_active_subscription_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
BEGIN
  IF TG_TABLE_NAME = 'tenant_members' AND NEW.role <> 'assistant' THEN
    RETURN NEW;
  END IF;
  PERFORM app.assert_active_subscription(NEW.teacher_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sub_students_update ON public.students;
CREATE TRIGGER trg_sub_students_update
BEFORE UPDATE ON public.students
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_tenant_members_update ON public.tenant_members;
CREATE TRIGGER trg_sub_tenant_members_update
BEFORE UPDATE ON public.tenant_members
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_group_students ON public.group_students;
CREATE TRIGGER trg_sub_group_students
BEFORE INSERT OR UPDATE ON public.group_students
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_group_schedules ON public.group_schedules;
CREATE TRIGGER trg_sub_group_schedules
BEFORE INSERT OR UPDATE ON public.group_schedules
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_group_sessions ON public.group_sessions;
CREATE TRIGGER trg_sub_group_sessions
BEFORE INSERT OR UPDATE ON public.group_sessions
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_student_qr_tokens ON public.student_qr_tokens;
CREATE TRIGGER trg_sub_student_qr_tokens
BEFORE INSERT OR UPDATE ON public.student_qr_tokens
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_card_templates ON public.card_templates;
CREATE TRIGGER trg_sub_card_templates
BEFORE INSERT OR UPDATE ON public.card_templates
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_attendance ON public.attendance;
CREATE TRIGGER trg_sub_attendance
BEFORE INSERT OR UPDATE ON public.attendance
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_student_charges ON public.student_charges;
CREATE TRIGGER trg_sub_student_charges
BEFORE INSERT OR UPDATE ON public.student_charges
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_payments ON public.payments;
CREATE TRIGGER trg_sub_payments
BEFORE INSERT OR UPDATE ON public.payments
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_payment_allocations ON public.payment_allocations;
CREATE TRIGGER trg_sub_payment_allocations
BEFORE INSERT OR UPDATE ON public.payment_allocations
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_expenses ON public.expenses;
CREATE TRIGGER trg_sub_expenses
BEFORE INSERT OR UPDATE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_daily_closures ON public.daily_closures;
CREATE TRIGGER trg_sub_daily_closures
BEFORE INSERT OR UPDATE ON public.daily_closures
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_homework ON public.homework;
CREATE TRIGGER trg_sub_homework
BEFORE INSERT OR UPDATE ON public.homework
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_homework_submissions ON public.homework_submissions;
CREATE TRIGGER trg_sub_homework_submissions
BEFORE INSERT OR UPDATE ON public.homework_submissions
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_portal_invites ON public.portal_invites;
CREATE TRIGGER trg_sub_portal_invites
BEFORE INSERT OR UPDATE ON public.portal_invites
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_message_templates ON public.message_templates;
CREATE TRIGGER trg_sub_message_templates
BEFORE INSERT OR UPDATE ON public.message_templates
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

DROP TRIGGER IF EXISTS trg_sub_message_consents ON public.message_consents;
CREATE TRIGGER trg_sub_message_consents
BEFORE INSERT OR UPDATE ON public.message_consents
FOR EACH ROW EXECUTE FUNCTION app.assert_active_subscription_trigger();

-- ----------------------------------------------------------------------------
-- 5. Auth & Bootstrap RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.needs_owner_setup()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE role = 'super_admin'
  );
$$;

REVOKE ALL ON FUNCTION public.needs_owner_setup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.needs_owner_setup() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_auth_context()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.profiles;
  v_email TEXT;
  v_tm public.tenant_members;
  v_teacher public.teachers;
  v_ss RECORD;
  v_perms JSONB := '{}'::jsonb;
  v_all_perms JSONB := jsonb_build_object(
    'attendance_scan', true,
    'attendance_edit', true,
    'students_manage', true,
    'groups_manage', true,
    'finance_collect', true,
    'finance_expenses', true,
    'finance_daily_close', true,
    'finance_profit_reports', true,
    'exams_manage', true,
    'homework_manage', true,
    'whatsapp_prepare', true,
    'portal_invites', true
  );
  v_support_json JSONB := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_profile.status <> 'active' THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED';
  END IF;

  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid;

  IF v_profile.role = 'super_admin' THEN
    SELECT ss.teacher_id, ss.reason, ss.expires_at, t.center_name
    INTO v_ss
    FROM public.support_sessions ss
    JOIN public.teachers t ON t.id = ss.teacher_id
    WHERE ss.admin_user_id = v_uid
      AND ss.ended_at IS NULL
      AND ss.expires_at > now()
    ORDER BY ss.started_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_support_json := jsonb_build_object(
        'active', true,
        'teacherId', v_ss.teacher_id,
        'centerName', v_ss.center_name,
        'reason', v_ss.reason,
        'expiresAt', (extract(epoch FROM v_ss.expires_at) * 1000)::bigint
      );
      RETURN jsonb_build_object(
        'userId', v_uid,
        'email', COALESCE(v_email, ''),
        'displayName', v_profile.display_name,
        'role', v_profile.role,
        'teacherId', v_ss.teacher_id,
        'memberRole', 'teacher_admin',
        'permissions', v_all_perms,
        'supportSession', v_support_json
      );
    END IF;

    RETURN jsonb_build_object(
      'userId', v_uid,
      'email', COALESCE(v_email, ''),
      'displayName', v_profile.display_name,
      'role', v_profile.role,
      'teacherId', NULL,
      'memberRole', NULL,
      'permissions', '{}'::jsonb,
      'supportSession', NULL
    );
  END IF;

  IF v_profile.role IN ('teacher_admin', 'assistant') THEN
    SELECT * INTO v_tm
    FROM public.tenant_members
    WHERE user_id = v_uid AND status = 'active'
    ORDER BY created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ACCOUNT_SUSPENDED';
    END IF;

    IF v_tm.role = 'teacher_admin' THEN
      v_perms := v_all_perms;
    ELSE
      v_perms := jsonb_build_object(
        'attendance_scan', false,
        'attendance_edit', false,
        'students_manage', false,
        'groups_manage', false,
        'finance_collect', false,
        'finance_expenses', false,
        'finance_daily_close', false,
        'finance_profit_reports', false,
        'exams_manage', false,
        'homework_manage', false,
        'whatsapp_prepare', false,
        'portal_invites', false
      ) || COALESCE((
        SELECT jsonb_object_agg(ap.permission_key, ap.enabled)
        FROM public.assistant_permissions ap
        WHERE ap.member_id = v_tm.id
      ), '{}'::jsonb);
    END IF;

    RETURN jsonb_build_object(
      'userId', v_uid,
      'email', COALESCE(v_email, ''),
      'displayName', v_profile.display_name,
      'role', v_profile.role,
      'teacherId', v_tm.teacher_id,
      'memberRole', v_tm.role,
      'permissions', v_perms,
      'supportSession', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'userId', v_uid,
    'email', COALESCE(v_email, ''),
    'displayName', v_profile.display_name,
    'role', v_profile.role,
    'teacherId', NULL,
    'memberRole', NULL,
    'permissions', '{}'::jsonb,
    'supportSession', NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_auth_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_auth_context() TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Super Admin (Owner) RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_dashboard_overview()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_month_start TIMESTAMPTZ;
  v_month_end TIMESTAMPTZ;
  v_total_teachers INTEGER := 0;
  v_active INTEGER := 0;
  v_expiring_soon INTEGER := 0;
  v_expired INTEGER := 0;
  v_suspended INTEGER := 0;
  v_total_students INTEGER := 0;
  v_monthly_rev NUMERIC := 0;
  v_total_rev NUMERIC := 0;
  v_growth JSONB := '[]'::jsonb;
  v_rec RECORD;
  v_eff TEXT;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_month_start := date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::timestamp AT TIME ZONE 'Africa/Cairo';
  v_month_end := v_month_start + INTERVAL '1 month';

  FOR v_rec IN
    SELECT t.id, t.status AS t_status, s.status AS s_status, s.ends_at,
           COALESCE(s.grace_expiry_notice_days, 7) AS notice_days
    FROM public.teachers t
    LEFT JOIN public.subscriptions s ON s.teacher_id = t.id
  LOOP
    v_total_teachers := v_total_teachers + 1;
    IF v_rec.t_status = 'suspended' OR v_rec.s_status = 'suspended' THEN
      v_eff := 'suspended';
      v_suspended := v_suspended + 1;
    ELSIF v_rec.s_status IS NULL OR v_rec.s_status = 'expired' OR v_rec.ends_at < now() THEN
      v_eff := 'expired';
      v_expired := v_expired + 1;
    ELSIF v_rec.ends_at <= now() + make_interval(days => v_rec.notice_days) THEN
      v_eff := 'expiring_soon';
      v_expiring_soon := v_expiring_soon + 1;
      v_active := v_active + 1;
    ELSE
      v_eff := 'active';
      v_active := v_active + 1;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_total_students FROM public.students WHERE status = 'active';
  SELECT COALESCE(SUM(amount_egp), 0) INTO v_total_rev FROM public.platform_payments;
  SELECT COALESCE(SUM(amount_egp), 0) INTO v_monthly_rev
  FROM public.platform_payments
  WHERE paid_at >= v_month_start AND paid_at < v_month_end;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('month', m.month, 'new_teachers', m.cnt) ORDER BY m.month), '[]'::jsonb)
  INTO v_growth
  FROM (
    SELECT to_char(created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM') AS month,
           COUNT(*)::int AS cnt
    FROM public.teachers
    GROUP BY 1
    ORDER BY 1 DESC
    LIMIT 6
  ) m;

  RETURN jsonb_build_object(
    'kpis', jsonb_build_object(
      'totalTeachers', v_total_teachers,
      'activeSubscriptions', v_active,
      'expiringSoonCount', v_expiring_soon,
      'expiredCount', v_expired,
      'suspendedCount', v_suspended,
      'totalActiveStudentsPlatform', v_total_students,
      'monthlyPlatformRevenueEgp', v_monthly_rev,
      'totalPlatformRevenueEgp', v_total_rev
    ),
    'growthSeries', v_growth
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_dashboard_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_dashboard_overview() TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_list_teachers(
  p_status TEXT DEFAULT 'all',
  p_q TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_month_start TIMESTAMPTZ;
  v_month_end TIMESTAMPTZ;
  v_q TEXT := lower(trim(coalesce(p_q, '')));
  v_rows JSONB;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_month_start := date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::timestamp AT TIME ZONE 'Africa/Cairo';
  v_month_end := v_month_start + INTERVAL '1 month';

  WITH base AS (
    SELECT
      t.id,
      t.center_name,
      t.subject,
      t.contact_phone,
      t.status AS teacher_status,
      p.display_name,
      COALESCE(u.email, '') AS email,
      s.plan_id,
      pl.name AS plan_name,
      s.ends_at,
      CASE
        WHEN t.status = 'suspended' OR s.status = 'suspended' THEN 'suspended'
        WHEN s.status IS NULL OR s.status = 'expired' OR s.ends_at < now() THEN 'expired'
        WHEN s.ends_at <= now() + make_interval(days => COALESCE(s.grace_expiry_notice_days, 7)) THEN 'expiring_soon'
        ELSE 'active'
      END AS effective_status,
      s.max_students,
      s.max_groups,
      s.max_assistants,
      s.max_monthly_exams,
      (SELECT COUNT(*)::int FROM public.students st WHERE st.teacher_id = t.id AND st.status = 'active') AS students_count,
      (SELECT COUNT(*)::int FROM public.groups g WHERE g.teacher_id = t.id AND g.status = 'active') AS groups_count,
      (SELECT COUNT(*)::int FROM public.tenant_members tm WHERE tm.teacher_id = t.id AND tm.role = 'assistant' AND tm.status = 'active') AS assistants_count,
      (SELECT COUNT(*)::int FROM public.exams ex WHERE ex.teacher_id = t.id AND ex.created_at >= v_month_start AND ex.created_at < v_month_end) AS monthly_exams_count,
      t.created_at
    FROM public.teachers t
    JOIN public.profiles p ON p.user_id = t.owner_user_id
    LEFT JOIN auth.users u ON u.id = t.owner_user_id
    LEFT JOIN public.subscriptions s ON s.teacher_id = t.id
    LEFT JOIN public.plans pl ON pl.id = s.plan_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', b.id,
    'center_name', b.center_name,
    'subject', b.subject,
    'contact_phone', b.contact_phone,
    'teacher_status', b.teacher_status,
    'display_name', b.display_name,
    'email', b.email,
    'plan_id', b.plan_id,
    'plan_name', b.plan_name,
    'ends_at', b.ends_at,
    'effective_status', b.effective_status,
    'max_students', b.max_students,
    'max_groups', b.max_groups,
    'max_assistants', b.max_assistants,
    'max_monthly_exams', b.max_monthly_exams,
    'students_count', b.students_count,
    'groups_count', b.groups_count,
    'assistants_count', b.assistants_count,
    'monthly_exams_count', b.monthly_exams_count
  ) ORDER BY b.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM base b
  WHERE (coalesce(p_status, 'all') = 'all' OR b.effective_status = p_status)
    AND (
      v_q = ''
      OR lower(b.display_name) LIKE '%' || v_q || '%'
      OR lower(b.center_name) LIKE '%' || v_q || '%'
      OR lower(b.email) LIKE '%' || v_q || '%'
      OR lower(coalesce(b.subject, '')) LIKE '%' || v_q || '%'
    );

  RETURN jsonb_build_object('teachers', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_list_teachers(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_list_teachers(TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_create_plan(
  p_name TEXT,
  p_description TEXT DEFAULT NULL,
  p_price_egp NUMERIC DEFAULT 0,
  p_duration_days INTEGER DEFAULT 30,
  p_max_students INTEGER DEFAULT NULL,
  p_max_groups INTEGER DEFAULT NULL,
  p_max_assistants INTEGER DEFAULT NULL,
  p_max_monthly_exams INTEGER DEFAULT NULL,
  p_is_public BOOLEAN DEFAULT true
)
RETURNS public.plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_plan public.plans;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  INSERT INTO public.plans(
    name, description, price_egp, duration_days,
    max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active
  )
  VALUES (
    trim(p_name), NULLIF(trim(coalesce(p_description, '')), ''), GREATEST(p_price_egp, 0),
    GREATEST(p_duration_days, 1), p_max_students, p_max_groups, p_max_assistants, p_max_monthly_exams,
    COALESCE(p_is_public, true), true
  )
  RETURNING * INTO v_plan;

  INSERT INTO public.audit_logs(actor_id, actor_role, action, entity, entity_id, metadata)
  VALUES (auth.uid(), 'super_admin', 'plan_create', 'plans', v_plan.id::text, jsonb_build_object('name', v_plan.name));

  RETURN v_plan;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_create_plan(TEXT, TEXT, NUMERIC, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_create_plan(TEXT, TEXT, NUMERIC, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_update_plan(
  p_plan_id UUID,
  p_name TEXT,
  p_description TEXT DEFAULT NULL,
  p_price_egp NUMERIC DEFAULT 0,
  p_duration_days INTEGER DEFAULT 30,
  p_max_students INTEGER DEFAULT NULL,
  p_max_groups INTEGER DEFAULT NULL,
  p_max_assistants INTEGER DEFAULT NULL,
  p_max_monthly_exams INTEGER DEFAULT NULL,
  p_is_public BOOLEAN DEFAULT true,
  p_is_active BOOLEAN DEFAULT true
)
RETURNS public.plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_plan public.plans;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  UPDATE public.plans
  SET name = trim(p_name),
      description = NULLIF(trim(coalesce(p_description, '')), ''),
      price_egp = GREATEST(p_price_egp, 0),
      duration_days = GREATEST(p_duration_days, 1),
      max_students = p_max_students,
      max_groups = p_max_groups,
      max_assistants = p_max_assistants,
      max_monthly_exams = p_max_monthly_exams,
      is_public = COALESCE(p_is_public, is_public),
      is_active = COALESCE(p_is_active, is_active)
  WHERE id = p_plan_id
  RETURNING * INTO v_plan;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  INSERT INTO public.audit_logs(actor_id, actor_role, action, entity, entity_id, metadata)
  VALUES (auth.uid(), 'super_admin', 'plan_update', 'plans', v_plan.id::text, jsonb_build_object('name', v_plan.name));

  RETURN v_plan;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_update_plan(UUID, TEXT, TEXT, NUMERIC, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_update_plan(UUID, TEXT, TEXT, NUMERIC, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_update_teacher_limits(
  p_teacher_id UUID,
  p_status TEXT,
  p_plan_id UUID DEFAULT NULL,
  p_max_students INTEGER DEFAULT NULL,
  p_max_groups INTEGER DEFAULT NULL,
  p_max_assistants INTEGER DEFAULT NULL,
  p_max_monthly_exams INTEGER DEFAULT NULL,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_teacher public.teachers;
  v_sub public.subscriptions;
  v_next_sub_status TEXT;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF char_length(trim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  IF p_status NOT IN ('active', 'suspended', 'archived') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  UPDATE public.teachers
  SET status = p_status, updated_at = now()
  WHERE id = p_teacher_id
  RETURNING * INTO v_teacher;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions WHERE teacher_id = p_teacher_id FOR UPDATE;
  IF FOUND THEN
    v_next_sub_status := CASE
      WHEN p_status = 'suspended' THEN 'suspended'
      WHEN v_sub.ends_at < now() THEN 'expired'
      ELSE 'active'
    END;

    UPDATE public.subscriptions
    SET status = v_next_sub_status,
        plan_id = COALESCE(p_plan_id, plan_id),
        max_students = p_max_students,
        max_groups = p_max_groups,
        max_assistants = p_max_assistants,
        max_monthly_exams = p_max_monthly_exams,
        updated_by = auth.uid(),
        updated_at = now()
    WHERE id = v_sub.id;
  END IF;

  INSERT INTO public.audit_logs(actor_id, actor_role, tenant_id, action, entity, entity_id, reason, metadata)
  VALUES (
    auth.uid(), 'super_admin', p_teacher_id, 'teacher_limits_or_status_update', 'teachers', p_teacher_id::text,
    trim(p_reason),
    jsonb_build_object(
      'status', p_status,
      'plan_id', p_plan_id,
      'max_students', p_max_students,
      'max_groups', p_max_groups,
      'max_assistants', p_max_assistants,
      'max_monthly_exams', p_max_monthly_exams
    )
  );

  INSERT INTO public.notifications(user_id, tenant_id, title, body)
  VALUES (
    v_teacher.owner_user_id,
    p_teacher_id,
    'تحديث حالة أو حدود الباقة',
    'تم تحديث إعدادات حسابك بواسطة إدارة المنصة: ' || trim(p_reason)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_update_teacher_limits(UUID, TEXT, UUID, INTEGER, INTEGER, INTEGER, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_update_teacher_limits(UUID, TEXT, UUID, INTEGER, INTEGER, INTEGER, INTEGER, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_renew_subscription(
  p_teacher_id UUID,
  p_extend_days INTEGER DEFAULT 30,
  p_amount_egp NUMERIC DEFAULT NULL,
  p_payment_method TEXT DEFAULT 'cash',
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_teacher public.teachers;
  v_sub public.subscriptions;
  v_base_ts TIMESTAMPTZ;
  v_new_ends TIMESTAMPTZ;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF COALESCE(p_extend_days, 0) <= 0 THEN
    RAISE EXCEPTION 'INVALID_DURATION';
  END IF;

  SELECT * INTO v_teacher FROM public.teachers WHERE id = p_teacher_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions WHERE teacher_id = p_teacher_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBSCRIPTION_NOT_FOUND';
  END IF;

  v_base_ts := GREATEST(v_sub.ends_at, now());
  v_new_ends := v_base_ts + make_interval(days => p_extend_days);

  UPDATE public.subscriptions
  SET status = 'active',
      ends_at = v_new_ends,
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id = v_sub.id;

  UPDATE public.teachers
  SET status = 'active', updated_at = now()
  WHERE id = p_teacher_id AND status = 'suspended';

  IF p_amount_egp IS NOT NULL AND p_amount_egp >= 0 THEN
    INSERT INTO public.platform_payments(
      teacher_id, subscription_id, amount_egp, payment_method, notes, recorded_by
    )
    VALUES (
      p_teacher_id, v_sub.id, p_amount_egp, COALESCE(NULLIF(trim(p_payment_method), ''), 'cash'),
      NULLIF(trim(coalesce(p_notes, '')), ''), auth.uid()
    );
  END IF;

  INSERT INTO public.audit_logs(actor_id, actor_role, tenant_id, action, entity, entity_id, metadata)
  VALUES (
    auth.uid(), 'super_admin', p_teacher_id, 'subscription_renew', 'subscriptions', v_sub.id::text,
    jsonb_build_object('extend_days', p_extend_days, 'new_ends_at', v_new_ends, 'amount_egp', p_amount_egp)
  );

  INSERT INTO public.notifications(user_id, tenant_id, title, body)
  VALUES (
    v_teacher.owner_user_id,
    p_teacher_id,
    'تم تجديد الاشتراك',
    format('تم تمديد اشتراكك لمدة %s يومًا حتى %s.', p_extend_days, to_char(v_new_ends AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD'))
  );

  RETURN jsonb_build_object('ok', true, 'endsAt', v_new_ends);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_renew_subscription(UUID, INTEGER, NUMERIC, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_renew_subscription(UUID, INTEGER, NUMERIC, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_list_platform_payments()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', pp.id,
    'teacher_name', p.display_name,
    'center_name', t.center_name,
    'amount_egp', pp.amount_egp,
    'payment_method', pp.payment_method,
    'reference', pp.reference,
    'notes', pp.notes,
    'paid_at', pp.paid_at
  ) ORDER BY pp.paid_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM public.platform_payments pp
  JOIN public.teachers t ON t.id = pp.teacher_id
  JOIN public.profiles p ON p.user_id = t.owner_user_id;

  RETURN jsonb_build_object('payments', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_list_platform_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_list_platform_payments() TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_list_audit_logs()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF NOT app.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', al.id,
    'actor_name', p.display_name,
    'actor_role', COALESCE(al.actor_role, p.role, ''),
    'center_name', t.center_name,
    'action', al.action,
    'entity', al.entity,
    'reason', al.reason,
    'created_at', al.created_at
  ) ORDER BY al.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT * FROM public.audit_logs ORDER BY created_at DESC LIMIT 200
  ) al
  LEFT JOIN public.profiles p ON p.user_id = al.actor_id
  LEFT JOIN public.teachers t ON t.id = al.tenant_id;

  RETURN jsonb_build_object('logs', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_list_audit_logs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_list_audit_logs() TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Teacher Workspace RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_teacher_dashboard(
  p_teacher_id UUID,
  p_group_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_month_start TIMESTAMPTZ := date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::timestamp AT TIME ZONE 'Africa/Cairo';
  v_month_end TIMESTAMPTZ := v_month_start + INTERVAL '1 month';
  v_teacher RECORD;
  v_sub RECORD;
  v_can_finance BOOLEAN;
  v_total_students INTEGER := 0;
  v_present_today INTEGER := 0;
  v_enrolled_today INTEGER := 0;
  v_month_collected NUMERIC := NULL;
  v_total_arrears NUMERIC := NULL;
  v_usage_students INTEGER := 0;
  v_usage_groups INTEGER := 0;
  v_usage_assistants INTEGER := 0;
  v_usage_exams INTEGER := 0;
  v_activity JSONB := '[]'::jsonb;
  v_notifications JSONB := '[]'::jsonb;
  v_is_expired BOOLEAN := false;
BEGIN
  IF p_teacher_id IS NULL OR NOT (p_teacher_id IN (SELECT app.user_teacher_ids())) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT id, center_name, subject, status INTO v_teacher
  FROM public.teachers WHERE id = p_teacher_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT s.*, pl.name AS plan_name INTO v_sub
  FROM public.subscriptions s
  JOIN public.plans pl ON pl.id = s.plan_id
  WHERE s.teacher_id = p_teacher_id;

  IF FOUND THEN
    v_is_expired := (v_teacher.status = 'suspended' OR v_sub.status IN ('suspended', 'expired') OR v_sub.ends_at < now());
  ELSE
    v_is_expired := true;
  END IF;

  v_can_finance := app.has_tenant_permission(p_teacher_id, 'finance_collect')
    OR app.has_tenant_permission(p_teacher_id, 'finance_profit_reports');

  SELECT COUNT(*)::int INTO v_usage_students FROM public.students WHERE teacher_id = p_teacher_id AND status = 'active';
  SELECT COUNT(*)::int INTO v_usage_groups FROM public.groups WHERE teacher_id = p_teacher_id AND status = 'active';
  SELECT COUNT(*)::int INTO v_usage_assistants FROM public.tenant_members WHERE teacher_id = p_teacher_id AND role = 'assistant' AND status = 'active';
  SELECT COUNT(*)::int INTO v_usage_exams
  FROM public.exams
  WHERE teacher_id = p_teacher_id AND created_at >= v_month_start AND created_at < v_month_end;

  IF p_group_id IS NULL THEN
    v_total_students := v_usage_students;
  ELSE
    SELECT COUNT(DISTINCT gs.student_id)::int INTO v_total_students
    FROM public.group_students gs
    JOIN public.students st ON st.id = gs.student_id
    WHERE gs.teacher_id = p_teacher_id
      AND gs.group_id = p_group_id
      AND gs.effective_to IS NULL
      AND st.status = 'active';
  END IF;

  SELECT COUNT(DISTINCT a.student_id)::int INTO v_present_today
  FROM public.attendance a
  JOIN public.group_sessions gs ON gs.id = a.session_id
  WHERE a.teacher_id = p_teacher_id
    AND gs.session_date = v_today
    AND gs.status <> 'cancelled'
    AND a.status IN ('present', 'late')
    AND (p_group_id IS NULL OR gs.group_id = p_group_id);

  SELECT COUNT(DISTINCT gst.student_id)::int INTO v_enrolled_today
  FROM public.group_sessions gs
  JOIN public.group_students gst ON gst.group_id = gs.group_id AND gst.teacher_id = gs.teacher_id AND gst.effective_to IS NULL
  JOIN public.students st ON st.id = gst.student_id AND st.status = 'active'
  WHERE gs.teacher_id = p_teacher_id
    AND gs.session_date = v_today
    AND gs.status <> 'cancelled'
    AND (p_group_id IS NULL OR gs.group_id = p_group_id);

  IF v_can_finance THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_month_collected
    FROM public.payments
    WHERE teacher_id = p_teacher_id
      AND paid_at >= v_month_start
      AND paid_at < v_month_end;

    SELECT COALESCE(SUM(GREATEST(bal, 0)), 0) INTO v_total_arrears
    FROM (
      SELECT s.id,
        COALESCE((
          SELECT SUM(c.amount - c.discount_amount)
          FROM public.student_charges c
          WHERE c.teacher_id = p_teacher_id AND c.student_id = s.id AND c.status <> 'void'
        ), 0)
        - COALESCE((
          SELECT SUM(pm.amount)
          FROM public.payments pm
          WHERE pm.teacher_id = p_teacher_id AND pm.student_id = s.id
        ), 0) AS bal
      FROM public.students s
      WHERE s.teacher_id = p_teacher_id AND s.status = 'active'
    ) sub_bal;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'student_id', st.id,
    'numeric_code', st.numeric_code,
    'student_name', st.name,
    'guardian_phone', st.guardian_phone,
    'group_name', g.name,
    'session_date', gs.session_date,
    'start_time', to_char(gs.start_time, 'HH24:MI'),
    'attendance_status', a.status,
    'method', a.method,
    'server_recorded_at', a.server_recorded_at,
    'note', a.note,
    'balance_egp', CASE WHEN v_can_finance THEN GREATEST(
      COALESCE((SELECT SUM(c.amount - c.discount_amount) FROM public.student_charges c WHERE c.teacher_id = p_teacher_id AND c.student_id = st.id AND c.status <> 'void'), 0)
      - COALESCE((SELECT SUM(pm.amount) FROM public.payments pm WHERE pm.teacher_id = p_teacher_id AND pm.student_id = st.id), 0),
      0
    ) ELSE NULL END
  ) ORDER BY a.server_recorded_at DESC), '[]'::jsonb)
  INTO v_activity
  FROM public.attendance a
  JOIN public.students st ON st.id = a.student_id
  JOIN public.group_sessions gs ON gs.id = a.session_id
  JOIN public.groups g ON g.id = gs.group_id
  WHERE a.teacher_id = p_teacher_id
    AND gs.session_date = v_today
    AND (p_group_id IS NULL OR gs.group_id = p_group_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'title', n.title,
    'body', n.body,
    'is_read', n.is_read,
    'created_at', n.created_at
  ) ORDER BY n.created_at DESC), '[]'::jsonb)
  INTO v_notifications
  FROM (
    SELECT * FROM public.notifications
    WHERE user_id = auth.uid() AND (tenant_id IS NULL OR tenant_id = p_teacher_id)
    ORDER BY created_at DESC
    LIMIT 20
  ) n;

  RETURN jsonb_build_object(
    'today', v_today::text,
    'teacher', jsonb_build_object(
      'id', v_teacher.id,
      'center_name', v_teacher.center_name,
      'subject', v_teacher.subject,
      'status', v_teacher.status
    ),
    'subscription', CASE WHEN v_sub.id IS NULL THEN NULL ELSE jsonb_build_object(
      'plan_name', v_sub.plan_name,
      'status', v_sub.status,
      'ends_at', v_sub.ends_at,
      'max_students', v_sub.max_students,
      'max_groups', v_sub.max_groups,
      'max_assistants', v_sub.max_assistants,
      'max_monthly_exams', v_sub.max_monthly_exams,
      'is_expired', v_is_expired
    ) END,
    'usage', jsonb_build_object(
      'students', v_usage_students,
      'groups', v_usage_groups,
      'assistants', v_usage_assistants,
      'monthlyExams', v_usage_exams
    ),
    'kpis', jsonb_build_object(
      'totalStudents', v_total_students,
      'presentToday', v_present_today,
      'enrolledToday', v_enrolled_today,
      'monthCollectedEgp', v_month_collected,
      'totalArrearsEgp', v_total_arrears
    ),
    'todayActivity', v_activity,
    'notifications', v_notifications
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_dashboard(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_teacher_dashboard(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_teacher_students(
  p_teacher_id UUID,
  p_status TEXT DEFAULT 'all',
  p_q TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_can_finance BOOLEAN;
  v_q TEXT := lower(trim(coalesce(p_q, '')));
  v_rows JSONB;
BEGIN
  IF p_teacher_id IS NULL OR NOT (p_teacher_id IN (SELECT app.user_teacher_ids())) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_can_finance := app.has_tenant_permission(p_teacher_id, 'finance_collect')
    OR app.has_tenant_permission(p_teacher_id, 'finance_profit_reports');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', st.id,
    'numeric_code', st.numeric_code,
    'name', st.name,
    'grade', st.grade,
    'guardian_phone', st.guardian_phone,
    'notes', st.notes,
    'status', st.status,
    'qr_token', (
      SELECT qr.token_value
      FROM public.student_qr_tokens qr
      WHERE qr.student_id = st.id AND qr.teacher_id = p_teacher_id AND qr.is_active = true
      LIMIT 1
    ),
    'groups', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'student_id', gs.student_id,
        'group_id', gs.group_id,
        'group_name', g.name,
        'effective_from', gs.effective_from
      ) ORDER BY gs.effective_from DESC)
      FROM public.group_students gs
      JOIN public.groups g ON g.id = gs.group_id
      WHERE gs.teacher_id = p_teacher_id AND gs.student_id = st.id AND gs.effective_to IS NULL
    ), '[]'::jsonb),
    'balance_egp', CASE WHEN v_can_finance THEN GREATEST(
      COALESCE((SELECT SUM(c.amount - c.discount_amount) FROM public.student_charges c WHERE c.teacher_id = p_teacher_id AND c.student_id = st.id AND c.status <> 'void'), 0)
      - COALESCE((SELECT SUM(pm.amount) FROM public.payments pm WHERE pm.teacher_id = p_teacher_id AND pm.student_id = st.id), 0),
      0
    ) ELSE NULL END
  ) ORDER BY st.joined_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM public.students st
  WHERE st.teacher_id = p_teacher_id
    AND (coalesce(p_status, 'all') = 'all' OR st.status = p_status)
    AND (
      v_q = ''
      OR lower(st.name) LIKE '%' || v_q || '%'
      OR st.numeric_code LIKE '%' || v_q || '%'
    );

  RETURN jsonb_build_object('students', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_students(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_teacher_students(UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_student_with_audit(
  p_teacher_id UUID,
  p_student_id UUID,
  p_name TEXT,
  p_grade TEXT,
  p_guardian_phone TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.students
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_st public.students;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'students_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  UPDATE public.students
  SET name = trim(p_name),
      grade = trim(p_grade),
      guardian_phone = NULLIF(trim(coalesce(p_guardian_phone, '')), ''),
      notes = NULLIF(trim(coalesce(p_notes, '')), ''),
      updated_at = now()
  WHERE id = p_student_id AND teacher_id = p_teacher_id
  RETURNING * INTO v_st;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (auth.uid(), p_teacher_id, 'student_update', 'students', p_student_id::text, jsonb_build_object('name', v_st.name));

  RETURN v_st;
END;
$$;

REVOKE ALL ON FUNCTION public.update_student_with_audit(UUID, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_student_with_audit(UUID, UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_student_with_audit(
  p_teacher_id UUID,
  p_student_id UUID,
  p_status TEXT
)
RETURNS public.students
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_sub public.subscriptions;
  v_st public.students;
  v_count INTEGER;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'students_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_status NOT IN ('active', 'archived') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  v_sub := app.assert_active_subscription(p_teacher_id);

  SELECT * INTO v_st FROM public.students WHERE id = p_student_id AND teacher_id = p_teacher_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF p_status = 'active' AND v_st.status <> 'active' AND v_sub.max_students IS NOT NULL THEN
    SELECT COUNT(*) INTO v_count FROM public.students WHERE teacher_id = p_teacher_id AND status = 'active';
    IF v_count >= v_sub.max_students THEN
      RAISE EXCEPTION 'LIMIT_REACHED_STUDENTS';
    END IF;
  END IF;

  UPDATE public.students SET status = p_status, updated_at = now()
  WHERE id = p_student_id AND teacher_id = p_teacher_id
  RETURNING * INTO v_st;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (auth.uid(), p_teacher_id, 'student_status_change', 'students', p_student_id::text, jsonb_build_object('status', p_status));

  RETURN v_st;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_student_with_audit(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.archive_student_with_audit(UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.transfer_student_groups(
  p_teacher_id UUID,
  p_student_id UUID,
  p_group_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_gid UUID;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'students_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id AND teacher_id = p_teacher_id) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  -- Verify all target group IDs belong to this tenant
  IF p_group_ids IS NOT NULL AND array_length(p_group_ids, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(p_group_ids) AS g(id)
      WHERE NOT EXISTS (SELECT 1 FROM public.groups gr WHERE gr.id = g.id AND gr.teacher_id = p_teacher_id)
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  END IF;

  -- Close removed active enrollments (history preserved via effective_to)
  UPDATE public.group_students
  SET effective_to = now()
  WHERE teacher_id = p_teacher_id
    AND student_id = p_student_id
    AND effective_to IS NULL
    AND (p_group_ids IS NULL OR NOT (group_id = ANY(p_group_ids)));

  -- Insert newly added group enrollments
  IF p_group_ids IS NOT NULL THEN
    FOREACH v_gid IN ARRAY p_group_ids LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.group_students
        WHERE teacher_id = p_teacher_id AND group_id = v_gid AND student_id = p_student_id AND effective_to IS NULL
      ) THEN
        INSERT INTO public.group_students(teacher_id, group_id, student_id, created_by)
        VALUES (p_teacher_id, v_gid, p_student_id, auth.uid());
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (
    auth.uid(), p_teacher_id, 'student_groups_transfer', 'group_students', p_student_id::text,
    jsonb_build_object('group_ids', COALESCE(to_jsonb(p_group_ids), '[]'::jsonb))
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_student_groups(UUID, UUID, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_student_groups(UUID, UUID, UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.reissue_student_qr(
  p_teacher_id UUID,
  p_student_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_token TEXT;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'students_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id AND teacher_id = p_teacher_id) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  UPDATE public.student_qr_tokens
  SET is_active = false, revoked_at = now()
  WHERE student_id = p_student_id AND teacher_id = p_teacher_id AND is_active = true;

  v_token := replace(gen_random_uuid()::text, '-', '');

  INSERT INTO public.student_qr_tokens(teacher_id, student_id, token_value, is_active)
  VALUES (p_teacher_id, p_student_id, v_token, true);

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (auth.uid(), p_teacher_id, 'qr_reissue', 'student_qr_tokens', p_student_id::text, '{}'::jsonb);

  RETURN jsonb_build_object('qrToken', v_token);
END;
$$;

REVOKE ALL ON FUNCTION public.reissue_student_qr(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reissue_student_qr(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_group_session(
  p_teacher_id UUID,
  p_group_id UUID,
  p_session_date DATE DEFAULT NULL,
  p_start_time TIME DEFAULT NULL,
  p_end_time TIME DEFAULT NULL,
  p_grace_minutes INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_cairo_now TIMESTAMP := (now() AT TIME ZONE 'Africa/Cairo');
  v_date DATE := COALESCE(p_session_date, v_cairo_now::date);
  v_start TIME := COALESCE(p_start_time, date_trunc('minute', v_cairo_now)::time);
  v_end TIME := COALESCE(p_end_time, (v_start + INTERVAL '90 minutes')::time);
  v_grace INTEGER := COALESCE(p_grace_minutes, 15);
  v_group public.groups;
  v_sess public.group_sessions;
  v_existed BOOLEAN := false;
  v_present INTEGER := 0;
BEGIN
  IF NOT (
    app.has_tenant_permission(p_teacher_id, 'groups_manage')
    OR app.has_tenant_permission(p_teacher_id, 'attendance_scan')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  SELECT * INTO v_group FROM public.groups WHERE id = p_group_id AND teacher_id = p_teacher_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'GROUP_NOT_FOUND';
  END IF;

  SELECT * INTO v_sess
  FROM public.group_sessions
  WHERE teacher_id = p_teacher_id
    AND group_id = p_group_id
    AND session_date = v_date
    AND start_time = v_start
    AND status <> 'cancelled'
  LIMIT 1;

  IF FOUND THEN
    v_existed := true;
  ELSE
    INSERT INTO public.group_sessions(teacher_id, group_id, session_date, start_time, end_time, grace_minutes, status)
    VALUES (p_teacher_id, p_group_id, v_date, v_start, v_end, GREATEST(v_grace, 0), 'active')
    ON CONFLICT (teacher_id, group_id, session_date, start_time)
    DO UPDATE SET status = CASE WHEN group_sessions.status = 'cancelled' THEN 'active' ELSE group_sessions.status END
    RETURNING * INTO v_sess;
  END IF;

  SELECT COUNT(*)::int INTO v_present
  FROM public.attendance
  WHERE session_id = v_sess.id AND status IN ('present', 'late');

  RETURN jsonb_build_object(
    'existed', v_existed,
    'session', jsonb_build_object(
      'id', v_sess.id,
      'group_id', v_sess.group_id,
      'group_name', v_group.name,
      'session_date', v_sess.session_date::text,
      'start_time', to_char(v_sess.start_time, 'HH24:MI'),
      'end_time', to_char(v_sess.end_time, 'HH24:MI'),
      'grace_minutes', v_sess.grace_minutes,
      'status', v_sess.status,
      'present_count', v_present
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_group_session(UUID, UUID, DATE, TIME, TIME, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_group_session(UUID, UUID, DATE, TIME, TIME, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.scan_attendance_idempotent(
  p_teacher_id UUID,
  p_session_id UUID,
  p_qr_token TEXT DEFAULT NULL,
  p_numeric_code TEXT DEFAULT NULL,
  p_student_id UUID DEFAULT NULL,
  p_method TEXT DEFAULT 'qr',
  p_allow_cross_group_override BOOLEAN DEFAULT false,
  p_allow_inactive_override BOOLEAN DEFAULT false,
  p_client_action_id UUID DEFAULT NULL,
  p_client_scanned_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_method TEXT := CASE WHEN p_method = 'manual' THEN 'manual' ELSE 'qr' END;
  v_can_finance BOOLEAN;
  v_can_manage_students BOOLEAN;
  v_sync RECORD;
  v_sess RECORD;
  v_student public.students;
  v_groups JSONB;
  v_group_names TEXT;
  v_belongs BOOLEAN := false;
  v_bal NUMERIC := 0;
  v_fin_alert JSONB;
  v_existing public.attendance;
  v_cairo_now TIMESTAMP := (now() AT TIME ZONE 'Africa/Cairo');
  v_status TEXT := 'present';
  v_note TEXT := NULL;
  v_inserted public.attendance;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'attendance_scan') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  v_can_finance := app.has_tenant_permission(p_teacher_id, 'finance_collect')
    OR app.has_tenant_permission(p_teacher_id, 'finance_profit_reports');
  v_can_manage_students := app.has_tenant_permission(p_teacher_id, 'students_manage');

  IF p_client_action_id IS NOT NULL THEN
    SELECT status, result_payload INTO v_sync
    FROM public.sync_actions
    WHERE teacher_id = p_teacher_id AND client_action_id = p_client_action_id;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'outcome', 'already_synced',
        'message', 'تمت مزامنة هذه العملية مسبقًا.',
        'syncStatus', v_sync.status,
        'payload', v_sync.result_payload
      );
    END IF;
  END IF;

  SELECT gs.*, g.name AS group_name INTO v_sess
  FROM public.group_sessions gs
  JOIN public.groups g ON g.id = gs.group_id
  WHERE gs.id = p_session_id AND gs.teacher_id = p_teacher_id;

  IF NOT FOUND OR v_sess.status = 'cancelled' THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'conflict',
        jsonb_build_object('reason', 'SESSION_INVALID_OR_CANCELLED'));
    END IF;
    RETURN jsonb_build_object('outcome', 'conflict', 'message', 'الجلسة غير موجودة أو تم إلغاؤها.');
  END IF;

  IF p_student_id IS NOT NULL THEN
    SELECT * INTO v_student FROM public.students WHERE id = p_student_id AND teacher_id = p_teacher_id;
  ELSIF NULLIF(trim(coalesce(p_qr_token, '')), '') IS NOT NULL THEN
    SELECT s.* INTO v_student
    FROM public.student_qr_tokens qr
    JOIN public.students s ON s.id = qr.student_id
    WHERE qr.token_value = trim(p_qr_token) AND qr.teacher_id = p_teacher_id AND qr.is_active = true
    LIMIT 1;
  ELSIF NULLIF(trim(coalesce(p_numeric_code, '')), '') IS NOT NULL THEN
    SELECT * INTO v_student
    FROM public.students
    WHERE numeric_code = trim(p_numeric_code) AND teacher_id = p_teacher_id
    LIMIT 1;
  END IF;

  IF v_student.id IS NULL THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'rejected',
        jsonb_build_object('reason', 'STUDENT_NOT_FOUND'));
    END IF;
    RETURN jsonb_build_object('outcome', 'not_found', 'message', 'لم يتم العثور على طالب مطابق لهذا الكود.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name)), '[]'::jsonb),
         string_agg(g.name, '، '),
         COALESCE(bool_or(g.id = v_sess.group_id), false)
  INTO v_groups, v_group_names, v_belongs
  FROM public.group_students gs
  JOIN public.groups g ON g.id = gs.group_id
  WHERE gs.teacher_id = p_teacher_id AND gs.student_id = v_student.id AND gs.effective_to IS NULL;

  v_bal := GREATEST(
    COALESCE((SELECT SUM(c.amount - c.discount_amount) FROM public.student_charges c WHERE c.teacher_id = p_teacher_id AND c.student_id = v_student.id AND c.status <> 'void'), 0)
    - COALESCE((SELECT SUM(pm.amount) FROM public.payments pm WHERE pm.teacher_id = p_teacher_id AND pm.student_id = v_student.id), 0),
    0
  );

  v_fin_alert := jsonb_build_object(
    'hasArrears', (v_bal > 0),
    'balanceEgp', CASE WHEN v_can_finance THEN v_bal ELSE NULL END
  );

  IF v_student.status <> 'active' AND NOT (COALESCE(p_allow_inactive_override, false) AND v_can_manage_students) THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, v_student.id, 'conflict',
        jsonb_build_object('reason', 'INACTIVE_STUDENT'));
    END IF;
    RETURN jsonb_build_object(
      'outcome', 'inactive_student',
      'message', 'هذا الطالب مؤرشف أو غير نشط حاليًا ويحتاج لمراجعة.',
      'student', jsonb_build_object('id', v_student.id, 'name', v_student.name, 'numeric_code', v_student.numeric_code, 'status', v_student.status),
      'studentGroups', v_groups,
      'financialAlert', v_fin_alert
    );
  END IF;

  SELECT * INTO v_existing FROM public.attendance WHERE session_id = v_sess.id AND student_id = v_student.id;
  IF FOUND THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', v_sess.id, v_student.id, 'synced',
        jsonb_build_object('outcome', 'already_present'));
    END IF;
    RETURN jsonb_build_object(
      'outcome', 'already_present',
      'message', 'مسجل مسبقًا في هذه الجلسة.',
      'student', jsonb_build_object('id', v_student.id, 'name', v_student.name, 'numeric_code', v_student.numeric_code),
      'studentGroups', v_groups,
      'financialAlert', v_fin_alert
    );
  END IF;

  IF NOT v_belongs AND NOT COALESCE(p_allow_cross_group_override, false) THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', v_sess.id, v_student.id, 'conflict',
        jsonb_build_object('reason', 'DIFFERENT_GROUP'));
    END IF;
    RETURN jsonb_build_object(
      'outcome', 'different_group',
      'message', format('الطالب مسجل في مجموعة أخرى (%s).', COALESCE(v_group_names, 'بدون مجموعة')),
      'student', jsonb_build_object('id', v_student.id, 'name', v_student.name, 'numeric_code', v_student.numeric_code),
      'studentGroups', v_groups,
      'sessionGroupName', v_sess.group_name,
      'financialAlert', v_fin_alert
    );
  END IF;

  IF v_cairo_now::date = v_sess.session_date
     AND v_cairo_now::time > (v_sess.start_time + make_interval(mins => v_sess.grace_minutes)) THEN
    v_status := 'late';
  ELSE
    v_status := 'present';
  END IF;

  IF NOT v_belongs THEN
    v_note := 'تحويل حضور مؤقت من مجموعة أخرى';
  END IF;

  INSERT INTO public.attendance(
    teacher_id, session_id, student_id, status, method, client_scanned_at, recorded_by, note
  )
  VALUES (
    p_teacher_id, v_sess.id, v_student.id, v_status, v_method, p_client_scanned_at, auth.uid(), v_note
  )
  RETURNING * INTO v_inserted;

  IF p_client_action_id IS NOT NULL THEN
    INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
    VALUES (
      p_teacher_id, p_client_action_id, 'attendance', v_sess.id, v_student.id, 'synced',
      jsonb_build_object('attendanceId', v_inserted.id, 'status', v_status)
    );
  END IF;

  RETURN jsonb_build_object(
    'outcome', CASE WHEN v_status = 'late' THEN 'recorded_late' ELSE 'recorded' END,
    'message', CASE WHEN v_status = 'late' THEN 'تم تسجيل الحضور (متأخر).' ELSE 'تم تسجيل الحضور بنجاح.' END,
    'student', jsonb_build_object(
      'id', v_student.id,
      'name', v_student.name,
      'numeric_code', v_student.numeric_code,
      'status', v_student.status
    ),
    'studentGroups', v_groups,
    'financialAlert', v_fin_alert
  );
END;
$$;

REVOKE ALL ON FUNCTION public.scan_attendance_idempotent(UUID, UUID, TEXT, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, UUID, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scan_attendance_idempotent(UUID, UUID, TEXT, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, UUID, TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_attendance_batch(
  p_teacher_id UUID,
  p_actions JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_item JSONB;
  v_results JSONB := '[]'::jsonb;
  v_res JSONB;
  v_cid UUID;
  v_sid UUID;
  v_stid UUID;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'attendance_scan') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF jsonb_typeof(p_actions) <> 'array' OR jsonb_array_length(p_actions) > 500 THEN
    RAISE EXCEPTION 'INVALID_PAYLOAD';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_actions) LOOP
    BEGIN
      v_cid := NULLIF(trim(v_item->>'clientActionId'), '')::uuid;
      v_sid := NULLIF(trim(v_item->>'sessionId'), '')::uuid;
      v_stid := NULLIF(trim(v_item->>'studentId'), '')::uuid;

      IF v_cid IS NULL OR v_sid IS NULL THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'clientActionId', v_item->>'clientActionId',
          'outcome', 'conflict',
          'message', 'معرف العملية أو الجلسة غير صالح.'
        ));
        CONTINUE;
      END IF;

      v_res := public.scan_attendance_idempotent(
        p_teacher_id := p_teacher_id,
        p_session_id := v_sid,
        p_qr_token := v_item->>'qrToken',
        p_numeric_code := v_item->>'numericCode',
        p_student_id := v_stid,
        p_method := COALESCE(v_item->>'method', 'qr'),
        p_allow_cross_group_override := false,
        p_allow_inactive_override := false,
        p_client_action_id := v_cid,
        p_client_scanned_at := NULLIF(v_item->>'clientScannedAt', '')::timestamptz
      );
      v_results := v_results || jsonb_build_array(jsonb_build_object('clientActionId', v_cid::text) || v_res);
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'clientActionId', v_item->>'clientActionId',
        'outcome', 'conflict',
        'message', SQLERRM
      ));
    END;
  END LOOP;

  RETURN jsonb_build_object('results', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_attendance_batch(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_attendance_batch(UUID, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.edit_attendance_with_audit(
  p_teacher_id UUID,
  p_attendance_id UUID,
  p_status TEXT,
  p_reason TEXT
)
RETURNS public.attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_row public.attendance;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'attendance_edit') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF char_length(trim(coalesce(p_reason, ''))) < 2 THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  IF p_status NOT IN ('present', 'late', 'absent', 'excused') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  SELECT * INTO v_row FROM public.attendance WHERE id = p_attendance_id AND teacher_id = p_teacher_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  UPDATE public.attendance
  SET status = p_status,
      note = trim(p_reason)
  WHERE id = p_attendance_id AND teacher_id = p_teacher_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, reason, metadata)
  VALUES (
    auth.uid(), p_teacher_id, 'attendance_manual_edit', 'attendance', p_attendance_id::text,
    trim(p_reason), jsonb_build_object('new_status', p_status)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.edit_attendance_with_audit(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.edit_attendance_with_audit(UUID, UUID, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Teacher Finance & Daily Closures RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_student_payment(
  p_teacher_id UUID,
  p_student_id UUID,
  p_amount NUMERIC,
  p_method TEXT,
  p_charge_id UUID DEFAULT NULL,
  p_reference TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_payment public.payments;
  v_charge public.student_charges;
  v_alloc_total NUMERIC := 0;
  v_net_due NUMERIC := 0;
  v_alloc_amt NUMERIC := 0;
  v_new_bal NUMERIC := 0;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'finance_collect') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  IF p_method NOT IN ('cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other') THEN
    RAISE EXCEPTION 'INVALID_METHOD';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id AND teacher_id = p_teacher_id) THEN
    RAISE EXCEPTION 'STUDENT_NOT_FOUND';
  END IF;

  INSERT INTO public.payments(
    teacher_id, student_id, amount, payment_method, reference, notes, is_reversal, recorded_by
  )
  VALUES (
    p_teacher_id, p_student_id, p_amount, p_method,
    NULLIF(trim(coalesce(p_reference, '')), ''),
    NULLIF(trim(coalesce(p_notes, '')), ''),
    false, auth.uid()
  )
  RETURNING * INTO v_payment;

  IF p_charge_id IS NOT NULL THEN
    SELECT * INTO v_charge
    FROM public.student_charges
    WHERE id = p_charge_id AND teacher_id = p_teacher_id AND student_id = p_student_id AND status <> 'void'
    FOR UPDATE;

    IF FOUND THEN
      SELECT COALESCE(SUM(allocated_amount), 0) INTO v_alloc_total
      FROM public.payment_allocations
      WHERE charge_id = v_charge.id AND teacher_id = p_teacher_id;

      v_net_due := GREATEST(v_charge.amount - v_charge.discount_amount, 0);
      v_alloc_amt := LEAST(p_amount, GREATEST(v_net_due - v_alloc_total, 0));

      IF v_alloc_amt > 0 THEN
        INSERT INTO public.payment_allocations(teacher_id, payment_id, charge_id, allocated_amount)
        VALUES (p_teacher_id, v_payment.id, v_charge.id, v_alloc_amt);

        v_alloc_total := v_alloc_total + v_alloc_amt;
        UPDATE public.student_charges
        SET status = CASE WHEN v_alloc_total >= v_net_due THEN 'paid' ELSE 'partial' END
        WHERE id = v_charge.id;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (
    auth.uid(), p_teacher_id, 'payment_record', 'payments', v_payment.id::text,
    jsonb_build_object('student_id', p_student_id, 'amount', p_amount, 'method', p_method)
  );

  v_new_bal := GREATEST(
    COALESCE((SELECT SUM(c.amount - c.discount_amount) FROM public.student_charges c WHERE c.teacher_id = p_teacher_id AND c.student_id = p_student_id AND c.status <> 'void'), 0)
    - COALESCE((SELECT SUM(pm.amount) FROM public.payments pm WHERE pm.teacher_id = p_teacher_id AND pm.student_id = p_student_id), 0),
    0
  );

  RETURN jsonb_build_object('id', v_payment.id, 'newBalanceEgp', v_new_bal);
END;
$$;

REVOKE ALL ON FUNCTION public.record_student_payment(UUID, UUID, NUMERIC, TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_student_payment(UUID, UUID, NUMERIC, TEXT, UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_teacher_payments_enriched(p_teacher_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'finance_collect') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', pm.id,
    'student_name', st.name,
    'numeric_code', st.numeric_code,
    'amount_egp', pm.amount,
    'payment_method', pm.payment_method,
    'paid_at', pm.paid_at,
    'is_reversal', pm.is_reversal,
    'has_been_reversed', EXISTS(SELECT 1 FROM public.payments rv WHERE rv.reversed_payment_id = pm.id),
    'reversal_reason', pm.reversal_reason,
    'recorded_by_name', COALESCE(pr.display_name, '')
  ) ORDER BY pm.paid_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT * FROM public.payments WHERE teacher_id = p_teacher_id ORDER BY paid_at DESC LIMIT 200
  ) pm
  JOIN public.students st ON st.id = pm.student_id
  LEFT JOIN public.profiles pr ON pr.user_id = pm.recorded_by;

  RETURN jsonb_build_object('payments', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_payments_enriched(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_teacher_payments_enriched(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_daily_closures_summary(p_teacher_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_expected NUMERIC := 0;
  v_closures JSONB;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'finance_daily_close') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_expected
  FROM public.payments
  WHERE teacher_id = p_teacher_id
    AND payment_method = 'cash'
    AND (paid_at AT TIME ZONE 'Africa/Cairo')::date = v_today;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', dc.id,
    'closure_date', dc.closure_date::text,
    'expected_egp', dc.expected_cash,
    'counted_egp', dc.counted_cash,
    'difference_egp', dc.difference,
    'closed_by_name', COALESCE(pr.display_name, ''),
    'notes', dc.notes
  ) ORDER BY dc.closure_date DESC), '[]'::jsonb)
  INTO v_closures
  FROM public.daily_closures dc
  LEFT JOIN public.profiles pr ON pr.user_id = dc.closed_by
  WHERE dc.teacher_id = p_teacher_id;

  RETURN jsonb_build_object('todayExpectedCashEgp', v_expected, 'closures', v_closures);
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_closures_summary(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_daily_closures_summary(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_daily_closure(
  p_teacher_id UUID,
  p_counted_cash NUMERIC,
  p_closure_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.daily_closures
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_date DATE := COALESCE(p_closure_date, (now() AT TIME ZONE 'Africa/Cairo')::date);
  v_expected NUMERIC := 0;
  v_diff NUMERIC := 0;
  v_row public.daily_closures;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'finance_daily_close') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF COALESCE(p_counted_cash, -1) < 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_expected
  FROM public.payments
  WHERE teacher_id = p_teacher_id
    AND payment_method = 'cash'
    AND (paid_at AT TIME ZONE 'Africa/Cairo')::date = v_date;

  v_diff := p_counted_cash - v_expected;

  INSERT INTO public.daily_closures(
    teacher_id, closure_date, expected_cash, counted_cash, difference, notes, closed_by
  )
  VALUES (
    p_teacher_id, v_date, v_expected, p_counted_cash, v_diff,
    NULLIF(trim(coalesce(p_notes, '')), ''), auth.uid()
  )
  ON CONFLICT (teacher_id, closure_date)
  DO UPDATE SET
    expected_cash = EXCLUDED.expected_cash,
    counted_cash = EXCLUDED.counted_cash,
    difference = EXCLUDED.difference,
    notes = EXCLUDED.notes,
    closed_by = EXCLUDED.closed_by,
    closed_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (
    auth.uid(), p_teacher_id, 'daily_closure', 'daily_closures', v_row.id::text,
    jsonb_build_object('date', v_date, 'expected', v_expected, 'counted', p_counted_cash, 'diff', v_diff)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.create_daily_closure(UUID, NUMERIC, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_daily_closure(UUID, NUMERIC, DATE, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_teacher_finance_summary(p_teacher_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_month_start DATE := date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date;
  v_month_end DATE := (v_month_start + INTERVAL '1 month')::date;
  v_month_prefix TEXT := to_char(v_month_start, 'YYYY-MM');
  v_income NUMERIC := 0;
  v_expenses NUMERIC := 0;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'finance_profit_reports') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_income
  FROM public.payments
  WHERE teacher_id = p_teacher_id
    AND paid_at >= (v_month_start::timestamp AT TIME ZONE 'Africa/Cairo')
    AND paid_at < (v_month_end::timestamp AT TIME ZONE 'Africa/Cairo');

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses
  FROM public.expenses
  WHERE teacher_id = p_teacher_id
    AND expense_date >= v_month_start
    AND expense_date < v_month_end;

  RETURN jsonb_build_object(
    'monthPrefix', v_month_prefix,
    'monthIncomeEgp', v_income,
    'monthExpensesEgp', v_expenses,
    'netProfitEgp', v_income - v_expenses
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_finance_summary(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_teacher_finance_summary(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Guardian Portal Invites & Read-Only Portal RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_portal_invite(
  p_teacher_id UUID,
  p_student_id UUID,
  p_valid_hours INTEGER DEFAULT 48
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_code TEXT;
  v_hash TEXT;
  v_expires TIMESTAMPTZ;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'portal_invites') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id AND teacher_id = p_teacher_id) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  v_hash := encode(sha256(convert_to(v_code, 'UTF8')), 'hex');
  v_expires := now() + make_interval(hours => GREATEST(COALESCE(p_valid_hours, 48), 1));

  INSERT INTO public.portal_invites(teacher_id, student_id, invite_code_hash, expires_at, created_by)
  VALUES (p_teacher_id, p_student_id, v_hash, v_expires, auth.uid());

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (auth.uid(), p_teacher_id, 'portal_invite_create', 'portal_invites', p_student_id::text, '{}'::jsonb);

  RETURN jsonb_build_object('inviteCode', v_code, 'expiresAt', v_expires);
END;
$$;

REVOKE ALL ON FUNCTION public.create_portal_invite(UUID, UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_portal_invite(UUID, UUID, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_portal_invites_and_links(p_teacher_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_invites JSONB;
  v_links JSONB;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'portal_invites') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', pi.id,
    'student_name', s.name,
    'numeric_code', s.numeric_code,
    'expires_at', pi.expires_at,
    'redeemed_at', pi.redeemed_at
  ) ORDER BY pi.created_at DESC), '[]'::jsonb)
  INTO v_invites
  FROM (
    SELECT * FROM public.portal_invites WHERE teacher_id = p_teacher_id ORDER BY created_at DESC LIMIT 50
  ) pi
  JOIN public.students s ON s.id = pi.student_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', gl.id,
    'student_name', s.name,
    'numeric_code', s.numeric_code,
    'guardian_name', pr.display_name,
    'guardian_email', COALESCE(u.email, ''),
    'status', gl.status
  ) ORDER BY gl.linked_at DESC), '[]'::jsonb)
  INTO v_links
  FROM public.guardian_links gl
  JOIN public.students s ON s.id = gl.student_id
  JOIN public.profiles pr ON pr.user_id = gl.guardian_user_id
  LEFT JOIN auth.users u ON u.id = gl.guardian_user_id
  WHERE gl.teacher_id = p_teacher_id;

  RETURN jsonb_build_object('invites', v_invites, 'links', v_links);
END;
$$;

REVOKE ALL ON FUNCTION public.list_portal_invites_and_links(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_portal_invites_and_links(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.portal_get_children()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'name', s.name,
    'numeric_code', s.numeric_code,
    'grade', s.grade,
    'status', s.status,
    'center_name', t.center_name,
    'subject', t.subject
  ) ORDER BY gl.linked_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM public.guardian_links gl
  JOIN public.profiles pr ON pr.user_id = gl.guardian_user_id AND pr.status = 'active'
  JOIN public.students s ON s.id = gl.student_id
  JOIN public.teachers t ON t.id = gl.teacher_id
  WHERE gl.guardian_user_id = auth.uid()
    AND gl.status = 'active';

  RETURN jsonb_build_object('children', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.portal_get_children() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_children() TO authenticated;

CREATE OR REPLACE FUNCTION public.portal_get_student_bundle(p_student_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_link RECORD;
  v_groups JSONB;
  v_total_sessions INTEGER := 0;
  v_attended_sessions INTEGER := 0;
  v_att_logs JSONB;
  v_exam_scores JSONB;
  v_latest_exam JSONB;
  v_charges JSONB;
  v_payments JSONB;
  v_homework JSONB;
  v_total_charges NUMERIC := 0;
  v_total_paid NUMERIC := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT gl.teacher_id, s.id, s.name, s.numeric_code, s.grade, s.status,
         t.center_name, t.subject,
         (SELECT qr.token_value FROM public.student_qr_tokens qr WHERE qr.student_id = s.id AND qr.is_active = true LIMIT 1) AS qr_token
  INTO v_link
  FROM public.guardian_links gl
  JOIN public.profiles pr ON pr.user_id = gl.guardian_user_id AND pr.status = 'active'
  JOIN public.students s ON s.id = gl.student_id
  JOIN public.teachers t ON t.id = gl.teacher_id
  WHERE gl.guardian_user_id = auth.uid()
    AND gl.student_id = p_student_id
    AND gl.status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'subject', g.subject)), '[]'::jsonb)
  INTO v_groups
  FROM public.group_students gs
  JOIN public.groups g ON g.id = gs.group_id
  WHERE gs.teacher_id = v_link.teacher_id AND gs.student_id = p_student_id AND gs.effective_to IS NULL;

  SELECT COUNT(*)::int,
         COALESCE(SUM(CASE WHEN a.status IN ('present', 'late') THEN 1 ELSE 0 END), 0)::int
  INTO v_total_sessions, v_attended_sessions
  FROM public.attendance a
  JOIN public.group_sessions gs ON gs.id = a.session_id
  WHERE a.teacher_id = v_link.teacher_id AND a.student_id = p_student_id AND gs.status <> 'cancelled';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'status', t.status,
    'method', t.method,
    'server_recorded_at', t.server_recorded_at,
    'session_date', t.session_date,
    'start_time', t.start_time,
    'group_name', t.group_name
  )), '[]'::jsonb)
  INTO v_att_logs
  FROM (
    SELECT a.status, a.method, a.server_recorded_at, gs.session_date::text AS session_date,
           to_char(gs.start_time, 'HH24:MI') AS start_time, g.name AS group_name
    FROM public.attendance a
    JOIN public.group_sessions gs ON gs.id = a.session_id
    JOIN public.groups g ON g.id = gs.group_id
    WHERE a.teacher_id = v_link.teacher_id AND a.student_id = p_student_id AND gs.status <> 'cancelled'
    ORDER BY gs.session_date DESC, gs.start_time DESC
    LIMIT 30
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'title', x.title,
    'exam_type', x.exam_type,
    'exam_date', x.exam_date,
    'max_score', x.max_score,
    'score', x.score,
    'note', x.note
  )), '[]'::jsonb)
  INTO v_exam_scores
  FROM (
    SELECT e.title, e.exam_type, e.exam_date::text AS exam_date, e.max_score, es.score, es.note
    FROM public.exam_scores es
    JOIN public.exams e ON e.id = es.exam_id
    WHERE es.teacher_id = v_link.teacher_id AND es.student_id = p_student_id
    ORDER BY e.exam_date DESC
    LIMIT 20
  ) x;

  v_latest_exam := CASE WHEN jsonb_array_length(v_exam_scores) > 0 THEN v_exam_scores->0 ELSE NULL END;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'charge_type', c.charge_type,
    'amount_egp', GREATEST(c.amount - c.discount_amount, 0),
    'status', c.status,
    'due_date', c.due_date::text
  ) ORDER BY c.due_date DESC), '[]'::jsonb),
  COALESCE(SUM(GREATEST(c.amount - c.discount_amount, 0)), 0)
  INTO v_charges, v_total_charges
  FROM public.student_charges c
  WHERE c.teacher_id = v_link.teacher_id AND c.student_id = p_student_id AND c.status <> 'void';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', pm.id,
    'amount_egp', pm.amount,
    'payment_method', pm.payment_method,
    'paid_at', pm.paid_at,
    'is_reversal', pm.is_reversal,
    'notes', pm.notes
  ) ORDER BY pm.paid_at DESC), '[]'::jsonb),
  COALESCE(SUM(pm.amount), 0)
  INTO v_payments, v_total_paid
  FROM public.payments pm
  WHERE pm.teacher_id = v_link.teacher_id AND pm.student_id = p_student_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'title', hw.title,
    'due_date', hw.due_date::text,
    'status', COALESCE(hs.status, 'not_submitted'),
    'note', hs.note
  ) ORDER BY hw.due_date DESC), '[]'::jsonb)
  INTO v_homework
  FROM public.group_students gs
  JOIN public.homework hw ON hw.group_id = gs.group_id AND hw.teacher_id = gs.teacher_id
  LEFT JOIN public.homework_submissions hs ON hs.homework_id = hw.id AND hs.student_id = gs.student_id
  WHERE gs.teacher_id = v_link.teacher_id AND gs.student_id = p_student_id AND gs.effective_to IS NULL;

  RETURN jsonb_build_object(
    'student', jsonb_build_object(
      'id', v_link.id,
      'name', v_link.name,
      'numeric_code', v_link.numeric_code,
      'grade', v_link.grade,
      'status', v_link.status,
      'center_name', v_link.center_name,
      'subject', v_link.subject,
      'qr_token', v_link.qr_token,
      'groups', v_groups
    ),
    'summary', jsonb_build_object(
      'attendanceRate', CASE WHEN v_total_sessions > 0 THEN round((v_attended_sessions::numeric / v_total_sessions::numeric) * 100)::int ELSE NULL END,
      'attendedSessions', v_attended_sessions,
      'totalSessions', v_total_sessions,
      'balanceDueEgp', GREATEST(v_total_charges - v_total_paid, 0),
      'latestExam', v_latest_exam
    ),
    'attendanceLogs', v_att_logs,
    'examScores', v_exam_scores,
    'charges', v_charges,
    'payments', v_payments,
    'homework', v_homework
  );
END;
$$;

REVOKE ALL ON FUNCTION public.portal_get_student_bundle(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_student_bundle(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Patch Migration 003 RPC search_path (extensions for gen_random_bytes) & Grants
-- ----------------------------------------------------------------------------
ALTER FUNCTION public.create_student_with_limit(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) SET search_path = public, extensions, auth;
ALTER FUNCTION public.create_group_with_limit(UUID, TEXT, TEXT, TEXT, INTEGER) SET search_path = public, extensions, auth;
ALTER FUNCTION public.create_exam_with_limit(UUID, UUID, TEXT, TEXT, DATE, NUMERIC, TEXT) SET search_path = public, extensions, auth;
ALTER FUNCTION public.record_attendance_idempotent(UUID, UUID, UUID, TEXT, UUID, TIMESTAMPTZ) SET search_path = public, extensions, auth;
ALTER FUNCTION public.reverse_payment_atomic(UUID, UUID, TEXT) SET search_path = public, extensions, auth;

REVOKE ALL ON FUNCTION public.create_student_with_limit(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_student_with_limit(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.create_group_with_limit(UUID, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_group_with_limit(UUID, TEXT, TEXT, TEXT, INTEGER) TO authenticated;
REVOKE ALL ON FUNCTION public.create_exam_with_limit(UUID, UUID, TEXT, TEXT, DATE, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_exam_with_limit(UUID, UUID, TEXT, TEXT, DATE, NUMERIC, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.record_attendance_idempotent(UUID, UUID, UUID, TEXT, UUID, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_attendance_idempotent(UUID, UUID, UUID, TEXT, UUID, TIMESTAMPTZ) TO authenticated;
REVOKE ALL ON FUNCTION public.reverse_payment_atomic(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reverse_payment_atomic(UUID, UUID, TEXT) TO authenticated;

