import {handleCorsPreflight, jsonResponse} from '../_shared/cors.ts';
import {HttpError, requireAuthenticatedCaller} from '../_shared/supabase.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, {error: 'METHOD_NOT_ALLOWED', message: 'الطريقة غير مدعومة.'}, 405);
  }

  try {
    const caller = await requireAuthenticatedCaller(req);
    if (caller.role !== 'super_admin') {
      return jsonResponse(req, {error: 'FORBIDDEN', message: 'هذا الإجراء متاح لمالك المنصة فقط.'}, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action === 'end' ? 'end' : 'start';

    if (action === 'end') {
      await caller.adminClient
        .from('support_sessions')
        .update({ended_at: new Date().toISOString()})
        .eq('admin_user_id', caller.userId)
        .is('ended_at', null);

      await caller.adminClient.from('audit_logs').insert({
        actor_id: caller.userId,
        actor_role: 'super_admin',
        action: 'support_session_end',
        entity: 'support_sessions',
        entity_id: caller.userId,
      });

      return jsonResponse(req, {ok: true});
    }

    const teacherId = typeof body?.teacherId === 'string' ? body.teacherId.trim() : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

    if (!teacherId || reason.length < 5) {
      return jsonResponse(
        req,
        {error: 'REASON_REQUIRED', message: 'يرجى تحديد المعلم وكتابة سبب واضح لجلسة الدعم (5 أحرف على الأقل).'},
        400,
      );
    }

    const {data: teacher, error: tErr} = await caller.adminClient
      .from('teachers')
      .select('id, center_name, owner_user_id')
      .eq('id', teacherId)
      .maybeSingle();

    if (tErr || !teacher) {
      return jsonResponse(req, {error: 'NOT_FOUND', message: 'المعلم غير موجود.'}, 404);
    }

    // Close any prior active support sessions for this admin
    await caller.adminClient
      .from('support_sessions')
      .update({ended_at: new Date().toISOString()})
      .eq('admin_user_id', caller.userId)
      .is('ended_at', null);

    const expiresAtMs = Date.now() + 30 * 60 * 1000;
    const expiresAtIso = new Date(expiresAtMs).toISOString();

    const {data: ss, error: ssErr} = await caller.adminClient
      .from('support_sessions')
      .insert({
        admin_user_id: caller.userId,
        teacher_id: teacher.id,
        reason,
        expires_at: expiresAtIso,
      })
      .select('id')
      .single();

    if (ssErr || !ss) {
      return jsonResponse(req, {error: 'SUPPORT_START_FAILED', message: 'تعذر بدء جلسة الدعم.'}, 500);
    }

    await caller.adminClient.from('audit_logs').insert({
      actor_id: caller.userId,
      actor_role: 'super_admin',
      tenant_id: teacher.id,
      action: 'support_session_start',
      entity: 'teachers',
      entity_id: teacher.id,
      reason,
      metadata: {support_session_id: ss.id},
    });

    await caller.adminClient.from('notifications').insert({
      user_id: teacher.owner_user_id,
      tenant_id: teacher.id,
      title: 'جلسة دعم فني مسجلة',
      body: `دخل مالك المنصة في جلسة دعم فني مؤقتة. السبب: ${reason}`,
    });

    return jsonResponse(req, {
      supportSession: {
        active: true,
        teacherId: teacher.id,
        centerName: teacher.center_name,
        reason,
        expiresAt: expiresAtMs,
      },
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse(req, {error: err.code, message: err.message}, err.status);
    }
    return jsonResponse(
      req,
      {error: 'SUPPORT_SESSION_ERROR', message: err instanceof Error ? err.message : 'تعذر إدارة جلسة الدعم.'},
      500,
    );
  }
});
