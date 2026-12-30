import type { DrugTestPanelConfig, WorkerDrugTest } from '@/lib/types';

export interface VitalThresholds {
  minBodyTemperatureC: number;
  maxBodyTemperatureC: number;
  minBloodPressureSystolic: number;
  maxBloodPressureSystolic: number;
  minBloodPressureDiastolic: number;
  maxBloodPressureDiastolic: number;
  minAlcoholMgPercent: number;
  maxAlcoholMgPercent: number;
}

export const DEFAULT_VITAL_THRESHOLDS: VitalThresholds = {
  minBodyTemperatureC: 35.5,
  maxBodyTemperatureC: 37.5,
  minBloodPressureSystolic: 90,
  maxBloodPressureSystolic: 140,
  minBloodPressureDiastolic: 60,
  maxBloodPressureDiastolic: 90,
  minAlcoholMgPercent: 0,
  maxAlcoholMgPercent: 0,
};

/** ช่วงที่รับกรอกได้ — ค่านอกช่วงนี้ถือว่าพิมพ์ผิด ไม่ใช่ผลตรวจ */
export const VITAL_INPUT_RANGES = {
  bodyTemperatureC: { min: 34, max: 42 },
  bloodPressureSystolic: { min: 60, max: 250 },
  bloodPressureDiastolic: { min: 40, max: 150 },
  alcoholMgPercent: { min: 0, max: 500 },
} as const;

type VitalPanelFields = Pick<
  DrugTestPanelConfig,
  | 'minBodyTemperatureC'
  | 'maxBodyTemperatureC'
  | 'minBloodPressureSystolic'
  | 'maxBloodPressureSystolic'
  | 'minBloodPressureDiastolic'
  | 'maxBloodPressureDiastolic'
  | 'minAlcoholMgPercent'
  | 'maxAlcoholMgPercent'
>;

function finiteNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function orderedPair(
  minRaw: unknown,
  maxRaw: unknown,
  fallbackMin: number,
  fallbackMax: number,
  allowEqual: boolean,
): { min: number; max: number } {
  const min = finiteNumber(minRaw, fallbackMin);
  const max = finiteNumber(maxRaw, fallbackMax);
  if (allowEqual ? min <= max : min < max) return { min, max };
  return { min: fallbackMin, max: fallbackMax };
}

export function resolveVitalThresholds(panel?: VitalPanelFields | null): VitalThresholds {
  const temp = orderedPair(
    panel?.minBodyTemperatureC,
    panel?.maxBodyTemperatureC,
    DEFAULT_VITAL_THRESHOLDS.minBodyTemperatureC,
    DEFAULT_VITAL_THRESHOLDS.maxBodyTemperatureC,
    false,
  );
  const sys = orderedPair(
    panel?.minBloodPressureSystolic,
    panel?.maxBloodPressureSystolic,
    DEFAULT_VITAL_THRESHOLDS.minBloodPressureSystolic,
    DEFAULT_VITAL_THRESHOLDS.maxBloodPressureSystolic,
    false,
  );
  const dia = orderedPair(
    panel?.minBloodPressureDiastolic,
    panel?.maxBloodPressureDiastolic,
    DEFAULT_VITAL_THRESHOLDS.minBloodPressureDiastolic,
    DEFAULT_VITAL_THRESHOLDS.maxBloodPressureDiastolic,
    false,
  );
  const alc = orderedPair(
    panel?.minAlcoholMgPercent,
    panel?.maxAlcoholMgPercent,
    DEFAULT_VITAL_THRESHOLDS.minAlcoholMgPercent,
    DEFAULT_VITAL_THRESHOLDS.maxAlcoholMgPercent,
    true,
  );
  return {
    minBodyTemperatureC: temp.min,
    maxBodyTemperatureC: temp.max,
    minBloodPressureSystolic: sys.min,
    maxBloodPressureSystolic: sys.max,
    minBloodPressureDiastolic: dia.min,
    maxBloodPressureDiastolic: dia.max,
    minAlcoholMgPercent: alc.min,
    maxAlcoholMgPercent: alc.max,
  };
}

export function vitalThresholdMessageTh(limits: VitalThresholds): string {
  return `ไม่ผ่านเมื่ออุณหภูมิต่ำกว่า ${limits.minBodyTemperatureC} หรือเกิน ${limits.maxBodyTemperatureC} °C, ความดันตัวบนต่ำกว่า ${limits.minBloodPressureSystolic} หรือเกิน ${limits.maxBloodPressureSystolic}, ความดันตัวล่างต่ำกว่า ${limits.minBloodPressureDiastolic} หรือเกิน ${limits.maxBloodPressureDiastolic} หรือแอลกอฮอล์เกิน ${limits.maxAlcoholMgPercent} mg%`;
}

export function vitalInputRangeMessageTh(): string {
  const t = VITAL_INPUT_RANGES.bodyTemperatureC;
  const s = VITAL_INPUT_RANGES.bloodPressureSystolic;
  const d = VITAL_INPUT_RANGES.bloodPressureDiastolic;
  const a = VITAL_INPUT_RANGES.alcoholMgPercent;
  return `กรอกอุณหภูมิ ${t.min}–${t.max} °C, ความดันตัวบน ${s.min}–${s.max}, ความดันตัวล่าง ${d.min}–${d.max} และแอลกอฮอล์ ${a.min}–${a.max} mg%`;
}

function outside(value: number, min: number, max: number): boolean {
  return value < min || value > max;
}

export function drugTestVitalsWithinInputRange(
  test: Pick<
    WorkerDrugTest,
    'bodyTemperatureC' | 'bloodPressureSystolic' | 'bloodPressureDiastolic' | 'alcoholMgPercent'
  >,
): boolean {
  const temp = test.bodyTemperatureC;
  const sys = test.bloodPressureSystolic;
  const dia = test.bloodPressureDiastolic;
  const alc = test.alcoholMgPercent;
  if (temp != null && outside(temp, VITAL_INPUT_RANGES.bodyTemperatureC.min, VITAL_INPUT_RANGES.bodyTemperatureC.max)) {
    return false;
  }
  if (sys != null && outside(sys, VITAL_INPUT_RANGES.bloodPressureSystolic.min, VITAL_INPUT_RANGES.bloodPressureSystolic.max)) {
    return false;
  }
  if (dia != null && outside(dia, VITAL_INPUT_RANGES.bloodPressureDiastolic.min, VITAL_INPUT_RANGES.bloodPressureDiastolic.max)) {
    return false;
  }
  if (alc != null && outside(alc, VITAL_INPUT_RANGES.alcoholMgPercent.min, VITAL_INPUT_RANGES.alcoholMgPercent.max)) {
    return false;
  }
  return true;
}

/** รายการเก่าที่ไม่มีค่าสุขภาพไม่ถูกตัดสินย้อนหลังจากเกณฑ์นี้ */
export function drugTestVitalsPass(
  test: Pick<
    WorkerDrugTest,
    'bodyTemperatureC' | 'bloodPressureSystolic' | 'bloodPressureDiastolic' | 'alcoholMgPercent'
  >,
  limits: VitalThresholds = DEFAULT_VITAL_THRESHOLDS,
): boolean {
  const temp = test.bodyTemperatureC;
  const sys = test.bloodPressureSystolic;
  const dia = test.bloodPressureDiastolic;
  const alc = test.alcoholMgPercent;
  if (temp == null && sys == null && dia == null && alc == null) return true;
  if (temp != null && (temp < limits.minBodyTemperatureC || temp > limits.maxBodyTemperatureC)) return false;
  if (sys != null && (sys < limits.minBloodPressureSystolic || sys > limits.maxBloodPressureSystolic)) return false;
  if (dia != null && (dia < limits.minBloodPressureDiastolic || dia > limits.maxBloodPressureDiastolic)) return false;
  if (alc != null && (alc < limits.minAlcoholMgPercent || alc > limits.maxAlcoholMgPercent)) return false;
  return true;
}

export function vitalsFailReason(
  test: Pick<
    WorkerDrugTest,
    'bodyTemperatureC' | 'bloodPressureSystolic' | 'bloodPressureDiastolic' | 'alcoholMgPercent'
  >,
  limits: VitalThresholds = DEFAULT_VITAL_THRESHOLDS,
): string | null {
  if (drugTestVitalsPass(test, limits)) return null;
  return vitalThresholdMessageTh(limits);
}
