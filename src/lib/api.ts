export interface AuthUser {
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

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
) {
  const escapeCell = (val: string | number | null | undefined) => {
    const str = val === null || val === undefined ? '' : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };
  const csvLines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');

  // UTF-8 BOM ensures Arabic opens properly in Microsoft Excel
  const blob = new Blob(['\uFEFF' + csvLines], {type: 'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
