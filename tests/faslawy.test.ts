import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';

// Point server DB to an isolated temporary SQLite file BEFORE importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faslawy-test-'));
process.env.FASLAWY_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.FASLAWY_SESSION_SECRET = 'test-secret-key-for-ci-verification';

const {createApp} = await import('../server.ts');

let server: http.Server;
let baseUrl = '';
const cleanupPaths: string[] = [];

async function reqJson<T = Record<string, unknown>>(
  pathname: string,
  options: {method?: string; token?: string; body?: unknown} = {},
): Promise<{status: number; data: T}> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return {status: res.status, data};
}

before(async () => {
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, {recursive: true, force: true});
  for (const p of cleanupPaths) {
    fs.rmSync(p, {recursive: true, force: true});
  }
});

test('End-to-end FASLAWY RBAC, multi-tenant isolation, plan limits, attendance, finance, exams, offline sync, and guardian portal', async () => {
  // 1. One-time Owner Bootstrap
  const setupStatus = await reqJson<{needsOwnerSetup: boolean}>('/api/auth/setup-status');
  assert.equal(setupStatus.status, 200);
  assert.equal(setupStatus.data.needsOwnerSetup, true);

  const ownerSetup = await reqJson<{token: string; user: {role: string}}>('/api/auth/setup-owner', {
    method: 'POST',
    body: {
      displayName: 'مالك التجربة',
      email: 'owner@test.local',
      password: 'Password123!',
    },
  });
  assert.equal(ownerSetup.status, 201);
  assert.equal(ownerSetup.data.user.role, 'super_admin');
  const ownerToken = ownerSetup.data.token;

  // Second bootstrap MUST fail
  const ownerDup = await reqJson('/api/auth/setup-owner', {
    method: 'POST',
    body: {displayName: 'Hack', email: 'hack@test.local', password: 'Password123!'},
  });
  assert.equal(ownerDup.status, 409);

  // 2. Owner creates a Plan with strict limit maxStudents = 2
  const planRes = await reqJson<{id: string}>('/api/owner/plans', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'باقة محدودة للاختبار',
      priceEgp: 100,
      durationDays: 30,
      maxStudents: 2,
      maxGroups: 2,
      maxAssistants: 1,
      maxMonthlyExams: 2,
      isPublic: true,
    },
  });
  assert.equal(planRes.status, 201);
  const planId = planRes.data.id;

  // Verify public plans endpoint returns it without auth
  const pubPlans = await reqJson<{plans: Array<{id: string}>}>('/api/public/plans');
  assert.equal(pubPlans.status, 200);
  assert.ok(pubPlans.data.plans.some((p) => p.id === planId));

  // 3. Owner creates Teacher A & Teacher B
  const tARes = await reqJson<{teacherId: string}>('/api/owner/teachers', {
    method: 'POST',
    token: ownerToken,
    body: {
      displayName: 'أ. معلم أ',
      email: 'teachera@test.local',
      password: 'Password123!',
      centerName: 'سنتر أ',
      subject: 'فيزياء',
      planId,
      initialPaymentEgp: 100,
    },
  });
  assert.equal(tARes.status, 201);
  cleanupPaths.push(path.resolve(process.cwd(), 'data', 'uploads', tARes.data.teacherId));

  const tBRes = await reqJson<{teacherId: string}>('/api/owner/teachers', {
    method: 'POST',
    token: ownerToken,
    body: {
      displayName: 'أ. معلم ب',
      email: 'teacherb@test.local',
      password: 'Password123!',
      centerName: 'سنتر ب',
      subject: 'كيمياء',
      planId,
    },
  });
  assert.equal(tBRes.status, 201);

  const loginA = await reqJson<{token: string}>('/api/auth/login', {
    method: 'POST',
    body: {email: 'teachera@test.local', password: 'Password123!'},
  });
  assert.equal(loginA.status, 200);
  const tokenA = loginA.data.token;

  const loginB = await reqJson<{token: string}>('/api/auth/login', {
    method: 'POST',
    body: {email: 'teacherb@test.local', password: 'Password123!'},
  });
  const tokenB = loginB.data.token;

  // 4. Role isolation checks
  const teacherTriesOwner = await reqJson('/api/owner/overview', {token: tokenA});
  assert.equal(teacherTriesOwner.status, 403);

  const ownerTriesTeacherWithoutSupport = await reqJson('/api/teacher/dashboard', {token: ownerToken});
  assert.equal(ownerTriesTeacherWithoutSupport.status, 403);

  // 5. Teacher A creates 2 groups & 2 students (with leading zero) -> 3rd student MUST hit plan limit!
  const g1 = await reqJson<{id: string}>('/api/teacher/groups', {
    method: 'POST',
    token: tokenA,
    body: {name: 'مجموعة السبت 4م', grade: '3 ثانوي'},
  });
  assert.equal(g1.status, 201);

  const g2 = await reqJson<{id: string}>('/api/teacher/groups', {
    method: 'POST',
    token: tokenA,
    body: {name: 'مجموعة الأحد 6م', grade: '3 ثانوي'},
  });
  assert.equal(g2.status, 201);

  const st1 = await reqJson<{id: string; qrToken: string}>('/api/teacher/students', {
    method: 'POST',
    token: tokenA,
    body: {
      numericCode: '01042',
      name: 'أحمد علي',
      grade: '3 ثانوي',
      guardianPhone: '01001234567',
      groupIds: [g1.data.id],
    },
  });
  assert.equal(st1.status, 201);

  const st2 = await reqJson<{id: string; qrToken: string}>('/api/teacher/students', {
    method: 'POST',
    token: tokenA,
    body: {
      numericCode: '01043',
      name: 'سارة حسن',
      grade: '3 ثانوي',
      groupIds: [g2.data.id],
    },
  });
  assert.equal(st2.status, 201);

  // Leading-zero preservation check
  const listA = await reqJson<{students: Array<{id: string; numeric_code: string}>}>('/api/teacher/students', {
    token: tokenA,
  });
  assert.equal(listA.data.students.find((s) => s.id === st1.data.id)?.numeric_code, '01042');

  // 3rd student blocked by max_students = 2
  const st3 = await reqJson<{error: string}>('/api/teacher/students', {
    method: 'POST',
    token: tokenA,
    body: {numericCode: '01044', name: 'طالب ثالث', grade: '3 ثانوي'},
  });
  assert.equal(st3.status, 403);
  assert.equal(st3.data.error, 'LIMIT_REACHED_STUDENTS');

  // 6. Cross-tenant isolation: Teacher B MUST NOT see or modify Teacher A's student
  const listB = await reqJson<{students: Array<{id: string}>}>('/api/teacher/students', {token: tokenB});
  assert.equal(listB.data.students.length, 0);

  const crossPatch = await reqJson(`/api/teacher/students/${st1.data.id}`, {
    method: 'PATCH',
    token: tokenB,
    body: {name: 'تعديل غير مصرح'},
  });
  assert.equal(crossPatch.status, 404);

  // 7. Financial charges, arrears & payment reversal + arrears MUST NOT block attendance
  const ch1 = await reqJson<{id: string}>('/api/teacher/charges', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, title: 'اشتراك نوفمبر', amountEgp: 300},
  });
  assert.equal(ch1.status, 201);

  const pay1 = await reqJson<{id: string; newBalanceEgp: number}>('/api/teacher/payments', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, amountEgp: 200, chargeId: ch1.data.id},
  });
  assert.equal(pay1.status, 201);
  assert.equal(pay1.data.newBalanceEgp, 100);

  // Reverse payment atomically -> balance returns to 300
  const rev1 = await reqJson<{newBalanceEgp: number}>(`/api/teacher/payments/${pay1.data.id}/reverse`, {
    method: 'POST',
    token: tokenA,
    body: {reason: 'خطأ في المبلغ'},
  });
  assert.equal(rev1.status, 201);
  assert.equal(rev1.data.newBalanceEgp, 300);

  // Double reversal blocked
  const rev2 = await reqJson(`/api/teacher/payments/${pay1.data.id}/reverse`, {
    method: 'POST',
    token: tokenA,
    body: {reason: 'محاولة ثانية'},
  });
  assert.equal(rev2.status, 400);

  // 8. Assistant granular RBAC: attendance_scan ONLY (no finance_profit_reports / no finance_expenses)
  const asstRes = await reqJson<{memberId: string}>('/api/teacher/assistants', {
    method: 'POST',
    token: tokenA,
    body: {
      displayName: 'مساعد بوابة',
      email: 'assistant@test.local',
      password: 'Password123!',
      permissions: {attendance_scan: true},
    },
  });
  assert.equal(asstRes.status, 201);

  const loginAsst = await reqJson<{token: string}>('/api/auth/login', {
    method: 'POST',
    body: {email: 'assistant@test.local', password: 'Password123!'},
  });
  const asstToken = loginAsst.data.token;

  assert.equal((await reqJson('/api/teacher/finance-summary', {token: asstToken})).status, 403);
  assert.equal((await reqJson('/api/teacher/expenses', {token: asstToken})).status, 403);
  assert.equal((await reqJson('/api/teacher/assistants', {token: asstToken})).status, 403);

  // 9. Session & Attendance scanning rules
  const sess1 = await reqJson<{session: {id: string}}>('/api/teacher/sessions', {
    method: 'POST',
    token: tokenA,
    body: {groupId: g1.data.id},
  });
  assert.equal(sess1.status, 201);
  const sessId = sess1.data.session.id;

  // Student 1 has 300 EGP arrears -> attendance MUST still succeed with separate financialAlert!
  const scan1 = await reqJson<{
    outcome: string;
    financialAlert: {hasArrears: boolean};
  }>('/api/teacher/attendance/scan', {
    method: 'POST',
    token: asstToken,
    body: {sessionId: sessId, qrToken: st1.data.qrToken, method: 'qr'},
  });
  assert.equal(scan1.status, 200);
  assert.ok(scan1.data.outcome === 'recorded' || scan1.data.outcome === 'recorded_late');
  assert.equal(scan1.data.financialAlert.hasArrears, true);

  // Duplicate scan rejected
  const scanDup = await reqJson<{outcome: string}>('/api/teacher/attendance/scan', {
    method: 'POST',
    token: asstToken,
    body: {sessionId: sessId, numericCode: '01042', method: 'manual'},
  });
  assert.equal(scanDup.data.outcome, 'already_present');

  // Student 2 belongs to group 2 -> returns different_group until overridden
  const scanOther = await reqJson<{outcome: string}>('/api/teacher/attendance/scan', {
    method: 'POST',
    token: asstToken,
    body: {sessionId: sessId, numericCode: '01043', method: 'manual'},
  });
  assert.equal(scanOther.data.outcome, 'different_group');

  const scanOverride = await reqJson<{outcome: string}>('/api/teacher/attendance/scan', {
    method: 'POST',
    token: asstToken,
    body: {sessionId: sessId, numericCode: '01043', method: 'manual', allowCrossGroupOverride: true},
  });
  assert.ok(scanOverride.data.outcome === 'recorded' || scanOverride.data.outcome === 'recorded_late');

  // 10. Offline sync idempotency & cancelled-session conflict
  const sessCancel = await reqJson<{session: {id: string}}>('/api/teacher/sessions', {
    method: 'POST',
    token: tokenA,
    body: {groupId: g2.data.id},
  });
  await reqJson(`/api/teacher/sessions/${sessCancel.data.session.id}`, {
    method: 'PATCH',
    token: tokenA,
    body: {status: 'cancelled'},
  });

  const syncRes = await reqJson<{results: Array<{clientActionId: string; outcome: string}>}>(
    '/api/teacher/attendance/sync',
    {
      method: 'POST',
      token: asstToken,
      body: {
        actions: [
          {
            clientActionId: 'act-1',
            sessionId: sessId,
            numericCode: '01042',
            method: 'manual',
            clientScannedAt: new Date().toISOString(),
          },
          {
            clientActionId: 'act-2',
            sessionId: sessCancel.data.session.id,
            numericCode: '01043',
            method: 'manual',
            clientScannedAt: new Date().toISOString(),
          },
        ],
      },
    },
  );
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.results[0].outcome, 'already_present');
  assert.equal(syncRes.data.results[1].outcome, 'conflict');

  // Replaying act-1 returns already_synced
  const syncReplay = await reqJson<{results: Array<{outcome: string}>}>('/api/teacher/attendance/sync', {
    method: 'POST',
    token: asstToken,
    body: {
      actions: [{clientActionId: 'act-1', sessionId: sessId, numericCode: '01042', method: 'manual'}],
    },
  });
  assert.equal(syncReplay.data.results[0].outcome, 'already_synced');

  // 11. Exams (MCQ & Essay only + score bounds)
  const badExam = await reqJson('/api/teacher/exams', {
    method: 'POST',
    token: tokenA,
    body: {groupId: g1.data.id, title: 'Invalid', examType: 'live_stream', maxScore: 20},
  });
  assert.equal(badExam.status, 400);

  const goodExam = await reqJson<{id: string}>('/api/teacher/exams', {
    method: 'POST',
    token: tokenA,
    body: {groupId: g1.data.id, title: 'اختبار الفصل الأول', examType: 'mcq', maxScore: 20},
  });
  assert.equal(goodExam.status, 201);

  const badScore = await reqJson(`/api/teacher/exams/${goodExam.data.id}/scores`, {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, score: 25},
  });
  assert.equal(badScore.status, 400);

  const okScore = await reqJson(`/api/teacher/exams/${goodExam.data.id}/scores`, {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, score: 19},
  });
  assert.equal(okScore.status, 200);

  // 12. Guardian one-time invite redemption & read-only student isolation
  const invite = await reqJson<{inviteCode: string}>('/api/teacher/portal-invites', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id},
  });
  assert.equal(invite.status, 201);

  const redeem = await reqJson<{token: string; user: {role: string}}>('/api/auth/redeem-invite', {
    method: 'POST',
    body: {
      inviteCode: invite.data.inviteCode,
      email: 'parent@test.local',
      password: 'Password123!',
      displayName: 'ولي أمر أحمد',
    },
  });
  assert.equal(redeem.status, 201);
  assert.equal(redeem.data.user.role, 'guardian');
  const guardianToken = redeem.data.token;

  // Second redemption MUST fail
  const redeem2 = await reqJson('/api/auth/redeem-invite', {
    method: 'POST',
    body: {
      inviteCode: invite.data.inviteCode,
      email: 'parent2@test.local',
      password: 'Password123!',
      displayName: 'Another',
    },
  });
  assert.equal(redeem2.status, 400);

  // Guardian reads linked child 1, blocked from child 2
  const child1Res = await reqJson<{summary: {balanceDueEgp: number}}>(`/api/portal/student/${st1.data.id}`, {
    token: guardianToken,
  });
  assert.equal(child1Res.status, 200);
  assert.equal(child1Res.data.summary.balanceDueEgp, 300);

  const child2Res = await reqJson(`/api/portal/student/${st2.data.id}`, {
    token: guardianToken,
  });
  assert.equal(child2Res.status, 403);

  // Guardian blocked from teacher routes
  assert.equal((await reqJson('/api/teacher/dashboard', {token: guardianToken})).status, 403);

  // 13. Owner audited temporary Support Impersonation
  const supStart = await reqJson<{token: string}>('/api/owner/support-session/start', {
    method: 'POST',
    token: ownerToken,
    body: {teacherId: tARes.data.teacherId, reason: 'مساعدة المعلم في المراجعة'},
  });
  assert.equal(supStart.status, 200);

  const supDash = await reqJson('/api/teacher/dashboard', {token: supStart.data.token});
  assert.equal(supDash.status, 200);

  // 14. Booklet/Exam-fee charges, discount validation, and partial payment + reversal recomputing status
  const badDiscount = await reqJson('/api/teacher/charges', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, chargeType: 'booklet', title: 'خصم أكبر من المبلغ', amountEgp: 100, discountEgp: 150},
  });
  assert.equal(badDiscount.status, 400);

  const bookletCharge = await reqJson<{id: string}>('/api/teacher/charges', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, chargeType: 'booklet', title: 'مذكرة المراجعة', amountEgp: 100, discountEgp: 20},
  });
  assert.equal(bookletCharge.status, 201);

  const examFeeCharge = await reqJson<{id: string}>('/api/teacher/charges', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, chargeType: 'exam_fee', title: 'رسوم امتحان شامل', amountEgp: 50},
  });
  assert.equal(examFeeCharge.status, 201);

  // Two partial payments of 30 and 50 on bookletCharge (net 80) -> status paid, reverse 50 -> status partial
  const pPart1 = await reqJson<{id: string}>('/api/teacher/payments', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, amountEgp: 30, paymentMethod: 'cash', chargeId: bookletCharge.data.id},
  });
  assert.equal(pPart1.status, 201);

  const pPart2 = await reqJson<{id: string}>('/api/teacher/payments', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, amountEgp: 50, paymentMethod: 'vodafone_cash', chargeId: bookletCharge.data.id},
  });
  assert.equal(pPart2.status, 201);

  let chargesAfterPay = await reqJson<{charges: Array<{id: string; status: string}>}>('/api/teacher/charges', {
    token: tokenA,
  });
  assert.equal(chargesAfterPay.data.charges.find((c) => c.id === bookletCharge.data.id)?.status, 'paid');

  const revPart2 = await reqJson(`/api/teacher/payments/${pPart2.data.id}/reverse`, {
    method: 'POST',
    token: tokenA,
    body: {reason: 'عكس جزء من السداد'},
  });
  assert.equal(revPart2.status, 201);

  chargesAfterPay = await reqJson<{charges: Array<{id: string; status: string}>}>('/api/teacher/charges', {
    token: tokenA,
  });
  assert.equal(chargesAfterPay.data.charges.find((c) => c.id === bookletCharge.data.id)?.status, 'partial');

  // 15. Expenses, Daily Cash Closure, and Profit Summary
  const expRes = await reqJson<{id: string}>('/api/teacher/expenses', {
    method: 'POST',
    token: tokenA,
    body: {category: 'إيجار', title: 'إيجار القاعة', amountEgp: 25},
  });
  assert.equal(expRes.status, 201);

  const closeRes = await reqJson<{id: string; differenceEgp: number}>('/api/teacher/daily-closures', {
    method: 'POST',
    token: tokenA,
    body: {countedCashEgp: 30, notes: 'جرد نهاية اليوم'},
  });
  assert.equal(closeRes.status, 201);
  assert.equal(closeRes.data.differenceEgp, 0);

  const finSum = await reqJson<{monthIncomeEgp: number; monthExpensesEgp: number; netProfitEgp: number}>(
    '/api/teacher/finance-summary',
    {token: tokenA},
  );
  assert.equal(finSum.status, 200);
  assert.equal(finSum.data.monthIncomeEgp, 30);
  assert.equal(finSum.data.monthExpensesEgp, 25);
  assert.equal(finSum.data.netProfitEgp, 5);

  // 16. Homework & Submissions (with cross-tenant 404 checks)
  const hwRes = await reqJson<{id: string}>('/api/teacher/homework', {
    method: 'POST',
    token: tokenA,
    body: {groupId: g1.data.id, title: 'واجب الفصل الأول'},
  });
  assert.equal(hwRes.status, 201);

  const subMissingHw = await reqJson('/api/teacher/homework/nonexistent-hw/submissions', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, status: 'submitted'},
  });
  assert.equal(subMissingHw.status, 404);

  const subCrossHw = await reqJson(`/api/teacher/homework/${hwRes.data.id}/submissions`, {
    method: 'POST',
    token: tokenB,
    body: {studentId: st1.data.id, status: 'submitted'},
  });
  assert.equal(subCrossHw.status, 404);

  const subOk = await reqJson(`/api/teacher/homework/${hwRes.data.id}/submissions`, {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, status: 'graded', note: 'ممتاز'},
  });
  assert.equal(subOk.status, 200);

  // 17. WhatsApp Template Saving, Full Placeholder Substitution, Opt-Out Enforcement & Cross-Tenant Consent 404
  const saveTpl = await reqJson('/api/teacher/whatsapp/templates', {
    method: 'PUT',
    token: tokenA,
    body: {
      category: 'grades',
      templateBody: 'الطالب {{student_name}} ({{student_code}}) في {{group_name}}: {{exam_title}} {{score}}/{{max_score}} | متبقي {{balance}}',
    },
  });
  assert.equal(saveTpl.status, 200);

  const waPrep = await reqJson<{previewText: string; whatsappUrl: string}>('/api/teacher/whatsapp/prepare', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, category: 'grades'},
  });
  assert.equal(waPrep.status, 200);
  assert.ok(waPrep.data.previewText.includes('أحمد علي'));
  assert.ok(waPrep.data.previewText.includes('01042'));
  assert.ok(waPrep.data.previewText.includes('19/20'));
  assert.ok(!waPrep.data.previewText.includes('{{'));

  const crossConsent = await reqJson(`/api/teacher/whatsapp/consents/${st1.data.id}`, {
    method: 'PUT',
    token: tokenB,
    body: {category: 'grades', status: 'opted_out'},
  });
  assert.equal(crossConsent.status, 404);

  const optOut = await reqJson(`/api/teacher/whatsapp/consents/${st1.data.id}`, {
    method: 'PUT',
    token: tokenA,
    body: {category: 'grades', status: 'opted_out'},
  });
  assert.equal(optOut.status, 200);

  const waBlocked = await reqJson<{error: string}>('/api/teacher/whatsapp/prepare', {
    method: 'POST',
    token: tokenA,
    body: {studentId: st1.data.id, category: 'grades'},
  });
  assert.equal(waBlocked.status, 403);
  assert.equal(waBlocked.data.error, 'OPTED_OUT');

  // 18. Card Template & QR Reissue (revokes old token)
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const tplUpload = await reqJson('/api/teacher/card-template/upload', {
    method: 'POST',
    token: tokenA,
    body: {dataUrl: `data:image/png;base64,${tinyPngBase64}`},
  });
  assert.equal(tplUpload.status, 200);

  const tplGet = await reqJson<{template: {hasCustomBackground: boolean}}>('/api/teacher/card-template', {
    token: tokenA,
  });
  assert.equal(tplGet.data.template.hasCustomBackground, true);

  const reissue = await reqJson<{qrToken: string}>(`/api/teacher/students/${st1.data.id}/qr-reissue`, {
    method: 'POST',
    token: tokenA,
  });
  assert.equal(reissue.status, 200);
  assert.notEqual(reissue.data.qrToken, st1.data.qrToken);

  const scanOldQr = await reqJson<{outcome: string}>('/api/teacher/attendance/scan', {
    method: 'POST',
    token: tokenA,
    body: {sessionId: sessId, qrToken: st1.data.qrToken, method: 'qr'},
  });
  assert.equal(scanOldQr.data.outcome, 'not_found');

  // 19. Student Archive / Restore & Group Transfer
  const archiveRes = await reqJson(`/api/teacher/students/${st2.data.id}/archive`, {
    method: 'POST',
    token: tokenA,
    body: {status: 'archived', reason: 'انقطاع مؤقت'},
  });
  assert.equal(archiveRes.status, 200);

  const scanArchived = await reqJson<{outcome: string}>('/api/teacher/attendance/scan', {
    method: 'POST',
    token: tokenA,
    body: {sessionId: sessId, numericCode: '01043', method: 'manual'},
  });
  assert.equal(scanArchived.data.outcome, 'inactive_student');

  const restoreRes = await reqJson(`/api/teacher/students/${st2.data.id}/archive`, {
    method: 'POST',
    token: tokenA,
    body: {status: 'active'},
  });
  assert.equal(restoreRes.status, 200);

  const transferRes = await reqJson(`/api/teacher/students/${st2.data.id}/groups`, {
    method: 'POST',
    token: tokenA,
    body: {groupIds: [g1.data.id]},
  });
  assert.equal(transferRes.status, 200);

  // 20. Owner Plan PATCH, Teacher Limits PATCH, Invalid PlanId Rejection & Suspend/Reactivate
  const planPatch = await reqJson(`/api/owner/plans/${planId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {maxStudents: 5, priceEgp: 120},
  });
  assert.equal(planPatch.status, 200);

  const badTeacherPlan = await reqJson(`/api/owner/teachers/${tARes.data.teacherId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {planId: 'nonexistent-plan-id', reason: 'تجربة خطأ'},
  });
  assert.equal(badTeacherPlan.status, 400);

  // Expire Teacher B's subscription -> Operational writes blocked (403) while read-only dashboard & backup work (200)
  const expireB = await reqJson(`/api/owner/teachers/${tBRes.data.teacherId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {endsAt: new Date(Date.now() - 86400_000).toISOString(), reason: 'اختبار انتهاء الباقة'},
  });
  assert.equal(expireB.status, 200);

  const expWriteStudent = await reqJson<{error: string}>('/api/teacher/students', {
    method: 'POST',
    token: tokenB,
    body: {numericCode: '09999', name: 'طالب منتهي', grade: '3 ثانوي'},
  });
  assert.equal(expWriteStudent.status, 403);
  assert.equal(expWriteStudent.data.error, 'SUBSCRIPTION_EXPIRED');

  const expWriteCharge = await reqJson<{error: string}>('/api/teacher/charges', {
    method: 'POST',
    token: tokenB,
    body: {studentId: st1.data.id, title: 'اختبار', amountEgp: 50},
  });
  assert.equal(expWriteCharge.status, 403);
  assert.equal(expWriteCharge.data.error, 'SUBSCRIPTION_EXPIRED');

  assert.equal((await reqJson('/api/teacher/dashboard', {token: tokenB})).status, 200);
  const expBackup = await reqJson<{studentQrTokens: unknown[]; groupSchedules: unknown[]}>(
    '/api/teacher/export/backup',
    {token: tokenB},
  );
  assert.equal(expBackup.status, 200);
  assert.ok(Array.isArray(expBackup.data.studentQrTokens));
  assert.ok(Array.isArray(expBackup.data.groupSchedules));

  // Suspend & reactivate Teacher B
  assert.equal(
    (
      await reqJson(`/api/owner/teachers/${tBRes.data.teacherId}`, {
        method: 'PATCH',
        token: ownerToken,
        body: {status: 'suspended', reason: 'اختبار الإيقاف'},
      })
    ).status,
    200,
  );
  assert.equal((await reqJson('/api/teacher/dashboard', {token: tokenB})).status, 403);

  assert.equal(
    (
      await reqJson(`/api/owner/teachers/${tBRes.data.teacherId}/renew`, {
        method: 'POST',
        token: ownerToken,
        body: {extendDays: 30, amountEgp: 120, paymentMethod: 'instapay'},
      })
    ).status,
    200,
  );
  assert.equal((await reqJson('/api/teacher/dashboard', {token: tokenB})).status, 200);

  // 21. CSRF protection: Cookie-style/unheadered POST without Authorization, Origin/Referer, or X-Requested-With MUST return 403
  const csrfBlocked = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
  });
  assert.equal(csrfBlocked.status, 403);

  // 22. ZIP Download Endpoints Integrity Check
  for (const zipPath of ['/api/package/download', '/faslawy-complete-package.zip']) {
    const zipRes = await fetch(`${baseUrl}${zipPath}`);
    assert.equal(zipRes.status, 200);
    assert.ok(zipRes.headers.get('content-type')?.includes('application/zip'));
    const buf = Buffer.from(await zipRes.arrayBuffer());
    assert.ok(buf.length > 1024);
    assert.equal(buf[0], 0x50); // 'P'
    assert.equal(buf[1], 0x4b); // 'K'
  }

  // 23. Notification mark-read + Portal totalSessions accuracy beyond 30-row log limit
  const dashWithNotif = await reqJson<{notifications: Array<{id: string; is_read: number}>}>(
    '/api/teacher/dashboard',
    {token: tokenA},
  );
  assert.equal(dashWithNotif.status, 200);
  assert.ok(dashWithNotif.data.notifications.some((n) => n.is_read === 0));

  const markRead = await reqJson<{ok: boolean}>('/api/teacher/notifications/read', {
    method: 'POST',
    token: tokenA,
  });
  assert.equal(markRead.status, 200);
  assert.equal(markRead.data.ok, true);

  const dashAfterRead = await reqJson<{notifications: Array<{id: string; is_read: number}>}>(
    '/api/teacher/dashboard',
    {token: tokenA},
  );
  assert.ok(dashAfterRead.data.notifications.every((n) => n.is_read === 1));

  // Create 31 additional sessions for st1 so total sessions > 30 (portal log limit)
  for (let i = 1; i <= 31; i++) {
    const dayStr = String(i).padStart(2, '0');
    const sRes = await reqJson<{session: {id: string}}>('/api/teacher/sessions', {
      method: 'POST',
      token: tokenA,
      body: {groupId: g1.data.id, sessionDate: `2026-01-${dayStr}`, startTime: '14:00', endTime: '15:00'},
    });
    assert.equal(sRes.status, 201);
    const scRes = await reqJson('/api/teacher/attendance/scan', {
      method: 'POST',
      token: tokenA,
      body: {sessionId: sRes.data.session.id, numericCode: '01042', method: 'manual'},
    });
    assert.equal(scRes.status, 200);
  }

  const portalFullStats = await reqJson<{
    summary: {totalSessions: number; attendedSessions: number; attendanceRate: number};
    attendanceLogs: unknown[];
  }>(`/api/portal/student/${st1.data.id}`, {token: guardianToken});
  assert.equal(portalFullStats.status, 200);
  assert.equal(portalFullStats.data.attendanceLogs.length, 30);
  assert.equal(portalFullStats.data.summary.totalSessions, 32);
  assert.equal(portalFullStats.data.summary.attendedSessions, 32);
  assert.equal(portalFullStats.data.summary.attendanceRate, 100);
});
