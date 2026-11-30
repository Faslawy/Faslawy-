-- FASLAWY additive hardening: immutable student codes, barcode values, and plan discounts.
CREATE SEQUENCE IF NOT EXISTS public.student_code_seq;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS student_code TEXT,
  ADD COLUMN IF NOT EXISTS barcode_value TEXT;

DO $$
DECLARE
  r RECORD;
  n BIGINT;
BEGIN
  FOR r IN SELECT id FROM public.students WHERE student_code IS NULL ORDER BY joined_at, id LOOP
    n := nextval('public.student_code_seq');
    UPDATE public.students
    SET student_code = format('STU-%s-%s', to_char(COALESCE(joined_at, now()), 'YYYY'), lpad(n::text, 4, '0')),
        barcode_value = format('STU-%s-%s', to_char(COALESCE(joined_at, now()), 'YYYY'), lpad(n::text, 4, '0'))
    WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE public.students
  ALTER COLUMN student_code SET NOT NULL,
  ALTER COLUMN barcode_value SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS students_student_code_unique ON public.students(student_code);
CREATE UNIQUE INDEX IF NOT EXISTS students_barcode_value_unique ON public.students(barcode_value);
CREATE INDEX IF NOT EXISTS students_teacher_code_search ON public.students(teacher_id, student_code);

ALTER TABLE public.plans
  ADD COLUMN IF NOT EXISTS discount_type TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS discount_value NUMERIC(12,2) NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_discount_type_check' AND conrelid = 'public.plans'::regclass) THEN
    ALTER TABLE public.plans ADD CONSTRAINT plans_discount_type_check CHECK (discount_type IN ('none', 'percent', 'fixed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_discount_value_check' AND conrelid = 'public.plans'::regclass) THEN
    ALTER TABLE public.plans ADD CONSTRAINT plans_discount_value_check CHECK (discount_value >= 0 AND (discount_type <> 'percent' OR discount_value <= 100));
  END IF;
END $$;

-- New signatures keep existing RPC contracts working while enabling discount fields.
CREATE OR REPLACE FUNCTION public.owner_create_plan(
  p_name TEXT, p_description TEXT, p_price_egp NUMERIC, p_duration_days INTEGER,
  p_max_students INTEGER, p_max_groups INTEGER, p_max_assistants INTEGER,
  p_max_monthly_exams INTEGER, p_is_public BOOLEAN, p_discount_type TEXT, p_discount_value NUMERIC
) RETURNS public.plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, auth AS $$
DECLARE v_plan public.plans; v_type TEXT := COALESCE(NULLIF(trim(p_discount_type), ''), 'none'); v_value NUMERIC := COALESCE(p_discount_value, 0);
BEGIN
  IF NOT app.is_super_admin() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_type NOT IN ('none','percent','fixed') OR v_value < 0 OR (v_type = 'percent' AND v_value > 100) THEN RAISE EXCEPTION 'INVALID_DISCOUNT'; END IF;
  INSERT INTO public.plans(name, description, price_egp, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active, discount_type, discount_value)
  VALUES (trim(p_name), NULLIF(trim(COALESCE(p_description,'')),''), GREATEST(p_price_egp,0), GREATEST(p_duration_days,1), p_max_students, p_max_groups, p_max_assistants, p_max_monthly_exams, COALESCE(p_is_public,true), true, v_type, v_value)
  RETURNING * INTO v_plan;
  INSERT INTO public.audit_logs(actor_id, actor_role, action, entity, entity_id, metadata) VALUES (auth.uid(), 'super_admin', 'plan_create', 'plans', v_plan.id::text, jsonb_build_object('name',v_plan.name,'discount_type',v_type,'discount_value',v_value));
  RETURN v_plan;
END; $$;

CREATE OR REPLACE FUNCTION public.owner_update_plan(
  p_plan_id UUID, p_name TEXT, p_description TEXT, p_price_egp NUMERIC, p_duration_days INTEGER,
  p_max_students INTEGER, p_max_groups INTEGER, p_max_assistants INTEGER, p_max_monthly_exams INTEGER,
  p_is_public BOOLEAN, p_is_active BOOLEAN, p_discount_type TEXT, p_discount_value NUMERIC
) RETURNS public.plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, auth AS $$
DECLARE v_plan public.plans; v_type TEXT := COALESCE(NULLIF(trim(p_discount_type), ''), 'none'); v_value NUMERIC := COALESCE(p_discount_value, 0);
BEGIN
  IF NOT app.is_super_admin() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_type NOT IN ('none','percent','fixed') OR v_value < 0 OR (v_type = 'percent' AND v_value > 100) THEN RAISE EXCEPTION 'INVALID_DISCOUNT'; END IF;
  UPDATE public.plans SET name=trim(p_name), description=NULLIF(trim(COALESCE(p_description,'')),''), price_egp=GREATEST(p_price_egp,0), duration_days=GREATEST(p_duration_days,1), max_students=p_max_students, max_groups=p_max_groups, max_assistants=p_max_assistants, max_monthly_exams=p_max_monthly_exams, is_public=COALESCE(p_is_public,is_public), is_active=COALESCE(p_is_active,is_active), discount_type=v_type, discount_value=v_value WHERE id=p_plan_id RETURNING * INTO v_plan;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  INSERT INTO public.audit_logs(actor_id, actor_role, action, entity, entity_id, metadata) VALUES (auth.uid(), 'super_admin', 'plan_update', 'plans', v_plan.id::text, jsonb_build_object('name',v_plan.name,'discount_type',v_type,'discount_value',v_value));
  RETURN v_plan;
END; $$;

-- Replace the legacy student RPC body but preserve its existing six-argument signature.
CREATE OR REPLACE FUNCTION public.create_student_with_limit(
  p_teacher_id UUID, p_numeric_code TEXT, p_name TEXT, p_grade TEXT,
  p_guardian_phone TEXT DEFAULT NULL, p_notes TEXT DEFAULT NULL
) RETURNS public.students LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, auth AS $$
DECLARE v_sub public.subscriptions; v_count INTEGER; v_student public.students; v_qr TEXT; v_seq BIGINT; v_code TEXT;
BEGIN
  IF NOT app.has_tenant_permission(p_teacher_id, 'students_manage') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  v_sub := app.assert_active_subscription(p_teacher_id);
  IF v_sub.max_students IS NOT NULL THEN SELECT COUNT(*) INTO v_count FROM public.students WHERE teacher_id=p_teacher_id AND status='active'; IF v_count >= v_sub.max_students THEN RAISE EXCEPTION 'LIMIT_REACHED_STUDENTS'; END IF; END IF;
  v_seq := nextval('public.student_code_seq');
  v_code := format('STU-%s-%s', to_char(now(),'YYYY'), lpad(v_seq::text,4,'0'));
  INSERT INTO public.students(teacher_id, numeric_code, student_code, barcode_value, name, grade, guardian_phone, notes, created_by)
  VALUES (p_teacher_id, lpad(v_seq::text,6,'0'), v_code, v_code, trim(p_name), trim(p_grade), p_guardian_phone, p_notes, auth.uid()) RETURNING * INTO v_student;
  v_qr := encode(gen_random_bytes(16), 'hex');
  INSERT INTO public.student_qr_tokens(teacher_id, student_id, token_value) VALUES (p_teacher_id,v_student.id,v_qr);
  INSERT INTO public.audit_logs(actor_id, tenant_id, action, entity, entity_id, metadata) VALUES (auth.uid(),p_teacher_id,'student_create','students',v_student.id::text,jsonb_build_object('student_code',v_code,'barcode_value',v_code));
  RETURN v_student;
END; $$;

ALTER FUNCTION public.create_student_with_limit(UUID,TEXT,TEXT,TEXT,TEXT,TEXT) SET search_path = public, extensions, auth;
GRANT EXECUTE ON FUNCTION public.create_student_with_limit(UUID,TEXT,TEXT,TEXT,TEXT,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_create_plan(TEXT,TEXT,NUMERIC,INTEGER,INTEGER,INTEGER,INTEGER,INTEGER,BOOLEAN,TEXT,NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_update_plan(UUID,TEXT,TEXT,NUMERIC,INTEGER,INTEGER,INTEGER,INTEGER,INTEGER,BOOLEAN,BOOLEAN,TEXT,NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_teacher_students(
  p_teacher_id UUID, p_status TEXT DEFAULT 'all', p_q TEXT DEFAULT ''
) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions, auth AS $$
DECLARE v_can_finance BOOLEAN; v_q TEXT := lower(trim(coalesce(p_q, ''))); v_rows JSONB;
BEGIN
  IF p_teacher_id IS NULL OR NOT (p_teacher_id IN (SELECT app.user_teacher_ids())) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  v_can_finance := app.has_tenant_permission(p_teacher_id, 'finance_collect') OR app.has_tenant_permission(p_teacher_id, 'finance_profit_reports');
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', st.id, 'numeric_code', st.numeric_code, 'student_code', st.student_code, 'barcode_value', st.barcode_value,
    'name', st.name, 'grade', st.grade, 'guardian_phone', st.guardian_phone, 'notes', st.notes, 'status', st.status,
    'qr_token', (SELECT qr.token_value FROM public.student_qr_tokens qr WHERE qr.student_id=st.id AND qr.teacher_id=p_teacher_id AND qr.is_active=true LIMIT 1),
    'groups', COALESCE((SELECT jsonb_agg(jsonb_build_object('student_id',gs.student_id,'group_id',gs.group_id,'group_name',g.name,'effective_from',gs.effective_from) ORDER BY gs.effective_from DESC)
      FROM public.group_students gs JOIN public.groups g ON g.id=gs.group_id WHERE gs.teacher_id=p_teacher_id AND gs.student_id=st.id AND gs.effective_to IS NULL),'[]'::jsonb),
    'balance_egp', CASE WHEN v_can_finance THEN GREATEST(COALESCE((SELECT SUM(c.amount-c.discount_amount) FROM public.student_charges c WHERE c.teacher_id=p_teacher_id AND c.student_id=st.id AND c.status<>'void'),0)-COALESCE((SELECT SUM(pm.amount) FROM public.payments pm WHERE pm.teacher_id=p_teacher_id AND pm.student_id=st.id),0),0) ELSE NULL END
  ) ORDER BY st.joined_at DESC), '[]'::jsonb) INTO v_rows
  FROM public.students st WHERE st.teacher_id=p_teacher_id
    AND (coalesce(p_status,'all')='all' OR st.status=p_status)
    AND (v_q='' OR lower(st.name) LIKE '%'||v_q||'%' OR st.numeric_code LIKE '%'||v_q||'%' OR lower(st.student_code) LIKE '%'||v_q||'%' OR coalesce(st.guardian_phone,'') LIKE '%'||v_q||'%');
  RETURN jsonb_build_object('students', v_rows);
END; $$;
REVOKE ALL ON FUNCTION public.get_teacher_students(UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_teacher_students(UUID,TEXT,TEXT) TO authenticated;
