import {handleCorsPreflight, jsonResponse} from '../_shared/cors.ts';
import {getSupabaseClients} from '../_shared/supabase.ts';

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, {error: 'METHOD_NOT_ALLOWED', message: 'الطريقة غير مدعومة.'}, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const inviteCode = typeof body?.inviteCode === 'string' ? body.inviteCode.trim().toUpperCase() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
    const phone = typeof body?.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;

    if (!inviteCode || !email.includes('@') || password.length < 8) {
      return jsonResponse(
        req,
        {
          error: 'INVALID_INPUT',
          message: 'يرجى إدخال رمز الدعوة والبريد الإلكتروني وكلمة مرور (8 أحرف على الأقل).',
        },
        400,
      );
    }

    const {adminClient, anonClient} = getSupabaseClients(req);
    const codeHash = await sha256Hex(inviteCode);

    const {data: invite, error: invErr} = await adminClient
      .from('portal_invites')
      .select('id, teacher_id, student_id, expires_at, redeemed_at, revoked_at')
      .eq('invite_code_hash', codeHash)
      .maybeSingle();

    if (invErr || !invite || invite.revoked_at) {
      return jsonResponse(req, {error: 'INVALID_INVITE', message: 'رمز الدعوة غير صحيح.'}, 400);
    }
    if (invite.redeemed_at) {
      return jsonResponse(
        req,
        {error: 'INVITE_ALREADY_USED', message: 'تم استخدام رمز الدعوة مسبقًا.'},
        400,
      );
    }
    if (new Date(invite.expires_at).getTime() < Date.now()) {
      return jsonResponse(
        req,
        {error: 'INVITE_EXPIRED', message: 'انتهت صلاحية رمز الدعوة. اطلب رمزًا جديدًا من المعلم.'},
        400,
      );
    }

    let guardianUserId: string | null = null;
    let createdNewUser = false;

    // Try sign-in first in case the guardian already has an account
    const {data: existingSignIn} = await anonClient.auth.signInWithPassword({email, password});
    if (existingSignIn?.user) {
      const {data: prof} = await adminClient
        .from('profiles')
        .select('user_id, role, status')
        .eq('user_id', existingSignIn.user.id)
        .maybeSingle();

      if (!prof || prof.role !== 'guardian') {
        return jsonResponse(
          req,
          {
            error: 'EMAIL_CONFLICT',
            message: 'هذا البريد مستخدم لحساب معلم أو موظف ولا يمكن ربطه كبوابة ولي أمر.',
          },
          409,
        );
      }
      if (prof.status !== 'active') {
        return jsonResponse(req, {error: 'ACCOUNT_SUSPENDED', message: 'الحساب موقوف.'}, 403);
      }
      guardianUserId = existingSignIn.user.id;
    } else {
      if (displayName.length < 2) {
        return jsonResponse(
          req,
          {
            error: 'NAME_OR_VALID_CREDENTIALS_REQUIRED',
            message: 'لإنشاء حساب جديد يرجى إدخال الاسم، أو تأكد من كلمة المرور إذا كان البريد مسجلًا مسبقًا.',
          },
          400,
        );
      }

      const {data: authData, error: createErr} = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {display_name: displayName, phone},
      });

      if (createErr || !authData?.user) {
        return jsonResponse(
          req,
          {
            error: 'INVALID_CREDENTIALS',
            message: 'البريد مسجل مسبقًا وكلمة المرور غير صحيحة، أو تعذر إنشاء الحساب.',
          },
          401,
        );
      }

      guardianUserId = authData.user.id;
      createdNewUser = true;

      const {error: profInsertErr} = await adminClient.from('profiles').insert({
        user_id: guardianUserId,
        display_name: displayName,
        phone,
        role: 'guardian',
        status: 'active',
      });

      if (profInsertErr) {
        await adminClient.auth.admin.deleteUser(guardianUserId);
        return jsonResponse(req, {error: 'PROFILE_FAILED', message: 'تعذر حفظ بيانات الحساب.'}, 500);
      }
    }

    // Mark invite redeemed atomically only if still unredeemed
    const {data: updatedInv, error: redeemErr} = await adminClient
      .from('portal_invites')
      .update({
        redeemed_at: new Date().toISOString(),
        redeemed_by: guardianUserId,
      })
      .eq('id', invite.id)
      .is('redeemed_at', null)
      .select('id')
      .maybeSingle();

    if (redeemErr || !updatedInv) {
      if (createdNewUser && guardianUserId) {
        await adminClient.auth.admin.deleteUser(guardianUserId);
      }
      return jsonResponse(
        req,
        {error: 'INVITE_ALREADY_USED', message: 'تم استخدام رمز الدعوة مسبقًا.'},
        409,
      );
    }

    const {error: linkErr} = await adminClient.from('guardian_links').upsert(
      {
        guardian_user_id: guardianUserId,
        teacher_id: invite.teacher_id,
        student_id: invite.student_id,
        status: 'active',
        revoked_at: null,
        linked_at: new Date().toISOString(),
      },
      {onConflict: 'guardian_user_id,student_id'},
    );

    if (linkErr) {
      return jsonResponse(req, {error: 'LINK_FAILED', message: 'تعذر ربط الحساب بالطالب.'}, 500);
    }

    await adminClient.from('audit_logs').insert({
      actor_id: guardianUserId,
      actor_role: 'guardian',
      tenant_id: invite.teacher_id,
      action: 'portal_invite_redeem',
      entity: 'guardian_links',
      entity_id: invite.student_id,
    });

    return jsonResponse(req, {ok: true, email});
  } catch (err) {
    return jsonResponse(
      req,
      {error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'خطأ غير متوقع.'},
      500,
    );
  }
});
