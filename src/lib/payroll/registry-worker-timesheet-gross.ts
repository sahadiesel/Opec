/**
 * คำนวณ gross รายใบ timesheet ฝั่ง worker payroll — ยึดฐานจากตำแหน่ง/ลูกจ้าง (ทะเบียน) เท่านั้น
 * ไม่อาศัย labor_cost_contract_terms หรือ rate_conditions แบบ LABOR_COST_CONTRACT
 *
 * คนเดียวหลายสัญญาในเดือนเดียว: แต่ละใบใช้ contractId / PO ของตัวเอง → อัตราตามสัญญานั้น
 */
import type { DailyTimesheet, JobMode, MainContract, Position, Worker, PositionRate, PositionRateMatrix } from '@/lib/types';
import {
  computeWorkDayCostFromPackage,
  computeStandbyDayCostFromPackage,
  isPayrollCostStandbyPackageEvent,
  resolvePayrollRestDay,
  type PayrollRestDaySchedule,
} from '@/lib/payroll/package-labor-cost';
import {
  resolveBaseCostForPayrollTimesheet,
  resolveEffectivePayrollContractId,
  timesheetToLaborWorkMode,
} from '@/lib/payroll/timesheet-labor-base-cost';
import { resolveMatrixCostRate, resolveOffshoreHourlyDivisor } from '@/lib/commercial/position-rate-matrix';
import {
  applyRatePolicyToAmount,
  resolveRatePolicyFieldMode,
} from '@/lib/commercial/rate-policy-apply';
import {
  applyContractPayrollLaborOverlay,
  resolveContractForPayrollLaborOverlay,
  type WorkerGlobalLaborContext,
  workerGlobalLaborToPayrollRestSchedule,
} from '@/lib/payroll/worker-global-labor-policy';
import { isLumpSumWorker } from '@/lib/payroll/lump-sum-worker';
import {
  mobDayChargeKindToEventType,
  resolveTimesheetPayrollCharge,
} from '@/lib/ops/mob-day-charge';
import { coerceToGregorianYmd } from '@/lib/date-thai';

type GlobalCostMultiplierPolicy = {
  otAfterShift?: number;
  holiday?: number;
  publicHoliday?: number;
  sunday?: number;
  sundayOt?: number;
  standby?: number;
  brief?: number;
  preMob?: number;
  mobilization?: number;
  demobilization?: number;
  travel?: number;
};

/** @deprecated ใช้ WorkerGlobalLaborContext จาก HR Settings — คงชื่อเดิมเพื่อ import ภายนอก */
export const DEFAULT_REGISTRY_EVENT_MULTIPLIER_POLICY: GlobalCostMultiplierPolicy = {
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
};

function workerLaborCostPolicy(ctx: WorkerGlobalLaborContext): GlobalCostMultiplierPolicy {
  return ctx.cost;
}

/**
 * Brief / Mob / SB / Demob — หลังคิดยอดตามช่องนั้นแล้ว
 * ถ้าวันนั้นเป็นนักขัตฤกษ์หรือวันอาทิตย์ตามปฏิทินสัญญา ให้ใช้ช่อง Publ / Sunday (×/+/F) ทับ/บวก/คูณต่อ
 * (work_day ทำใน computeWorkDayCostFromPackage อยู่แล้ว — ห้ามซ้อน)
 */
function applyRestDayPolicyToEventGross(
  gross: number,
  dateStr: string,
  schedule: PayrollRestDaySchedule,
): number {
  const rest = resolvePayrollRestDay(dateStr, schedule);
  if (!rest.active) return gross;
  const factor =
    rest.kind === 'public_holiday' ? rest.publicHolidayWrap : rest.weeklyNormalMult;
  return applyRatePolicyToAmount(gross, Number(factor ?? 1), rest.applyMode);
}

/**
 * สัดส่วน M1 / D1 / SB จากตารางต้นทุนสัญญา (เช่น M1÷Working = 0.5)
 * แล้วนำไปคูณฐานค่าแรงรายคน — ไม่ใช้ยอดบาทคงที่จากตารางโดยตรง
 * (กันกรณี override ค่าแรงคนแล้ว M1/D1 ยังติดเลขเก่าจากตาราง)
 */
function resolveStandbyLikeCostMultiplier(input: {
  eventType: DailyTimesheet['eventType'];
  mode: 'onshore' | 'offshore';
  contractPositionRate: PositionRate | undefined;
  policyStandby: number;
}): number {
  const fallback = Number(input.policyStandby);
  const policyMult = Number.isFinite(fallback) && fallback >= 0 ? fallback : 0.5;
  const rate = input.contractPositionRate;
  if (!rate) return policyMult;

  const workingCat = input.mode === 'offshore' ? 'offshore_working_day' : 'onshore_working_day';
  const working = resolveMatrixCostRate(rate, workingCat);

  let flat: number | null = null;
  if (input.eventType === 'mobilization_day' && input.mode === 'offshore') {
    flat = resolveMatrixCostRate(rate, 'offshore_m1_per_trip');
  } else if (input.eventType === 'demobilization_day' && input.mode === 'offshore') {
    flat = resolveMatrixCostRate(rate, 'offshore_d1_per_trip');
  } else if (input.eventType === 'standby_day') {
    flat = resolveMatrixCostRate(
      rate,
      input.mode === 'offshore' ? 'offshore_standby_day' : 'onshore_standby_day',
    );
  }

  if (flat != null && flat > 0 && working != null && working > 0) {
    const ratio = flat / working;
    /**
     * M1/D1 ที่เท่า Working (≈1.0x) มักเป็นค่าค้างผิดจากวันทำงานเต็มวัน
     * — UI default คือ 0.5x; ถ้า M1 มีสัดส่วน ~0.5 ให้ยึดค่านั้นกับ D1 ด้วย
     */
    const isTrip =
      input.eventType === 'mobilization_day' || input.eventType === 'demobilization_day';
    if (isTrip && Math.abs(ratio - 1) < 0.02) {
      const m1Flat =
        input.mode === 'offshore' ? resolveMatrixCostRate(rate, 'offshore_m1_per_trip') : null;
      const m1Ratio =
        m1Flat != null && m1Flat > 0 && working > 0 ? m1Flat / working : null;
      if (m1Ratio != null && m1Ratio > 0.05 && Math.abs(m1Ratio - 1) >= 0.02) {
        return m1Ratio;
      }
      return policyMult;
    }
    return ratio;
  }
  return policyMult;
}

function resolvePolicyFallbackCost(
  ts: DailyTimesheet,
  baseCost: number,
  policy: GlobalCostMultiplierPolicy | undefined,
): number {
  if (!baseCost) return 0;
  const p = policy ?? DEFAULT_REGISTRY_EVENT_MULTIPLIER_POLICY;
  switch (ts.eventType) {
    case 'standby_day':
      return 0;
    case 'mobilization_day':
      return 0;
    case 'demobilization_day':
      return baseCost * Number(p.standby ?? 0.5) * Number(ts.demobUnits ?? 1);
    case 'travel_day':
      return baseCost * Number(p.travel ?? 1) * Number(ts.travelUnits ?? 1);
    case 'public_holiday_worked':
      return baseCost * Number(p.publicHoliday ?? 1);
    case 'off_day_worked':
      return baseCost * Number(p.holiday ?? 1);
    default:
      return 0;
  }
}

export interface RegistryWorkerTimesheetGrossResult {
  gross: number;
  usedPackageLaborCost: boolean;
  usedPolicyFallback: boolean;
  fromPositionModel: boolean;
  /** เฉพาะ work_day แพ็ก — true เมื่อเป็นวันหยุดตามปฏิทิน/weekly rest (ใช้แยกบรรทัดสลิป) */
  workDayRestDay?: boolean;
}

/**
 * ฐานค่าแรง: ลูกจ้าง + ตำแหน่ง → แพ็กต้นทุนตามสัญญา
 * ตัวคูณ/ปฏิทินจ่าย: จากสัญญาที่ timesheet อ้างถึง (fallback HR Settings ถ้าสัญญายังไม่ตั้ง)
 */
export function computeRegistryWorkerTimesheetGross(
  ts: DailyTimesheet,
  input: {
    worker: Worker | undefined;
    /** ตำแหน่งตามบรรทัด timesheet — ใช้ `positionId` บน timesheet ไม่ใช่ `worker.currentPositionId` */
    linePosition: Position | null | undefined;
    poLine: Record<string, unknown>;
    contractMap: Map<string, MainContract>;
    /** PO id → contractId — fallback เมื่อ daily ไม่มี contractId */
    poContractById?: Map<string, string>;
    /** PO id → poWorkMode — ใช้แทน workMode บน daily เมื่อ PO กำหนด offshore/onshore */
    poWorkModeByPoId?: Map<string, JobMode>;
    /** ค่าเริ่มต้นจาก HR — จะถูกทับด้วยตัวคูณ/ปฏิทินบนสัญญา */
    workerGlobalLabor: WorkerGlobalLaborContext;
  },
): RegistryWorkerTimesheetGrossResult {
  const payrollCharge = resolveTimesheetPayrollCharge(ts);

  /** brief_day ใช้ตัวคูณ brief — ห้าม remap charge WORKING → work_day */
  const payTs: DailyTimesheet =
    ts.eventType === 'brief_day'
      ? {
          ...ts,
          normalHours: Math.max(0, Number(ts.normalHours ?? 8)),
        }
      : {
          ...ts,
          eventType: mobDayChargeKindToEventType(payrollCharge.kind),
          normalHours:
            payrollCharge.kind === 'M1' || payrollCharge.kind === 'D1'
              ? Number(ts.normalHours) || 0
              : Math.max(0, Number(payrollCharge.hours ?? ts.normalHours ?? 8)),
          ...(payrollCharge.kind === 'STANDBY'
            ? { standbyUnits: Math.max(1, Number(ts.standbyUnits ?? 1)) }
            : {}),
          ...(payrollCharge.kind === 'M1' ? { mobUnits: Math.max(1, Number(ts.mobUnits ?? 1)) } : {}),
          ...(payrollCharge.kind === 'D1' ? { demobUnits: Math.max(1, Number(ts.demobUnits ?? 1)) } : {}),
        };

  const payrollContractId = resolveEffectivePayrollContractId(payTs, input.poContractById);
  const rawContract = payrollContractId ? input.contractMap.get(payrollContractId) : undefined;
  const mainContract = resolveContractForPayrollLaborOverlay(rawContract, input.contractMap);
  /** วันที่ ค.ศ. — กันปี พ.ศ. / ISO ทำให้วันอาทิตย์ไม่ถูกจับ */
  const payDateYmd = coerceToGregorianYmd(payTs.date) || String(payTs.date || '').slice(0, 10);
  const payTsDated: DailyTimesheet = payDateYmd && payDateYmd !== payTs.date
    ? { ...payTs, date: payDateYmd }
    : payTs;

  const positionId = (payTsDated.positionId || input.linePosition?.id || '').trim();
  const contractPositionRate = mainContract?.positionRates?.find(
    (r) => r.positionId === positionId && r.active !== false
  );
  const mode = timesheetToLaborWorkMode(payTsDated, input.poWorkModeByPoId);

  const { baseCost, fromPositionModel } = resolveBaseCostForPayrollTimesheet({
    worker: input.worker,
    linePosition: input.linePosition,
    poLine: input.poLine,
    timesheet: payTsDated,
    mainContract: rawContract ?? mainContract,
    poContractById: input.poContractById,
    poWorkModeByPoId: input.poWorkModeByPoId,
  });

  /**
   * Override บาท M1/D1 — ใช้เฉพาะเมื่อเป็นยอดแบบ trip (~≤85% ของฐานวัน)
   * ถ้ายอด ≈ เต็มวัน มักค้างจากวัน WORKING เดิม → คิดจากแพ็ก ×0.5 แทน
   */
  const overrideAmt = Number(payrollCharge.m1AmountOverride);
  if (
    (payrollCharge.kind === 'M1' || payrollCharge.kind === 'D1') &&
    Number.isFinite(overrideAmt) &&
    overrideAmt > 0 &&
    !(baseCost > 0 && overrideAmt >= baseCost * 0.85)
  ) {
    return {
      gross: Math.round(overrideAmt * 100) / 100,
      usedPackageLaborCost: false,
      usedPolicyFallback: true,
      fromPositionModel: true,
    };
  }

  const laborForContract = applyContractPayrollLaborOverlay(mainContract, input.workerGlobalLabor, {
    payrollSide: isLumpSumWorker(input.worker) ? 'lump_sum' : 'company',
  });
  const policy = workerLaborCostPolicy(laborForContract);
  const payrollRestSchedule = workerGlobalLaborToPayrollRestSchedule(laborForContract);
  const costApplyMode = laborForContract.costApplyMode;
  const fieldModes = laborForContract.costFieldModes;

  const poLine = input.poLine;
  const statedHours = Number(poLine.normalWorkHoursSnapshot) === 12 ? 12 : 8;
  const costOt = poLine.costOtRulesSnapshot as { afterShift?: number } | undefined;
  /** ตัวคูณ OT จากตารางสัญญา (เงินเดือน/เหมา) มาก่อน — PO snapshot เป็น fallback */
  const policyOt = Number(policy.otAfterShift);
  const otMult =
    (Number.isFinite(policyOt) && policyOt > 0 ? policyOt : 0) ||
    Number(costOt?.afterShift) ||
    1.5;

  /** Brief — ใช้โหมด × / + / F ตามสัญญา (เช่น F 500 = 500 บาท ไม่ใช่ฐาน×500) */
  if (payTsDated.eventType === 'brief_day') {
    const briefMode = resolveRatePolicyFieldMode(fieldModes, 'brief', costApplyMode);
    const baseGross = applyRatePolicyToAmount(baseCost, Number(policy.brief ?? 1), briefMode);
    const gross = applyRestDayPolicyToEventGross(baseGross, payTsDated.date, payrollRestSchedule);
    return {
      gross,
      usedPackageLaborCost: false,
      usedPolicyFallback: true,
      fromPositionModel,
    };
  }

  if (isPayrollCostStandbyPackageEvent(payTsDated.eventType) && baseCost > 0) {
    const standbyCostMultiplier = resolveStandbyLikeCostMultiplier({
      eventType: payTsDated.eventType,
      mode,
      contractPositionRate,
      policyStandby: Number(policy.standby ?? 0.5),
    });
    const packageFieldKey =
      payTsDated.eventType === 'mobilization_day'
        ? 'mobilization'
        : payTsDated.eventType === 'demobilization_day'
          ? 'demobilization'
          : 'standby';
    const packageFieldMode = resolveRatePolicyFieldMode(
      fieldModes,
      packageFieldKey,
      costApplyMode,
    );
    /**
     * โหมด × (multiply): ใช้สัดส่วน SB/matrix ตามสูตรล็อก (standbyCostMultiplier)
     * โหมด + / F: ใช้ค่าในช่อง Standby / Mob / Demob ของตารางสัญญาโดยตรง
     */
    const fieldRaw = Number(
      packageFieldKey === 'mobilization'
        ? policy.mobilization
        : packageFieldKey === 'demobilization'
          ? policy.demobilization
          : policy.standby,
    );
    const rateFactor =
      packageFieldMode === 'multiply'
        ? standbyCostMultiplier
        : Number.isFinite(fieldRaw)
          ? fieldRaw
          : standbyCostMultiplier;
    const oneUnit = computeStandbyDayCostFromPackage({
      timesheet: payTsDated,
      costPackagePerDay: baseCost,
      statedHours,
      otAfterShiftMultiplier: otMult,
      standbyCostMultiplier: rateFactor,
      eventType: payTsDated.eventType,
      applyMode: packageFieldMode,
    });
    /** M1/D1: คูณจำนวนเที่ยว — SB ใช้ standbyUnits ในสูตรชม.อยู่แล้ว */
    let tripUnits = 1;
    if (payTsDated.eventType === 'mobilization_day') {
      tripUnits = Math.max(1, Number(payTsDated.mobUnits ?? 1));
    } else if (payTsDated.eventType === 'demobilization_day') {
      tripUnits = Math.max(1, Number(payTsDated.demobUnits ?? 1));
    }
    const baseGross = Math.round(oneUnit * tripUnits * 100) / 100;
    const gross = applyRestDayPolicyToEventGross(baseGross, payTsDated.date, payrollRestSchedule);
    return {
      gross,
      usedPackageLaborCost: true,
      usedPolicyFallback: false,
      fromPositionModel,
    };
  }

  const useWorkDayPackage = payTsDated.eventType === 'work_day' && baseCost > 0;
  if (useWorkDayPackage) {
    const pkg = computeWorkDayCostFromPackage({
      timesheet: payTsDated,
      costPackagePerDay: baseCost,
      statedHours,
      otAfterShiftMultiplier: otMult,
      payrollRestSchedule,
      hourlyDivisor: resolveOffshoreHourlyDivisor(
        'cost',
        contractPositionRate?.rateMatrix,
        poLine.rateMatrixSnapshot as PositionRateMatrix | undefined,
      ),
    });
    return {
      gross: pkg.amount,
      usedPackageLaborCost: true,
      usedPolicyFallback: false,
      fromPositionModel,
      workDayRestDay: pkg.restDay.active,
    };
  }

  const fallbackCost = resolvePolicyFallbackCost(payTsDated, baseCost, policy);
  if (fallbackCost > 0) {
    return {
      gross: fallbackCost,
      usedPackageLaborCost: false,
      usedPolicyFallback: true,
      fromPositionModel,
    };
  }

  return { gross: 0, usedPackageLaborCost: false, usedPolicyFallback: false, fromPositionModel };
}
