import {handleCorsPreflight, jsonResponse} from '../_shared/cors.ts';
import {getSupabaseClients} from '../_shared/supabase.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, {error: 'METHOD_NOT_ALLOWED', message: 'الطريقة غير مدعومة.'}, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const phone = typeof body?.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;

    if (displayName.length < 2 || !email.includes('@') || password.length < 8) {
      return jsonResponse(
        req,
        {
          error: 'INVALID_INPUT',
          message: 'يرجى إدخال الاسم والبريد الإلكتروني وكلمة مرور لا تقل عن 8 أحرف.',
        },
        400,
      );
    }

    const {adminClient} = getSupabaseClients(req);

    // One-time bootstrap guard: fail if any super_admin already exists
    const {count, error: countErr} = await adminClient
      .from('profiles')
      .select('user_id', {count: 'exact', head: true})
      .eq('role', 'super_admin');

    if (countErr) {
      return jsonResponse(req, {error: 'DB_ERROR', message: 'تعذر التحقق من حالة المنصة.'}, 500);
    }
    if ((count ?? 0) > 0) {
      return jsonResponse(
        req,
        {error: 'OWNER_ALREADY_EXISTS', message: 'تم تأسيس حساب مالك المنصة مسبقًا.'},
        409,
      );
    }

    const {data: authData, error: authErr} = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {display_name: displayName, phone},
    });

    if (authErr || !authData?.user) {
      return jsonResponse(
        req,
        {error: 'AUTH_CREATE_FAILED', message: authErr?.message || 'تعذر إنشاء حساب المالك.'},
        400,
      );
    }

    const userId = authData.user.id;

    // Re-check race condition before inserting profile
    const {count: raceCount} = await adminClient
      .from('profiles')
      .select('user_id', {count: 'exact', head: true})
      .eq('role', 'super_admin');

    if ((raceCount ?? 0) > 0) {
      await adminClient.auth.admin.deleteUser(userId);
      return jsonResponse(
        req,
        {error: 'OWNER_ALREADY_EXISTS', message: 'تم تأسيس حساب مالك المنصة مسبقًا.'},
        409,
      );
    }

    const {error: profErr} = await adminClient.from('profiles').insert({
      user_id: userId,
      display_name: displayName,
      phone,
      role: 'super_admin',
      status: 'active',
    });

    if (profErr) {
      await adminClient.auth.admin.deleteUser(userId);
      return jsonResponse(req, {error: 'PROFILE_FAILED', message: 'تعذر حفظ بيانات المالك.'}, 500);
    }

    await adminClient.from('audit_logs').insert({
      actor_id: userId,
      actor_role: 'super_admin',
      action: 'owner_bootstrap',
      entity: 'profiles',
      entity_id: userId,
      metadata: {email},
    });

    return jsonResponse(req, {ok: true, userId, email}, 201);
  } catch (err) {
    return jsonResponse(
      req,
      {error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'خطأ غير متوقع.'},
      500,
    );
  }
});
