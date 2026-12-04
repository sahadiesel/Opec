/**
 * Fallback ตัวคูณ/ปฏิทินจ่ายลูกจ้างบริษัท Offshore
 * — ค่าจริงอยู่ที่สัญญาหลัก (`rateMultiplierPolicy.cost` + ปฏิทินฝั่งต้นทุน)
 * — `payroll_policies/policy_worker_global_labor` เป็นค่าสำรอง legacy เท่านั้น (ไม่แก้จาก HR แล้ว)
 */
import { doc, getDoc, type Firestore } from 'firebase/firestore';
import type { MainContract, PayrollPolicyRecord } from '@/lib/types';
import type { CalendarHolidayEntry, WeeklyRestPattern } from '@/lib/contract-position-rate-extras';
import { resolveContractHolidaySchedule } from '@/lib/contract-position-rate-extras';
import { coerceToGregorianYmd, gregorianYmdsEqual } from '@/lib/date-thai';
import { HR_WORKER_GLOBAL_LABOR_POLICY_ID } from '@/lib/payroll/d8/hr-statutory-policy-ids';
import type { PayrollRestDaySchedule } from '@/lib/payroll/package-labor-cost';
import {
  defaultRatePolicyFieldModes,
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
  costFieldModes: defaultRatePolicyFieldModes('multiply'),
};

/** รวมโหมดรายช่อง — fallback legacy ฝั่ง → multiply */
export function normalizeLaborCostFieldModes(
  modes: RatePolicyFieldModes | undefined | null,
  legacy?: RatePolicyApplyMode | null,
): RatePolicyFieldModes {
  return {
    ...defaultRatePolicyFieldModes(resolveRatePolicyApplyMode(legacy)),
    ...(modes && typeof modes === 'object' ? modes : {}),
  };
}

export function readLaborCostFieldModesFromConfig(
  cfg: Record<string, unknown>,
): { costApplyMode: RatePolicyApplyMode; costFieldModes: RatePolicyFieldModes } {
  const legacy = resolveRatePolicyApplyMode(
    cfg.costApplyMode as RatePolicyApplyMode | undefined | null,
  );
  const raw = cfg.costFieldModes;
  const modes =
    raw && typeof raw === 'object' ? (raw as RatePolicyFieldModes) : undefined;
  return {
    costApplyMode: legacy,
    costFieldModes: normalizeLaborCostFieldModes(modes, legacy),
  };
}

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
  const modes = readLaborCostFieldModesFromConfig(cfg);
  return {
    cost: readCostMult(cfg),
    weeklyRestPattern: readWeeklyPattern(cfg),
    calendarHolidays: readCalendarHolidays(cfg),
    costApplyMode: modes.costApplyMode,
    costFieldModes: modes.costFieldModes,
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

/** ฝั่งตัวคูณจ่ายบนสัญญา: เงินเดือน (บริษัท) vs แบบเหมาค่าแรง */
export type ContractPayrollLaborSide = 'company' | 'lump_sum';

/**
 * สัญญาเสริม — ดึงตัวคูณ/ปฏิทินจากสัญญาหลักถ้าใบงานชี้ supplemental ที่ยังไม่ตั้งครบ
 */
export function resolveContractForPayrollLaborOverlay(
  contract: MainContract | undefined | null,
  contractMap?: Map<string, MainContract>,
): MainContract | undefined {
  if (!contract) return undefined;
  if ((contract.contractType || 'master') !== 'supplemental' || !contractMap) {
    return contract;
  }
  const parentId = (contract.inheritTermsFromContractId || contract.parentContractId || '').trim();
  if (!parentId) return contract;
  const parent = contractMap.get(parentId);
  if (!parent) return contract;

  const childPol = contract.rateMultiplierPolicy;
  const parentPol = parent.rateMultiplierPolicy;
  const childHasOwnLabor =
    (childPol?.cost != null &&
      typeof childPol.cost === 'object' &&
      Object.keys(childPol.cost).length > 0) ||
    (childPol?.costLumpSum != null &&
      typeof childPol.costLumpSum === 'object' &&
      Object.keys(childPol.costLumpSum).length > 0);

  const mergedPolicy = childHasOwnLabor
    ? {
        ...parentPol,
        ...childPol,
        cost: { ...(parentPol?.cost || {}), ...(childPol?.cost || {}) },
        costLumpSum: {
          ...(parentPol?.costLumpSum || parentPol?.cost || {}),
          ...(childPol?.costLumpSum || {}),
        },
        costFieldModes: {
          ...(parentPol?.costFieldModes || {}),
          ...(childPol?.costFieldModes || {}),
        },
        costLumpSumFieldModes: {
          ...(parentPol?.costLumpSumFieldModes || parentPol?.costFieldModes || {}),
          ...(childPol?.costLumpSumFieldModes || {}),
        },
      }
    : (parentPol ?? childPol);

  return {
    ...contract,
    rateMultiplierPolicy: mergedPolicy,
    contractCostWeeklyRestPattern:
      contract.contractCostWeeklyRestPattern ?? parent.contractCostWeeklyRestPattern,
    contractCostCalendarHolidays:
      Array.isArray(contract.contractCostCalendarHolidays) &&
      contract.contractCostCalendarHolidays.length > 0
        ? contract.contractCostCalendarHolidays
        : parent.contractCostCalendarHolidays,
    contractCostSpecialDays: contract.contractCostSpecialDays?.length
      ? contract.contractCostSpecialDays
      : parent.contractCostSpecialDays,
  };
}

/**
 * ตัวคูณ/ปฏิทินฝั่งจ่ายตามสัญญาที่ timesheet อ้างถึง
 * — ลูกจ้างบริษัท → rateMultiplierPolicy.cost + costFieldModes (×/+/F)
 * — ลูกจ้างแบบเหมา → costLumpSum ทับบนฐานตารางเงินเดือน (ช่องที่เหมาไม่ได้ตั้งยังใช้ของเงินเดือน)
 * — โหมด ×/+/F ตามที่ผู้ใช้ตั้งในตารางนั้นเท่านั้น ไม่แก้แทน
 * — ปฏิทินวันหยุดใช้ฝั่งต้นทุนของสัญญา; ไม่มีค่อย fallback HR
 */
export function applyContractPayrollLaborOverlay(
  contract: MainContract | undefined | null,
  hrFallback: WorkerGlobalLaborContext,
  opts?: { payrollSide?: ContractPayrollLaborSide },
): WorkerGlobalLaborContext {
  const side = opts?.payrollSide ?? 'company';
  const policy = contract?.rateMultiplierPolicy;

  const companyCost =
    policy?.cost && typeof policy.cost === 'object' ? policy.cost : undefined;
  const lumpCost =
    policy?.costLumpSum && typeof policy.costLumpSum === 'object' ? policy.costLumpSum : undefined;

  /**
   * ตารางเหมาอาจมีแค่ Brief/Mob — ช่อง Sunday/Publ ยังอยู่ที่ตารางเงินเดือน
   * เดิมใช้ `lumpCost ?? companyCost` (object ว่าง/บางส่วน = truthy) ทำให้ Sunday บนตารางเงินเดือนหาย
   * → รวมบริษัทเป็นฐาน แล้วให้เหมาทับเฉพาะช่องที่มี
   */
  const costFromContract =
    side === 'lump_sum'
      ? { ...(companyCost || {}), ...(lumpCost || {}) }
      : companyCost;

  const cost: WorkerGlobalLaborCostMultipliers = {
    ...DEFAULT_WORKER_GLOBAL_LABOR_CONTEXT.cost,
    ...hrFallback.cost,
    ...(costFromContract && typeof costFromContract === 'object' ? costFromContract : {}),
  };

  /**
   * ใช้ resolveContractHolidaySchedule เหมือนหน้าสัญญา
   * (รองรับทั้ง field ตรง + legacy contractCostSpecialDays)
   * — เดิมอ่านแค่ contractCostWeeklyRestPattern ทำให้ UI ขึ้น「หยุดทุกวันอาทิตย์」
   *   แต่ payroll ยังเป็น none → ช่อง Sunday ×/+ /F ไม่มีผล
   */
  const holidaySched = contract ? resolveContractHolidaySchedule(contract) : null;
  const weeklyFromContract = holidaySched?.costWeekly;
  const weeklyRestPattern: WeeklyRestPattern =
    weeklyFromContract === 'none' ||
    weeklyFromContract === 'sat_sun' ||
    weeklyFromContract === 'sunday_only'
      ? weeklyFromContract
      : hrFallback.weeklyRestPattern;

  /** ปฏิทินจ่ายฝั่ง Payroll ของสัญญาเท่านั้น — ไม่ดึงข้าม Billing; ว่างแล้วค่อย HR */
  const calFromContract = holidaySched?.costHolidays;
  const calendarHolidays =
    Array.isArray(calFromContract) && calFromContract.length > 0
      ? calFromContract
      : hrFallback.calendarHolidays;

  const companyModesRaw =
    policy?.costFieldModes && typeof policy.costFieldModes === 'object'
      ? policy.costFieldModes
      : undefined;
  const lumpModesRaw =
    policy?.costLumpSumFieldModes && typeof policy.costLumpSumFieldModes === 'object'
      ? policy.costLumpSumFieldModes
      : undefined;

  const contractModesRaw =
    side === 'lump_sum'
      ? { ...(companyModesRaw || {}), ...(lumpModesRaw || {}) }
      : companyModesRaw;

  const contractLegacy =
    side === 'lump_sum'
      ? policy?.costLumpSumApplyMode ?? policy?.costApplyMode
      : policy?.costApplyMode;

  /** มีโหมดบนสัญญาแล้ว — ไม่ให้ HR ทับ; ไม่มีค่อยใช้ HR เป็นค่าเริ่ม */
  const hasContractModes =
    contractModesRaw && typeof contractModesRaw === 'object' && Object.keys(contractModesRaw).length > 0;

  return {
    cost,
    weeklyRestPattern,
    calendarHolidays,
    costApplyMode: resolveRatePolicyApplyMode(contractLegacy ?? hrFallback.costApplyMode),
    costFieldModes: normalizeLaborCostFieldModes(
      hasContractModes
        ? contractModesRaw
        : {
            ...hrFallback.costFieldModes,
            ...(contractModesRaw && typeof contractModesRaw === 'object' ? contractModesRaw : {}),
          },
      contractLegacy ?? hrFallback.costApplyMode,
    ),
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
