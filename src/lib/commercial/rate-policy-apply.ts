/**
 * โหมดใช้ค่าใน rateMultiplierPolicy.sell / .cost — ทีละช่อง
 * - multiply (×): ยอด × ค่า
 * - add (+): ยอด + ค่า (บาท)
 * - fixed (F): ใช้ค่าในช่องเป็นยอดคงที่ (ไม่คูณ/บวกกับฐาน)
 *
 * Legacy: sellApplyMode / costApplyMode ระดับฝั่ง → fallback เมื่อยังไม่มีโหมดรายช่อง
 */

export type RatePolicyApplyMode = 'multiply' | 'add' | 'fixed';

export type RatePolicyFieldKey =
  | 'otAfterShift'
  | 'holiday'
  | 'publicHoliday'
  | 'sunday'
  | 'sundayOt'
  | 'standby'
  | 'brief'
  | 'preMob'
  | 'mobilization'
  | 'demobilization'
  | 'travel';

export type RatePolicyFieldModes = Partial<Record<RatePolicyFieldKey, RatePolicyApplyMode>>;

export const RATE_POLICY_FIELD_KEYS: RatePolicyFieldKey[] = [
  'otAfterShift',
  'holiday',
  'publicHoliday',
  'sunday',
  'sundayOt',
  'standby',
  'brief',
  'preMob',
  'mobilization',
  'demobilization',
  'travel',
];

export function resolveRatePolicyApplyMode(
  mode: RatePolicyApplyMode | undefined | null,
): RatePolicyApplyMode {
  if (mode === 'add' || mode === 'fixed') return mode;
  return 'multiply';
}

/** อ่านโหมดรายช่อง — fallback โหมดฝั่ง (legacy) แล้วจึง multiply */
export function resolveRatePolicyFieldMode(
  fieldModes: RatePolicyFieldModes | undefined | null,
  key: RatePolicyFieldKey,
  legacySideMode?: RatePolicyApplyMode | undefined | null,
): RatePolicyApplyMode {
  const fromField = fieldModes?.[key];
  if (fromField === 'add' || fromField === 'fixed' || fromField === 'multiply') {
    return fromField;
  }
  return resolveRatePolicyApplyMode(legacySideMode);
}

export function resolveContractFieldApplyMode(
  policy:
    | {
        sellFieldModes?: RatePolicyFieldModes;
        costFieldModes?: RatePolicyFieldModes;
        costLumpSumFieldModes?: RatePolicyFieldModes;
        sellApplyMode?: RatePolicyApplyMode;
        costApplyMode?: RatePolicyApplyMode;
        costLumpSumApplyMode?: RatePolicyApplyMode;
      }
    | undefined
    | null,
  side: 'sell' | 'cost' | 'costLumpSum',
  key: RatePolicyFieldKey,
): RatePolicyApplyMode {
  if (side === 'sell') {
    return resolveRatePolicyFieldMode(policy?.sellFieldModes, key, policy?.sellApplyMode);
  }
  if (side === 'costLumpSum') {
    return resolveRatePolicyFieldMode(
      policy?.costLumpSumFieldModes,
      key,
      policy?.costLumpSumApplyMode,
    );
  }
  return resolveRatePolicyFieldMode(policy?.costFieldModes, key, policy?.costApplyMode);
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
  const f = Number(factor);
  const m = resolveRatePolicyApplyMode(mode);
  if (m === 'fixed') {
    return Number.isFinite(f) ? round2(Math.max(0, f)) : 0;
  }
  const base = Number(baseAmount);
  if (!Number.isFinite(base) || base < 0) return 0;
  if (!Number.isFinite(f)) return round2(base);
  if (m === 'add') return round2(Math.max(0, base + f));
  return round2(Math.max(0, base * Math.max(0, f)));
}

/**
 * อัตรารายชม. (เช่น OT หลังกะ)
 * - multiply: base × factor
 * - add: base + factor
 * - fixed: factor
 */
export function applyRatePolicyToHourly(
  baseHourly: number,
  factor: number,
  mode: RatePolicyApplyMode | undefined | null,
): number {
  const base = Math.max(0, Number(baseHourly) || 0);
  const f = Number(factor);
  const m = resolveRatePolicyApplyMode(mode);
  if (m === 'fixed') return Number.isFinite(f) ? Math.max(0, f) : 0;
  if (!Number.isFinite(f)) return base;
  if (m === 'add') return Math.max(0, base + f);
  return Math.max(0, base * Math.max(0, f));
}

/**
 * สเกลอัตรารายชม. สำหรับวันหยุด — เฉพาะโหมดคูณ
 * (โหมด + / F ใช้ที่ระดับยอดวัน)
 */
export function applyRatePolicyToRestHourly(
  baseHourly: number,
  factor: number,
  mode: RatePolicyApplyMode | undefined | null,
): number {
  const m = resolveRatePolicyApplyMode(mode);
  if (m !== 'multiply') return Math.max(0, Number(baseHourly) || 0);
  return applyRatePolicyToHourly(baseHourly, factor, 'multiply');
}

/** ค่าบวกเพิ่มรายวันเมื่อโหมด add */
export function ratePolicyDayAddend(
  factor: number | undefined | null,
  mode: RatePolicyApplyMode | undefined | null,
): number {
  if (resolveRatePolicyApplyMode(mode) !== 'add') return 0;
  const f = Number(factor);
  return Number.isFinite(f) ? f : 0;
}

/** ค่าคงที่รายวันเมื่อโหมด fixed — null ถ้าไม่ใช่ fixed */
export function ratePolicyDayFixed(
  factor: number | undefined | null,
  mode: RatePolicyApplyMode | undefined | null,
): number | null {
  if (resolveRatePolicyApplyMode(mode) !== 'fixed') return null;
  const f = Number(factor);
  return Number.isFinite(f) ? Math.max(0, f) : 0;
}

export function defaultRatePolicyFieldModes(
  legacySideMode?: RatePolicyApplyMode | null,
): RatePolicyFieldModes {
  const m = resolveRatePolicyApplyMode(legacySideMode);
  const out: RatePolicyFieldModes = {};
  for (const k of RATE_POLICY_FIELD_KEYS) out[k] = m;
  return out;
}
