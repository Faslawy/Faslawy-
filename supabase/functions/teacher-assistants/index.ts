import {handleCorsPreflight, jsonResponse} from '../_shared/cors.ts';
import {HttpError, requireAuthenticatedCaller} from '../_shared/supabase.ts';

const VALID_PERMISSIONS = [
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
  'portal_invites',
] as const;

async function resolveAdminTeacherId(
  caller: Awaited<ReturnType<typeof requireAuthenticatedCaller>>,
  requestedTeacherId?: string | null,
): Promise<string> {
  const {adminClient, userId, role} = caller;

  if (role === 'super_admin') {
    const {data: ss} = await adminClient
      .from('support_sessions')
      .select('teacher_id, expires_at')
      .eq('admin_user_id', userId)
      .is('ended_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('started_at', {ascending: false})
      .limit(1)
      .maybeSingle();

    if (!ss || (requestedTeacherId && ss.teacher_id !== requestedTeacherId)) {
      throw new HttpError(403, 'FORBIDDEN', 'يتطلب جلسة دعم نشطة لهذه المساحة.');
    }
    return ss.teacher_id;
  }

  const {data: tm} = await adminClient
    .from('tenant_members')
    .select('teacher_id, role, status')
    .eq('user_id', userId)
    .eq('role', 'teacher_admin')
    .eq('status', 'active')
    .order('created_at', {ascending: true})
    .limit(1)
    .maybeSingle();

  if (!tm || (requestedTeacherId && tm.teacher_id !== requestedTeacherId)) {
    throw new HttpError(403, 'FORBIDDEN', 'إدارة المساعدين متاحة لصاحب المساحة (المعلم) فقط.');
  }
  return tm.teacher_id;
}

async function assertActiveSubscription(
  adminClient: Awaited<ReturnType<typeof requireAuthenticatedCaller>>['adminClient'],
  teacherId: string,
) {
  const {data: sub} = await adminClient
    .from('subscriptions')
    .select('status, ends_at, max_assistants')
    .eq('teacher_id', teacherId)
    .maybeSingle();

  if (!sub) throw new HttpError(402, 'SUBSCRIPTION_NOT_FOUND', 'الاشتراك غير موجود.');
  if (sub.status === 'suspended') {
    throw new HttpError(402, 'ACCOUNT_SUSPENDED', 'الحساب موقوف مؤقتًا.');
  }
  if (sub.status === 'expired' || new Date(sub.ends_at).getTime() < Date.now()) {
    throw new HttpError(402, 'SUBSCRIPTION_EXPIRED', 'انتهت صلاحية الباقة.');
  }
  return sub;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  try {
    const caller = await requireAuthenticatedCaller(req);
    const url = new URL(req.url);

    if (req.method === 'GET') {
      const teacherId = await resolveAdminTeacherId(caller, url.searchParams.get('teacherId'));

      const {data: members, error: mErr} = await caller.adminClient
        .from('tenant_members')
        .select('id, user_id, status, created_at, profiles!inner(display_name)')
        .eq('teacher_id', teacherId)
        .eq('role', 'assistant')
        .order('created_at', {ascending: false});

      if (mErr) throw new Error(mErr.message);

      const memberIds = (members || []).map((m) => m.id);
      const permMap = new Map<string, Record<string, boolean>>();
      if (memberIds.length > 0) {
        const {data: perms} = await caller.adminClient
          .from('assistant_permissions')
          .select('member_id, permission_key, enabled')
          .in('member_id', memberIds);
        for (const p of perms || []) {
          const cur = permMap.get(p.member_id) || {};
          cur[p.permission_key] = Boolean(p.enabled);
          permMap.set(p.member_id, cur);
        }
      }

      const assistants = await Promise.all(
        (members || []).map(async (m) => {
          const {data: uData} = await caller.adminClient.auth.admin.getUserById(m.user_id);
          const profileObj = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
          const permissions: Record<string, boolean> = {};
          const existingPerms = permMap.get(m.id) || {};
          for (const key of VALID_PERMISSIONS) {
            permissions[key] = Boolean(existingPerms[key]);
          }
          return {
            member_id: m.id,
            user_id: m.user_id,
            display_name: profileObj?.display_name || '',
            email: uData?.user?.email || '',
            status: m.status,
            created_at: m.created_at,
            permissions,
          };
        }),
      );

      return jsonResponse(req, {assistants});
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const teacherId = await resolveAdminTeacherId(caller, body?.teacherId);
      const sub = await assertActiveSubscription(caller.adminClient, teacherId);

      const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      const permissions =
        body?.permissions && typeof body.permissions === 'object' ? body.permissions : {};

      if (displayName.length < 2 || !email.includes('@') || password.length < 8) {
        return jsonResponse(
          req,
          {error: 'INVALID_INPUT', message: 'يرجى إدخال اسم المساعد وبريده وكلمة مرور (8+ أحرف).'},
          400,
        );
      }

      if (sub.max_assistants !== null && sub.max_assistants !== undefined) {
        const {count} = await caller.adminClient
          .from('tenant_members')
          .select('id', {count: 'exact', head: true})
          .eq('teacher_id', teacherId)
          .eq('role', 'assistant')
          .eq('status', 'active');
        if ((count ?? 0) >= Number(sub.max_assistants)) {
          return jsonResponse(
            req,
            {error: 'LIMIT_REACHED_ASSISTANTS', message: 'وصلت للحد الأقصى للمساعدين في باقتك الحالية.'},
            403,
          );
        }
      }

      const {data: authData, error: authErr} = await caller.adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {display_name: displayName},
      });

      if (authErr || !authData?.user) {
        return jsonResponse(
          req,
          {error: 'EMAIL_EXISTS', message: 'البريد الإلكتروني مسجل مسبقًا أو تعذر إنشاء الحساب.'},
          409,
        );
      }

      const newUserId = authData.user.id;
      try {
        const {error: pErr} = await caller.adminClient.from('profiles').insert({
          user_id: newUserId,
          display_name: displayName,
          role: 'assistant',
          status: 'active',
        });
        if (pErr) throw new Error(pErr.message);

        const {data: tm, error: tmErr} = await caller.adminClient
          .from('tenant_members')
          .insert({
            teacher_id: teacherId,
            user_id: newUserId,
            role: 'assistant',
            status: 'active',
          })
          .select('id')
          .single();
        if (tmErr || !tm) throw new Error(tmErr?.message || 'MEMBER_INSERT_FAILED');

        const permRows = VALID_PERMISSIONS.map((key) => ({
          member_id: tm.id,
          permission_key: key,
          enabled: Boolean(permissions[key]),
        }));
        const {error: apErr} = await caller.adminClient.from('assistant_permissions').insert(permRows);
        if (apErr) throw new Error(apErr.message);

        await caller.adminClient.from('audit_logs').insert({
          actor_id: caller.userId,
          actor_role: caller.role,
          tenant_id: teacherId,
          action: 'assistant_create',
          entity: 'tenant_members',
          entity_id: tm.id,
          metadata: {email},
        });

        return jsonResponse(req, {memberId: tm.id}, 201);
      } catch (innerErr) {
        await caller.adminClient.auth.admin.deleteUser(newUserId);
        throw innerErr;
      }
    }

    if (req.method === 'PATCH') {
      const body = await req.json().catch(() => ({}));
      const teacherId = await resolveAdminTeacherId(caller, body?.teacherId);
      await assertActiveSubscription(caller.adminClient, teacherId);

      const memberId = typeof body?.memberId === 'string' ? body.memberId.trim() : '';
      if (!memberId) {
        return jsonResponse(req, {error: 'INVALID_INPUT', message: 'معرف المساعد مطلوب.'}, 400);
      }

      const {data: member} = await caller.adminClient
        .from('tenant_members')
        .select('id, user_id')
        .eq('id', memberId)
        .eq('teacher_id', teacherId)
        .eq('role', 'assistant')
        .maybeSingle();

      if (!member) {
        return jsonResponse(req, {error: 'NOT_FOUND', message: 'المساعد غير موجود.'}, 404);
      }

      if (body?.status === 'active' || body?.status === 'suspended') {
        await caller.adminClient
          .from('tenant_members')
          .update({status: body.status})
          .eq('id', member.id);
        await caller.adminClient
          .from('profiles')
          .update({status: body.status})
          .eq('user_id', member.user_id);
        await caller.adminClient.auth.admin.updateUserById(member.user_id, {
          ban_duration: body.status === 'suspended' ? '876000h' : 'none',
        });
      }

      if (body?.permissions && typeof body.permissions === 'object') {
        const updates = Object.entries(body.permissions)
          .filter(([k]) => (VALID_PERMISSIONS as readonly string[]).includes(k))
          .map(([k, v]) => ({
            member_id: member.id,
            permission_key: k,
            enabled: Boolean(v),
            updated_at: new Date().toISOString(),
          }));

        if (updates.length > 0) {
          await caller.adminClient
            .from('assistant_permissions')
            .upsert(updates, {onConflict: 'member_id,permission_key'});
        }
      }

      await caller.adminClient.from('audit_logs').insert({
        actor_id: caller.userId,
        actor_role: caller.role,
        tenant_id: teacherId,
        action: 'assistant_update',
        entity: 'tenant_members',
        entity_id: member.id,
        metadata: {status: body?.status},
      });

      return jsonResponse(req, {ok: true});
    }

    return jsonResponse(req, {error: 'METHOD_NOT_ALLOWED'}, 405);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse(req, {error: err.code, message: err.message}, err.status);
    }
    return jsonResponse(
      req,
      {error: 'ASSISTANTS_ERROR', message: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب.'},
      500,
    );
  }
});
