/**
 * Payroll labor cost from PO / position **cost package** (ต้นทุนต่อวัน) + ชม.ในแพ็ก (8|12)
 * + ตัวคูณ OT ฝั่งต้นทุน — สอดคล้องกับกฎหมายไทย (normal สูงสุด 8 ชม./วัน วันทำงานปกติ)
 */

import type { DailyTimesheet, MainContract } from '@/lib/types';
import {
  LEGAL_NORMAL_HOURS_PER_DAY,
  PACKAGE_OT_TIER_MULT,
  derivePackageNormalHourlyRate,
} from '@/lib/commercial/package-hourly-rate';
import type { StatedPackageHours } from '@/lib/commercial/package-hourly-rate';
import { parseWorkDayHours } from '@/lib/commercial/package-work-day-hours';
import type { ParsedWorkDayHours } from '@/lib/commercial/package-work-day-hours';
import { isBangkokWeeklyRestDayYmd } from '@/lib/attendance/bangkok-calendar';
import { coerceToGregorianYmd, gregorianYmdsEqual } from '@/lib/date-thai';
import {
  applyRatePolicyToAmount,
  applyRatePolicyToRestHourly,
  ratePolicyDayAddend,
  ratePolicyDayFixed,
  resolveRatePolicyApplyMode,
  resolveRatePolicyFieldMode,
  type RatePolicyApplyMode,
  type RatePolicyFieldModes,
} from '@/lib/commercial/rate-policy-apply';

/** @deprecated ใช้ LEGAL_NORMAL_HOURS_PER_DAY */
export const THAI_LEGAL_NORMAL_HOURS_PER_DAY = LEGAL_NORMAL_HOURS_PER_DAY;

/** @deprecated ใช้ PACKAGE_OT_TIER_MULT */
export const PAYROLL_OT_TIER_MULT = PACKAGE_OT_TIER_MULT;

export type { StatedPackageHours };

export interface DeriveHourlyInput {
  /** ต้นทุนรายวันตามแพ็ก (เช่น costBaselineSnapshot) */
  costPackagePerDay: number;
  /** แพ็กระบุว่าเป็นต่อ 8 หรือ 12 ชม. */
  statedHours: StatedPackageHours;
  /** ตัวคูณ OT หลังเลิกกะ (ฝั่งต้นทุน) เช่น 1, 1.5, 2 */
  otAfterShiftMultiplier: number;
  /** กฎหารชม.ปกติออฟชอร์จาก Rate Sheet ฝั่งต้นทุน (12 หรือ 14) — ไม่ส่ง = สูตรแพ็ก 8+4×OT */
  hourlyDivisor?: 12 | 14;
}

export function deriveCostNormalHourlyRate(input: DeriveHourlyInput): number {
  return derivePackageNormalHourlyRate(
    input.costPackagePerDay,
    input.statedHours,
    input.otAfterShiftMultiplier,
    input.hourlyDivisor,
  );
}

/** ฝั่งจ่าย (payroll cost): M1 / D1 / SB คิดแพ็ก standby — billing แยกตาม rate ขาย */
export function isPayrollCostStandbyPackageEvent(
  eventType: DailyTimesheet['eventType'],
): boolean {
  return (
    eventType === 'standby_day' ||
    eventType === 'mobilization_day' ||
    eventType === 'demobilization_day'
  );
}

/**
 * จำนวนหน่วยที่นับใน eventBreakdown / สลิป สำหรับ SB / M1 / D1
 * — ห้ามใช้ standbyUnits กับ M1/D1 (แถว demob มักตั้ง standbyUnits=0 ทำให้นับวันหาย)
 */
export function payrollStandbyPackageEventUnits(
  ts: Pick<DailyTimesheet, 'eventType' | 'standbyUnits' | 'mobUnits' | 'demobUnits'>,
): number {
  if (ts.eventType === 'mobilization_day') {
    return Math.max(1, Number(ts.mobUnits ?? 1));
  }
  if (ts.eventType === 'demobilization_day') {
    return Math.max(1, Number(ts.demobUnits ?? 1));
  }
  if (ts.eventType === 'standby_day') {
    return Math.max(1, Number(ts.standbyUnits ?? 1));
  }
  return 1;
}

/** ชม.มาตรฐานที่ลงสแตนบาย (จ่ายลูกจ้าง) — ไม่ใช่ชม.แพ็กออฟชอร์ 12 */
export const STANDARD_STANDBY_PAYROLL_HOURS = LEGAL_NORMAL_HOURS_PER_DAY;

/**
 * ชม.ที่จ่าย standby / M1 / D1 — ใช้ normalHours ที่ลงไว้
 * @param defaultWhenMissing ถ้าไม่มีชม. — SB ใช้ 8 · M1/D1 ใช้ชม.แพ็ก
 */
export function resolveStandbyPaidHours(
  ts: Pick<DailyTimesheet, 'normalHours' | 'standbyUnits'>,
  statedPackageHours: StatedPackageHours = 8,
  defaultWhenMissing: number = STANDARD_STANDBY_PAYROLL_HOURS,
): number {
  const nh = Number(ts.normalHours);
  if (Number.isFinite(nh) && nh > 0) {
    return Math.min(24, nh) * Math.max(1, Number(ts.standbyUnits ?? 1));
  }
  const units = Math.max(1, Number(ts.standbyUnits ?? 1));
  const fallback =
    Number.isFinite(defaultWhenMissing) && defaultWhenMissing > 0
      ? defaultWhenMissing
      : statedPackageHours === 12
        ? 12
        : LEGAL_NORMAL_HOURS_PER_DAY;
  return units * fallback;
}

export interface StandbyDayPackageCostInput {
  timesheet: Pick<DailyTimesheet, 'normalHours' | 'standbyUnits'>;
  costPackagePerDay: number;
  statedHours: StatedPackageHours;
  otAfterShiftMultiplier: number;
  /** ตัวคูณ standby ฝั่งต้นทุน (สัญญา/HR Settings — ปกติ 0.5) หรือบาทบวกเพิ่มเมื่อ applyMode=add */
  standbyCostMultiplier: number;
  /**
   * ประเภทวัน — SB ใช้ฐานชม.ปกติ×ชม.×ตัวคูณ · M1/D1 ใช้สัดส่วนแพ็ก (ทริป)
   * ถ้าไม่ส่ง ถือเป็น standby_day
   */
  eventType?: DailyTimesheet['eventType'];
  /** @default multiply — สูตร SB ล็อกใช้โหมดคูณ */
  applyMode?: RatePolicyApplyMode;
}

/**
 * ฝั่งจ่ายลูกจ้าง (payroll cost) — แยกจากบิลลูกค้า (สัญญา/matrix)
 *
 * **standby_day (LOCKED — ยืนยันกับเจ้าของผลิตภัณฑ์) เมื่อ applyMode=multiply:**
 *   `round2( D × standbyMult × (ชม.ที่ลง / ชม.แพ็ก) )`
 *   - ออฟชอร์แพ็ก 12: SB 8 ชม. = D×0.5×(8/12) = **(D/2/12)×8**
 *   - ตัวอย่าง D=4,300 → SB 8 ชม. = **1,433.33**
 *   - ตัวอย่าง D=1,400 → SB 8 ชม. = **466.67**
 *   - ปัดทศนิยม **2 ตำแหน่ง** เท่านั้นตอนคิดยอด
 *   - ถ้าสัญญาให้เรท SB ชัดเจน → ใช้สัดส่วนเรทนั้นเป็น `standbyMult` (ผ่าน caller) ไม่เปลี่ยนสูตรสัดส่วนชม.
 *   - ห้ามใช้ baseH=D/14 แล้วคูณชม.×0.5 (จะได้ 1,228.57 จาก 4,300 — ผิดกฎนี้)
 *
 * **applyMode=add:** `round2( D × (ชม./แพ็ก) + standbyAdd )` — ใช้เมื่อสัญญาเลือกโหมดบวกเพิ่ม
 *
 * **mobilization_day / demobilization_day:** แพ็ก × (ชม.อ้างอิง/ชม.แพ็ก) × standbyMult (ทริป) — สูตรสัดส่วนเดียวกับ SB
 */
export function computeStandbyDayCostFromPackage(input: StandbyDayPackageCostInput): number {
  const pkg = Math.max(0, input.costPackagePerDay);
  if (pkg <= 0) return 0;
  const stated: StatedPackageHours = input.statedHours === 12 ? 12 : 8;
  const mult = Number(input.standbyCostMultiplier);
  const et = input.eventType;
  const isTrip = et === 'mobilization_day' || et === 'demobilization_day';
  const hours = resolveStandbyPaidHours(
    input.timesheet,
    input.statedHours,
    isTrip ? stated : STANDARD_STANDBY_PAYROLL_HOURS,
  );

  /** SB / M1 / D1 ฝั่งจ่าย: สัดส่วนแพ็ก × ตัวคูณ — ไม่ใช้ baseH จาก D/14 */
  const fraction = Math.min(1, hours / stated);
  const fractionAmount = pkg * fraction;
  return applyRatePolicyToAmount(fractionAmount, Number.isFinite(mult) ? mult : 0, input.applyMode);
}

/** ปฏิทิน + ตัวคูณวันหยุดสำหรับ payroll ลูกจ้าง — จาก HR Settings / สัญญา */
export type PayrollRestDaySchedule = {
  weeklyRestPattern: 'none' | 'sat_sun' | 'sunday_only';
  calendarHolidays: { date: string; label: string }[];
  costMultipliers: {
    publicHoliday: number;
    sunday: number;
    sundayOt?: number;
  };
  /** @deprecated fallback เมื่อยังไม่มี costFieldModes */
  applyMode?: RatePolicyApplyMode;
  /** โหมดรายช่องฝั่ง cost */
  costFieldModes?: RatePolicyFieldModes;
};

export interface RestDayResolution {
  active: boolean;
  kind: 'none' | 'public_holiday' | 'weekly_rest';
  /**
   * วันหยุดในปฏิทินสัญญา (ฝั่งต้นทุน): คูณทั้งยอดหลังแยก 8 ชม. + OT ตามกฎหมาย
   * (ใช้ rateMultiplierPolicy.cost.publicHoliday)
   */
  publicHolidayWrap?: number;
  /**
   * เสาร์–อาทิตย์ / อาทิตย์อย่างเดียว: ตัวคูณฐานชม.ต้นทุน (เช่น 1.5) — ใช้ขยาย h ก่อนคิด 8+4 ชม.
   */
  weeklyNormalMult?: number;
  /**
   * @deprecated สูตร work_day แพ็กไม่คูณแยก overflow/tier ด้วยค่านี้อีก — เก็บไว้เพื่ออ่านจากสัญญา/แสดงผล
   */
  weeklyOtMult?: number;
  applyMode?: RatePolicyApplyMode;
}

/**
 * วันหยุดตามปฏิทินกลาง (HR Settings) + รูปแบบวันหยุดประจำสัปดาห์
 */
export function resolvePayrollRestDay(dateStr: string, schedule: PayrollRestDaySchedule | undefined): RestDayResolution {
  if (!schedule) return { active: false, kind: 'none' };

  const ymd = coerceToGregorianYmd(dateStr);
  const cost = schedule.costMultipliers;
  const holidays = schedule.calendarHolidays || [];
  if (ymd && holidays.some((h) => gregorianYmdsEqual(h.date, ymd))) {
    return {
      active: true,
      kind: 'public_holiday',
      publicHolidayWrap: Number(cost.publicHoliday ?? 1),
      applyMode: resolveRatePolicyFieldMode(
        schedule.costFieldModes,
        'publicHoliday',
        schedule.applyMode,
      ),
    };
  }

  if (!ymd) return { active: false, kind: 'none' };

  const pattern = schedule.weeklyRestPattern || 'none';
  const sunday = Number(cost.sunday ?? 1);
  const sundayOt = cost.sundayOt != null && !isNaN(Number(cost.sundayOt)) ? Number(cost.sundayOt) : undefined;
  const sundayMode = resolveRatePolicyFieldMode(
    schedule.costFieldModes,
    'sunday',
    schedule.applyMode,
  );

  if (isBangkokWeeklyRestDayYmd(ymd, pattern)) {
    return {
      active: true,
      kind: 'weekly_rest',
      weeklyNormalMult: sunday,
      weeklyOtMult: sundayOt,
      applyMode: sundayMode,
    };
  }

  /**
   * วันอาทิตย์ปฏิทิน — ใช้ช่อง Sunday (× / + / F) เสมอ
   * แม้รูปแบบวันหยุดประจำจะเป็น「ไม่มี」หรือค่าบนสัญญาอ่านไม่ครบ
   * (เดิมเมื่อ pattern=none รองรับแค่ + / F ทำให้ตั้ง × แล้วไม่มีผล)
   */
  if (isBangkokWeeklyRestDayYmd(ymd, 'sunday_only')) {
    return {
      active: true,
      kind: 'weekly_rest',
      weeklyNormalMult: sunday,
      weeklyOtMult: sundayOt,
      applyMode: sundayMode,
    };
  }

  return { active: false, kind: 'none' };
}

/** @deprecated ใช้ resolvePayrollRestDay + ตารางจาก HR Settings — คงไว้สำหรับโค้ดที่ยังอ้างสัญญา */
export function resolveCostRestDay(dateStr: string, contract: MainContract | undefined): RestDayResolution {
  const cost = contract?.rateMultiplierPolicy?.cost;
  if (!cost) return { active: false, kind: 'none' };
  const policy = contract?.rateMultiplierPolicy;
  return resolvePayrollRestDay(dateStr, {
    weeklyRestPattern: contract?.contractCostWeeklyRestPattern || 'none',
    calendarHolidays: contract?.contractCostCalendarHolidays || [],
    costMultipliers: {
      publicHoliday: Number(cost.publicHoliday ?? 1),
      sunday: Number(cost.sunday ?? 1),
      sundayOt: Number(cost.sundayOt ?? cost.sunday ?? 1),
    },
    applyMode: resolveRatePolicyApplyMode(policy?.costApplyMode),
    costFieldModes: policy?.costFieldModes,
  });
}

function roundMoney(n: number): number {
  return Math.round(Math.max(0, n) * 100) / 100;
}

export function totalWorkedHoursFromTimesheet(ts: DailyTimesheet): number {
  const n = Math.max(0, ts.normalHours || 0);
  const ot =
    (ts.ot15Hours || 0) + (ts.ot20Hours || 0) + (ts.ot30Hours || 0);
  return Math.min(24, n + ot);
}

export interface WorkDayPackageCostInput {
  timesheet: DailyTimesheet;
  costPackagePerDay: number;
  statedHours: StatedPackageHours;
  otAfterShiftMultiplier: number;
  /** ปฏิทิน/ตัวคูณวันหยุดลูกจ้างจาก HR Settings */
  payrollRestSchedule: PayrollRestDaySchedule;
  /** กฎหารชม.ปกติออฟชอร์ฝั่งต้นทุน — ใช้กับ OT นอกแพ็ก ไม่ใช้กับ SB */
  hourlyDivisor?: 12 | 14;
}

export interface WorkDayPackageCostResult {
  amount: number;
  hourlyNormal: number;
  totalWorkedHours: number;
  /** ชม.ปกติในกรอบ 8 ชม.แรก (จากฟิลด์ normalHours) */
  normalPaidHours: number;
  /** ชม.ที่คิดแบบ OT: เกิน 8 ใน normalHours + ot15 + ot20 + ot30 */
  otPaidHours: number;
  restDay: RestDayResolution;
  mode: 'weekday_split' | 'public_holiday_wrap' | 'weekly_rest_split';
}

/**
 * ยอดฐาน: กรอบ 8 ชม.ปกติ + ส่วนเกินใน normal × ตัวคูณ OT สัญญา (เมื่อใช้) + OT แยก tier
 */
/**
 * ยอดฐาน: กรอบ 8 ชม.ปกติ + ส่วนเกินใน normal + OT แยก tier
 */
function computeBaseWorkAmount(
  normalH: number,
  otH: number,
  w: ParsedWorkDayHours,
): { normalPart: number; overflowPart: number; tierPart: number } {
  const tierPart =
    normalH *
    (w.o15 * PACKAGE_OT_TIER_MULT.OT_1_5 +
      w.o20 * PACKAGE_OT_TIER_MULT.OT_2_0 +
      w.o30 * PACKAGE_OT_TIER_MULT.OT_3_0);
  const normalPart = w.legalNormal * normalH;
  const overflowPart = w.overflowNormal * otH;
  return { normalPart, overflowPart, tierPart };
}

/**
 * ค่าจ้าง work_day จากแพ็กต้นทุน + ชม.ทำงานจริง
 *
 * - กรอบ 8 ชม.แรกจาก normalHours × ฐานชม.
 * - normalHours เกิน 8: ส่วนเกิน × ฐาน × ตัวคูณ OT สัญญา/PO (โครงเดิมเมื่อไม่แยก tier)
 * - ot15 / ot20 / ot30: × 1.5 / × 2 / × 3 ของฐานชม. (ไม่ซ้อนกับตัวคูณ OT สัญญา — tier เป็นตัวกำหนดอัตราแล้ว)
 * - วันทำงานออฟชอร์ 12 ชม.: ค่าแรงวัน = แพ็ก D (8 ปกติ + 4 OT×1.5) · OT นอกแพ็ก = baseH×1.5
 *   ตัวอย่าง D=2,000 → baseH≈142.86 · OT 1.5 = 214.29/ชม.
 * - วันหยุดในปฏิทิน HR / อาทิตย์: คูณเฉพาะ 8 ชม.แรกด้วยตัวคูณนักขัตฤกษ์หรืออาทิตย์
 *   ส่วน 4 ชม.ในแพ็กและ OT นอกแพ็กยังคิดที่ 214.29 — ห้ามคูณ 1.5 ซ้ำ
 */
export interface WorkDayPayslipAmountParts {
  gross: number;
  /** ชม.ปกติในกรอบ 8 ชม. (ไม่รวม OT) */
  baseAmount: number;
  otAmount: number;
  ot15Hours: number;
  ot20Hours: number;
  ot30Hours: number;
  overflowNormalHours: number;
  ot15Amount: number;
  ot20Amount: number;
  ot30Amount: number;
  /** OT จาก normalHours เกิน 8 (แพ็ก 8 ชม. / onshore) */
  overflowOtAmount: number;
  /** OT จาก normalHours เกิน 12 (แพ็ก 12 ชม. / offshore) */
  overflowBeyond12Hours?: number;
  overflowBeyond12Amount?: number;
  restDay: RestDayResolution;
}

function resolveWorkDayHourlyAndParts(
  input: WorkDayPackageCostInput,
): {
  baseH: number;
  effectiveNormalH: number;
  effectiveOtH: number;
  w: ParsedWorkDayHours;
  rest: RestDayResolution;
  mode: WorkDayPackageCostResult['mode'];
} {
  const baseH = deriveCostNormalHourlyRate({
    costPackagePerDay: input.costPackagePerDay,
    statedHours: input.statedHours,
    otAfterShiftMultiplier: input.otAfterShiftMultiplier,
    hourlyDivisor: input.hourlyDivisor,
  });
  const w = parseWorkDayHours(input.timesheet);
  const rest = resolvePayrollRestDay(input.timesheet.date, input.payrollRestSchedule);
  const otContract = Math.max(0, input.otAfterShiftMultiplier);

  const weekdayOtH = baseH * otContract;
  if (!rest.active) {
    return {
      baseH,
      effectiveNormalH: baseH,
      effectiveOtH: weekdayOtH,
      w,
      rest,
      mode: 'weekday_split',
    };
  }
  if (rest.kind === 'public_holiday') {
    return {
      baseH,
      effectiveNormalH: applyRatePolicyToRestHourly(
        baseH,
        Number(rest.publicHolidayWrap ?? 1),
        rest.applyMode,
      ),
      effectiveOtH: weekdayOtH,
      w,
      rest,
      mode: 'public_holiday_wrap',
    };
  }
  return {
    baseH,
    effectiveNormalH: applyRatePolicyToRestHourly(
      baseH,
      Number(rest.weeklyNormalMult ?? 1),
      rest.applyMode,
    ),
    effectiveOtH: weekdayOtH,
    w,
    rest,
    mode: 'weekly_rest_split',
  };
}

/** แพ็ก offshore — ชม.ในแพ็กตามสัญญา (ค่าแรงรายวัน = ราคาเต็มแพ็ก ไม่แยก 8+4) */
export const OFFSHORE_PACKAGE_HOURS = 12 as const;

/** แยกยอด work_day เป็นค่าแรงฐาน vs OT สำหรับสลิป */
export function computeWorkDayPayslipAmountParts(
  input: WorkDayPackageCostInput,
): WorkDayPayslipAmountParts {
  const { baseH, effectiveNormalH, effectiveOtH, w, rest } =
    resolveWorkDayHourlyAndParts(input);
  const { normalPart, overflowPart } = computeBaseWorkAmount(
    effectiveNormalH,
    effectiveOtH,
    w,
  );
  /** OT นอกแพ็กคิดจากฐานชม.วันทำงาน (D/14) × 1.5/2/3 — ไม่เอาตัวคูณนักขัตฤกษ์/อาทิตย์มาคูณซ้ำ */
  const ot15Amount = roundMoney(baseH * w.o15 * PACKAGE_OT_TIER_MULT.OT_1_5);
  const ot20Amount = roundMoney(baseH * w.o20 * PACKAGE_OT_TIER_MULT.OT_2_0);
  const ot30Amount = roundMoney(baseH * w.o30 * PACKAGE_OT_TIER_MULT.OT_3_0);

  let baseAmount: number;
  let overflowOtAmount = 0;
  let overflowNormalHours = 0;
  let overflowBeyond12Hours = 0;
  let overflowBeyond12Amount = 0;

  if (input.statedHours === OFFSHORE_PACKAGE_HOURS) {
    /**
     * แพ็กออฟชอร์ 12 ชม. (LOCKED): D = 8 ปกติ + 4 OT×1.5 → baseH = D/14
     * — ชม.ในแพ็ก (1–12) จ่ายตามสูตรนี้เสมอ ได้ D เต็มเมื่อครบ 12 ชม.
     * — ช่อง OT บนตารางสัญญา (×/+/F) ใช้กับ OT นอกแพ็ก / เกิน 12 ชม. เท่านั้น
     *   ห้ามเอา OT=1 จากตารางมาทำให้วันทำงานเหลือ D×12/14 (เช่น 1,500 → 1,285.71)
     */
    const pkg = Math.max(0, input.costPackagePerDay);
    const packageOtLocked = PACKAGE_OT_TIER_MULT.OT_1_5;
    const packageBaseH = derivePackageNormalHourlyRate(
      pkg,
      OFFSHORE_PACKAGE_HOURS,
      packageOtLocked,
      input.hourlyDivisor,
    );
    const hoursInPackage = Math.min(w.nh, OFFSHORE_PACKAGE_HOURS);
    const legalInPkg = Math.min(hoursInPackage, LEGAL_NORMAL_HOURS_PER_DAY);
    const otInPkg = Math.max(0, hoursInPackage - LEGAL_NORMAL_HOURS_PER_DAY);
    let packageAmount = roundMoney(
      legalInPkg * packageBaseH + otInPkg * packageBaseH * packageOtLocked,
    );
    /** ครบแพ็ก → ยอดฐาน = D ตรง ๆ (กันเศษทศนิยมจาก baseH) */
    if (hoursInPackage >= OFFSHORE_PACKAGE_HOURS - 1e-9) {
      packageAmount = roundMoney(pkg);
    }

    /** วันหยุด × — สเกลยอดแพ็ก; + / F ทำด้านล่าง */
    if (rest.active && resolveRatePolicyApplyMode(rest.applyMode) === 'multiply') {
      const factor =
        rest.kind === 'public_holiday' ? rest.publicHolidayWrap : rest.weeklyNormalMult;
      packageAmount = applyRatePolicyToAmount(packageAmount, Number(factor ?? 1), 'multiply');
    }

    const hoursBeyond12 = Math.max(0, w.nh - OFFSHORE_PACKAGE_HOURS);
    overflowBeyond12Hours = hoursBeyond12;
    /** OT หลังแพ็ก: ใช้ตัวคูณ OT จากตารางสัญญา/PO */
    const afterShiftOtH = packageBaseH * Math.max(0, input.otAfterShiftMultiplier);
    overflowBeyond12Amount = roundMoney(hoursBeyond12 * afterShiftOtH);
    baseAmount = packageAmount;
  } else {
    baseAmount = roundMoney(normalPart);
    overflowOtAmount = roundMoney(overflowPart);
    overflowNormalHours = w.overflowNormal;
  }

  const otAmount = roundMoney(
    overflowOtAmount + overflowBeyond12Amount + ot15Amount + ot20Amount + ot30Amount,
  );

  /** โหมด + / F ที่ระดับยอดวัน (Sunday / นักขัตฤกษ์) */
  if (rest.active) {
    const factor =
      rest.kind === 'public_holiday' ? rest.publicHolidayWrap : rest.weeklyNormalMult;
    const fixed = ratePolicyDayFixed(factor, rest.applyMode);
    if (fixed != null) {
      baseAmount = roundMoney(fixed);
    } else {
      const dayAdd = ratePolicyDayAddend(factor, rest.applyMode);
      if (dayAdd !== 0) baseAmount = roundMoney(baseAmount + dayAdd);
    }
  }

  const gross = roundMoney(baseAmount + otAmount);

  return {
    gross,
    baseAmount,
    otAmount,
    ot15Hours: w.o15,
    ot20Hours: w.o20,
    ot30Hours: w.o30,
    overflowNormalHours,
    ot15Amount,
    ot20Amount,
    ot30Amount,
    overflowOtAmount,
    overflowBeyond12Hours,
    overflowBeyond12Amount,
    restDay: rest,
  };
}

export function computeWorkDayCostFromPackage(
  input: WorkDayPackageCostInput,
): WorkDayPackageCostResult {
  const { baseH, w, rest, mode } = resolveWorkDayHourlyAndParts(input);
  const parts = computeWorkDayPayslipAmountParts(input);
  const T = Math.min(24, w.nh + w.o15 + w.o20 + w.o30);
  const otPaidHours = w.overflowNormal + w.tierOtHours;

  return {
    amount: parts.gross,
    hourlyNormal: baseH,
    totalWorkedHours: T,
    normalPaidHours: w.legalNormal,
    otPaidHours,
    restDay: rest,
    mode,
  };
}
