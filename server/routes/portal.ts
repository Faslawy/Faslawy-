import {Router} from 'express';
import {authenticateRequest, requireRole} from '../auth.ts';
import {getDb} from '../db.ts';

export const portalRouter = Router();

portalRouter.use(authenticateRequest, requireRole('guardian'));

portalRouter.get('/children', (req, res) => {
  const db = getDb();
  const children = db
    .prepare(
      `SELECT s.id, s.name, s.numeric_code, s.grade, s.status, t.center_name, t.subject
       FROM guardian_links gl
       JOIN students s ON s.id = gl.student_id
       JOIN teachers t ON t.id = gl.teacher_id
       WHERE gl.guardian_user_id = ? AND gl.status = 'active'`,
    )
    .all(req.auth!.userId);
  res.json({children});
});

portalRouter.get('/student/:studentId', (req, res) => {
  const {studentId} = req.params;
  const db = getDb();

  // Verify strict guardian link ownership (deny-by-default)
  const link = db
    .prepare(
      `SELECT gl.teacher_id, s.id, s.name, s.numeric_code, s.grade, s.status,
              t.center_name, t.subject, qr.token_value AS qr_token
       FROM guardian_links gl
       JOIN students s ON s.id = gl.student_id
       JOIN teachers t ON t.id = gl.teacher_id
       LEFT JOIN student_qr_tokens qr ON qr.student_id = s.id AND qr.is_active = 1
       WHERE gl.guardian_user_id = ? AND gl.student_id = ? AND gl.status = 'active'`,
    )
    .get(req.auth!.userId, studentId) as Record<string, unknown> | undefined;

  if (!link) {
    res.status(403).json({
      error: 'FORBIDDEN',
      message: 'لا تملك صلاحية الاطلاع على بيانات هذا الطالب.',
    });
    return;
  }

  const teacherId = String(link.teacher_id);

  const groups = db
    .prepare(
      `SELECT g.id, g.name, g.subject
       FROM group_students gs
       JOIN groups g ON g.id = gs.group_id
       WHERE gs.teacher_id = ? AND gs.student_id = ? AND gs.effective_to IS NULL`,
    )
    .all(teacherId, studentId);

  const attendanceTotals = db
    .prepare(
      `SELECT
         COUNT(*) AS total_sessions,
         COALESCE(SUM(CASE WHEN a.status IN ('present', 'late') THEN 1 ELSE 0 END), 0) AS attended_sessions
       FROM attendance a
       JOIN group_sessions gs ON gs.id = a.session_id
       WHERE a.teacher_id = ? AND a.student_id = ? AND gs.status <> 'cancelled'`,
    )
    .get(teacherId, studentId) as {total_sessions: number; attended_sessions: number};

  const attendanceLogs = db
    .prepare(
      `SELECT a.status, a.method, a.server_recorded_at, gs.session_date, gs.start_time, g.name AS group_name
       FROM attendance a
       JOIN group_sessions gs ON gs.id = a.session_id
       JOIN groups g ON g.id = gs.group_id
       WHERE a.teacher_id = ? AND a.student_id = ? AND gs.status <> 'cancelled'
       ORDER BY gs.session_date DESC, gs.start_time DESC
       LIMIT 30`,
    )
    .all(teacherId, studentId) as Array<{status: string}>;

  const totalSessions = attendanceTotals.total_sessions;
  const attendedSessions = attendanceTotals.attended_sessions;
  const attendanceRate = totalSessions > 0 ? Math.round((attendedSessions / totalSessions) * 100) : null;

  const examScores = db
    .prepare(
      `SELECT e.title, e.exam_type, e.exam_date, e.max_score, es.score, es.note
       FROM exam_scores es
       JOIN exams e ON e.id = es.exam_id
       WHERE es.teacher_id = ? AND es.student_id = ?
       ORDER BY e.exam_date DESC
       LIMIT 20`,
    )
    .all(teacherId, studentId);

  const charges = db
    .prepare(
      `SELECT id, title, charge_type, amount_piastres, discount_piastres, due_date, status
       FROM student_charges
       WHERE teacher_id = ? AND student_id = ? AND status <> 'void'
       ORDER BY due_date DESC`,
    )
    .all(teacherId, studentId) as Array<Record<string, unknown>>;

  const payments = db
    .prepare(
      `SELECT id, amount_piastres, payment_method, paid_at, is_reversal, notes
       FROM payments
       WHERE teacher_id = ? AND student_id = ?
       ORDER BY paid_at DESC`,
    )
    .all(teacherId, studentId) as Array<Record<string, unknown>>;

  const totalChargesPiastres = charges.reduce(
    (sum, c) => sum + Number(c.amount_piastres) - Number(c.discount_piastres),
    0,
  );
  const totalPaidPiastres = payments.reduce((sum, p) => sum + Number(p.amount_piastres), 0);
  const balanceDueEgp = Math.max(0, totalChargesPiastres - totalPaidPiastres) / 100;

  const homework = db
    .prepare(
      `SELECT h.title, h.due_date, COALESCE(hs.status, 'not_submitted') AS status, hs.note
       FROM group_students gs
       JOIN homework h ON h.group_id = gs.group_id AND h.teacher_id = gs.teacher_id
       LEFT JOIN homework_submissions hs ON hs.homework_id = h.id AND hs.student_id = gs.student_id
       WHERE gs.teacher_id = ? AND gs.student_id = ? AND gs.effective_to IS NULL
       ORDER BY h.due_date DESC
       LIMIT 20`,
    )
    .all(teacherId, studentId);

  res.json({
    student: {
      id: link.id,
      name: link.name,
      numeric_code: link.numeric_code,
      grade: link.grade,
      status: link.status,
      center_name: link.center_name,
      subject: link.subject,
      qr_token: link.qr_token,
      groups,
    },
    summary: {
      attendanceRate,
      attendedSessions,
      totalSessions,
      balanceDueEgp,
      latestExam: examScores[0] ?? null,
    },
    attendanceLogs,
    examScores,
    charges: charges.map((c) => ({
      ...c,
      amount_egp: (Number(c.amount_piastres) - Number(c.discount_piastres)) / 100,
    })),
    payments: payments.map((p) => ({
      ...p,
      amount_egp: Number(p.amount_piastres) / 100,
    })),
    homework,
  });
});
