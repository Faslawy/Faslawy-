-- ============================================================================
-- FASLAWY v2.0 — Atomic Database RPC Functions
-- Enforces subscription limits with row locks (SELECT ... FOR UPDATE),
-- prevents duplicate attendance/sync, and protects financial ledger integrity.
-- ============================================================================

-- 1. Helper to lock and validate active subscription
CREATE OR REPLACE FUNCTION app.assert_active_subscription(p_teacher_id UUID)
RETURNS public.subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sub public.subscriptions;
BEGIN
  SELECT * INTO v_sub
  FROM public.subscriptions
  WHERE teacher_id = p_teacher_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBSCRIPTION_NOT_FOUND';
  END IF;

  IF v_sub.status = 'suspended' THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED';
  END IF;

  IF v_sub.status = 'expired' OR v_sub.ends_at < now() THEN
    RAISE EXCEPTION 'SUBSCRIPTION_EXPIRED';
  END IF;

  RETURN v_sub;
END;
$$;

-- 2. Atomic Create Student with Package Limit Enforcement
CREATE OR REPLACE FUNCTION public.create_student_with_limit(
  p_teacher_id UUID,
  p_numeric_code TEXT,
  p_name TEXT,
  p_grade TEXT,
  p_guardian_phone TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.students
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sub public.subscriptions;
  v_count INTEGER;
  v_student public.students;
  v_qr TEXT;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'students_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_sub := app.assert_active_subscription(p_teacher_id);

  IF v_sub.max_students IS NOT NULL THEN
    SELECT COUNT(*) INTO v_count
    FROM public.students
    WHERE teacher_id = p_teacher_id AND status = 'active';

    IF v_count >= v_sub.max_students THEN
      RAISE EXCEPTION 'LIMIT_REACHED_STUDENTS';
    END IF;
  END IF;

  INSERT INTO public.students(teacher_id, numeric_code, name, grade, guardian_phone, notes, created_by)
  VALUES (p_teacher_id, p_numeric_code, trim(p_name), trim(p_grade), p_guardian_phone, p_notes, auth.uid())
  RETURNING * INTO v_student;

  v_qr := encode(gen_random_bytes(16), 'hex');
  INSERT INTO public.student_qr_tokens(teacher_id, student_id, token_value)
  VALUES (p_teacher_id, v_student.id, v_qr);

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata)
  VALUES (auth.uid(), p_teacher_id, 'student_create', 'students', v_student.id::text,
    jsonb_build_object('numeric_code', p_numeric_code));

  RETURN v_student;
END;
$$;

-- 3. Atomic Create Group with Package Limit Enforcement
CREATE OR REPLACE FUNCTION public.create_group_with_limit(
  p_teacher_id UUID,
  p_name TEXT,
  p_subject TEXT DEFAULT NULL,
  p_grade TEXT DEFAULT NULL,
  p_capacity INTEGER DEFAULT NULL
)
RETURNS public.groups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sub public.subscriptions;
  v_count INTEGER;
  v_group public.groups;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'groups_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_sub := app.assert_active_subscription(p_teacher_id);

  IF v_sub.max_groups IS NOT NULL THEN
    SELECT COUNT(*) INTO v_count
    FROM public.groups
    WHERE teacher_id = p_teacher_id AND status = 'active';

    IF v_count >= v_sub.max_groups THEN
      RAISE EXCEPTION 'LIMIT_REACHED_GROUPS';
    END IF;
  END IF;

  INSERT INTO public.groups(teacher_id, name, subject, grade, capacity)
  VALUES (p_teacher_id, trim(p_name), p_subject, p_grade, p_capacity)
  RETURNING * INTO v_group;

  RETURN v_group;
END;
$$;

-- 4. Atomic Create Exam with Monthly Limit (Asia/Cairo timezone)
CREATE OR REPLACE FUNCTION public.create_exam_with_limit(
  p_teacher_id UUID,
  p_group_id UUID,
  p_title TEXT,
  p_exam_type TEXT,
  p_exam_date DATE,
  p_max_score NUMERIC,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.exams
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sub public.subscriptions;
  v_month_start DATE;
  v_month_end DATE;
  v_count INTEGER;
  v_exam public.exams;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'exams_manage') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_sub := app.assert_active_subscription(p_teacher_id);

  IF v_sub.max_monthly_exams IS NOT NULL THEN
    v_month_start := date_trunc('month', (now() AT TIME ZONE 'Africa/Cairo'))::date;
    v_month_end := (v_month_start + INTERVAL '1 month')::date;

    SELECT COUNT(*) INTO v_count
    FROM public.exams
    WHERE teacher_id = p_teacher_id
      AND created_at >= (v_month_start::timestamp AT TIME ZONE 'Africa/Cairo')
      AND created_at < (v_month_end::timestamp AT TIME ZONE 'Africa/Cairo');

    IF v_count >= v_sub.max_monthly_exams THEN
      RAISE EXCEPTION 'LIMIT_REACHED_MONTHLY_EXAMS';
    END IF;
  END IF;

  INSERT INTO public.exams(teacher_id, group_id, title, exam_type, exam_date, max_score, notes, created_by)
  VALUES (p_teacher_id, p_group_id, trim(p_title), p_exam_type, p_exam_date, p_max_score, p_notes, auth.uid())
  RETURNING * INTO v_exam;

  RETURN v_exam;
END;
$$;

-- 5. Idempotent Attendance Recording (Supports Offline Queue client_action_id)
CREATE OR REPLACE FUNCTION public.record_attendance_idempotent(
  p_teacher_id UUID,
  p_session_id UUID,
  p_student_id UUID,
  p_method TEXT,
  p_client_action_id UUID DEFAULT NULL,
  p_client_scanned_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_existing public.attendance;
  v_session public.group_sessions;
  v_student public.students;
  v_status TEXT;
  v_inserted public.attendance;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'attendance_scan') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_method NOT IN ('qr', 'manual') THEN
    RAISE EXCEPTION 'INVALID_METHOD';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF p_client_action_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.sync_actions
      WHERE teacher_id = p_teacher_id AND client_action_id = p_client_action_id
    ) THEN
      RETURN jsonb_build_object('outcome', 'already_synced');
    END IF;
  END IF;

  SELECT * INTO v_student
  FROM public.students
  WHERE id = p_student_id AND teacher_id = p_teacher_id;

  IF NOT FOUND THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'rejected', jsonb_build_object('reason', 'STUDENT_NOT_FOUND'));
    END IF;
    RETURN jsonb_build_object('outcome', 'not_found', 'reason', 'STUDENT_NOT_FOUND');
  END IF;

  IF v_student.status <> 'active' THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'conflict', jsonb_build_object('reason', 'INACTIVE_STUDENT'));
    END IF;
    RETURN jsonb_build_object('outcome', 'inactive_student', 'reason', 'INACTIVE_STUDENT');
  END IF;

  SELECT * INTO v_session
  FROM public.group_sessions
  WHERE id = p_session_id AND teacher_id = p_teacher_id;

  IF NOT FOUND OR v_session.status = 'cancelled' THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'conflict', jsonb_build_object('reason', 'SESSION_INVALID_OR_CANCELLED'));
    END IF;
    RETURN jsonb_build_object('outcome', 'conflict', 'reason', 'SESSION_INVALID_OR_CANCELLED');
  END IF;

  SELECT * INTO v_existing
  FROM public.attendance
  WHERE session_id = p_session_id AND student_id = p_student_id;

  IF FOUND THEN
    IF p_client_action_id IS NOT NULL THEN
      INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
      VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'synced', jsonb_build_object('outcome', 'already_present'));
    END IF;
    RETURN jsonb_build_object('outcome', 'already_present', 'record', to_jsonb(v_existing));
  END IF;

  -- Determine present vs late using server time (Africa/Cairo)
  IF ((now() AT TIME ZONE 'Africa/Cairo')::time) > (v_session.start_time + make_interval(mins => v_session.grace_minutes))
     AND (now() AT TIME ZONE 'Africa/Cairo')::date = v_session.session_date THEN
    v_status := 'late';
  ELSE
    v_status := 'present';
  END IF;

  INSERT INTO public.attendance(teacher_id, session_id, student_id, status, method, client_scanned_at, recorded_by)
  VALUES (p_teacher_id, p_session_id, p_student_id, v_status, p_method, p_client_scanned_at, auth.uid())
  RETURNING * INTO v_inserted;

  IF p_client_action_id IS NOT NULL THEN
    INSERT INTO public.sync_actions(teacher_id, client_action_id, action_type, session_id, student_id, status, result_payload)
    VALUES (p_teacher_id, p_client_action_id, 'attendance', p_session_id, p_student_id, 'synced', jsonb_build_object('attendance_id', v_inserted.id));
  END IF;

  RETURN jsonb_build_object('outcome', 'recorded', 'record', to_jsonb(v_inserted));
END;
$$;

-- 6. Atomic Payment Reversal (Preserves original record, creates compensating entry + audit log)
CREATE OR REPLACE FUNCTION public.reverse_payment_atomic(
  p_teacher_id UUID,
  p_payment_id UUID,
  p_reason TEXT
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_orig public.payments;
  v_rev public.payments;
  v_alloc RECORD;
  v_charge public.student_charges;
  v_net_alloc NUMERIC;
  v_net_due NUMERIC;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'finance_collect') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.assert_active_subscription(p_teacher_id);

  IF trim(coalesce(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'REVERSAL_REASON_REQUIRED';
  END IF;

  SELECT * INTO v_orig
  FROM public.payments
  WHERE id = p_payment_id AND teacher_id = p_teacher_id
  FOR UPDATE;

  IF NOT FOUND OR v_orig.is_reversal THEN
    RAISE EXCEPTION 'PAYMENT_NOT_REVERSIBLE';
  END IF;

  IF EXISTS (SELECT 1 FROM public.payments WHERE reversed_payment_id = p_payment_id) THEN
    RAISE EXCEPTION 'ALREADY_REVERSED';
  END IF;

  INSERT INTO public.payments(
    teacher_id, student_id, amount, payment_method, reference, notes,
    is_reversal, reversed_payment_id, reversal_reason, recorded_by
  )
  VALUES (
    p_teacher_id, v_orig.student_id, -v_orig.amount, v_orig.payment_method, v_orig.reference,
    'عكس دفعة مالية', true, v_orig.id, trim(p_reason), auth.uid()
  )
  RETURNING * INTO v_rev;

  -- Compensate allocations and recompute each linked charge status
  FOR v_alloc IN
    SELECT charge_id, allocated_amount
    FROM public.payment_allocations
    WHERE payment_id = v_orig.id AND teacher_id = p_teacher_id
  LOOP
    INSERT INTO public.payment_allocations(teacher_id, payment_id, charge_id, allocated_amount)
    VALUES (p_teacher_id, v_rev.id, v_alloc.charge_id, -v_alloc.allocated_amount);

    SELECT * INTO v_charge
    FROM public.student_charges
    WHERE id = v_alloc.charge_id AND teacher_id = p_teacher_id
    FOR UPDATE;

    IF FOUND AND v_charge.status <> 'void' THEN
      SELECT COALESCE(SUM(allocated_amount), 0) INTO v_net_alloc
      FROM public.payment_allocations
      WHERE charge_id = v_charge.id AND teacher_id = p_teacher_id;

      v_net_due := GREATEST(v_charge.amount - v_charge.discount_amount, 0);
      UPDATE public.student_charges
      SET status = CASE
        WHEN v_net_alloc >= v_net_due THEN 'paid'
        WHEN v_net_alloc > 0 THEN 'partial'
        ELSE 'open'
      END
      WHERE id = v_charge.id;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, reason, metadata)
  VALUES (
    auth.uid(), p_teacher_id, 'payment_reverse', 'payments', v_orig.id::text,
    trim(p_reason), jsonb_build_object('reversal_id', v_rev.id, 'amount', v_orig.amount)
  );

  RETURN v_rev;
END;
$$;

-- 7. Trigger: Validate Exam Score <= Exam Max Score
CREATE OR REPLACE FUNCTION app.validate_exam_score()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, auth
AS $$
DECLARE
  v_max NUMERIC;
BEGIN
  SELECT max_score INTO v_max FROM public.exams WHERE id = NEW.exam_id AND teacher_id = NEW.teacher_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EXAM_NOT_FOUND';
  END IF;
  IF NEW.score < 0 OR NEW.score > v_max THEN
    RAISE EXCEPTION 'SCORE_OUT_OF_RANGE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_exam_score ON public.exam_scores;
CREATE TRIGGER trg_validate_exam_score
BEFORE INSERT OR UPDATE ON public.exam_scores
FOR EACH ROW EXECUTE FUNCTION app.validate_exam_score();

-- 8. Triggers: Enforce Active Subscription & Package Limits on Direct Inserts
CREATE OR REPLACE FUNCTION app.enforce_subscription_limits()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sub public.subscriptions;
  v_count INTEGER;
  v_month_start DATE;
  v_month_end DATE;
BEGIN
  -- Initial teacher_admin onboarding row is managed by super_admin
  IF TG_TABLE_NAME = 'tenant_members' AND NEW.role <> 'assistant' THEN
    RETURN NEW;
  END IF;

  v_sub := app.assert_active_subscription(NEW.teacher_id);

  IF TG_TABLE_NAME = 'students' AND v_sub.max_students IS NOT NULL THEN
    SELECT COUNT(*) INTO v_count
    FROM public.students
    WHERE teacher_id = NEW.teacher_id AND status = 'active';
    IF v_count >= v_sub.max_students THEN
      RAISE EXCEPTION 'LIMIT_REACHED_STUDENTS';
    END IF;
  ELSIF TG_TABLE_NAME = 'groups' AND v_sub.max_groups IS NOT NULL THEN
    SELECT COUNT(*) INTO v_count
    FROM public.groups
    WHERE teacher_id = NEW.teacher_id AND status = 'active';
    IF v_count >= v_sub.max_groups THEN
      RAISE EXCEPTION 'LIMIT_REACHED_GROUPS';
    END IF;
  ELSIF TG_TABLE_NAME = 'tenant_members' AND NEW.role = 'assistant' AND v_sub.max_assistants IS NOT NULL THEN
    SELECT COUNT(*) INTO v_count
    FROM public.tenant_members
    WHERE teacher_id = NEW.teacher_id AND role = 'assistant' AND status = 'active';
    IF v_count >= v_sub.max_assistants THEN
      RAISE EXCEPTION 'LIMIT_REACHED_ASSISTANTS';
    END IF;
  ELSIF TG_TABLE_NAME = 'exams' AND v_sub.max_monthly_exams IS NOT NULL THEN
    v_month_start := date_trunc('month', (now() AT TIME ZONE 'Africa/Cairo'))::date;
    v_month_end := (v_month_start + INTERVAL '1 month')::date;
    SELECT COUNT(*) INTO v_count
    FROM public.exams
    WHERE teacher_id = NEW.teacher_id
      AND created_at >= (v_month_start::timestamp AT TIME ZONE 'Africa/Cairo')
      AND created_at < (v_month_end::timestamp AT TIME ZONE 'Africa/Cairo');
    IF v_count >= v_sub.max_monthly_exams THEN
      RAISE EXCEPTION 'LIMIT_REACHED_MONTHLY_EXAMS';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_limit_students ON public.students;
CREATE TRIGGER trg_enforce_limit_students
BEFORE INSERT ON public.students
FOR EACH ROW EXECUTE FUNCTION app.enforce_subscription_limits();

DROP TRIGGER IF EXISTS trg_enforce_limit_groups ON public.groups;
CREATE TRIGGER trg_enforce_limit_groups
BEFORE INSERT ON public.groups
FOR EACH ROW EXECUTE FUNCTION app.enforce_subscription_limits();

DROP TRIGGER IF EXISTS trg_enforce_limit_assistants ON public.tenant_members;
CREATE TRIGGER trg_enforce_limit_assistants
BEFORE INSERT ON public.tenant_members
FOR EACH ROW EXECUTE FUNCTION app.enforce_subscription_limits();

DROP TRIGGER IF EXISTS trg_enforce_limit_exams ON public.exams;
CREATE TRIGGER trg_enforce_limit_exams
BEFORE INSERT ON public.exams
FOR EACH ROW EXECUTE FUNCTION app.enforce_subscription_limits();
