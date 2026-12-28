import type { DrugTestPanelSubstance, SafetyBoardingCheck, WorkerDrugTest } from '@/lib/types';
import { boardingPersonStatus } from '@/lib/safety/boarding-check-status';
import type { VitalThresholds } from '@/lib/safety/vital-thresholds';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';

/** ผลของรอบงานนี้ หรือผลที่ไม่ได้ผูกงาน — แบบเดียวกับหน้าตรวจก่อนขึ้นเรือ */
export function drugTestsForMobCycle(
  tests: WorkerDrugTest[],
  assignmentId: string,
  cycle: number,
): WorkerDrugTest[] {
  return tests.filter(
    (test) =>
      (test.assignmentId === assignmentId && (test.mobCycleNumber || 1) === cycle) || !test.assignmentId,
  );
}

export function computeMobCycleDrugReady(input: {
  panelSubstances: DrugTestPanelSubstance[];
  tests: WorkerDrugTest[];
  assignmentId: string;
  cycle: number;
  validityDays?: number;
  legacyChecks?: SafetyBoardingCheck[] | null;
  vitalThresholds?: VitalThresholds;
  todayYmd?: string;
}): boolean {
  if (input.panelSubstances.length === 0) return true;
  const cycleTests = drugTestsForMobCycle(input.tests, input.assignmentId, input.cycle);
  return (
    boardingPersonStatus({
      assignmentId: input.assignmentId,
      cycle: input.cycle,
      tests: cycleTests,
      legacyChecks: input.legacyChecks,
      validityDays: input.validityDays,
      todayYmd: input.todayYmd || thailandTodayYmd(),
      vitalThresholds: input.vitalThresholds,
    }) === 'passed'
  );
}
