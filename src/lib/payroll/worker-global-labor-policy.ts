/**
 * ตัวคูณ + ปฏิทินวันหยุดฝั่งต้นทุนลูกจ้างบริษัท Offshore — HR Settings (`payroll_policies/policy_worker_global_labor`)
 */
import { doc, getDoc, type Firestore } from 'firebase/firestore';
import type { MainContract, PayrollPolicyRecord } from '@/lib/types';
import type { CalendarHolidayEntry, WeeklyRestPattern } from '@/lib/contract-position-rate-extras';
import { coerceToGregorianYmd, gregorianYmdsEqual } from '@/lib/date-thai';
import { HR_WORKER_GLOBAL_LABOR_POLICY_ID } from '@/lib/payroll/d8/hr-statutory-policy-ids';
import type { PayrollRestDaySchedule } from '@/lib/payroll/package-labor-cost';
import {
  resolveRatePolicyApplyMode,
  type RatePolicyApplyMode,
  type RatePolicyFieldModes,
} from '@/lib/commercial/rate-policy-apply';

export type WorkerGlobalLaborCostMultipliers = {
  otAfterShift: number;
  holiday: number;
  publicHoliday: number;
  sunday: number;
  sundayOt: number;
  standby: number;
  brief: number;
  preMob: number;
  mobilization: number;
  demobilization: number;
  /** คงไว้สำหรับ timesheet `travel_day` เดิม — ไม่แสดงในฟอร์ม HR แบบเดียวกับสัญญา */
  travel: number;
};

export type WorkerGlobalLaborContext = {
  cost: WorkerGlobalLaborCostMultipliers;
  weeklyRestPattern: WeeklyRestPattern;
  calendarHolidays: CalendarHolidayEntry[];
  /** @deprecated fallback — ใช้ costFieldModes */
  costApplyMode?: RatePolicyApplyMode;
  costFieldModes?: RatePolicyFieldModes;
};

/** สอดคล้องกับ DEFAULT_REGISTRY_EVENT_MULTIPLIER_POLICY เดิม */
export const DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT: WorkerGlobalLaborContext = {
  cost: {
    otAfterShift: 1.5,
    holiday: 1.5,
    publicHoliday: 1,
    sunday: 1.5,
    sundayOt: 2,
    standby: 0.5,
    brief: 1,
    preMob: 1,
    mobilization: 1,
    demobilization: 1,
    travel: 1,
  },
  weeklyRestPattern: 'none',
  calendarHolidays: [],
  costApplyMode: 'multiply',
};

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function readCostMult(cfg: Record<string, unknown>): WorkerGlobalLaborCostMultipliers {
  const raw = cfg.costMultipliers;
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT.cost;
  return {
    otAfterShift: num(o.otAfterShift, d.otAfterShift),
    holiday: num(o.holiday, d.holiday),
    publicHoliday: num(o.publicHoliday, d.publicHoliday),
    sunday: num(o.sunday, d.sunday),
    sundayOt: num(o.sundayOt, d.sundayOt),
    standby: num(o.standby, d.standby),
    brief: num(o.brief, d.brief),
    preMob: num(o.preMob, d.preMob),
    mobilization: num(o.mobilization, d.mobilization),
    demobilization: num(o.demobilization, d.demobilization),
    travel: num(o.travel, d.travel),
  };
}

function readWeeklyPattern(cfg: Record<string, unknown>): WeeklyRestPattern {
  const v = cfg.weeklyRestPattern;
  if (v === 'none' || v === 'sat_sun' || v === 'sunday_only') return v;
  return DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT.weeklyRestPattern;
}

function holidayDateToYmd(raw: unknown): string {
  if (raw == null || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return coerceToGregorianYmd(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  if (typeof raw === 'object') {
    const o = raw as { toDate?: () => Date; date?: unknown; seconds?: unknown };
    if (typeof o.toDate === 'function') {
      try {
        return holidayDateToYmd(o.toDate().getTime());
      } catch {
        /* ignore */
      }
    }
    if (typeof o.seconds === 'number') {
      return holidayDateToYmd(o.seconds * 1000);
    }
    if (o.date != null) return holidayDateToYmd(o.date);
  }
  return coerceToGregorianYmd(String(raw));
}

function readCalendarHolidays(cfg: Record<string, unknown>): CalendarHolidayEntry[] {
  const raw = cfg.calendarHolidays;
  if (!Array.isArray(raw)) return [];
  const out: CalendarHolidayEntry[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const date = holidayDateToYmd(r.date);
    const label = String(r.label || '').trim();
    if (!date || !label) continue;
    out.push({ date, label });
  }
  return out;
}

/** วันหยุดในปฏิทินจาก HR Settings (`calendarHolidays`) — yyyy-MM-dd ค.ศ. */
export function isHrSettingsCalendarHolidayYmd(
  ymd: string,
  holidays: CalendarHolidayEntry[] | undefined | null,
): boolean {
  if (!holidays?.length) return false;
  return holidays.some((h) => gregorianYmdsEqual(h.date, ymd));
}

/** ชื่อวันหยุดในปฏิทินจาก HR Settings สำหรับ yyyy-MM-dd (ถ้ามี) */
export function hrSettingsCalendarHolidayLabelForYmd(
  ymd: string,
  holidays: CalendarHolidayEntry[] | undefined | null,
): string | null {
  if (!holidays?.length) return null;
  const hit = holidays.find((h) => gregorianYmdsEqual(h.date, ymd));
  return hit?.label?.trim() || null;
}

export function workerGlobalLaborContextFromPolicy(rec: PayrollPolicyRecord | null | undefined): WorkerGlobalLaborContext {
  if (!rec || rec.kind !== 'worker_global_labor' || rec.status !== 'active') {
    return DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT;
  }
  const cfg = rec.config && typeof rec.config === 'object' ? (rec.config as Record<string, unknown>) : {};
  return {
    cost: readCostMult(cfg),
    weeklyRestPattern: readWeeklyPattern(cfg),
    calendarHolidays: readCalendarHolidays(cfg),
  };
}

export function workerGlobalLaborToPayrollRestSchedule(
  ctx: WorkerGlobalLaborContext,
  applyMode?: RatePolicyApplyMode | null,
): PayrollRestDaySchedule {
  return {
    weeklyRestPattern: ctx.weeklyRestPattern,
    calendarHolidays: ctx.calendarHolidays,
    costMultipliers: {
      publicHoliday: ctx.cost.publicHoliday,
      sunday: ctx.cost.sunday,
      sundayOt: ctx.cost.sundayOt,
    },
    applyMode: resolveRatePolicyApplyMode(applyMode ?? ctx.costApplyMode),
    costFieldModes: ctx.costFieldModes,
  };
}

/**
 * ตัวคูณ/ปฏิทินฝั่งจ่ายตามสัญญาที่ timesheet อ้างถึง
 * — ราคา + ตัวคูณตามสัญญา; ถ้าสัญญายังไม่มีปฏิทิน/รูปแบบวันหยุด ใช้ค่าจาก HR เป็น fallback
 */
export function applyContractPayrollLaborOverlay(
  contract: MainContract | undefined | null,
  hrFallback: WorkerGlobalLaborContext,
): WorkerGlobalLaborContext {
  const costFromContract = contract?.rateMultiplierPolicy?.cost;
  const cost: WorkerGlobalLaborCostMultipliers = {
    ...DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT.cost,
    ...hrFallback.cost,
    ...(costFromContract && typeof costFromContract === 'object' ? costFromContract : {}),
  };

  const weeklyFromContract = contract?.contractCostWeeklyRestPattern;
  const weeklyRestPattern: WeeklyRestPattern =
    weeklyFromContract === 'none' ||
    weeklyFromContract === 'sat_sun' ||
    weeklyFromContract === 'sunday_only'
      ? weeklyFromContract
      : hrFallback.weeklyRestPattern;

  const calFromContract = contract?.contractCostCalendarHolidays;
  const calendarHolidays =
    Array.isArray(calFromContract) && calFromContract.length > 0
      ? calFromContract
      : hrFallback.calendarHolidays;

  return {
    cost,
    weeklyRestPattern,
    calendarHolidays,
    costApplyMode: resolveRatePolicyApplyMode(contract?.rateMultiplierPolicy?.costApplyMode),
    costFieldModes: contract?.rateMultiplierPolicy?.costFieldModes,
  };
}

export async function fetchWorkerGlobalLaborContextFromFirestore(db: Firestore): Promise<WorkerGlobalLaborContext> {
  const snap = await getDoc(doc(db, 'payroll_policies', HR_WORKER_GLOBAL_LABOR_POLICY_ID));
  if (!snap.exists()) return DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT;
  const rec = { id: snap.id, ...(snap.data() as Omit<PayrollPolicyRecord, 'id'>) };
  return workerGlobalLaborContextFromPolicy(rec);
}

export async function fetchWorkerGlobalLaborPolicyRecord(db: Firestore): Promise<PayrollPolicyRecord | null> {
  const snap = await getDoc(doc(db, 'payroll_policies', HR_WORKER_GLOBAL_LABOR_POLICY_ID));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<PayrollPolicyRecord, 'id'>) };
}
