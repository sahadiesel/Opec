import type { MainContract } from '@/lib/types';
import { coerceToGregorianYmd, gregorianYmdsEqual } from '@/lib/date-thai';
import { isBangkokWeeklyRestDayYmd } from '@/lib/attendance/bangkok-calendar';
import {
  resolveContractFieldApplyMode,
  type RatePolicyApplyMode,
} from '@/lib/commercial/rate-policy-apply';

export interface SellRestDayResolution {
  active: boolean;
  kind: 'none' | 'public_holiday' | 'weekly_rest';
  publicHolidayWrap?: number;
  weeklyNormalMult?: number;
  weeklyOtMult?: number;
  /** โหมดของช่องที่ใช้กับยอดวัน (publicHoliday หรือ sunday) */
  applyMode?: RatePolicyApplyMode;
  /** โหมดของ Sunday OT (ถ้าเป็น weekly_rest) */
  otApplyMode?: RatePolicyApplyMode;
}

/**
 * วันหยุด / เสาร์–อาทิตย์ ฝั่งขาย — จากสัญญาหลัก (sell multipliers + ปฏิทิน/weekly pattern ฝั่งขาย)
 */
export function resolveSellRestDay(
  dateStr: string,
  contract: MainContract | undefined,
): SellRestDayResolution {
  const sell = contract?.rateMultiplierPolicy?.sell;
  if (!sell) return { active: false, kind: 'none' };
  const policy = contract?.rateMultiplierPolicy;

  const ymd = coerceToGregorianYmd(dateStr);
  const holidays = contract.contractSellCalendarHolidays || [];
  if (ymd && holidays.some((h) => gregorianYmdsEqual(h.date, ymd))) {
    return {
      active: true,
      kind: 'public_holiday',
      publicHolidayWrap: Number(sell.publicHoliday ?? 1),
      applyMode: resolveContractFieldApplyMode(policy, 'sell', 'publicHoliday'),
    };
  }

  if (!ymd) return { active: false, kind: 'none' };

  const pattern = contract.contractSellWeeklyRestPattern || 'none';
  const sunday = Number(sell.sunday ?? 1);
  const sundayOt = Number(sell.sundayOt ?? sell.sunday ?? 1);

  if (isBangkokWeeklyRestDayYmd(ymd, pattern)) {
    return {
      active: true,
      kind: 'weekly_rest',
      weeklyNormalMult: sunday,
      weeklyOtMult: sundayOt,
      applyMode: resolveContractFieldApplyMode(policy, 'sell', 'sunday'),
      otApplyMode: resolveContractFieldApplyMode(policy, 'sell', 'sundayOt'),
    };
  }

  return { active: false, kind: 'none' };
}
