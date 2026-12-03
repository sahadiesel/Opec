/**
 * โหมดใช้ค่าใน rateMultiplierPolicy.sell / .cost
 * - multiply: ยอด × ค่า (ค่าเริ่มต้น — พฤติกรรมเดิม)
 * - add: ยอด + ค่า (บาท) เช่น แรง 2000 + Sunday 200 = 2200
 *
 * หมายเหตุ: otAfterShift ยังใช้เป็นตัวคูณเสมอ (โครงสร้างแพ็ก 8+4 OT)
 */

export type RatePolicyApplyMode = 'multiply' | 'add';

export function resolveRatePolicyApplyMode(
  mode: RatePolicyApplyMode | undefined | null,
): RatePolicyApplyMode {
  return mode === 'add' ? 'add' : 'multiply';
}

function round2(n: number): number {
  return Math.round(Math.max(0, n) * 100) / 100;
}

/** ยอดรายวัน / ยอดครั้งเดียว */
export function applyRatePolicyToAmount(
  baseAmount: number,
  factor: number,
  mode: RatePolicyApplyMode | undefined | null,
): number {
  const base = Number(baseAmount);
  const f = Number(factor);
  if (!Number.isFinite(base) || base <= 0) return 0;
  if (!Number.isFinite(f)) return round2(base);
  if (resolveRatePolicyApplyMode(mode) === 'add') {
    return round2(base + f);
  }
  return round2(base * Math.max(0, f));
}

/**
 * อัตรารายชม. — โหมดบวกไม่สเกลรายชม. (บวกเป็นยอดวันแยก)
 * โหมดคูณ: hourly × factor
 */
export function applyRatePolicyToHourly(
  baseHourly: number,
  factor: number,
  mode: RatePolicyApplyMode | undefined | null,
): number {
  const base = Math.max(0, Number(baseHourly) || 0);
  const f = Number(factor);
  if (resolveRatePolicyApplyMode(mode) === 'add') return base;
  if (!Number.isFinite(f)) return base;
  return Math.max(0, base * Math.max(0, f));
}

/** ค่าบวกเพิ่มรายวันเมื่อโหมด add — ไม่ใช้กับโหมดคูณ */
export function ratePolicyDayAddend(
  factor: number | undefined | null,
  mode: RatePolicyApplyMode | undefined | null,
): number {
  if (resolveRatePolicyApplyMode(mode) !== 'add') return 0;
  const f = Number(factor);
  return Number.isFinite(f) ? f : 0;
}
