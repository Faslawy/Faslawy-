export interface GroupSchedule {
  id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  grace_minutes: number;
}

export interface GroupItem {
  id: string;
  name: string;
  subject: string | null;
  grade: string | null;
  capacity: number | null;
  status: string;
  students_count: number;
  schedules: GroupSchedule[];
}

export interface SessionItem {
  id: string;
  group_id: string;
  group_name: string;
  session_date: string;
  start_time: string;
  end_time: string;
  grace_minutes: number;
  status: string;
  present_count: number;
}

export interface StudentGroupRef {
  student_id: string;
  group_id: string;
  group_name: string;
  effective_from: string;
}

export interface StudentItem {
  id: string;
  numeric_code: string;
  student_code?: string;
  barcode_value?: string;
  name: string;
  grade: string;
  guardian_phone: string | null;
  notes: string | null;
  status: 'active' | 'archived';
  qr_token: string | null;
  groups: StudentGroupRef[];
  balance_egp: number | null;
}

export interface CardTemplateData {
  id: string;
  templateName: string;
  hasCustomBackground: boolean;
  positions: {
    name: {x: number; y: number; fontSize: number; color: string; align: 'center' | 'right' | 'left'};
    code: {x: number; y: number; fontSize: number; color: string; align: 'center' | 'right' | 'left'};
    group: {x: number; y: number; fontSize: number; color: string; align: 'center' | 'right' | 'left'};
    qr: {x: number; y: number; size: number};
  };
}

export interface TeacherDashboardData {
  today: string;
  teacher: {id: string; center_name: string; subject: string | null; status: string};
  subscription: {
    plan_name: string;
    status: string;
    ends_at: string;
    max_students: number | null;
    max_groups: number | null;
    max_assistants: number | null;
    max_monthly_exams: number | null;
    is_expired: boolean;
  } | null;
  usage: {students: number; groups: number; assistants: number; monthlyExams: number};
  kpis: {
    totalStudents: number;
    presentToday: number;
    enrolledToday: number;
    monthCollectedEgp: number | null;
    totalArrearsEgp: number | null;
  };
  todayActivity: Array<{
    id: string;
    student_id: string;
    numeric_code: string;
    student_name: string;
    guardian_phone: string | null;
    group_name: string;
    session_date: string;
    start_time: string;
    attendance_status: 'present' | 'late' | 'absent' | 'excused';
    method: 'qr' | 'manual';
    server_recorded_at: string;
    note: string | null;
    balance_egp: number | null;
  }>;
  notifications: Array<{
    id: string;
    title: string;
    body: string;
    is_read: boolean | number;
    created_at: string;
  }>;
}
