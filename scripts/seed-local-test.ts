import 'dotenv/config';
import crypto from 'node:crypto';
import {hashOpaqueToken, hashPassword} from '../server/auth.ts';
import {cairoTodayDate, getDb} from '../server/db.ts';

/**
 * Isolated Local Test Seed Script
 * Run manually with: npx tsx scripts/seed-local-test.ts
 * Never imported or executed automatically in production.
 */
function runSeed() {
  const db = getDb();

  const existingOwner = db.prepare("SELECT id FROM users WHERE role = 'super_admin'").get();
  if (existingOwner) {
    console.log('Database already contains an Owner account. Skipping seed to keep data safe.');
    return;
  }

  db.transaction(() => {
    const ownerId = crypto.randomUUID();
    const planBasicId = crypto.randomUUID();
    const planProId = crypto.randomUUID();
    const teacherUserId = crypto.randomUUID();
    const teacherId = crypto.randomUUID();
    const asstUserId = crypto.randomUUID();
    const asstMemberId = crypto.randomUUID();
    const guardianUserId = crypto.randomUUID();
    const groupId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const st1Id = crypto.randomUUID();
    const st2Id = crypto.randomUUID();
    const today = cairoTodayDate();

    // 1. Owner
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, phone, role, status)
       VALUES (?, 'owner@faslawy.local', ?, 'المالك التجريبي', '01000000001', 'super_admin', 'active')`,
    ).run(ownerId, hashPassword('Owner1234!'));

    // 2. Plans
    db.prepare(
      `INSERT INTO plans (id, name, description, price_egp_piastres, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active)
       VALUES (?, 'الباقة التأسيسية (تجريبية)', 'مناسبة للمعلم المستقل في البداية', 15000, 30, 100, 5, 1, 10, 1, 1)`,
    ).run(planBasicId);

    db.prepare(
      `INSERT INTO plans (id, name, description, price_egp_piastres, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active)
       VALUES (?, 'باقة السنتر المتكاملة (تجريبية)', 'للمجموعات المتعددة وفريق المساعدين', 35000, 30, 500, 25, 5, 40, 1, 1)`,
    ).run(planProId);

    // 3. Teacher + Tenant + Subscription
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, phone, role, status)
       VALUES (?, 'teacher@faslawy.local', ?, 'أ. محمد عبد الرحمن', '01011111111', 'teacher_admin', 'active')`,
    ).run(teacherUserId, hashPassword('Teacher1234!'));

    db.prepare(
      `INSERT INTO teachers (id, owner_user_id, center_name, subject, contact_phone, status, created_by)
       VALUES (?, ?, 'سنتر الأوائل التعليمي', 'الفيزياء', '01011111111', 'active', ?)`,
    ).run(teacherId, teacherUserId, ownerId);

    db.prepare(
      `INSERT INTO tenant_members (id, teacher_id, user_id, role, status)
       VALUES (?, ?, ?, 'teacher_admin', 'active')`,
    ).run(crypto.randomUUID(), teacherId, teacherUserId);

    const endsAt = new Date(Date.now() + 30 * 86400_000).toISOString();
    db.prepare(
      `INSERT INTO subscriptions (id, teacher_id, plan_id, status, starts_at, ends_at, max_students, max_groups, max_assistants, max_monthly_exams, updated_by)
       VALUES (?, ?, ?, 'active', datetime('now'), ?, 500, 25, 5, 40, ?)`,
    ).run(crypto.randomUUID(), teacherId, planProId, endsAt, ownerId);

    // 4. Assistant (Attendance Scan + Students Manage ONLY — no profit reports!)
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, role, status)
       VALUES (?, 'assistant@faslawy.local', ?, 'أحمد المساعد', 'assistant', 'active')`,
    ).run(asstUserId, hashPassword('Assist1234!'));

    db.prepare(
      `INSERT INTO tenant_members (id, teacher_id, user_id, role, status)
       VALUES (?, ?, ?, 'assistant', 'active')`,
    ).run(asstMemberId, teacherId, asstUserId);

    for (const key of ['attendance_scan', 'students_manage']) {
      db.prepare(
        'INSERT INTO assistant_permissions (id, member_id, permission_key, enabled) VALUES (?, ?, ?, 1)',
      ).run(crypto.randomUUID(), asstMemberId, key);
    }

    // 5. Group + Session
    db.prepare(
      `INSERT INTO groups (id, teacher_id, name, subject, grade, status)
       VALUES (?, ?, '3 ثانوي - السبت والثلاثاء 4م', 'الفيزياء', 'الصف الثالث الثانوي', 'active')`,
    ).run(groupId, teacherId);

    db.prepare(
      `INSERT INTO group_sessions (id, teacher_id, group_id, session_date, start_time, end_time, grace_minutes, status)
       VALUES (?, ?, ?, ?, '16:00', '17:30', 15, 'active')`,
    ).run(sessionId, teacherId, groupId, today);

    // 6. Two Test Students
    db.prepare(
      `INSERT INTO students (id, teacher_id, numeric_code, name, grade, guardian_phone, status, created_by)
       VALUES (?, ?, '01042', 'أحمد محمود علي', 'الصف الثالث الثانوي', '01022222222', 'active', ?)`,
    ).run(st1Id, teacherId, teacherUserId);

    db.prepare(
      `INSERT INTO student_qr_tokens (id, teacher_id, student_id, token_value, is_active)
       VALUES (?, ?, ?, ?, 1)`,
    ).run(crypto.randomUUID(), teacherId, st1Id, crypto.randomBytes(16).toString('hex'));

    db.prepare(
      `INSERT INTO group_students (id, teacher_id, group_id, student_id, created_by)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), teacherId, groupId, st1Id, teacherUserId);

    db.prepare(
      `INSERT INTO students (id, teacher_id, numeric_code, name, grade, guardian_phone, status, created_by)
       VALUES (?, ?, '01043', 'سارة إبراهيم حسن', 'الصف الثالث الثانوي', '01033333333', 'active', ?)`,
    ).run(st2Id, teacherId, teacherUserId);

    db.prepare(
      `INSERT INTO student_qr_tokens (id, teacher_id, student_id, token_value, is_active)
       VALUES (?, ?, ?, ?, 1)`,
    ).run(crypto.randomUUID(), teacherId, st2Id, crypto.randomBytes(16).toString('hex'));

    db.prepare(
      `INSERT INTO group_students (id, teacher_id, group_id, student_id, created_by)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), teacherId, groupId, st2Id, teacherUserId);

    // 7. Guardian linked to Student 1
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, role, status)
       VALUES (?, 'parent@faslawy.local', ?, 'ولي أمر أحمد محمود', 'guardian', 'active')`,
    ).run(guardianUserId, hashPassword('Parent1234!'));

    db.prepare(
      `INSERT INTO guardian_links (id, teacher_id, student_id, guardian_user_id, status)
       VALUES (?, ?, ?, ?, 'active')`,
    ).run(crypto.randomUUID(), teacherId, st1Id, guardianUserId);

    // Unused test invite for Student 2
    db.prepare(
      `INSERT INTO portal_invites (id, teacher_id, student_id, invite_code_hash, expires_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      teacherId,
      st2Id,
      hashOpaqueToken('TESTINVITE1'),
      endsAt,
      teacherUserId,
    );
  })();

  console.log('Seeded isolated local test accounts successfully:');
  console.log('  Owner:     owner@faslawy.local / Owner1234!');
  console.log('  Teacher:   teacher@faslawy.local / Teacher1234!');
  console.log('  Assistant: assistant@faslawy.local / Assist1234!');
  console.log('  Guardian:  parent@faslawy.local / Parent1234!');
}

runSeed();
