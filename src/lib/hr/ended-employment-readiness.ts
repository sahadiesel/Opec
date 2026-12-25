import { employmentTenuresForWorker } from '@/lib/hr/employment-tenure';
import { employmentCycleHasEnded } from '@/lib/hr/registry-operable';
import type { Worker } from '@/lib/types';

/** ข้อความที่ระบบใส่ตอนปิดสัญญา */
export const CONTRACT_END_HOLD_NOTE = 'หมดสัญญาหรือสิ้นสุดการทำงาน';

type EmploymentReadyWorker = Pick<
  Worker,
  | 'workerStatus'
  | 'readinessManualHold'
  | 'readinessManualHoldReason'
  | 'readinessManualHoldReasonNote'
  | 'employmentEndDate'
  | 'employmentTenures'
  | 'startDate'
  | 'employmentEndReason'
  | 'employmentEndReasonNote'
  | 'payrollEngagementKind'
>;

export function isAutoContractEndHold(
  worker: Pick<Worker, 'readinessManualHold' | 'readinessManualHoldReasonNote'>,
): boolean {
  if (worker.readinessManualHold !== true) return false;
  return (worker.readinessManualHoldReasonNote || '').trim() === CONTRACT_END_HOLD_NOTE;
}

/**
 * แสดง NOT READY TO WORK เฉพาะคนที่ยังอยู่ในกำลังแรงงานและ HR ปิดสวิตช์
 * คนที่พ้นสภาพหรือหมดสัญญาแล้วใช้สถานะไม่พร้อมทำงานคู่กับ INACTIVE
 */
export function workerShowsNotReadyToWorkHold(
  worker: Pick<
    Worker,
    | 'readinessManualHold'
    | 'workerStatus'
    | 'employmentEndDate'
    | 'employmentTenures'
  >,
): boolean {
  if (worker.readinessManualHold !== true) return false;
  if (worker.workerStatus === 'INACTIVE' || worker.workerStatus === 'BLACKLISTED') return false;
  if (employmentCycleHasEnded(worker)) return false;
  return true;
}

/** สิ้นสุดสัญญา พ้นสภาพ หรือรอบล่าสุดไม่พร้อมทำงาน — ห้ามแสดง READY */
export function workerEmploymentNotReadyToWork(worker: EmploymentReadyWorker): boolean {
  if (worker.workerStatus === 'INACTIVE' || worker.workerStatus === 'BLACKLISTED') return true;
  if (employmentCycleHasEnded(worker)) return true;
  if (worker.readinessManualHold === true) return true;
  const latest = employmentTenuresForWorker(worker).at(-1);
  return latest?.readyToWork === false;
}

/** ลูกจ้างที่ยังต้องตามแก้ข้อมูลเงินเดือน — ไม่รวมคนพ้นสภาพ ไม่พร้อมทำงาน หรือหมดสัญญา */
export function workerNeedsActivePayrollFollowUp(
  worker: Pick<
    Worker,
    | 'workerStatus'
    | 'readinessManualHold'
    | 'employmentEndDate'
    | 'employmentTenures'
  >,
): boolean {
  if (worker.workerStatus === 'INACTIVE' || worker.workerStatus === 'BLACKLISTED') return false;
  if (employmentCycleHasEnded(worker)) return false;
  if (worker.readinessManualHold === true) return false;
  return true;
}

/**
 * หลังหมดสัญญา: ตั้ง INACTIVE เมื่อไม่มีงานเปิดอยู่ และคงสถานะไม่พร้อมทำงาน
 * คืน null ถ้าไม่ต้องเขียน
 */
export function endedEmploymentRegistryPatch(
  worker: EmploymentReadyWorker,
  assignedNow: boolean,
): Record<string, unknown> | null {
  if (worker.workerStatus === 'BLACKLISTED') return null;
  if (!employmentCycleHasEnded(worker)) return null;

  const patch: Record<string, unknown> = {};

  if (!assignedNow && worker.workerStatus !== 'INACTIVE') {
    patch.workerStatus = 'INACTIVE';
  }

  if (worker.readinessManualHold !== true) {
    patch.readinessManualHold = true;
    patch.readinessManualHoldReason = 'OTHER';
    patch.readinessManualHoldReasonNote = CONTRACT_END_HOLD_NOTE;
    patch.readinessManualHoldReasonAt = Date.now();
  }

  return Object.keys(patch).length > 0 ? patch : null;
}
