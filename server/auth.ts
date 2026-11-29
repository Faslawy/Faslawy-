import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {getDb} from './db.ts';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.FASLAWY_SESSION_SECRET || process.env.SESSION_SECRET || EPHEMERAL_SESSION_SECRET;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(val: unknown): val is string {
  return typeof val === 'string' && EMAIL_REGEX.test(val.trim()) && val.trim().length <= 254;
}

export function isFinitePositive(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

export function isFiniteNonNegative(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

export function isOptionalLimit(val: unknown): val is number | null {
  return val === null || (typeof val === 'number' && Number.isInteger(val) && Number.isFinite(val) && val >= 0);
}

export const ALL_ASSISTANT_PERMISSIONS = [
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

export type AssistantPermissionKey = (typeof ALL_ASSISTANT_PERMISSIONS)[number];

export interface SessionTokenPayload {
  uid: string;
  role: 'super_admin' | 'teacher_admin' | 'assistant' | 'guardian';
  exp: number;
  support?: {
    teacherId: string;
    reason: string;
    startedAt: string;
    expiresAt: number;
  };
}

export interface AuthContext {
  userId: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'teacher_admin' | 'assistant' | 'guardian';
  teacherId: string | null;
  memberRole: 'teacher_admin' | 'assistant' | null;
  permissions: Record<string, boolean>;
  supportSession: {
    active: boolean;
    teacherId: string;
    centerName: string;
    reason: string;
    expiresAt: number;
  } | null;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function hashOpaqueToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function signSessionToken(payload: SessionTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!decoded.uid || !decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie('faslawy_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.APP_URL?.startsWith('https://')),
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie('faslawy_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.APP_URL?.startsWith('https://')),
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

// Simple in-memory rate limiter for auth & code lookups
const rateBuckets = new Map<string, {count: number; resetAt: number}>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateBuckets.size > 2000) {
    for (const [k, bucket] of rateBuckets.entries()) {
      if (bucket.resetAt < now) {
        rateBuckets.delete(k);
      }
    }
  }
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt < now) {
    rateBuckets.set(key, {count: 1, resetAt: now + windowMs});
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function verifyCsrfForCookieAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    next();
    return;
  }
  // Cookie-based mutations require matching Origin or X-Requested-With
  const xrw = req.headers['x-requested-with'];
  if (xrw === 'XMLHttpRequest') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.host === host) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({error: 'CSRF_CHECK_FAILED', message: 'طلب غير مصرح به.'});
}

export function authenticateRequest(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookieHeader(req.headers.cookie);
    token = cookies.faslawy_session || null;
  }

  if (!token) {
    res.status(401).json({error: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول أولًا.'});
    return;
  }

  const decoded = verifySessionToken(token);
  if (!decoded) {
    res.status(401).json({error: 'INVALID_SESSION', message: 'انتهت الجلسة، يرجى تسجيل الدخول مجددًا.'});
    return;
  }

  const db = getDb();
  const user = db
    .prepare('SELECT id, email, display_name, role, status FROM users WHERE id = ?')
    .get(decoded.uid) as
    | {id: string; email: string; display_name: string; role: AuthContext['role']; status: string}
    | undefined;

  if (!user || user.status !== 'active') {
    res.status(403).json({error: 'ACCOUNT_SUSPENDED', message: 'الحساب موقوف حاليًا.'});
    return;
  }

  let teacherId: string | null = null;
  let memberRole: 'teacher_admin' | 'assistant' | null = null;
  const permissions: Record<string, boolean> = {};
  let supportSession: AuthContext['supportSession'] = null;

  if (user.role === 'teacher_admin' || user.role === 'assistant') {
    const member = db
      .prepare(
        `SELECT tm.id, tm.teacher_id, tm.role, tm.status, t.status AS teacher_status
         FROM tenant_members tm
         JOIN teachers t ON t.id = tm.teacher_id
         WHERE tm.user_id = ? AND tm.status = 'active'`,
      )
      .get(user.id) as
      | {id: string; teacher_id: string; role: 'teacher_admin' | 'assistant'; status: string; teacher_status: string}
      | undefined;

    if (!member || member.teacher_status !== 'active') {
      res.status(403).json({
        error: 'TEACHER_SUSPENDED',
        message: 'حساب المعلم/السنتر معلق حاليًا. تواصل مع إدارة المنصة.',
      });
      return;
    }

    teacherId = member.teacher_id;
    memberRole = member.role;

    if (member.role === 'teacher_admin') {
      for (const p of ALL_ASSISTANT_PERMISSIONS) permissions[p] = true;
    } else {
      const rows = db
        .prepare('SELECT permission_key, enabled FROM assistant_permissions WHERE member_id = ?')
        .all(member.id) as {permission_key: string; enabled: number}[];
      for (const r of rows) {
        permissions[r.permission_key] = r.enabled === 1;
      }
    }
  } else if (user.role === 'super_admin' && decoded.support && decoded.support.expiresAt > Date.now()) {
    const targetTeacher = db
      .prepare('SELECT id, center_name FROM teachers WHERE id = ?')
      .get(decoded.support.teacherId) as {id: string; center_name: string} | undefined;
    if (targetTeacher) {
      teacherId = targetTeacher.id;
      memberRole = 'teacher_admin';
      for (const p of ALL_ASSISTANT_PERMISSIONS) permissions[p] = true;
      supportSession = {
        active: true,
        teacherId: targetTeacher.id,
        centerName: targetTeacher.center_name,
        reason: decoded.support.reason,
        expiresAt: decoded.support.expiresAt,
      };
    }
  }

  req.auth = {
    userId: user.id,
    email: user.email,
    displayName: user.display_name,
    role: user.role,
    teacherId,
    memberRole,
    permissions,
    supportSession,
  };
  next();
}

export function requireRole(...roles: AuthContext['role'][]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({error: 'FORBIDDEN', message: 'ليس لديك صلاحية تنفيذ هذا الإجراء.'});
      return;
    }
    next();
  };
}

export function requireTeacherScope(permissionKey?: AssistantPermissionKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth || !auth.teacherId) {
      res.status(403).json({error: 'FORBIDDEN', message: 'لا توجد مساحة عمل نشطة لهذا الحساب.'});
      return;
    }
    if (auth.role === 'guardian') {
      res.status(403).json({error: 'FORBIDDEN', message: 'بوابة ولي الأمر مخصصة للقراءة فقط.'});
      return;
    }
    if (permissionKey && !auth.permissions[permissionKey]) {
      res.status(403).json({
        error: 'PERMISSION_DENIED',
        message: 'ليست لديك الصلاحية المطلوبة لهذه العملية.',
      });
      return;
    }
    next();
  };
}

export function assertActiveSubscriptionTx(
  db: ReturnType<typeof getDb>,
  teacherId: string,
): {
  id: string;
  status: string;
  ends_at: string;
  max_students: number | null;
  max_groups: number | null;
  max_assistants: number | null;
  max_monthly_exams: number | null;
} {
  const sub = db
    .prepare(
      `SELECT id, status, ends_at, max_students, max_groups, max_assistants, max_monthly_exams
       FROM subscriptions WHERE teacher_id = ?`,
    )
    .get(teacherId) as
    | {
        id: string;
        status: string;
        ends_at: string;
        max_students: number | null;
        max_groups: number | null;
        max_assistants: number | null;
        max_monthly_exams: number | null;
      }
    | undefined;

  if (!sub) {
    throw new Error('SUBSCRIPTION_NOT_FOUND');
  }
  if (sub.status === 'suspended') {
    throw new Error('ACCOUNT_SUSPENDED');
  }
  if (sub.status === 'expired' || new Date(sub.ends_at).getTime() < Date.now()) {
    throw new Error('SUBSCRIPTION_EXPIRED');
  }
  return sub;
}
