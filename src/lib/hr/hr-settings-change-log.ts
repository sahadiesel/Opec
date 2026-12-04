/** Diff + persist ประวัติแก้ไขหน้าตั้งค่า HR (ผู้แก้ + ฟิลด์ที่เปลี่ยน) */

import { addDoc, collection, type Firestore } from 'firebase/firestore';
import { HR_CONFIGURATION_COLLECTION } from '@/lib/attendance/constants';
import type { OfficeLeaveEntitlementsDoc } from '@/lib/attendance/types';
import { WEEKLY_REST_OPTIONS } from '@/lib/contract-position-rate-extras';
import {
  DEFAULT_MONTHLY_WORK_NORM,
  monthlyWorkNormFromUnknownConfig,
  type MonthlyWorkNormPolicyConfig,
} from '@/lib/hr/monthly-work-norm-policy';
import { writeAuditLog } from '@/lib/services/audit-service';
import type { PayrollPolicyRecord, User } from '@/lib/types';
import {
  workerGlobalLaborContextFromPolicy,
  type WorkerGlobalLaborContext,
} from '@/lib/payroll/worker-global-labor-policy';
import {
  DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT,
  officeOnshoreLaborContextFromPolicy,
  type OfficeOnshoreLaborContext,
} from '@/lib/payroll/office-onshore-labor-policy';
import {
  DEFAULT_LUMP_SUM_WORKER_LABOR_CONTEXT,
  lumpSumLaborContextFromPolicy,
} from '@/lib/payroll/lump-sum-worker';
import { cloneDefaultPitBands, type PitProgressiveBand } from '@/lib/hr/pit-thailand';
import { DEFAULT_ANNUAL_PERSONAL_ALLOWANCE } from '@/lib/payroll/employee-payroll-deductions';
import {
  DEFAULT_EMPLOYEE_ASSISTANCE_FUND_MONTHLY_CEILING_BAHT,
  DEFAULT_EMPLOYEE_ASSISTANCE_FUND_RATE_PERCENT,
} from '@/lib/payroll/employee-assistance-fund';

export const HR_SETTINGS_CHANGE_LOG_KIND = 'hr_settings_change_log';

export type HrSettingsChangeLogDoc = {
  id?: string;
  kind: typeof HR_SETTINGS_CHANGE_LOG_KIND;
  actorUserId: string;
  actorName: string;
  actorRole: string;
  eventAt: number;
  changedFields: string[];
  lines: string[];
  beforeSummary: string;
  afterSummary: string;
};

export type HrSettingsSnapshotValues = {
  ssoRate: number;
  ssoCeiling: number;
  assistanceFundRate: number;
  assistanceFundCeiling: number;
  annualAllowance: number;
  pitBands: PitProgressiveBand[];
  monthlyWork: MonthlyWorkNormPolicyConfig;
  leavePersonal: number;
  leaveSick: number;
  leaveAnnual: number;
  workerLabor: WorkerGlobalLaborContext;
  officeOnshoreLabor?: OfficeOnshoreLaborContext;
  lumpSumLabor: WorkerGlobalLaborContext;
  lumpSumWhtRatePercent: number;
};

export type HrSettingsFieldChange = {
  key: string;
  label: string;
  before: string;
  after: string;
};

const LABELS: Record<string, string> = {
  ssoRate: 'อัตราประกันสังคมลูกจ้าง (%)',
  ssoCeiling: 'เพดานค่าจ้าง ปสง. (บาท/เดือน)',
  assistanceFundRate: 'อัตรากองทุนสงเคราะห์ (%)',
  assistanceFundCeiling: 'เพดานกองทุนสงเคราะห์ (บาท/เดือน)',
  annualAllowance: 'ลดหย่อนรายปี (บาท)',
  pitBands: 'ขั้นบันไดภาษี',
  workDaysPerMonth: 'วันทำงานมาตรฐานต่อเดือน',
  normalWorkHoursPerDay: 'ชั่วโมงทำงานปกติต่อวัน',
  breakHoursPerDay: 'ชั่วโมงพักต่อวัน',
  workStartTime: 'เวลาเริ่มงาน',
  breakStartTime: 'เวลาเริ่มพัก',
  lateGraceMinutes: 'นาทีผ่อนผันสาย',
  latePenaltyBands: 'ช่วงหักสาย',
  officeHolidayNormalWorkMultiplier: 'ตัวคูณทำงานวันหยุด (ออฟฟิศ)',
  officeWeekdayOvertimeMultiplier: 'ตัวคูณ OT วันทำงาน (ออฟฟิศ)',
  officeHolidayOvertimeMultiplier: 'ตัวคูณ OT วันหยุด (ออฟฟิศ)',
  leavePersonal: 'โควตาลากิจ (วัน/ปี)',
  leaveSick: 'โควตาลาป่วย (วัน/ปี)',
  leaveAnnual: 'โควตาลาพักร้อน (วัน/ปี)',
  weeklyRestPattern: 'วันหยุดประจำสัปดาห์ (ลูกจ้างบริษัท Offshore)',
  calendarHolidays: 'วันหยุดในปฏิทิน (ลูกจ้างบริษัท Offshore)',
  cost_otAfterShift: 'ตัวคูณ OT (ลูกจ้างบริษัท Offshore)',
  cost_holiday: 'ตัวคูณ Holiday / ทำงานวันหยุด (ลูกจ้าง)',
  cost_publicHoliday: 'ตัวคูณ Public Holiday (ลูกจ้าง)',
  cost_sunday: 'ตัวคูณ Sunday / วันหยุดประจำสัปดาห์ (ลูกจ้าง)',
  cost_sundayOt: 'ตัวคูณ Sunday OT (ลูกจ้าง)',
  cost_standby: 'ตัวคูณ Standby (ลูกจ้าง)',
  cost_brief: 'ตัวคูณ Brief (ลูกจ้าง)',
  cost_preMob: 'ตัวคูณ Pre-Mob (ลูกจ้าง)',
  cost_mobilization: 'ตัวคูณ Mob (ลูกจ้าง)',
  cost_demobilization: 'ตัวคูณ Demob (ลูกจ้าง)',
  cost_travel: 'ตัวคูณ Travel (ลูกจ้าง)',
  cost_fieldModes: 'โหมดรายช่อง ×/+/F (ลูกจ้างบริษัท Offshore)',
  lump_weeklyRestPattern: 'วันหยุดประจำสัปดาห์ (ลูกจ้างแบบเหมา)',
  lump_calendarHolidays: 'วันหยุดในปฏิทิน (ลูกจ้างแบบเหมา)',
  lump_cost_otAfterShift: 'ตัวคูณ OT (ลูกจ้างแบบเหมา)',
  lump_cost_holiday: 'ตัวคูณ Holiday (ลูกจ้างแบบเหมา)',
  lump_cost_publicHoliday: 'ตัวคูณ Public Holiday (ลูกจ้างแบบเหมา)',
  lump_cost_sunday: 'ตัวคูณ Sunday (ลูกจ้างแบบเหมา)',
  lump_cost_sundayOt: 'ตัวคูณ Sunday OT (ลูกจ้างแบบเหมา)',
  lump_cost_standby: 'ตัวคูณ Standby (ลูกจ้างแบบเหมา)',
  lump_cost_brief: 'ตัวคูณ Brief (ลูกจ้างแบบเหมา)',
  lump_cost_preMob: 'ตัวคูณ Pre-Mob (ลูกจ้างแบบเหมา)',
  lump_cost_mobilization: 'ตัวคูณ Mob (ลูกจ้างแบบเหมา)',
  lump_cost_demobilization: 'ตัวคูณ Demob (ลูกจ้างแบบเหมา)',
  lump_cost_travel: 'ตัวคูณ Travel (ลูกจ้างแบบเหมา)',
  lump_cost_fieldModes: 'โหมดรายช่อง ×/+/F (ลูกจ้างแบบเหมา)',
  lumpSumWhtRatePercent: 'อัตราหัก ณ ที่จ่ายลูกจ้างแบบเหมา (%)',
  oo_weeklyRestPattern: 'วันหยุดประจำสัปดาห์ (ออฟฟิศ+Onshore)',
  oo_calendarHolidays: 'วันหยุดในปฏิทิน (ออฟฟิศ+Onshore)',
  oo_office_holidayNormal: 'ตัวคูณ A ทำงานวันหยุด (ออฟฟิศ)',
  oo_office_weekdayOt: 'ตัวคูณ B OT วันทำงาน (ออฟฟิศ)',
  oo_office_holidayOt: 'ตัวคูณ C OT วันหยุด (ออฟฟิศ)',
  oo_cost_otAfterShift: 'ตัวคูณ OT (ลูกจ้าง Onshore)',
  oo_cost_holiday: 'ตัวคูณ Holiday (ลูกจ้าง Onshore)',
  oo_cost_publicHoliday: 'ตัวคูณ Public Holiday (ลูกจ้าง Onshore)',
  oo_cost_sunday: 'ตัวคูณ Sunday (ลูกจ้าง Onshore)',
  oo_cost_sundayOt: 'ตัวคูณ Sunday OT (ลูกจ้าง Onshore)',
  oo_cost_standby: 'ตัวคูณ Standby (ลูกจ้าง Onshore)',
  oo_cost_brief: 'ตัวคูณ Brief (ลูกจ้าง Onshore)',
  oo_cost_preMob: 'ตัวคูณ Pre-Mob (ลูกจ้าง Onshore)',
  oo_cost_mobilization: 'ตัวคูณ Mob (ลูกจ้าง Onshore)',
  oo_cost_demobilization: 'ตัวคูณ Demob (ลูกจ้าง Onshore)',
  oo_cost_travel: 'ตัวคูณ Travel (ลูกจ้าง Onshore)',
  oo_cost_fieldModes: 'โหมดรายช่อง ×/+/F (ลูกจ้าง Onshore)',
};

function fmtFieldModes(modes: WorkerGlobalLaborContext['costFieldModes']): string {
  if (!modes || typeof modes !== 'object') return '';
  const mark = (m: string | undefined) => (m === 'add' ? '+' : m === 'fixed' ? 'F' : '×');
  return Object.entries(modes)
    .map(([k, v]) => `${k}:${mark(v)}`)
    .join(', ');
}

function weeklyRestLabel(v: string): string {
  return WEEKLY_REST_OPTIONS.find((o) => o.value === v)?.label || v;
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? String(n) : '';
}

function fmtBands(bands: PitProgressiveBand[]): string {
  return bands
    .map((b) => `${b.fromBaht}-${b.toBaht ?? '∞'}@${b.ratePercent}%`)
    .join(', ');
}

function fmtLateBands(bands: MonthlyWorkNormPolicyConfig['latePenaltyBands']): string {
  if (!bands?.length) return '(หักตามนาทีจริง)';
  return bands
    .map((b) => `${b.fromAfterStartMinutes}-${b.toAfterStartMinutes}น. หัก ${b.deductMinutes}`)
    .join(', ');
}

function fmtHolidays(ctx: WorkerGlobalLaborContext): string {
  if (!ctx.calendarHolidays.length) return '(ไม่มี)';
  return [...ctx.calendarHolidays]
    .sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label))
    .map((h) => `${h.date} ${h.label}`.trim())
    .join('; ');
}

export function flattenHrSettingsSnapshot(v: HrSettingsSnapshotValues): Record<string, string> {
  const mw = v.monthlyWork;
  const c = v.workerLabor.cost;
  const lc = (v.lumpSumLabor ?? DEFAULT_LUMP_SUM_WORKER_LABOR_CONTEXT).cost;
  const lumpLabor = v.lumpSumLabor ?? DEFAULT_LUMP_SUM_WORKER_LABOR_CONTEXT;
  const oo = v.officeOnshoreLabor ?? DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT;
  const ooc = oo.workerCost;
  const ooAsLabor: WorkerGlobalLaborContext = {
    cost: ooc,
    weeklyRestPattern: oo.weeklyRestPattern,
    calendarHolidays: oo.calendarHolidays,
  };
  return {
    ssoRate: fmtNum(v.ssoRate),
    ssoCeiling: fmtNum(v.ssoCeiling),
    assistanceFundRate: fmtNum(v.assistanceFundRate),
    assistanceFundCeiling: fmtNum(v.assistanceFundCeiling),
    annualAllowance: fmtNum(v.annualAllowance),
    pitBands: fmtBands(v.pitBands),
    workDaysPerMonth: fmtNum(mw.standardWorkingDaysPerMonth),
    normalWorkHoursPerDay: fmtNum(mw.normalWorkingHoursPerDay),
    breakHoursPerDay: fmtNum(mw.breakHoursPerDay),
    workStartTime: mw.workStartTime || '',
    breakStartTime: mw.breakStartTime || '',
    lateGraceMinutes: fmtNum(mw.lateGraceMinutes ?? 0),
    latePenaltyBands: fmtLateBands(mw.latePenaltyBands),
    officeHolidayNormalWorkMultiplier: fmtNum(mw.officeHolidayNormalWorkMultiplier ?? 1),
    officeWeekdayOvertimeMultiplier: fmtNum(mw.officeWeekdayOvertimeMultiplier ?? 1.5),
    officeHolidayOvertimeMultiplier: fmtNum(mw.officeHolidayOvertimeMultiplier ?? 1.5),
    leavePersonal: fmtNum(v.leavePersonal),
    leaveSick: fmtNum(v.leaveSick),
    leaveAnnual: fmtNum(v.leaveAnnual),
    weeklyRestPattern: weeklyRestLabel(v.workerLabor.weeklyRestPattern),
    calendarHolidays: fmtHolidays(v.workerLabor),
    cost_otAfterShift: fmtNum(c.otAfterShift),
    cost_holiday: fmtNum(c.holiday),
    cost_publicHoliday: fmtNum(c.publicHoliday),
    cost_sunday: fmtNum(c.sunday),
    cost_sundayOt: fmtNum(c.sundayOt),
    cost_standby: fmtNum(c.standby),
    cost_brief: fmtNum(c.brief),
    cost_preMob: fmtNum(c.preMob),
    cost_mobilization: fmtNum(c.mobilization),
    cost_demobilization: fmtNum(c.demobilization),
    cost_travel: fmtNum(c.travel),
    cost_fieldModes: fmtFieldModes(v.workerLabor.costFieldModes),
    lump_weeklyRestPattern: weeklyRestLabel(lumpLabor.weeklyRestPattern),
    lump_calendarHolidays: fmtHolidays(lumpLabor),
    lump_cost_otAfterShift: fmtNum(lc.otAfterShift),
    lump_cost_holiday: fmtNum(lc.holiday),
    lump_cost_publicHoliday: fmtNum(lc.publicHoliday),
    lump_cost_sunday: fmtNum(lc.sunday),
    lump_cost_sundayOt: fmtNum(lc.sundayOt),
    lump_cost_standby: fmtNum(lc.standby),
    lump_cost_brief: fmtNum(lc.brief),
    lump_cost_preMob: fmtNum(lc.preMob),
    lump_cost_mobilization: fmtNum(lc.mobilization),
    lump_cost_demobilization: fmtNum(lc.demobilization),
    lump_cost_travel: fmtNum(lc.travel),
    lump_cost_fieldModes: fmtFieldModes(lumpLabor.costFieldModes),
    lumpSumWhtRatePercent: fmtNum(v.lumpSumWhtRatePercent ?? 3),
    oo_weeklyRestPattern: weeklyRestLabel(oo.weeklyRestPattern),
    oo_calendarHolidays: fmtHolidays(ooAsLabor),
    oo_office_holidayNormal: fmtNum(oo.office.holidayNormal),
    oo_office_weekdayOt: fmtNum(oo.office.weekdayOt),
    oo_office_holidayOt: fmtNum(oo.office.holidayOt),
    oo_cost_otAfterShift: fmtNum(ooc.otAfterShift),
    oo_cost_holiday: fmtNum(ooc.holiday),
    oo_cost_publicHoliday: fmtNum(ooc.publicHoliday),
    oo_cost_sunday: fmtNum(ooc.sunday),
    oo_cost_sundayOt: fmtNum(ooc.sundayOt),
    oo_cost_standby: fmtNum(ooc.standby),
    oo_cost_brief: fmtNum(ooc.brief),
    oo_cost_preMob: fmtNum(ooc.preMob),
    oo_cost_mobilization: fmtNum(ooc.mobilization),
    oo_cost_demobilization: fmtNum(ooc.demobilization),
    oo_cost_travel: fmtNum(ooc.travel),
    oo_cost_fieldModes: fmtFieldModes(oo.costFieldModes),
  };
}

export function diffHrSettingsSnapshots(
  before: Record<string, string>,
  after: Record<string, string>,
): HrSettingsFieldChange[] {
  const keys = Object.keys(LABELS);
  const out: HrSettingsFieldChange[] = [];
  for (const key of keys) {
    const b = before[key] ?? '';
    const a = after[key] ?? '';
    if (b === a) continue;
    out.push({ key, label: LABELS[key] || key, before: b, after: a });
  }
  return out;
}

export function hrSettingsSnapshotFromStored(input: {
  ssoConfig?: Record<string, unknown> | null;
  taxConfig?: Record<string, unknown> | null;
  monthlyWorkConfig?: Record<string, unknown> | null;
  workerLaborPolicy?: PayrollPolicyRecord | null;
  officeOnshoreLaborPolicy?: PayrollPolicyRecord | null;
  lumpSumLaborPolicy?: PayrollPolicyRecord | null;
  leave?: Partial<OfficeLeaveEntitlementsDoc> | null;
}): HrSettingsSnapshotValues {
  const sso = input.ssoConfig || {};
  const tax = input.taxConfig || {};
  const leave = input.leave || {};
  const rawBands = tax.pitProgressiveBands;
  const pitBands = Array.isArray(rawBands) && rawBands.length > 0
    ? (rawBands as PitProgressiveBand[])
    : cloneDefaultPitBands();
  return {
    ssoRate: Number(sso.employeeRatePercent ?? 5),
    ssoCeiling: Number(sso.monthlyCeilingBaht ?? 15_000),
    assistanceFundRate: Number(sso.employeeAssistanceFundRatePercent ?? DEFAULT_EMPLOYEE_ASSISTANCE_FUND_RATE_PERCENT),
    assistanceFundCeiling: Number(
      sso.employeeAssistanceFundMonthlyCeilingBaht ?? DEFAULT_EMPLOYEE_ASSISTANCE_FUND_MONTHLY_CEILING_BAHT,
    ),
    annualAllowance: Number(tax.annualPersonalAllowance ?? DEFAULT_ANNUAL_PERSONAL_ALLOWANCE),
    pitBands,
    monthlyWork: input.monthlyWorkConfig
      ? monthlyWorkNormFromUnknownConfig(input.monthlyWorkConfig)
      : { ...DEFAULT_MONTHLY_WORK_NORM },
    leavePersonal: Number(leave.personalDaysPerYear ?? 0),
    leaveSick: Number(leave.sickDaysPerYear ?? 0),
    leaveAnnual: Number(leave.annualVacationDaysPerYear ?? 0),
    workerLabor: workerGlobalLaborContextFromPolicy(input.workerLaborPolicy),
    officeOnshoreLabor: officeOnshoreLaborContextFromPolicy(input.officeOnshoreLaborPolicy),
    lumpSumLabor: lumpSumLaborContextFromPolicy(input.lumpSumLaborPolicy),
    lumpSumWhtRatePercent: Number(
      (input.lumpSumLaborPolicy?.config as { withholdingRatePercent?: number } | undefined)
        ?.withholdingRatePercent ?? 3,
    ),
  };
}

function asConfig(data: Record<string, unknown> | undefined): Record<string, unknown> | null {
  const cfg = data?.config;
  return cfg && typeof cfg === 'object' ? (cfg as Record<string, unknown>) : null;
}

export function hrSettingsSnapshotFromPolicyDocs(input: {
  ssoData?: Record<string, unknown> | null;
  taxData?: Record<string, unknown> | null;
  monthlyWorkData?: Record<string, unknown> | null;
  workerLaborData?: Record<string, unknown> | null;
  officeOnshoreLaborData?: Record<string, unknown> | null;
  lumpSumLaborData?: Record<string, unknown> | null;
  leaveData?: Record<string, unknown> | null;
}): HrSettingsSnapshotValues {
  const wlRaw = input.workerLaborData;
  const workerLaborPolicy =
    wlRaw && typeof wlRaw === 'object'
      ? ({ id: 'policy_worker_global_labor', ...(wlRaw as object) } as PayrollPolicyRecord)
      : null;
  const ooRaw = input.officeOnshoreLaborData;
  const officeOnshoreLaborPolicy =
    ooRaw && typeof ooRaw === 'object'
      ? ({ id: 'policy_office_onshore_labor', ...(ooRaw as object) } as PayrollPolicyRecord)
      : null;
  const lsRaw = input.lumpSumLaborData;
  const lumpSumLaborPolicy =
    lsRaw && typeof lsRaw === 'object'
      ? ({ id: 'policy_lump_sum_worker_labor', ...(lsRaw as object) } as PayrollPolicyRecord)
      : null;
  return hrSettingsSnapshotFromStored({
    ssoConfig: asConfig(input.ssoData || undefined),
    taxConfig: asConfig(input.taxData || undefined),
    monthlyWorkConfig: asConfig(input.monthlyWorkData || undefined),
    workerLaborPolicy,
    officeOnshoreLaborPolicy,
    lumpSumLaborPolicy,
    leave: input.leaveData as Partial<OfficeLeaveEntitlementsDoc> | null,
  });
}

export function formatHrSettingsChangeLines(changes: HrSettingsFieldChange[]): string[] {
  return changes.map((c) => `${c.label}: ${c.before || '—'} → ${c.after || '—'}`);
}

export async function persistHrSettingsChangeLog(input: {
  firestore: Firestore;
  user: User;
  changes: HrSettingsFieldChange[];
}): Promise<void> {
  if (input.changes.length === 0) return;
  const lines = formatHrSettingsChangeLines(input.changes);
  const changedFields = input.changes.map((c) => c.label);
  const beforeSummary = input.changes.map((c) => `${c.label}=${c.before || '—'}`).join('\n');
  const afterSummary = lines.join('\n');
  const eventAt = Date.now();
  const actorName = input.user.displayName || input.user.email || input.user.id;
  const actorRole = input.user.assignedRoleKey || input.user.roleId || 'unknown';

  await addDoc(collection(input.firestore, HR_CONFIGURATION_COLLECTION), {
    kind: HR_SETTINGS_CHANGE_LOG_KIND,
    actorUserId: input.user.id,
    actorName,
    actorRole,
    eventAt,
    changedFields,
    lines,
    beforeSummary,
    afterSummary,
  } satisfies Omit<HrSettingsChangeLogDoc, 'id'>);

  await writeAuditLog(input.firestore, input.user, {
    actionType: 'UPDATE',
    entityType: 'HrSettings',
    entityId: 'payroll_settings',
    entityLabel: 'ตั้งค่า HR — ภาษีและประกันสังคม',
    changedFields,
    beforeSummary,
    afterSummary,
    sourceModule: 'hr',
    sourcePath: '/hr/settings',
  });
}
