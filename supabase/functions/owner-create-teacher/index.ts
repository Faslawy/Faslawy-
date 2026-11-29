import {handleCorsPreflight, jsonResponse} from '../_shared/cors.ts';
import {HttpError, requireAuthenticatedCaller} from '../_shared/supabase.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, {error: 'METHOD_NOT_ALLOWED', message: 'الطريقة غير مدعومة.'}, 405);
  }

  let createdUserId: string | null = null;
  let adminClientRef: Awaited<ReturnType<typeof requireAuthenticatedCaller>>['adminClient'] | null = null;

  try {
    const caller = await requireAuthenticatedCaller(req);
    adminClientRef = caller.adminClient;
    if (caller.role !== 'super_admin') {
      return jsonResponse(req, {error: 'FORBIDDEN', message: 'هذا الإجراء متاح لمالك المنصة فقط.'}, 403);
    }

    const body = await req.json().catch(() => ({}));
    const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const phone = typeof body?.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
    const centerName = typeof body?.centerName === 'string' ? body.centerName.trim() : '';
    const subject = typeof body?.subject === 'string' && body.subject.trim() ? body.subject.trim() : null;
    const planId = typeof body?.planId === 'string' ? body.planId.trim() : '';
    const initialPaymentEgp =
      body?.initialPaymentEgp !== undefined && body?.initialPaymentEgp !== null && body?.initialPaymentEgp !== ''
        ? Number(body.initialPaymentEgp)
        : undefined;
    const paymentMethod =
      typeof body?.paymentMethod === 'string' && body.paymentMethod.trim()
        ? body.paymentMethod.trim()
        : 'cash';

    if (displayName.length < 2 || !email.includes('@') || password.length < 8 || !centerName || !planId) {
      return jsonResponse(
        req,
        {
          error: 'INVALID_INPUT',
          message: 'يرجى استيفاء بيانات المعلم والسنتر والباقة وكلمة المرور (8+ أحرف).',
        },
        400,
      );
    }

    const {adminClient} = caller;
    const {data: plan, error: planErr} = await adminClient
      .from('plans')
      .select('id, name, duration_days, max_students, max_groups, max_assistants, max_monthly_exams')
      .eq('id', planId)
      .maybeSingle();

    if (planErr || !plan) {
      return jsonResponse(req, {error: 'PLAN_NOT_FOUND', message: 'الباقة المختارة غير موجودة.'}, 404);
    }

    const {data: authData, error: authErr} = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {display_name: displayName, phone},
    });

    if (authErr || !authData?.user) {
      const msg = authErr?.message?.toLowerCase().includes('already')
        ? 'البريد الإلكتروني مسجل مسبقًا.'
        : authErr?.message || 'تعذر إنشاء حساب المعلم.';
      return jsonResponse(req, {error: 'EMAIL_EXISTS', message: msg}, 409);
    }

    createdUserId = authData.user.id;

    const {error: profErr} = await adminClient.from('profiles').insert({
      user_id: createdUserId,
      display_name: displayName,
      phone,
      role: 'teacher_admin',
      status: 'active',
    });
    if (profErr) throw new Error(profErr.message);

    const {data: teacher, error: teacherErr} = await adminClient
      .from('teachers')
      .insert({
        owner_user_id: createdUserId,
        center_name: centerName,
        subject,
        contact_phone: phone,
        status: 'active',
        created_by: caller.userId,
      })
      .select('id')
      .single();

    if (teacherErr || !teacher) throw new Error(teacherErr?.message || 'TEACHER_INSERT_FAILED');

    const {error: tmErr} = await adminClient.from('tenant_members').insert({
      teacher_id: teacher.id,
      user_id: createdUserId,
      role: 'teacher_admin',
      status: 'active',
    });
    if (tmErr) throw new Error(tmErr.message);

    const endsAt = new Date(Date.now() + Number(plan.duration_days) * 24 * 60 * 60 * 1000).toISOString();
    const {data: sub, error: subErr} = await adminClient
      .from('subscriptions')
      .insert({
        teacher_id: teacher.id,
        plan_id: plan.id,
        status: 'active',
        ends_at: endsAt,
        max_students: plan.max_students,
        max_groups: plan.max_groups,
        max_assistants: plan.max_assistants,
        max_monthly_exams: plan.max_monthly_exams,
        updated_by: caller.userId,
      })
      .select('id')
      .single();

    if (subErr || !sub) throw new Error(subErr?.message || 'SUBSCRIPTION_INSERT_FAILED');

    // Insert default card_template AFTER subscription exists (due to active-subscription trigger)
    const {error: tplErr} = await adminClient.from('card_templates').insert({
      teacher_id: teacher.id,
    });
    if (tplErr) throw new Error(tplErr.message);

    if (initialPaymentEgp !== undefined && !Number.isNaN(initialPaymentEgp) && initialPaymentEgp >= 0) {
      await adminClient.from('platform_payments').insert({
        teacher_id: teacher.id,
        subscription_id: sub.id,
        amount_egp: initialPaymentEgp,
        payment_method: paymentMethod,
        notes: `دفعة تأسيس باقة ${plan.name}`,
        recorded_by: caller.userId,
      });
    }

    await adminClient.from('audit_logs').insert({
      actor_id: caller.userId,
      actor_role: 'super_admin',
      tenant_id: teacher.id,
      action: 'teacher_create',
      entity: 'teachers',
      entity_id: teacher.id,
      metadata: {center_name: centerName, plan_name: plan.name},
    });

    await adminClient.from('notifications').insert({
      user_id: createdUserId,
      tenant_id: teacher.id,
      title: 'مرحبًا بك في فصلاوي',
      body: `تم تفعيل مساحتك المستقلة (${centerName}) على باقة ${plan.name} بنجاح.`,
    });

    return jsonResponse(req, {ok: true, teacherId: teacher.id, userId: createdUserId}, 201);
  } catch (err) {
    if (createdUserId && adminClientRef) {
      try {
        await adminClientRef.auth.admin.deleteUser(createdUserId);
      } catch {
        // best-effort rollback
      }
    }
    if (err instanceof HttpError) {
      return jsonResponse(req, {error: err.code, message: err.message}, err.status);
    }
    return jsonResponse(
      req,
      {error: 'CREATE_TEACHER_FAILED', message: err instanceof Error ? err.message : 'تعذر إنشاء حساب المعلم.'},
      500,
    );
  }
});
