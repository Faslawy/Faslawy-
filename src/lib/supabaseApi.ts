import {ApiError, type AuthUser} from './api';
import type {OfflineQueueItem} from './offlineQueue';
import {getSupabaseClient, SUPABASE_ANON_KEY, SUPABASE_URL} from './supabase';
import type {
  CardTemplateData,
  GroupItem,
  SessionItem,
  StudentItem,
  TeacherDashboardData,
} from '../components/teacher/types';

export interface PublicPlanRow {
  id: string;
  name: string;
  description: string | null;
  price_egp: number;
  duration_days: number;
  max_students: number | null;
  max_groups: number | null;
  max_assistants: number | null;
  max_monthly_exams: number | null;
  discount_type: 'none' | 'percent' | 'fixed';
  discount_value: number;
}

export interface OwnerOverviewData {
  kpis: {
    totalTeachers: number;
    activeSubscriptions: number;
    expiringSoonCount: number;
    expiredCount: number;
    suspendedCount: number;
    totalActiveStudentsPlatform: number;
    monthlyPlatformRevenueEgp: number;
    totalPlatformRevenueEgp: number;
  };
  growthSeries: Array<{month: string; new_teachers: number}>;
}

export interface OwnerPlanRow extends PublicPlanRow {
  is_public: boolean;
  is_active: boolean;
}

export interface OwnerTeacherRow {
  id: string;
  center_name: string;
  subject: string | null;
  contact_phone: string | null;
  teacher_status: string;
  display_name: string;
  email: string;
  plan_id: string | null;
  plan_name: string | null;
  ends_at: string | null;
  effective_status: 'active' | 'expiring_soon' | 'expired' | 'suspended';
  max_students: number | null;
  max_groups: number | null;
  max_assistants: number | null;
  max_monthly_exams: number | null;
  students_count: number;
  groups_count: number;
  assistants_count: number;
  monthly_exams_count: number;
}

export interface PlatformPaymentRow {
  id: string;
  teacher_name: string;
  center_name: string;
  amount_egp: number;
  payment_method: string;
  reference: string | null;
  notes: string | null;
  paid_at: string;
}

export interface AuditLogRow {
  id: string;
  actor_name: string | null;
  actor_role: string;
  center_name: string | null;
  action: string;
  entity: string;
  reason: string | null;
  created_at: string;
}

export const DEFAULT_CARD_POSITIONS: CardTemplateData['positions'] = {
  name: {x: 50, y: 24, fontSize: 18, color: '#FFFFFF', align: 'center'},
  code: {x: 50, y: 82, fontSize: 14, color: '#073D32', align: 'center'},
  group: {x: 50, y: 34, fontSize: 13, color: '#EAF4EF', align: 'center'},
  qr: {x: 50, y: 56, size: 36},
};

export const DEFAULT_WHATSAPP_TEMPLATES: Record<'attendance' | 'absence' | 'grades' | 'dues', string> = {
  attendance: 'السلام عليكم، تم تسجيل حضور الطالب {{student_name}} (كود #{{numeric_code}}) في {{group_name}}.',
  absence: 'السلام عليكم، نود إبلاغكم بغياب الطالب {{student_name}} (كود #{{numeric_code}}) عن حصة {{group_name}}.',
  grades: 'السلام عليكم، تم تحديث درجات الطالب {{student_name}} (كود #{{numeric_code}}). يرجى المتابعة من بوابة ولي الأمر.',
  dues: 'السلام عليكم، تذكير لطيف بمستحقات الطالب {{student_name}} (كود #{{numeric_code}}): الرصيد المستحق {{balance_egp}} ج.م.',
};

function toCairoDateString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function normalizeEgyptPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `2${digits}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits.length >= 10 ? digits : null;
}

export function buildWhatsappPreview(params: {
  templateBody: string;
  studentName: string;
  numericCode: string;
  groupName?: string | null;
  balanceEgp?: number | null;
  guardianPhone: string | null | undefined;
}): {previewText: string; whatsappUrl: string} {
  const normalizedPhone = normalizeEgyptPhone(params.guardianPhone);
  if (!normalizedPhone) {
    throw new ApiError(400, 'NO_GUARDIAN_PHONE', 'لا يوجد رقم هاتف صالح لولي أمر هذا الطالب.');
  }

  const previewText = params.templateBody
    .replace(/\{\{\s*student_name\s*\}\}/g, params.studentName)
    .replace(/\{\{\s*numeric_code\s*\}\}/g, params.numericCode)
    .replace(/\{\{\s*group_name\s*\}\}/g, params.groupName || 'المجموعة')
    .replace(/\{\{\s*balance_egp\s*\}\}/g, String(params.balanceEgp ?? 0));

  const whatsappUrl = `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(previewText)}`;
  return {previewText, whatsappUrl};
}

export function mapSupabaseError(err: unknown, fallback = 'تعذر إتمام الطلب.'): ApiError {
  if (err instanceof ApiError) return err;
  const rawObj = (err && typeof err === 'object' ? err : {}) as {
    message?: string;
    code?: string;
    details?: string;
    hint?: string;
    status?: number;
  };
  const msg = String(rawObj.message || rawObj.details || '');
  const code = String(rawObj.code || '');

  if (msg.includes('UNAUTHORIZED') || rawObj.status === 401) {
    return new ApiError(401, 'UNAUTHORIZED', 'انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.');
  }
  if (msg.includes('FORBIDDEN') || code === '42501') {
    return new ApiError(403, 'FORBIDDEN', 'ليست لديك صلاحية لتنفيذ هذا الإجراء.');
  }
  if (msg.includes('ACCOUNT_SUSPENDED')) {
    return new ApiError(403, 'ACCOUNT_SUSPENDED', 'الحساب موقوف مؤقتًا. يرجى التواصل مع إدارة المنصة.');
  }
  if (msg.includes('SUBSCRIPTION_EXPIRED') || msg.includes('SUBSCRIPTION_NOT_FOUND')) {
    return new ApiError(
      403,
      'SUBSCRIPTION_EXPIRED',
      'انتهت صلاحية الاشتراك. بياناتك محفوظة ويمكنك التجديد لإضافة سجلات جديدة.',
    );
  }
  if (msg.includes('LIMIT_REACHED_STUDENTS')) {
    return new ApiError(403, 'LIMIT_REACHED_STUDENTS', 'تم بلوغ الحد الأقصى لعدد الطلاب في الباقة الحالية.');
  }
  if (msg.includes('LIMIT_REACHED_GROUPS')) {
    return new ApiError(403, 'LIMIT_REACHED_GROUPS', 'تم بلوغ الحد الأقصى للمجموعات في الباقة الحالية.');
  }
  if (msg.includes('LIMIT_REACHED_ASSISTANTS')) {
    return new ApiError(403, 'LIMIT_REACHED_ASSISTANTS', 'تم بلوغ الحد الأقصى للمساعدين في الباقة الحالية.');
  }
  if (msg.includes('LIMIT_REACHED_MONTHLY_EXAMS')) {
    return new ApiError(403, 'LIMIT_REACHED_MONTHLY_EXAMS', 'تم بلوغ الحد الشهري للامتحانات في الباقة الحالية.');
  }
  if (msg.includes('SCORE_OUT_OF_RANGE')) {
    return new ApiError(400, 'SCORE_OUT_OF_RANGE', 'الدرجة يجب أن تكون بين 0 والدرجة النهائية للامتحان.');
  }
  if (msg.includes('REVERSAL_REASON_REQUIRED') || msg.includes('REASON_REQUIRED')) {
    return new ApiError(400, 'REASON_REQUIRED', 'يرجى إدخال سبب واضح لا يقل عن 3 أحرف.');
  }
  if (msg.includes('ALREADY_REVERSED')) {
    return new ApiError(409, 'ALREADY_REVERSED', 'تم عكس هذه الدفعة بالفعل من قبل.');
  }
  if (msg.includes('PAYMENT_NOT_REVERSIBLE')) {
    return new ApiError(400, 'PAYMENT_NOT_REVERSIBLE', 'لا يمكن عكس هذه الحركة.');
  }
  if (msg.includes('INVALID_AMOUNT')) {
    return new ApiError(400, 'INVALID_AMOUNT', 'القيمة المالية المدخلة غير صالحة.');
  }
  if (msg.includes('NOT_FOUND')) {
    return new ApiError(404, 'NOT_FOUND', 'العنصر المطلوب غير موجود.');
  }
  if (code === '23505') {
    return new ApiError(409, 'DUPLICATE', 'هذا السجل أو الكود مستخدم بالفعل.');
  }
  if (code === '23514' || code === '22P02') {
    return new ApiError(400, 'INVALID_INPUT', 'البيانات المدخلة غير مطابقة للصيغة المطلوبة.');
  }
  if (msg.toLowerCase().includes('invalid login credentials')) {
    return new ApiError(401, 'INVALID_CREDENTIALS', 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
  }

  return new ApiError(rawObj.status || 400, code || 'SUPABASE_ERROR', msg || fallback);
}

async function invokeEdgeFunction<T>(
  fnName: string,
  options: {method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; query?: Record<string, string>; body?: unknown; requireAuth?: boolean} = {},
): Promise<T> {
  const sb = getSupabaseClient();
  const {data: sessionData} = await sb.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (options.requireAuth && !accessToken) {
    throw new ApiError(401, 'UNAUTHORIZED', 'يرجى تسجيل الدخول أولًا.');
  }

  const qs = options.query ? `?${new URLSearchParams(options.query).toString()}` : '';
  const url = `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/${fnName}${qs}`;

  const headers: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${accessToken || SUPABASE_ANON_KEY}`,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method || 'POST',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت.');
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error || 'EDGE_FUNCTION_ERROR'),
      String(data.message || 'تعذر إتمام الطلب.'),
    );
  }
  return data as T;
}

async function requireUserId(): Promise<string> {
  const sb = getSupabaseClient();
  const {data} = await sb.auth.getUser();
  if (!data.user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'انتهت الجلسة. يرجى تسجيل الدخول.');
  }
  return data.user.id;
}

// ============================================================================
// Public & Auth
// ============================================================================

export async function fetchPublicPlans(): Promise<PublicPlanRow[]> {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('plans')
    .select('id, name, description, price_egp, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, discount_type, discount_value')
    .eq('is_public', true)
    .eq('is_active', true)
    .order('price_egp', {ascending: true});
  if (error) throw mapSupabaseError(error, 'تعذر تحميل الباقات.');
  return (data || []) as PublicPlanRow[];
}

export async function getNeedsOwnerSetup(): Promise<boolean> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('needs_owner_setup');
  if (error) throw mapSupabaseError(error);
  return Boolean(data);
}

export async function getMyAuthContext(): Promise<AuthUser | null> {
  const sb = getSupabaseClient();
  const {data: sessionData} = await sb.auth.getSession();
  if (!sessionData.session) return null;
  const {data, error} = await sb.rpc('get_my_auth_context');
  if (error) throw mapSupabaseError(error);
  return (data as AuthUser | null) || null;
}

export async function signInWithEmail(email: string, password: string): Promise<AuthUser> {
  const sb = getSupabaseClient();
  const {error} = await sb.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw mapSupabaseError(error, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
  const user = await getMyAuthContext();
  if (!user) {
    await sb.auth.signOut();
    throw new ApiError(403, 'PROFILE_NOT_FOUND', 'لا يوجد ملف صلاحيات مفعل لهذا الحساب.');
  }
  return user;
}

export async function signOutUser(): Promise<void> {
  const sb = getSupabaseClient();
  await sb.auth.signOut();
}

export async function setupOwnerAccount(payload: {
  displayName: string;
  email: string;
  password: string;
  phone?: string;
}): Promise<AuthUser> {
  await invokeEdgeFunction<{ok: boolean}>('setup-owner', {
    method: 'POST',
    body: payload,
    requireAuth: false,
  });
  return signInWithEmail(payload.email, payload.password);
}

export async function redeemGuardianInvite(payload: {
  inviteCode: string;
  email: string;
  password: string;
  displayName?: string;
  phone?: string;
}): Promise<AuthUser> {
  await invokeEdgeFunction<{ok: boolean}>('redeem-invite', {
    method: 'POST',
    body: payload,
    requireAuth: false,
  });
  return signInWithEmail(payload.email, payload.password);
}

// ============================================================================
// Super Admin (Owner Dashboard)
// ============================================================================

export async function fetchOwnerOverview(): Promise<OwnerOverviewData> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('owner_dashboard_overview');
  if (error) throw mapSupabaseError(error, 'تعذر تحميل ملخص المالك.');
  return data as OwnerOverviewData;
}

export async function fetchOwnerPlans(): Promise<OwnerPlanRow[]> {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('plans')
    .select('id, name, description, price_egp, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active')
    .order('price_egp', {ascending: true});
  if (error) throw mapSupabaseError(error, 'تعذر تحميل الباقات.');
  return (data || []) as OwnerPlanRow[];
}

export async function saveOwnerPlan(
  planId: string | null,
  payload: {
    name: string;
    description: string | null;
    priceEgp: number;
    durationDays: number;
    maxStudents: number | null;
    maxGroups: number | null;
    maxAssistants: number | null;
    maxMonthlyExams: number | null;
    isPublic: boolean;
    discountType: 'none' | 'percent' | 'fixed';
    discountValue: number;
  },
): Promise<void> {
  const sb = getSupabaseClient();
  if (!planId) {
    const {error} = await sb.rpc('owner_create_plan', {
      p_name: payload.name,
      p_description: payload.description,
      p_price_egp: payload.priceEgp,
      p_duration_days: payload.durationDays,
      p_max_students: payload.maxStudents,
      p_max_groups: payload.maxGroups,
      p_max_assistants: payload.maxAssistants,
      p_max_monthly_exams: payload.maxMonthlyExams,
      p_is_public: payload.isPublic,
      p_discount_type: payload.discountType,
      p_discount_value: payload.discountValue,
    });
    if (error) throw mapSupabaseError(error, 'تعذر إنشاء الباقة.');
  } else {
    const {error} = await sb.rpc('owner_update_plan', {
      p_plan_id: planId,
      p_name: payload.name,
      p_description: payload.description,
      p_price_egp: payload.priceEgp,
      p_duration_days: payload.durationDays,
      p_max_students: payload.maxStudents,
      p_max_groups: payload.maxGroups,
      p_max_assistants: payload.maxAssistants,
      p_max_monthly_exams: payload.maxMonthlyExams,
      p_is_public: payload.isPublic,
      p_is_active: true,
      p_discount_type: payload.discountType,
      p_discount_value: payload.discountValue,
    });
    if (error) throw mapSupabaseError(error, 'تعذر تحديث الباقة.');
  }
}

export async function fetchOwnerTeachers(status: string, q: string): Promise<OwnerTeacherRow[]> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('owner_list_teachers', {
    p_status: status || 'all',
    p_q: q || '',
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل قائمة المعلمين.');
  return ((data as {teachers?: OwnerTeacherRow[]} | null)?.teachers || []) as OwnerTeacherRow[];
}

export async function createOwnerTeacher(payload: {
  displayName: string;
  email: string;
  password: string;
  phone?: string;
  centerName: string;
  subject?: string;
  planId: string;
  initialPaymentEgp?: number;
  paymentMethod?: string;
}): Promise<{teacherId: string; userId: string}> {
  return invokeEdgeFunction<{ok: boolean; teacherId: string; userId: string}>('owner-create-teacher', {
    method: 'POST',
    body: payload,
    requireAuth: true,
  });
}

export async function renewTeacherSubscription(
  teacherId: string,
  payload: {extendDays: number; amountEgp?: number; paymentMethod?: string; notes?: string},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('owner_renew_subscription', {
    p_teacher_id: teacherId,
    p_extend_days: payload.extendDays,
    p_amount_egp: payload.amountEgp ?? null,
    p_payment_method: payload.paymentMethod || 'cash',
    p_notes: payload.notes ?? null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تجديد الاشتراك.');
}

export async function updateTeacherLimits(
  teacherId: string,
  payload: {
    status: 'active' | 'suspended';
    planId?: string;
    maxStudents: number | null;
    maxGroups: number | null;
    maxAssistants: number | null;
    maxMonthlyExams: number | null;
    reason: string;
  },
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('owner_update_teacher_limits', {
    p_teacher_id: teacherId,
    p_status: payload.status,
    p_plan_id: payload.planId || null,
    p_max_students: payload.maxStudents,
    p_max_groups: payload.maxGroups,
    p_max_assistants: payload.maxAssistants,
    p_max_monthly_exams: payload.maxMonthlyExams,
    p_reason: payload.reason,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحديث بيانات المعلم.');
}

export async function fetchPlatformPayments(): Promise<PlatformPaymentRow[]> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('owner_list_platform_payments');
  if (error) throw mapSupabaseError(error, 'تعذر تحميل مدفوعات المنصة.');
  return ((data as {payments?: PlatformPaymentRow[]} | null)?.payments || []) as PlatformPaymentRow[];
}

export async function fetchOwnerAuditLogs(): Promise<AuditLogRow[]> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('owner_list_audit_logs');
  if (error) throw mapSupabaseError(error, 'تعذر تحميل سجل التدقيق.');
  return ((data as {logs?: AuditLogRow[]} | null)?.logs || []) as AuditLogRow[];
}

export async function startSupportSession(
  teacherId: string,
  reason: string,
): Promise<AuthUser['supportSession']> {
  const res = await invokeEdgeFunction<{supportSession: AuthUser['supportSession']}>('support-session', {
    method: 'POST',
    body: {action: 'start', teacherId, reason},
    requireAuth: true,
  });
  return res.supportSession;
}

export async function endSupportSession(): Promise<void> {
  await invokeEdgeFunction<{ok: boolean}>('support-session', {
    method: 'POST',
    body: {action: 'end'},
    requireAuth: true,
  });
}

// ============================================================================
// Teacher Core, Groups & Sessions
// ============================================================================

export async function fetchTeacherDashboard(
  teacherId: string,
  groupId: string,
): Promise<TeacherDashboardData> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('get_teacher_dashboard', {
    p_teacher_id: teacherId,
    p_group_id: groupId && groupId !== 'all' ? groupId : null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل لوحة المعلم.');
  return data as TeacherDashboardData;
}

export async function fetchTeacherGroups(teacherId: string): Promise<GroupItem[]> {
  const sb = getSupabaseClient();
  const [groupsRes, schedRes, gsRes] = await Promise.all([
    sb
      .from('groups')
      .select('id, name, subject, grade, capacity, status')
      .eq('teacher_id', teacherId)
      .order('created_at', {ascending: false}),
    sb
      .from('group_schedules')
      .select('id, group_id, day_of_week, start_time, end_time, grace_minutes')
      .eq('teacher_id', teacherId)
      .order('day_of_week', {ascending: true})
      .order('start_time', {ascending: true}),
    sb
      .from('group_students')
      .select('group_id, students!inner(status)')
      .eq('teacher_id', teacherId)
      .is('effective_to', null)
      .eq('students.status', 'active'),
  ]);

  if (groupsRes.error) throw mapSupabaseError(groupsRes.error, 'تعذر تحميل المجموعات.');
  if (schedRes.error) throw mapSupabaseError(schedRes.error);
  if (gsRes.error) throw mapSupabaseError(gsRes.error);

  const countMap = new Map<string, number>();
  for (const row of gsRes.data || []) {
    const gid = (row as {group_id: string}).group_id;
    countMap.set(gid, (countMap.get(gid) || 0) + 1);
  }

  const schedMap = new Map<string, GroupItem['schedules']>();
  for (const s of schedRes.data || []) {
    const item = s as {
      id: string;
      group_id: string;
      day_of_week: number;
      start_time: string;
      end_time: string;
      grace_minutes: number;
    };
    const arr = schedMap.get(item.group_id) || [];
    arr.push({
      id: item.id,
      day_of_week: item.day_of_week,
      start_time: String(item.start_time).slice(0, 5),
      end_time: String(item.end_time).slice(0, 5),
      grace_minutes: item.grace_minutes,
    });
    schedMap.set(item.group_id, arr);
  }

  return (groupsRes.data || []).map((g) => ({
    id: g.id,
    name: g.name,
    subject: g.subject,
    grade: g.grade,
    capacity: g.capacity,
    status: g.status,
    students_count: countMap.get(g.id) || 0,
    schedules: schedMap.get(g.id) || [],
  }));
}

export async function createGroup(
  teacherId: string,
  payload: {name: string; subject?: string; grade?: string; capacity?: number},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('create_group_with_limit', {
    p_teacher_id: teacherId,
    p_name: payload.name,
    p_subject: payload.subject ?? null,
    p_grade: payload.grade ?? null,
    p_capacity: payload.capacity ?? null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إنشاء المجموعة.');
}

export async function createGroupSchedule(
  teacherId: string,
  groupId: string,
  payload: {dayOfWeek: number; startTime: string; endTime: string; graceMinutes: number},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.from('group_schedules').insert({
    teacher_id: teacherId,
    group_id: groupId,
    day_of_week: payload.dayOfWeek,
    start_time: payload.startTime,
    end_time: payload.endTime,
    grace_minutes: payload.graceMinutes,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إضافة الموعد الأسبوعي.');
}

export async function fetchTeacherSessions(teacherId: string): Promise<SessionItem[]> {
  const sb = getSupabaseClient();
  const [sessRes, attRes] = await Promise.all([
    sb
      .from('group_sessions')
      .select('id, group_id, session_date, start_time, end_time, grace_minutes, status, groups!inner(name)')
      .eq('teacher_id', teacherId)
      .order('session_date', {ascending: false})
      .order('start_time', {ascending: false})
      .limit(80),
    sb
      .from('attendance')
      .select('session_id, status')
      .eq('teacher_id', teacherId)
      .in('status', ['present', 'late']),
  ]);

  if (sessRes.error) throw mapSupabaseError(sessRes.error, 'تعذر تحميل الجلسات.');
  if (attRes.error) throw mapSupabaseError(attRes.error);

  const presentCounts = new Map<string, number>();
  for (const a of attRes.data || []) {
    const sid = (a as {session_id: string}).session_id;
    presentCounts.set(sid, (presentCounts.get(sid) || 0) + 1);
  }

  return (sessRes.data || []).map((row) => {
    const r = row as unknown as {
      id: string;
      group_id: string;
      session_date: string;
      start_time: string;
      end_time: string;
      grace_minutes: number;
      status: string;
      groups: {name: string} | Array<{name: string}>;
    };
    const grpName = Array.isArray(r.groups) ? r.groups[0]?.name || '' : r.groups?.name || '';
    return {
      id: r.id,
      group_id: r.group_id,
      group_name: grpName,
      session_date: r.session_date,
      start_time: String(r.start_time).slice(0, 5),
      end_time: String(r.end_time).slice(0, 5),
      grace_minutes: r.grace_minutes,
      status: r.status,
      present_count: presentCounts.get(r.id) || 0,
    };
  });
}

export async function upsertGroupSession(
  teacherId: string,
  payload: {groupId: string; sessionDate?: string; startTime?: string; endTime?: string; graceMinutes?: number},
): Promise<{session: SessionItem; existed: boolean}> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('upsert_group_session', {
    p_teacher_id: teacherId,
    p_group_id: payload.groupId,
    p_session_date: payload.sessionDate ?? null,
    p_start_time: payload.startTime ?? null,
    p_end_time: payload.endTime ?? null,
    p_grace_minutes: payload.graceMinutes ?? null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر فتح الجلسة.');
  return data as {session: SessionItem; existed: boolean};
}

export async function cancelGroupSession(teacherId: string, sessionId: string): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb
    .from('group_sessions')
    .update({status: 'cancelled'})
    .eq('teacher_id', teacherId)
    .eq('id', sessionId);
  if (error) throw mapSupabaseError(error, 'تعذر إلغاء الجلسة.');
}

// ============================================================================
// Students & Custom QR Card Templates
// ============================================================================

export async function fetchTeacherStudents(
  teacherId: string,
  status: 'active' | 'archived' | 'all' = 'all',
  q = '',
): Promise<StudentItem[]> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('get_teacher_students', {
    p_teacher_id: teacherId,
    p_status: status,
    p_q: q,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل قائمة الطلاب.');
  return ((data as {students?: StudentItem[]} | null)?.students || []) as StudentItem[];
}

export async function createStudent(
  teacherId: string,
  payload: {
    numericCode?: string;
    name: string;
    grade: string;
    guardianPhone?: string;
    notes?: string;
    groupIds: string[];
  },
): Promise<void> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('create_student_with_limit', {
    p_teacher_id: teacherId,
    p_numeric_code: payload.numericCode,
    p_name: payload.name,
    p_grade: payload.grade,
    p_guardian_phone: payload.guardianPhone ?? null,
    p_notes: payload.notes ?? null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إضافة الطالب.');

  const created = data as {id: string} | null;
  if (created?.id && payload.groupIds.length > 0) {
    await transferStudentGroups(teacherId, created.id, payload.groupIds);
  }
}

export async function updateStudent(
  teacherId: string,
  studentId: string,
  payload: {name: string; grade: string; guardianPhone: string | null; notes: string | null},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('update_student_with_audit', {
    p_teacher_id: teacherId,
    p_student_id: studentId,
    p_name: payload.name,
    p_grade: payload.grade,
    p_guardian_phone: payload.guardianPhone,
    p_notes: payload.notes,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحديث بيانات الطالب.');
}

export async function archiveStudent(
  teacherId: string,
  studentId: string,
  status: 'active' | 'archived',
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('archive_student_with_audit', {
    p_teacher_id: teacherId,
    p_student_id: studentId,
    p_status: status,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تغيير حالة الطالب.');
}

export async function transferStudentGroups(
  teacherId: string,
  studentId: string,
  groupIds: string[],
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('transfer_student_groups', {
    p_teacher_id: teacherId,
    p_student_id: studentId,
    p_group_ids: groupIds,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحديث مجموعات الطالب.');
}

export async function reissueStudentQr(teacherId: string, studentId: string): Promise<string> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('reissue_student_qr', {
    p_teacher_id: teacherId,
    p_student_id: studentId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إعادة إصدار رمز QR.');
  return (data as {tokenValue: string}).tokenValue;
}

export async function fetchCardTemplate(
  teacherId: string,
): Promise<{template: CardTemplateData; backgroundUrl: string | null}> {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('card_templates')
    .select('id, template_name, asset_path, element_positions')
    .eq('teacher_id', teacherId)
    .maybeSingle();

  if (error) throw mapSupabaseError(error, 'تعذر تحميل قالب الكارت.');

  if (!data) {
    return {
      template: {
        id: 'default',
        templateName: 'القالب الافتراضي',
        hasCustomBackground: false,
        positions: DEFAULT_CARD_POSITIONS,
      },
      backgroundUrl: null,
    };
  }

  let backgroundUrl: string | null = null;
  if (data.asset_path) {
    const {data: signed} = await sb.storage
      .from('card-templates')
      .createSignedUrl(data.asset_path, 3600);
    backgroundUrl = signed?.signedUrl || null;
  }

  return {
    template: {
      id: data.id,
      templateName: data.template_name || 'القالب الافتراضي',
      hasCustomBackground: Boolean(data.asset_path),
      positions: (data.element_positions as CardTemplateData['positions']) || DEFAULT_CARD_POSITIONS,
    },
    backgroundUrl,
  };
}

export async function uploadCardTemplateBackground(teacherId: string, file: File): Promise<void> {
  const sb = getSupabaseClient();
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const objectPath = `${teacherId}/card-background.${ext}`;

  const {error: upErr} = await sb.storage.from('card-templates').upload(objectPath, file, {
    upsert: true,
    contentType: file.type || 'image/png',
  });
  if (upErr) throw mapSupabaseError(upErr, 'تعذر رفع صورة الخلفية.');

  const {error: dbErr} = await sb.from('card_templates').upsert(
    {
      teacher_id: teacherId,
      asset_path: objectPath,
      updated_at: new Date().toISOString(),
    },
    {onConflict: 'teacher_id'},
  );
  if (dbErr) throw mapSupabaseError(dbErr, 'تعذر حفظ مسار الخلفية.');
}

export async function saveCardTemplate(
  teacherId: string,
  payload: {
    templateName?: string;
    positions?: CardTemplateData['positions'];
    clearBackground?: boolean;
  },
): Promise<void> {
  const sb = getSupabaseClient();
  const updateBody: Record<string, unknown> = {
    teacher_id: teacherId,
    updated_at: new Date().toISOString(),
  };
  if (payload.templateName !== undefined) updateBody.template_name = payload.templateName;
  if (payload.positions !== undefined) updateBody.element_positions = payload.positions;
  if (payload.clearBackground) updateBody.asset_path = null;

  const {error} = await sb.from('card_templates').upsert(updateBody, {onConflict: 'teacher_id'});
  if (error) throw mapSupabaseError(error, 'تعذر حفظ قالب الكارت.');
}

// ============================================================================
// Attendance Scanning, Manual Edits & Offline Sync
// ============================================================================

export interface AttendanceRecordRow {
  id: string;
  student_id: string;
  student_name: string;
  numeric_code: string;
  group_name: string;
  status: 'present' | 'late' | 'absent' | 'excused';
  method: string;
  server_recorded_at: string;
  note: string | null;
}

export async function fetchAttendanceRecords(
  teacherId: string,
  sessionId?: string,
): Promise<AttendanceRecordRow[]> {
  const sb = getSupabaseClient();
  let query = sb
    .from('attendance')
    .select(
      'id, student_id, status, method, server_recorded_at, note, students!inner(name, numeric_code), group_sessions!inner(groups!inner(name))',
    )
    .eq('teacher_id', teacherId)
    .order('server_recorded_at', {ascending: false})
    .limit(150);

  if (sessionId) {
    query = query.eq('session_id', sessionId);
  }

  const {data, error} = await query;
  if (error) throw mapSupabaseError(error, 'تعذر تحميل سجل الحضور.');

  return (data || []).map((row) => {
    const r = row as unknown as {
      id: string;
      student_id: string;
      status: AttendanceRecordRow['status'];
      method: string;
      server_recorded_at: string;
      note: string | null;
      students: {name: string; numeric_code: string} | Array<{name: string; numeric_code: string}>;
      group_sessions:
        | {groups: {name: string} | Array<{name: string}>}
        | Array<{groups: {name: string} | Array<{name: string}>}>;
    };
    const st = Array.isArray(r.students) ? r.students[0] : r.students;
    const gs = Array.isArray(r.group_sessions) ? r.group_sessions[0] : r.group_sessions;
    const grpRaw = gs?.groups;
    const grp = Array.isArray(grpRaw) ? grpRaw[0] : grpRaw;
    return {
      id: r.id,
      student_id: r.student_id,
      student_name: st?.name || '',
      numeric_code: st?.numeric_code || '',
      group_name: grp?.name || '',
      status: r.status,
      method: r.method,
      server_recorded_at: r.server_recorded_at,
      note: r.note,
    };
  });
}

export async function scanAttendance(
  teacherId: string,
  payload: {
    sessionId: string;
    qrToken?: string;
    numericCode?: string;
    studentId?: string;
    method: 'qr' | 'manual';
    allowCrossGroupOverride?: boolean;
    allowInactiveOverride?: boolean;
    clientActionId?: string;
    clientScannedAt?: string;
  },
) {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('scan_attendance_idempotent', {
    p_teacher_id: teacherId,
    p_session_id: payload.sessionId,
    p_qr_token: payload.qrToken ?? null,
    p_numeric_code: payload.numericCode ?? null,
    p_student_id: payload.studentId ?? null,
    p_method: payload.method,
    p_allow_cross_group_override: Boolean(payload.allowCrossGroupOverride),
    p_allow_inactive_override: Boolean(payload.allowInactiveOverride),
    p_client_action_id: payload.clientActionId ?? null,
    p_client_scanned_at: payload.clientScannedAt ?? null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تسجيل الحضور.');
  return data;
}

export async function syncAttendanceBatch(
  teacherId: string,
  actions: OfflineQueueItem[],
): Promise<Array<{clientActionId: string; outcome: string; message?: string}>> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('sync_attendance_batch', {
    p_teacher_id: teacherId,
    p_actions: actions,
  });
  if (error) throw mapSupabaseError(error, 'تعذر مزامنة السجلات.');
  return ((data as {results?: Array<{clientActionId: string; outcome: string; message?: string}>} | null)
    ?.results || []) as Array<{clientActionId: string; outcome: string; message?: string}>;
}

export async function editAttendanceRecord(
  teacherId: string,
  attendanceId: string,
  status: 'present' | 'late' | 'absent' | 'excused',
  reason: string,
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('edit_attendance_with_audit', {
    p_teacher_id: teacherId,
    p_attendance_id: attendanceId,
    p_status: status,
    p_reason: reason,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تعديل السجل.');
}

// ============================================================================
// Finance: Charges, Payments, Reversals, Expenses, Closures, Profit
// ============================================================================

export async function fetchStudentCharges(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('student_charges')
    .select('id, student_id, charge_type, title, amount, discount_amount, due_date, status, students!inner(name, numeric_code)')
    .eq('teacher_id', teacherId)
    .order('created_at', {ascending: false})
    .limit(200);
  if (error) throw mapSupabaseError(error, 'تعذر تحميل المطالبات المالية.');

  return (data || []).map((row) => {
    const r = row as unknown as {
      id: string;
      student_id: string;
      charge_type: string;
      title: string;
      amount: number;
      discount_amount: number;
      due_date: string;
      status: string;
      students: {name: string; numeric_code: string} | Array<{name: string; numeric_code: string}>;
    };
    const st = Array.isArray(r.students) ? r.students[0] : r.students;
    return {
      id: r.id,
      student_id: r.student_id,
      student_name: st?.name || '',
      numeric_code: st?.numeric_code || '',
      charge_type: r.charge_type,
      title: r.title,
      amount_egp: Number(r.amount),
      discount_egp: Number(r.discount_amount),
      due_date: r.due_date,
      status: r.status,
    };
  });
}

export async function createStudentCharge(
  teacherId: string,
  payload: {studentId: string; chargeType: string; title: string; amountEgp: number; discountEgp: number},
): Promise<void> {
  const sb = getSupabaseClient();
  const userId = await requireUserId();
  const {error} = await sb.from('student_charges').insert({
    teacher_id: teacherId,
    student_id: payload.studentId,
    charge_type: payload.chargeType,
    title: payload.title,
    amount: payload.amountEgp,
    discount_amount: payload.discountEgp || 0,
    due_date: toCairoDateString(),
    status: 'open',
    created_by: userId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تسجيل المطالبة.');
}

export async function fetchTeacherPayments(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('get_teacher_payments_enriched', {
    p_teacher_id: teacherId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل سجل المدفوعات.');
  return (data as {payments: Array<{
    id: string;
    student_name: string;
    numeric_code: string;
    amount_egp: number;
    payment_method: string;
    paid_at: string;
    is_reversal: boolean;
    has_been_reversed: boolean;
    reversal_reason: string | null;
    recorded_by_name: string;
  }>}).payments || [];
}

export async function recordStudentPayment(
  teacherId: string,
  payload: {studentId: string; amountEgp: number; paymentMethod: string; chargeId?: string},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('record_student_payment', {
    p_teacher_id: teacherId,
    p_student_id: payload.studentId,
    p_amount: payload.amountEgp,
    p_method: payload.paymentMethod,
    p_charge_id: payload.chargeId || null,
    p_reference: null,
    p_notes: null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تسجيل الدفعة.');
}

export async function reverseStudentPayment(
  teacherId: string,
  paymentId: string,
  reason: string,
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('reverse_payment_atomic', {
    p_teacher_id: teacherId,
    p_payment_id: paymentId,
    p_reason: reason,
  });
  if (error) throw mapSupabaseError(error, 'تعذر عكس الحركة المالية.');
}

export async function fetchExpenses(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('expenses')
    .select('id, category, title, amount, expense_date, profiles(display_name)')
    .eq('teacher_id', teacherId)
    .order('expense_date', {ascending: false})
    .order('created_at', {ascending: false})
    .limit(200);
  if (error) throw mapSupabaseError(error, 'تعذر تحميل المصروفات.');

  return (data || []).map((row) => {
    const r = row as unknown as {
      id: string;
      category: string;
      title: string;
      amount: number;
      expense_date: string;
      profiles?: {display_name: string} | Array<{display_name: string}> | null;
    };
    const pr = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    return {
      id: r.id,
      category: r.category,
      title: r.title,
      amount_egp: Number(r.amount),
      expense_date: r.expense_date,
      created_by_name: pr?.display_name || '',
    };
  });
}

export async function createExpense(
  teacherId: string,
  payload: {category: string; title: string; amountEgp: number},
): Promise<void> {
  const sb = getSupabaseClient();
  const userId = await requireUserId();
  const {error} = await sb.from('expenses').insert({
    teacher_id: teacherId,
    category: payload.category,
    title: payload.title,
    amount: payload.amountEgp,
    expense_date: toCairoDateString(),
    created_by: userId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تسجيل المصروف.');
}

export async function fetchDailyClosures(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('get_daily_closures_summary', {
    p_teacher_id: teacherId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل إغلاقات اليومية.');
  return data as {
    todayExpectedCashEgp: number;
    closures: Array<{
      id: string;
      closure_date: string;
      expected_egp: number;
      counted_egp: number;
      difference_egp: number;
      closed_by_name: string;
      notes: string | null;
    }>;
  };
}

export async function createDailyClosure(
  teacherId: string,
  payload: {countedCashEgp: number; notes?: string},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('create_daily_closure', {
    p_teacher_id: teacherId,
    p_counted_cash: payload.countedCashEgp,
    p_closure_date: null,
    p_notes: payload.notes ?? null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إغلاق اليومية.');
}

export async function fetchFinanceSummary(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('get_teacher_finance_summary', {
    p_teacher_id: teacherId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل ملخص الأرباح.');
  return data as {
    monthPrefix: string;
    monthIncomeEgp: number;
    monthExpensesEgp: number;
    netProfitEgp: number;
  };
}

// ============================================================================
// Exams & Homework
// ============================================================================

export async function fetchExams(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('exams')
    .select('id, group_id, title, exam_type, exam_date, max_score, groups!inner(name), exam_scores(score)')
    .eq('teacher_id', teacherId)
    .order('exam_date', {ascending: false})
    .limit(100);
  if (error) throw mapSupabaseError(error, 'تعذر تحميل الامتحانات.');

  return (data || []).map((row) => {
    const r = row as unknown as {
      id: string;
      group_id: string;
      title: string;
      exam_type: 'mcq' | 'essay';
      exam_date: string;
      max_score: number;
      groups: {name: string} | Array<{name: string}>;
      exam_scores: Array<{score: number}>;
    };
    const grp = Array.isArray(r.groups) ? r.groups[0] : r.groups;
    const scores = r.exam_scores || [];
    const gradedCount = scores.length;
    const avgScore =
      gradedCount > 0 ? scores.reduce((sum, s) => sum + Number(s.score), 0) / gradedCount : null;
    return {
      id: r.id,
      group_id: r.group_id,
      group_name: grp?.name || '',
      title: r.title,
      exam_type: r.exam_type,
      exam_date: r.exam_date,
      max_score: Number(r.max_score),
      graded_count: gradedCount,
      avg_score: avgScore,
    };
  });
}

export async function createExam(
  teacherId: string,
  payload: {groupId: string; title: string; examType: 'mcq' | 'essay'; maxScore: number; examDate?: string},
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.rpc('create_exam_with_limit', {
    p_teacher_id: teacherId,
    p_group_id: payload.groupId,
    p_title: payload.title,
    p_exam_type: payload.examType,
    p_exam_date: payload.examDate || toCairoDateString(),
    p_max_score: payload.maxScore,
    p_notes: null,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إنشاء الامتحان.');
}

export async function fetchExamScores(teacherId: string, groupId: string, examId: string) {
  const sb = getSupabaseClient();
  const [gsRes, scoresRes] = await Promise.all([
    sb
      .from('group_students')
      .select('student_id, students!inner(id, name, numeric_code, status)')
      .eq('teacher_id', teacherId)
      .eq('group_id', groupId)
      .is('effective_to', null)
      .eq('students.status', 'active'),
    sb
      .from('exam_scores')
      .select('student_id, score, note')
      .eq('teacher_id', teacherId)
      .eq('exam_id', examId),
  ]);

  if (gsRes.error) throw mapSupabaseError(gsRes.error, 'تعذر تحميل طلاب المجموعة.');
  if (scoresRes.error) throw mapSupabaseError(scoresRes.error, 'تعذر تحميل الدرجات.');

  const scoreMap = new Map<string, {score: number; note: string | null}>();
  for (const s of scoresRes.data || []) {
    scoreMap.set(s.student_id, {score: Number(s.score), note: s.note});
  }

  return (gsRes.data || [])
    .map((row) => {
      const st = Array.isArray(row.students) ? row.students[0] : row.students;
      const matched = scoreMap.get(row.student_id);
      return {
        student_id: row.student_id,
        name: st?.name || '',
        numeric_code: st?.numeric_code || '',
        score: matched ? matched.score : null,
        note: matched?.note ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export async function upsertExamScore(
  teacherId: string,
  examId: string,
  studentId: string,
  score: number,
  note?: string,
): Promise<void> {
  const sb = getSupabaseClient();
  const userId = await requireUserId();
  const {error} = await sb.from('exam_scores').upsert(
    {
      teacher_id: teacherId,
      exam_id: examId,
      student_id: studentId,
      score,
      note: note ?? null,
      recorded_by: userId,
      updated_at: new Date().toISOString(),
    },
    {onConflict: 'exam_id,student_id'},
  );
  if (error) throw mapSupabaseError(error, 'تعذر حفظ الدرجة.');
}

export async function fetchHomework(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('homework')
    .select('id, group_id, title, due_date, groups!inner(name)')
    .eq('teacher_id', teacherId)
    .order('due_date', {ascending: false})
    .limit(100);
  if (error) throw mapSupabaseError(error, 'تعذر تحميل الواجبات.');

  return (data || []).map((row) => {
    const r = row as unknown as {
      id: string;
      group_id: string;
      title: string;
      due_date: string;
      groups: {name: string} | Array<{name: string}>;
    };
    const grp = Array.isArray(r.groups) ? r.groups[0] : r.groups;
    return {
      id: r.id,
      group_id: r.group_id,
      group_name: grp?.name || '',
      title: r.title,
      due_date: r.due_date,
    };
  });
}

export async function createHomework(
  teacherId: string,
  payload: {groupId: string; title: string; dueDate: string},
): Promise<void> {
  const sb = getSupabaseClient();
  const userId = await requireUserId();
  const {error} = await sb.from('homework').insert({
    teacher_id: teacherId,
    group_id: payload.groupId,
    title: payload.title,
    assigned_date: toCairoDateString(),
    due_date: payload.dueDate || toCairoDateString(),
    created_by: userId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إضافة الواجب.');
}

export async function fetchHomeworkSubmissions(teacherId: string, groupId: string, homeworkId: string) {
  const sb = getSupabaseClient();
  const [gsRes, subRes] = await Promise.all([
    sb
      .from('group_students')
      .select('student_id, students!inner(id, name, numeric_code, status)')
      .eq('teacher_id', teacherId)
      .eq('group_id', groupId)
      .is('effective_to', null)
      .eq('students.status', 'active'),
    sb
      .from('homework_submissions')
      .select('student_id, status')
      .eq('teacher_id', teacherId)
      .eq('homework_id', homeworkId),
  ]);

  if (gsRes.error) throw mapSupabaseError(gsRes.error, 'تعذر تحميل طلاب المجموعة.');
  if (subRes.error) throw mapSupabaseError(subRes.error, 'تعذر تحميل التسليمات.');

  const subMap = new Map<string, 'not_submitted' | 'submitted' | 'graded'>();
  for (const s of subRes.data || []) {
    subMap.set(s.student_id, s.status as 'not_submitted' | 'submitted' | 'graded');
  }

  return (gsRes.data || [])
    .map((row) => {
      const st = Array.isArray(row.students) ? row.students[0] : row.students;
      return {
        student_id: row.student_id,
        name: st?.name || '',
        numeric_code: st?.numeric_code || '',
        status: subMap.get(row.student_id) || ('not_submitted' as const),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export async function upsertHomeworkSubmission(
  teacherId: string,
  homeworkId: string,
  studentId: string,
  status: 'not_submitted' | 'submitted' | 'graded',
  note?: string,
): Promise<void> {
  const sb = getSupabaseClient();
  const userId = await requireUserId();
  const {error} = await sb.from('homework_submissions').upsert(
    {
      teacher_id: teacherId,
      homework_id: homeworkId,
      student_id: studentId,
      status,
      note: note ?? null,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    {onConflict: 'homework_id,student_id'},
  );
  if (error) throw mapSupabaseError(error, 'تعذر تحديث حالة الواجب.');
}

// ============================================================================
// Assistants, WhatsApp Templates/Consents, Portal Invites, Notifications, Backup
// ============================================================================

export async function listAssistants(teacherId: string) {
  const res = await invokeEdgeFunction<{
    assistants: Array<{
      member_id: string;
      display_name: string;
      email: string;
      status: string;
      permissions: Record<string, boolean>;
    }>;
  }>('teacher-assistants', {
    method: 'GET',
    query: {teacherId},
    requireAuth: true,
  });
  return res.assistants || [];
}

export async function createAssistant(
  teacherId: string,
  payload: {displayName: string; email: string; password: string; permissions: Record<string, boolean>},
): Promise<void> {
  await invokeEdgeFunction('teacher-assistants', {
    method: 'POST',
    body: {teacherId, ...payload},
    requireAuth: true,
  });
}

export async function updateAssistant(
  teacherId: string,
  memberId: string,
  payload: {status?: string; permissions?: Record<string, boolean>},
): Promise<void> {
  await invokeEdgeFunction('teacher-assistants', {
    method: 'PATCH',
    body: {teacherId, memberId, ...payload},
    requireAuth: true,
  });
}

export async function fetchWhatsappTemplates(teacherId: string): Promise<Record<string, string>> {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('message_templates')
    .select('category, template_body')
    .eq('teacher_id', teacherId);
  if (error) throw mapSupabaseError(error, 'تعذر تحميل قوالب واتساب.');

  const merged: Record<string, string> = {...DEFAULT_WHATSAPP_TEMPLATES};
  for (const row of data || []) {
    merged[row.category] = row.template_body;
  }
  return merged;
}

export async function upsertWhatsappTemplate(
  teacherId: string,
  category: string,
  templateBody: string,
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.from('message_templates').upsert(
    {
      teacher_id: teacherId,
      category,
      template_body: templateBody,
      updated_at: new Date().toISOString(),
    },
    {onConflict: 'teacher_id,category'},
  );
  if (error) throw mapSupabaseError(error, 'تعذر حفظ القالب.');
}

export async function fetchWhatsappConsents(
  teacherId: string,
  studentId: string,
): Promise<Array<{category: string; status: 'opted_in' | 'opted_out'}>> {
  const sb = getSupabaseClient();
  const {data, error} = await sb
    .from('message_consents')
    .select('category, status')
    .eq('teacher_id', teacherId)
    .eq('student_id', studentId)
    .eq('channel', 'whatsapp');
  if (error) throw mapSupabaseError(error);
  return (data || []) as Array<{category: string; status: 'opted_in' | 'opted_out'}>;
}

export async function upsertWhatsappConsent(
  teacherId: string,
  studentId: string,
  category: string,
  status: 'opted_in' | 'opted_out',
): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb.from('message_consents').upsert(
    {
      teacher_id: teacherId,
      student_id: studentId,
      channel: 'whatsapp',
      category,
      status,
      source: 'guardian_request',
      recorded_at: new Date().toISOString(),
    },
    {onConflict: 'student_id,channel,category'},
  );
  if (error) throw mapSupabaseError(error, 'تعذر تحديث موافقة ولي الأمر.');
}

export async function prepareWhatsappMessage(
  teacherId: string,
  studentId: string,
  category: 'attendance' | 'absence' | 'grades' | 'dues',
): Promise<{previewText: string; whatsappUrl: string}> {
  const sb = getSupabaseClient();
  const [stRes, consentRes, tplRes, gsRes] = await Promise.all([
    sb
      .from('students')
      .select('id, name, numeric_code, guardian_phone')
      .eq('teacher_id', teacherId)
      .eq('id', studentId)
      .single(),
    sb
      .from('message_consents')
      .select('status')
      .eq('teacher_id', teacherId)
      .eq('student_id', studentId)
      .eq('channel', 'whatsapp')
      .eq('category', category)
      .maybeSingle(),
    sb
      .from('message_templates')
      .select('template_body')
      .eq('teacher_id', teacherId)
      .eq('category', category)
      .maybeSingle(),
    sb
      .from('group_students')
      .select('groups!inner(name)')
      .eq('teacher_id', teacherId)
      .eq('student_id', studentId)
      .is('effective_to', null)
      .limit(1)
      .maybeSingle(),
  ]);

  if (stRes.error || !stRes.data) {
    throw mapSupabaseError(stRes.error, 'تعذر العثور على الطالب.');
  }
  if (consentRes.data?.status === 'opted_out') {
    throw new ApiError(403, 'GUARDIAN_OPTED_OUT', 'رفض ولي الأمر استلام هذا النوع من الرسائل.');
  }

  let balanceEgp = 0;
  if (category === 'dues') {
    const [chRes, pmRes] = await Promise.all([
      sb
        .from('student_charges')
        .select('amount, discount_amount')
        .eq('teacher_id', teacherId)
        .eq('student_id', studentId)
        .neq('status', 'void'),
      sb
        .from('payments')
        .select('amount')
        .eq('teacher_id', teacherId)
        .eq('student_id', studentId),
    ]);
    const totalDue = (chRes.data || []).reduce(
      (sum, c) => sum + Math.max(Number(c.amount) - Number(c.discount_amount), 0),
      0,
    );
    const totalPaid = (pmRes.data || []).reduce((sum, p) => sum + Number(p.amount), 0);
    balanceEgp = Math.max(totalDue - totalPaid, 0);
  }

  const grpJoin = gsRes.data?.groups as {name: string} | Array<{name: string}> | undefined;
  const groupName = Array.isArray(grpJoin) ? grpJoin[0]?.name : grpJoin?.name;
  const templateBody = tplRes.data?.template_body || DEFAULT_WHATSAPP_TEMPLATES[category];

  return buildWhatsappPreview({
    templateBody,
    studentName: stRes.data.name,
    numericCode: stRes.data.numeric_code,
    groupName: groupName || 'المجموعة',
    balanceEgp,
    guardianPhone: stRes.data.guardian_phone,
  });
}

export async function createPortalInvite(teacherId: string, studentId: string): Promise<string> {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('create_portal_invite', {
    p_teacher_id: teacherId,
    p_student_id: studentId,
    p_valid_hours: 48,
  });
  if (error) throw mapSupabaseError(error, 'تعذر إصدار الدعوة.');
  return (data as {inviteCode: string}).inviteCode;
}

export async function fetchPortalInvitesAndLinks(teacherId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('list_portal_invites_and_links', {
    p_teacher_id: teacherId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر تحميل الدعوات.');
  return data as {
    invites: Array<{
      id: string;
      student_name: string;
      numeric_code: string;
      expires_at: string;
      redeemed_at: string | null;
    }>;
    links: Array<{
      id: string;
      student_name: string;
      numeric_code: string;
      guardian_name: string;
      guardian_email: string;
      status: string;
    }>;
  };
}

export async function revokePortalLink(teacherId: string, linkId: string): Promise<void> {
  const sb = getSupabaseClient();
  const {error} = await sb
    .from('guardian_links')
    .update({status: 'revoked', revoked_at: new Date().toISOString()})
    .eq('teacher_id', teacherId)
    .eq('id', linkId);
  if (error) throw mapSupabaseError(error, 'تعذر إلغاء ربط ولي الأمر.');
}

export async function markNotificationsRead(teacherId: string): Promise<void> {
  const sb = getSupabaseClient();
  const userId = await requireUserId();
  const {error} = await sb
    .from('notifications')
    .update({is_read: true})
    .eq('user_id', userId)
    .eq('is_read', false)
    .or(`tenant_id.is.null,tenant_id.eq.${teacherId}`);
  if (error) throw mapSupabaseError(error);
}

export async function exportTeacherBackupJson(teacherId: string): Promise<Record<string, unknown>> {
  const sb = getSupabaseClient();
  const [
    studentsRes,
    groupsRes,
    groupStudentsRes,
    schedulesRes,
    sessionsRes,
    attendanceRes,
    chargesRes,
    paymentsRes,
    expensesRes,
    closuresRes,
    examsRes,
    examScoresRes,
    homeworkRes,
    hwSubRes,
  ] = await Promise.all([
    sb.from('students').select('*').eq('teacher_id', teacherId),
    sb.from('groups').select('*').eq('teacher_id', teacherId),
    sb.from('group_students').select('*').eq('teacher_id', teacherId),
    sb.from('group_schedules').select('*').eq('teacher_id', teacherId),
    sb.from('group_sessions').select('*').eq('teacher_id', teacherId),
    sb.from('attendance').select('*').eq('teacher_id', teacherId),
    sb.from('student_charges').select('*').eq('teacher_id', teacherId),
    sb.from('payments').select('*').eq('teacher_id', teacherId),
    sb.from('expenses').select('*').eq('teacher_id', teacherId),
    sb.from('daily_closures').select('*').eq('teacher_id', teacherId),
    sb.from('exams').select('*').eq('teacher_id', teacherId),
    sb.from('exam_scores').select('*').eq('teacher_id', teacherId),
    sb.from('homework').select('*').eq('teacher_id', teacherId),
    sb.from('homework_submissions').select('*').eq('teacher_id', teacherId),
  ]);

  if (studentsRes.error) throw mapSupabaseError(studentsRes.error, 'تعذر تصدير النسخة الاحتياطية.');

  return {
    exportedAt: new Date().toISOString(),
    teacherId,
    students: studentsRes.data || [],
    groups: groupsRes.data || [],
    groupStudents: groupStudentsRes.data || [],
    groupSchedules: schedulesRes.data || [],
    groupSessions: sessionsRes.data || [],
    attendance: attendanceRes.data || [],
    studentCharges: chargesRes.data || [],
    payments: paymentsRes.data || [],
    expenses: expensesRes.data || [],
    dailyClosures: closuresRes.data || [],
    exams: examsRes.data || [],
    examScores: examScoresRes.data || [],
    homework: homeworkRes.data || [],
    homeworkSubmissions: hwSubRes.data || [],
  };
}

// ============================================================================
// Guardian Portal (Read-Only)
// ============================================================================

export async function fetchPortalChildren() {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('portal_get_children');
  if (error) throw mapSupabaseError(error, 'تعذر تحميل بيانات البوابة.');
  return (data as {
    children: Array<{
      id: string;
      name: string;
      numeric_code: string;
      grade: string;
      status: string;
      center_name: string;
      subject: string | null;
    }>;
  }).children || [];
}

export async function fetchStudentPortalBundle(studentId: string) {
  const sb = getSupabaseClient();
  const {data, error} = await sb.rpc('portal_get_student_bundle', {
    p_student_id: studentId,
  });
  if (error) throw mapSupabaseError(error, 'تعذر عرض بيانات الطالب.');
  return data;
}
