import type { DrugTestPanelConfig, WorkerDrugTest } from '@/lib/types';

export interface VitalThresholds {
  maxBodyTemperatureC: number;
  maxBloodPressureSystolic: number;
  maxBloodPressureDiastolic: number;
  maxAlcoholMgPercent: number;
}

export const DEFAULT_VITAL_THRESHOLDS: VitalThresholds = {
  maxBodyTemperatureC: 37.5,
  maxBloodPressureSystolic: 140,
  maxBloodPressureDiastolic: 90,
  maxAlcoholMgPercent: 0,
};

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function resolveVitalThresholds(
  panel?: Pick<
    DrugTestPanelConfig,
    'maxBodyTemperatureC' | 'maxBloodPressureSystolic' | 'maxBloodPressureDiastolic' | 'maxAlcoholMgPercent'
  > | null,
): VitalThresholds {
  return {
    maxBodyTemperatureC: positiveNumber(panel?.maxBodyTemperatureC, DEFAULT_VITAL_THRESHOLDS.maxBodyTemperatureC),
    maxBloodPressureSystolic: positiveNumber(
      panel?.maxBloodPressureSystolic,
      DEFAULT_VITAL_THRESHOLDS.maxBloodPressureSystolic,
    ),
    maxBloodPressureDiastolic: positiveNumber(
      panel?.maxBloodPressureDiastolic,
      DEFAULT_VITAL_THRESHOLDS.maxBloodPressureDiastolic,
    ),
    maxAlcoholMgPercent: positiveNumber(panel?.maxAlcoholMgPercent, DEFAULT_VITAL_THRESHOLDS.maxAlcoholMgPercent),
  };
}

export function vitalThresholdMessageTh(limits: VitalThresholds): string {
  return `ไม่ผ่านเมื่ออุณหภูมิถึง ${limits.maxBodyTemperatureC} °C, ความดันถึง ${limits.maxBloodPressureSystolic}/${limits.maxBloodPressureDiastolic} หรือแอลกอฮอล์เกิน ${limits.maxAlcoholMgPercent} mg%`;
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
  if (temp != null && temp >= limits.maxBodyTemperatureC) return false;
  if (sys != null && sys >= limits.maxBloodPressureSystolic) return false;
  if (dia != null && dia >= limits.maxBloodPressureDiastolic) return false;
  if (alc != null && alc > limits.maxAlcoholMgPercent) return false;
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
