import { WAVE_TIMESHEET_DEPLOYMENT_STATUSES } from '@/lib/constants/timesheet-wave';
import { isCompanyWorkerPayrollEngagementOnYmd } from '@/lib/hr/employment-tenure';
import { isEffectivelyActiveOfficeStaff } from '@/lib/hr/office-staff-active';
import { officeStaffEmploymentOverlapsYmdRange } from '@/lib/hr/office-staff-employed-in-period';
import {
  isDailyTimesheetInPayrollMobWindow,
  isDailyTimesheetPayableForWorkerPayroll,
} from '@/lib/payroll/filter-timesheets-for-worker-payroll';
import { TERMINAL_ASSIGNMENT_DEPLOYMENT_STATUSES } from '@/lib/worker-delete-eligibility';
import type {
  Assignment,
  DailyTimesheet,
  DeploymentStatus,
  OfficePayrollLine,
  OfficeStaff,
  Worker,
} from '@/lib/types';

export type WorkbenchWorkerEngagement = Pick<
  Worker,
  | 'payrollEngagementKind'
  | 'employmentTenures'
  | 'startDate'
  | 'employmentEndDate'
  | 'employmentEndReason'
  | 'employmentEndReasonNote'
  | 'readinessManualHold'
>;

export function workerInCompanyPayrollWorkbenchScope(
  worker: WorkbenchWorkerEngagement | undefined,
  dateYmd: string,
): boolean {
  if (!worker) return true;
  return isCompanyWorkerPayrollEngagementOnYmd(worker, String(dateYmd).slice(0, 10));
}

export function timesheetInCompanyPayrollWorkbenchScope(
  ts: Pick<DailyTimesheet, 'workerId' | 'date'>,
  workerById: Map<string, WorkbenchWorkerEngagement>,
): boolean {
  return workerInCompanyPayrollWorkbenchScope(workerById.get(ts.workerId), ts.date);
}

export function isActiveOfficePayrollStaff(
  s: OfficeStaff,
  period?: { payrollPeriodStart?: string; payrollPeriodEnd?: string } | null,
): boolean {
  if (s.payrollBand === 'EXECUTIVE') return false;
  if (s.excludeFromPayrollRuns === true) return false;
  if (period?.payrollPeriodStart && period?.payrollPeriodEnd) {
    return officeStaffEmploymentOverlapsYmdRange(s, period.payrollPeriodStart, period.payrollPeriodEnd);
  }
  return isEffectivelyActiveOfficeStaff(s);
}

export function officeStaffHasBank(s: OfficeStaff): boolean {
  return Boolean(s.bankAccountNumber?.trim() && s.bankName?.trim());
}

export function officeStaffHasTax(s: OfficeStaff): boolean {
  return Boolean(s.taxId?.trim());
}

export function officeStaffHasSalary(s: OfficeStaff): boolean {
  return (s.monthlySalary ?? 0) > 0;
}

export function officeMasterDataComplete(s: OfficeStaff): boolean {
  return officeStaffHasBank(s) && officeStaffHasTax(s) && officeStaffHasSalary(s);
}

export function isTimesheetPayrollReady(ts: DailyTimesheet): boolean {
  if (ts.status === 'LOCKED') return true;
  if (ts.status === 'CORRECTION_REQUIRED' || ts.status === 'REJECTED') return false;
  return ts.readyForPayroll === true;
}

function assignmentMapFromList(assignments: Assignment[] | null | undefined): Map<string, Assignment> {
  const m = new Map<string, Assignment>();
  for (const a of assignments ?? []) {
    if (a.id) m.set(a.id, a);
  }
  return m;
}

/**
 * ใบงานที่ควรโผล่ใน «งานค้าง / ต้องแก้» — เฉพาะที่ยังลง/แก้บนกระดานได้จริง
 * ไม่รวมแถวค้างหลังจบไซต์, นอกหน้าต่าง mob, หรือรอซิงก์หลังส่งตรวจแล้ว
 */
export function isTimesheetPayrollPendingWorkbenchAction(
  ts: DailyTimesheet,
  assignments: Assignment[] | null | undefined,
): boolean {
  if (isTimesheetPayrollReady(ts)) return false;
  if (ts.status === 'LOCKED') return false;
  if (ts.status === 'CORRECTION_REQUIRED' || ts.status === 'REJECTED') return false;

  const assignmentById = assignmentMapFromList(assignments);
  if (!isDailyTimesheetPayableForWorkerPayroll(ts, assignmentById)) return false;
  if (!isDailyTimesheetInPayrollMobWindow(ts, assignmentById)) return false;

  const aid = String(ts.assignmentId || '').trim();
  const asgn = aid ? assignmentById.get(aid) : undefined;
  if (
    asgn?.deploymentStatus &&
    TERMINAL_ASSIGNMENT_DEPLOYMENT_STATUSES.includes(asgn.deploymentStatus)
  ) {
    return false;
  }

  if (
    ts.status === 'SUBMITTED' ||
    ts.status === 'OPS_REVIEWED' ||
    ts.status === 'HR_APPROVED' ||
    ts.status === 'CLIENT_APPROVED' ||
    ts.status === 'VERIFIED_PAPER'
  ) {
    return false;
  }

  if (ts.status === 'DRAFT' && isDraftTimesheetFilledOnBoard(ts)) {
    return false;
  }

  return true;
}

/** มีประเภทวัน/ชม.แล้วบนกระดาน — รอปิดงวดซิงก์ payroll ไม่ใช่งานแก้รายวัน */
function isDraftTimesheetFilledOnBoard(ts: DailyTimesheet): boolean {
  const et = ts.eventType;
  if (!et || et === 'unpaid_leave') return false;
  const hours =
    Number(ts.normalHours || 0) +
    Number(ts.ot15Hours || 0) +
    Number(ts.ot20Hours || 0) +
    Number(ts.ot30Hours || 0) +
    Number(ts.standbyHours || 0);
  if (hours > 0) return true;
  return et === 'mobilization_day' || et === 'demobilization_day' || et === 'brief_day';
}

export function waveBoardHrefForTimesheet(
  ts: DailyTimesheet,
  opts: { poId?: string; waveId?: string },
): string {
  const date = String(ts.date || '').slice(0, 10);
  const ym = date.slice(0, 7);
  const poId = (opts.poId || ts.purchaseOrderId || '').trim();
  if (poId && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const params = new URLSearchParams({ poId, month: ym, date, rows: 'all' });
    const waveId = (opts.waveId || ts.waveId || '').trim();
    if (waveId) params.set('waveId', waveId);
    const workerId = String(ts.workerId || '').trim();
    if (workerId) params.set('workerId', workerId);
    return `/timesheets/wave-board?${params.toString()}`;
  }
  return `/timesheets/daily/${ts.id}`;
}

export function payrollWorkbenchPendingTimesheetLabel(ts: DailyTimesheet): string {
  const date = String(ts.date || '').slice(0, 10);
  const name = (ts.workerNameSnapshot || '').trim() || 'ลูกจ้าง';
  if (!ts.eventType) {
    return `ยังไม่เลือกประเภทวัน · ${name} · ${date}`;
  }
  return `ตรวจ/บันทึกลงเวลา · ${name} · ${date}`;
}

export function waveBoardHrefForWaveWorkbench(opts: {
  poId: string;
  waveId?: string;
  periodStart: string;
  focusDate?: string;
  focusWorkerId?: string;
}): string {
  const poId = opts.poId.trim();
  const focusDate = (opts.focusDate || '').trim();
  const periodStart = (opts.periodStart || '').trim();
  const ym =
    (focusDate && /^\d{4}-\d{2}-\d{2}$/.test(focusDate) ? focusDate.slice(0, 7) : '') ||
    (periodStart && /^\d{4}-\d{2}/.test(periodStart) ? periodStart.slice(0, 7) : '');
  if (!poId || !/^\d{4}-\d{2}$/.test(ym)) {
    return `/timesheets/wave-board?poId=${encodeURIComponent(poId)}`;
  }
  const date =
    focusDate && /^\d{4}-\d{2}-\d{2}$/.test(focusDate)
      ? focusDate
      : periodStart && /^\d{4}-\d{2}-\d{2}$/.test(periodStart)
        ? periodStart
        : `${ym}-01`;
  const params = new URLSearchParams({ poId, month: ym, date, rows: 'all' });
  const waveId = (opts.waveId || '').trim();
  if (waveId) params.set('waveId', waveId);
  const workerId = (opts.focusWorkerId || '').trim();
  if (workerId) params.set('workerId', workerId);
  return `/timesheets/wave-board?${params.toString()}`;
}

export function firstActionableTimesheetInWave(
  timesheets: DailyTimesheet[],
  waveId: string,
  assignments: Assignment[] | null | undefined,
): DailyTimesheet | undefined {
  return timesheets
    .filter((t) => t.waveId === waveId && isTimesheetPayrollPendingWorkbenchAction(t, assignments))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
}

/** ยังต้องทำบนกระดานหรือลงวันแรก — ไม่นับแถวรอซิงก์หลังจบไซต์ */
export function workerCountsAsWavePayrollPending(
  timesheets: DailyTimesheet[],
  waveId: string,
  workerId: string,
  assignments: Assignment[] | null | undefined,
): boolean {
  const rows = timesheets.filter((t) => t.waveId === waveId && t.workerId === workerId);
  if (rows.some((t) => isTimesheetPayrollPendingWorkbenchAction(t, assignments))) return true;
  if (rows.length > 0) return false;
  const asgn = (assignments ?? []).find(
    (a) => a.workerId === workerId && a.waveId === waveId && assignmentInWaveBoard(a),
  );
  if (!asgn) return false;
  if (TERMINAL_ASSIGNMENT_DEPLOYMENT_STATUSES.includes(asgn.deploymentStatus)) return false;
  return true;
}

export function workerWavePayrollWorkbenchComplete(
  timesheets: DailyTimesheet[],
  waveId: string,
  workerId: string,
  assignments: Assignment[] | null | undefined,
): boolean {
  return !workerCountsAsWavePayrollPending(timesheets, waveId, workerId, assignments);
}

export function assignmentOverlapsPeriod(a: Assignment, pStart: string, pEnd: string): boolean {
  return a.startDate <= pEnd && a.endDate >= pStart;
}

export function assignmentInWaveBoard(a: Assignment): boolean {
  return WAVE_TIMESHEET_DEPLOYMENT_STATUSES.includes(a.deploymentStatus as DeploymentStatus);
}

export function buildOfficeLineStaffIdSet(lines: OfficePayrollLine[] | undefined): Set<string> {
  const set = new Set<string>();
  if (!lines) return set;
  for (const l of lines) {
    if (l.staffId) set.add(l.staffId);
  }
  return set;
}

/** พนักงาน ACTIVE ที่ยังไม่มีบรรทัดในงวดจ่ายเดือนนั้น (ทุก run รวมกัน) */
export function officeStaffNotInPayrollMonth(
  staff: OfficeStaff[],
  lineStaffIds: Set<string>,
): OfficeStaff[] {
  return staff
    .filter((s) => !lineStaffIds.has(s.id))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'th'));
}

/** Per (waveId, workerId): all timesheets in window are payroll-ready (or LOCKED). */
export function workerWavePayrollComplete(
  timesheets: DailyTimesheet[],
  waveId: string,
  workerId: string
): boolean {
  const rows = timesheets.filter((t) => t.waveId === waveId && t.workerId === workerId);
  if (rows.length === 0) return false;
  return rows.every(isTimesheetPayrollReady);
}

export function workerWaveHasTimesheet(
  timesheets: DailyTimesheet[],
  waveId: string,
  workerId: string
): boolean {
  return timesheets.some((t) => t.waveId === waveId && t.workerId === workerId);
}
