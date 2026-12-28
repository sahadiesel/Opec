import type { SafetyBoardingCheck, WorkerDrugTest } from '@/lib/types';
import {
  computeDrugTestRecordValidityStatus,
  drugTestExpiryYmdFromTestYmd,
  resolveDrugTestValidityDays,
  sortDrugTestsNewestFirst,
} from '@/lib/drug-test-panel';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import { checklistResultsPass } from '@/lib/safety/boarding-checklist';
import { drugTestVitalsPass, type VitalThresholds } from '@/lib/safety/vital-thresholds';

export type BoardingPersonStatus = 'passed' | 'retest' | 'needed';

export function drugTestPassesPreDeparture(test: WorkerDrugTest, vitalThresholds?: VitalThresholds): boolean {
  if (test.conclusion === 'fail') return false;
  if (!checklistResultsPass(test.prohibitedResults)) return false;
  if (!drugTestVitalsPass(test, vitalThresholds)) return false;
  if (test.conclusion === 'pass') return true;
  return test.result === 'negative';
}

function relevantBoardingTests(
  tests: WorkerDrugTest[],
  assignmentId: string,
  cycle: number,
): WorkerDrugTest[] {
  return sortDrugTestsNewestFirst(tests).filter(
    (test) =>
      (test.assignmentId === assignmentId && (test.mobCycleNumber || 1) === cycle) || !test.assignmentId,
  );
}

function boardingPassStillValid(
  test: WorkerDrugTest,
  validityDays: number,
  todayYmd: string,
  vitalThresholds?: VitalThresholds,
): boolean {
  if (!drugTestPassesPreDeparture(test, vitalThresholds)) return false;
  return computeDrugTestRecordValidityStatus(test, todayYmd, validityDays) === 'valid';
}

function legacyPassStillValid(
  check: SafetyBoardingCheck,
  validityDays: number,
  todayYmd: string,
): boolean {
  if (check.result !== 'pass') return false;
  const expiryYmd = drugTestExpiryYmdFromTestYmd(check.checkDate, validityDays);
  return Boolean(expiryYmd && todayYmd < expiryYmd);
}

/** สถานะรายชื่อก่อนขึ้นเรือ — ผลผ่านที่หมดอายุแล้วเป็นประวัติ ต้องตรวจใหม่ */
export function boardingPersonStatus(input: {
  assignmentId: string;
  cycle: number;
  tests: WorkerDrugTest[];
  legacyChecks?: SafetyBoardingCheck[] | null;
  validityDays?: number;
  todayYmd?: string;
  vitalThresholds?: VitalThresholds;
}): BoardingPersonStatus {
  const validityDays = resolveDrugTestValidityDays(input.validityDays);
  const todayYmd = input.todayYmd || thailandTodayYmd();
  const latest = relevantBoardingTests(input.tests, input.assignmentId, input.cycle)[0];

  if (latest) {
    if (boardingPassStillValid(latest, validityDays, todayYmd, input.vitalThresholds)) return 'passed';
    if (drugTestPassesPreDeparture(latest, input.vitalThresholds)) return 'retest';
    return 'needed';
  }

  const legacy = (input.legacyChecks ?? []).find(
    (check) =>
      check.assignmentId === input.assignmentId &&
      check.mobCycleNumber === input.cycle &&
      check.result === 'pass',
  );
  if (!legacy) return 'needed';
  return legacyPassStillValid(legacy, validityDays, todayYmd) ? 'passed' : 'retest';
}

export function boardingPersonStatusLabel(status: BoardingPersonStatus): string {
  if (status === 'passed') return 'ตรวจผ่านแล้ว';
  if (status === 'retest') return 'รอตรวจใหม่';
  return 'ยังไม่ผ่าน';
}
