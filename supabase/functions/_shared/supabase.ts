import {createClient, type SupabaseClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';

export function getSupabaseClients(req?: Request): {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  adminClient: SupabaseClient;
  anonClient: SupabaseClient;
} {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    throw new Error('MISSING_SUPABASE_ENV');
  }

  const authHeader = req?.headers.get('Authorization') || '';
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {autoRefreshToken: false, persistSession: false},
  });

  const anonClient = createClient(supabaseUrl, anonKey, {
    auth: {autoRefreshToken: false, persistSession: false},
    global: authHeader ? {headers: {Authorization: authHeader}} : undefined,
  });

  return {supabaseUrl, anonKey, serviceRoleKey, adminClient, anonClient};
}

export async function requireAuthenticatedCaller(req: Request): Promise<{
  userId: string;
  email: string;
  role: 'super_admin' | 'teacher_admin' | 'assistant' | 'guardian';
  status: string;
  displayName: string;
  adminClient: SupabaseClient;
  anonClient: SupabaseClient;
}> {
  const {adminClient, anonClient} = getSupabaseClients(req);
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    throw new HttpError(401, 'UNAUTHORIZED', 'يرجى تسجيل الدخول أولًا.');
  }

  const {data: userData, error: userErr} = await anonClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'انتهت صلاحية الجلسة أو الرمز غير صالح.');
  }

  const {data: profile, error: profErr} = await adminClient
    .from('profiles')
    .select('user_id, display_name, role, status')
    .eq('user_id', userData.user.id)
    .maybeSingle();

  if (profErr || !profile) {
    throw new HttpError(403, 'FORBIDDEN', 'الملف الشخصي غير موجود.');
  }
  if (profile.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_SUSPENDED', 'تم إيقاف هذا الحساب مؤقتًا.');
  }

  return {
    userId: userData.user.id,
    email: userData.user.email || '',
    role: profile.role,
    status: profile.status,
    displayName: profile.display_name,
    adminClient,
    anonClient,
  };
}

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
