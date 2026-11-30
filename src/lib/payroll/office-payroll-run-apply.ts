/**
 * สร้าง/ทับบรรทัดงวดเงินเดือนออฟฟิศ + อัปเดตยอดรวมบนเอกสารงวด — ใช้ร่วมหน้าสร้างงวดและปุ่มคำนวณรายละเอียด
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  OfficePayrollLine,
  OfficePayrollLineHrAdjustments,
  OfficePayrollPitMode,
  OfficePayrollRun,
  OfficeStaff,
  PayrollRunStatus,
} from '@/lib/types';
import {
  computeOfficePayrollLineD8,
  loadPayrollPoliciesFromFirestore,
  resolvePayrollPoliciesForDate,
  runStatusToD8Lifecycle,
  type ResolvedPayrollPolicies,
} from '@/lib/payroll/d8';
import { assertOfficeStaffListPayrollIdentityComplete } from '@/lib/payroll/office-staff-payroll-identity';
import { computeOfficePayrollPeriodAdjustments } from '@/lib/payroll/office-payroll-period-deductions';
import { resolveOfficePayrollEffectiveBaseSalary } from '@/lib/payroll/office-payroll-partial-month';
import { sumApprovedOfficeOvertimePayInPeriod, sumOfficeRestDayWorkedPayInPeriod } from '@/lib/payroll/office-overtime-pay';
import {
  loadOfficePayrollRunComputationContext,
  type OfficePayrollRunComputationContext,
} from '@/lib/payroll/office-payroll-run-context';
import {
  listScanAttendanceBlockersForOfficePayroll,
  scanAttendanceBlockersErrorMessage,
} from '@/lib/payroll/office-scan-attendance-readiness';
import { stripUndefinedForFirestore } from '@/lib/firestore/strip-undefined-for-firestore';
import { standardOfficePayrollLineDocId } from '@/lib/payroll/office-payroll-line-ids';
import {
  buildOfficeStaffSelfPayrollLineIndex,
  officeStaffSelfPayrollLineIndexRef,
} from '@/lib/payroll/self-payroll-line-index';
import { officeStaffEmploymentOverlapsYmdRange } from '@/lib/hr/office-staff-employed-in-period';
import {
  applyCashAdvanceRecoveryToOfficeD8Line,
  clearCashAdvanceRecoveriesForPayrollBatch,
  fetchOfficeStaffCashAdvancesPendingSalaryRecovery,
  linkCashAdvancesToPayrollRecoveryBatch,
} from '@/lib/payroll/cash-advance-recovery';

/** วันที่ 1 และวันสุดท้ายของเดือน (ปฏิทินเกรกอเรียน YYYY-MM-DD) */
export function getPayrollMonthPeriodBounds(yyyyMm: string): { payrollPeriodStart: string; payrollPeriodEnd: string } {
  const parts = yyyyMm.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  if (!y || !m || m < 1 || m > 12) {
    throw new Error(`Invalid payroll month: ${yyyyMm}`);
  }
  const payrollPeriodStart = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(y, m, 0);
  const d = String(last.getDate()).padStart(2, '0');
  const payrollPeriodEnd = `${y}-${String(m).padStart(2, '0')}-${d}`;
  return { payrollPeriodStart, payrollPeriodEnd };
}

/** พนักงานที่เข้างวด office มาตรฐาน (ไม่รวมผู้บริหาร / ไม่จ่ายผ่านงวดนี้)
 * INACTIVE/RESIGNED ยังเลือกจ่ายได้ถ้าช่วงงวดทับวันเริ่ม–วันสิ้นสุดงาน และยังไม่อยู่งวดอื่นของเดือนนั้น
 */
export function isOfficeStaffEligibleForStandardOfficeRun(
  s: OfficeStaff,
  period?: Pick<OfficePayrollRun, 'payrollPeriodStart' | 'payrollPeriodEnd'> | null,
): boolean {
  if (s.payrollBand === 'EXECUTIVE') return false;
  if (s.excludeFromPayrollRuns) return false;
  if (period?.payrollPeriodStart && period?.payrollPeriodEnd) {
    return officeStaffEmploymentOverlapsYmdRange(s, period.payrollPeriodStart, period.payrollPeriodEnd);
  }
  return true;
}

/**
 * พนักงานที่อยู่ในงวดอื่น (เดือนเดียวกัน) แล้ว — ห้ามเลือกซ้ำในงวดใหม่
 * นับทุกงวดที่ไม่ CANCELLED (รวม DRAFT ที่มีบรรทัดแล้ว)
 */
export async function getStaffIdsUsedInOtherRunsForSameMonth(
  firestore: Firestore,
  payrollMonth: string,
  excludeRunId: string | null,
): Promise<Set<string>> {
  const q = query(collection(firestore, 'office_payroll_runs'), where('payrollMonth', '==', payrollMonth));
  const snap = await getDocs(q);
  const out = new Set<string>();
  for (const d of snap.docs) {
    if (excludeRunId && d.id === excludeRunId) continue;
    const data = d.data() as { status?: string };
    if (data.status === 'CANCELLED') continue;
    const lineSnap = await getDocs(collection(firestore, 'office_payroll_runs', d.id, 'lines'));
    for (const ld of lineSnap.docs) {
      const line = ld.data() as { staffId?: string };
      if (line.staffId) out.add(line.staffId);
    }
  }
  return out;
}

async function deleteAllLinesForOfficeRun(firestore: Firestore, runId: string): Promise<void> {
  const linesCol = collection(firestore, 'office_payroll_runs', runId, 'lines');
  const snap = await getDocs(linesCol);
  let batch = writeBatch(firestore);
  let ops = 0;
  const flush = async () => {
    if (ops <= 0) return;
    await batch.commit();
    batch = writeBatch(firestore);
    ops = 0;
  };
  for (const lineDoc of snap.docs) {
    const line = lineDoc.data() as { staffId?: string };
    batch.delete(lineDoc.ref);
    ops++;
    if (line.staffId) {
      batch.delete(officeStaffSelfPayrollLineIndexRef(firestore, line.staffId, lineDoc.id));
      ops++;
    }
    if (ops >= 400) await flush();
  }
  await flush();
}

export interface ApplyOfficeRunLinesResult {
  staffCount: number;
  grossAmount: number;
  netAmount: number;
  totalAllowances: number;
  totalDeductions: number;
}

type OfficeStaffLineParts = {
  contractBaseSalary: number;
  allowance: number;
  bonus: number;
  overtimeAmount: number;
  restDayWorked: { days: number; amount: number };
  effectiveBaseSalary: number;
  payrollPreStatutoryDeductions: Array<{ code: string; amount: number }>;
  leaveSummary: OfficePayrollLine['leaveSummary'];
  attendanceSummary: OfficePayrollLine['attendanceSummary'];
};

/** คำนวณฐาน/OT/หักสาย·ขาด·ลา จากเวลาสแกน + นโยบาย ณ งวด — ยังไม่รวมรายรับ/หักเพิ่ม HR */
export function computeOfficeStaffLinePartsFromContext(
  staff: OfficeStaff,
  run: Pick<OfficePayrollRun, 'payrollPeriodStart' | 'payrollPeriodEnd'>,
  payrollCtx: OfficePayrollRunComputationContext,
): OfficeStaffLineParts {
  const contractBaseSalary = staff.monthlySalary || 0;
  const allowance = 0;
  const bonus = 0;

  const periodAdj = computeOfficePayrollPeriodAdjustments({
    staff,
    periodStart: run.payrollPeriodStart,
    periodEnd: run.payrollPeriodEnd,
    periodEndMs: payrollCtx.periodEndMs,
    leaveRequests: payrollCtx.leaveRequests,
    attendanceDayRows: payrollCtx.attendanceRowsByStaffId.get(staff.id) ?? [],
    attendancePunches: payrollCtx.punchesBySubjectKey.get(`office_staff:${staff.id}`) ?? [],
    leaveEntitlements: payrollCtx.leaveEntitlements,
    monthlyWorkNorm: payrollCtx.monthlyWorkNorm,
    weeklyRestPattern: payrollCtx.weeklyRestPattern,
    calendarHolidays: payrollCtx.calendarHolidays,
  });

  const overtimeAmount = sumApprovedOfficeOvertimePayInPeriod(
    staff.id,
    run.payrollPeriodStart,
    run.payrollPeriodEnd,
    payrollCtx.approvedOvertimeRequests,
    {
      monthlySalary: contractBaseSalary,
      monthlyWorkNorm: payrollCtx.monthlyWorkNorm,
      weeklyRestPattern: payrollCtx.weeklyRestPattern,
      calendarHolidays: payrollCtx.calendarHolidays,
    },
    {
      startYmd: staff.startDate,
      endYmd: staff.employmentEndDate,
    },
  );

  const restDayWorked = sumOfficeRestDayWorkedPayInPeriod(
    staff,
    run.payrollPeriodStart,
    run.payrollPeriodEnd,
    payrollCtx.attendanceRowsByStaffId.get(staff.id) ?? [],
    {
      monthlySalary: contractBaseSalary,
      monthlyWorkNorm: payrollCtx.monthlyWorkNorm,
      weeklyRestPattern: payrollCtx.weeklyRestPattern,
      calendarHolidays: payrollCtx.calendarHolidays,
      approvedOvertimeRequests: payrollCtx.approvedOvertimeRequests,
    },
  );

  const { effectiveBaseSalary, payrollPreStatutoryDeductions } = resolveOfficePayrollEffectiveBaseSalary(
    contractBaseSalary,
    periodAdj.preStatutoryDeductions,
  );

  const attendanceSummary = periodAdj.attendanceSummary
    ? {
        ...periodAdj.attendanceSummary,
        ...(restDayWorked.days > 0 || restDayWorked.amount > 0
          ? {
              restDayWorkedDays: restDayWorked.days,
              restDayWorkedPayAmount: restDayWorked.amount,
            }
          : {}),
      }
    : restDayWorked.days > 0 || restDayWorked.amount > 0
      ? {
          scanDeductionsApplied: false,
          lateMinutes: 0,
          scanAbsenceDays: 0,
          unpaidLeaveDays: 0,
          lateDeductionAmount: 0,
          scanAbsenceDeductionAmount: 0,
          unpaidLeaveDeductionAmount: 0,
          restDayWorkedDays: restDayWorked.days,
          restDayWorkedPayAmount: restDayWorked.amount,
        }
      : null;

  return {
    contractBaseSalary,
    allowance,
    bonus,
    overtimeAmount,
    restDayWorked,
    effectiveBaseSalary,
    payrollPreStatutoryDeductions,
    leaveSummary: periodAdj.leaveSummary.length ? periodAdj.leaveSummary : undefined,
    attendanceSummary,
  };
}

function resolveEnginePitMode(hr: OfficePayrollLineHrAdjustments | null | undefined): {
  pitMode: OfficePayrollPitMode;
  pitManualPercent?: number;
  pitManualAmountBaht?: number;
} {
  const pitMode: OfficePayrollPitMode = hr?.pitMode ?? 'SYSTEM';
  if (pitMode === 'FLAT_3_PERCENT') {
    return { pitMode: 'MANUAL_PERCENT', pitManualPercent: 3 };
  }
  if (pitMode === 'MANUAL_PERCENT') {
    return { pitMode, pitManualPercent: Number(hr?.pitManualPercent) || 0 };
  }
  if (pitMode === 'MANUAL_AMOUNT') {
    return { pitMode, pitManualAmountBaht: Number(hr?.pitManualAmountBaht) || 0 };
  }
  return { pitMode };
}

function d8FromOfficeStaffParts(
  asOf: string,
  officePolicies: ResolvedPayrollPolicies,
  parts: OfficeStaffLineParts,
  hr: OfficePayrollLineHrAdjustments | null | undefined,
) {
  const enginePit = resolveEnginePitMode(hr);
  return computeOfficePayrollLineD8({
    asOfDate: asOf,
    policies: officePolicies,
    baseSalary: parts.effectiveBaseSalary,
    allowance: parts.allowance,
    bonus: parts.bonus,
    overtimeAmount: parts.overtimeAmount,
    otherIncome: parts.restDayWorked.amount,
    hrAllowanceItems: hr?.allowanceItems ?? [],
    hrDeductionItems: hr?.deductionItems ?? [],
    preStatutoryDeductions: parts.payrollPreStatutoryDeductions,
    deductSocialSecurity: hr?.deductSocialSecurity !== false,
    pitMode: enginePit.pitMode,
    pitManualPercent: enginePit.pitManualPercent,
    pitManualAmountBaht: enginePit.pitManualAmountBaht,
  });
}

/**
 * คำนวณใหม่เฉพาะคนหนึ่งจากเวลาสแกน/OT/ลา ณ ปัจจุบัน
 * คง hrLineAdjustments (รายรับเพิ่ม / หักเพิ่ม / ติ๊ก ปสง. / โหมดภงด.) ไว้
 */
export async function recalculateOneOfficeRunLinePreserveHrAdjustments(
  firestore: Firestore,
  runId: string,
  staffId: string,
): Promise<{ grossPay: number; netPay: number }> {
  const runRef = doc(firestore, 'office_payroll_runs', runId);
  const runSnap = await getDoc(runRef);
  if (!runSnap.exists()) throw new Error('ไม่พบงวดเงินเดือน');
  const run = { id: runId, ...(runSnap.data() as OfficePayrollRun) };

  const blocked = [
    'HR_REVIEW',
    'HR_APPROVED',
    'LOCKED',
    'PAID',
    'CANCELLED',
    'FINANCE_APPROVED',
  ] as const;
  if ((blocked as readonly string[]).includes(run.status)) {
    throw new Error(
      'คำนวณใหม่รายคนได้เฉพาะก่อนส่งอนุมัติผู้จัดการ (สถานะ DRAFT / CALCULATED เท่านั้น)',
    );
  }

  const linesSnap = await getDocs(collection(firestore, 'office_payroll_runs', runId, 'lines'));
  const lineDoc = linesSnap.docs.find((d) => (d.data() as OfficePayrollLine).staffId === staffId);
  if (!lineDoc) throw new Error('ไม่พบบรรทัดจ่ายของพนักงานนี้ในงวด');
  const existingLine = { id: lineDoc.id, ...(lineDoc.data() as OfficePayrollLine) };
  const preservedHr = existingLine.hrLineAdjustments ?? null;

  const staffSnap = await getDoc(doc(firestore, 'office_staff', staffId));
  if (!staffSnap.exists()) throw new Error('ไม่พบข้อมูลพนักงานออฟฟิศ');
  const staff = { id: staffSnap.id, ...(staffSnap.data() as OfficeStaff) };

  const asOf = run.payrollPeriodEnd || `${run.payrollMonth}-28`;
  const policyRecords = await loadPayrollPoliciesFromFirestore(firestore);
  const officePolicies = resolvePayrollPoliciesForDate(asOf, policyRecords, 'office');
  const payrollCtx = await loadOfficePayrollRunComputationContext(firestore, run, policyRecords);

  const scanAttendanceBlockers = listScanAttendanceBlockersForOfficePayroll([staff], payrollCtx, run);
  if (scanAttendanceBlockers.length > 0) {
    throw new Error(scanAttendanceBlockersErrorMessage(scanAttendanceBlockers));
  }

  const parts = computeOfficeStaffLinePartsFromContext(staff, run, payrollCtx);
  const d8 = d8FromOfficeStaffParts(asOf, officePolicies, parts, preservedHr);

  const cashAdvanceRecovery = await fetchOfficeStaffCashAdvancesPendingSalaryRecovery(
    firestore,
    staff.id,
    run.payrollMonth,
    runId,
  );
  const withCashAdvance = applyCashAdvanceRecoveryToOfficeD8Line(d8, cashAdvanceRecovery);

  const now = Date.now();
  const updatedLine: OfficePayrollLine = {
    ...existingLine,
    officePayrollRunId: runId,
    payrollMonth: run.payrollMonth,
    ...(staff.linkedUserId?.trim() ? { subjectLinkedUserId: staff.linkedUserId.trim() } : {}),
    staffId: staff.id,
    staffName: staff.fullName,
    department: staff.department,
    positionTitle: staff.positionTitle,
    baseSalary: parts.effectiveBaseSalary,
    allowance: parts.allowance,
    bonus: parts.bonus,
    overtimeAmount: parts.overtimeAmount,
    otherIncome: parts.restDayWorked.amount,
    restDayWorkedAmount: parts.restDayWorked.amount > 0 ? parts.restDayWorked.amount : undefined,
    deductions: withCashAdvance.deductions,
    tax: d8.tax,
    socialSecurity: d8.socialSecurity,
    grossPay: d8.grossPay,
    netPay: withCashAdvance.netPay,
    d8Snapshot: withCashAdvance.snapshot,
    leaveSummary: parts.leaveSummary,
    attendanceSummary: parts.attendanceSummary,
    periodPreStatutoryDeductions: parts.payrollPreStatutoryDeductions.length
      ? parts.payrollPreStatutoryDeductions
      : undefined,
    hrLineAdjustments: preservedHr,
    updatedAt: now,
  };

  await setDoc(
    lineDoc.ref,
    stripUndefinedForFirestore({
      ...updatedLine,
      id: lineDoc.id,
      createdAt: existingLine.createdAt ?? now,
    }),
  );

  const linked = staff.linkedUserId?.trim();
  if (linked) {
    await setDoc(
      officeStaffSelfPayrollLineIndexRef(firestore, staff.id, lineDoc.id),
      buildOfficeStaffSelfPayrollLineIndex({ ...updatedLine, subjectLinkedUserId: linked }),
    );
  }

  let grossAmount = 0;
  let netAmount = 0;
  let totalDeductions = 0;
  let totalAllowances = 0;
  for (const d of linesSnap.docs) {
    const pl =
      d.id === lineDoc.id
        ? updatedLine
        : ({ id: d.id, ...(d.data() as OfficePayrollLine) } as OfficePayrollLine);
    grossAmount += Number(pl.grossPay) || 0;
    netAmount += Number(pl.netPay) || 0;
    totalDeductions += Number(pl.deductions) || 0;
    const hrAllow = (pl.hrLineAdjustments?.allowanceItems ?? []).reduce(
      (s, x) => s + (Number(x.amount) || 0),
      0,
    );
    totalAllowances += (Number(pl.allowance) || 0) + (Number(pl.bonus) || 0) + hrAllow;
  }
  await updateDoc(runRef, {
    grossAmount: Math.round(grossAmount * 100) / 100,
    netAmount: Math.round(netAmount * 100) / 100,
    totalDeductions: Math.round(totalDeductions * 100) / 100,
    totalAllowances: Math.round(totalAllowances * 100) / 100,
    updatedAt: now,
  });

  if (withCashAdvance.advanceIds.length > 0) {
    await linkCashAdvancesToPayrollRecoveryBatch(firestore, runId, withCashAdvance.advanceIds);
  }

  return { grossPay: d8.grossPay, netPay: withCashAdvance.netPay };
}

/**
 * ลบบรรทัดเดิมทั้งหมด แล้วเขียนบรรทัดใหม่จากรายชื่อพนักงาน + อัปเดตยอดบนงวด
 */
export async function applyStandardOfficeRunLines(
  firestore: Firestore,
  runId: string,
  run: Pick<OfficePayrollRun, 'payrollMonth' | 'payrollPeriodStart' | 'payrollPeriodEnd'>,
  staffList: OfficeStaff[],
  options: { newStatus?: PayrollRunStatus },
): Promise<ApplyOfficeRunLinesResult> {
  assertOfficeStaffListPayrollIdentityComplete(staffList);

  const asOf = run.payrollPeriodEnd || `${run.payrollMonth}-28`;
  const policyRecords = await loadPayrollPoliciesFromFirestore(firestore);
  const officePolicies = resolvePayrollPoliciesForDate(asOf, policyRecords, 'office');
  const payrollCtx = await loadOfficePayrollRunComputationContext(firestore, run, policyRecords);

  const scanAttendanceBlockers = listScanAttendanceBlockersForOfficePayroll(staffList, payrollCtx, run);
  if (scanAttendanceBlockers.length > 0) {
    throw new Error(scanAttendanceBlockersErrorMessage(scanAttendanceBlockers));
  }

  await clearCashAdvanceRecoveriesForPayrollBatch(firestore, runId);
  await deleteAllLinesForOfficeRun(firestore, runId);

  const linesCol = collection(firestore, 'office_payroll_runs', runId, 'lines');
  const batch = writeBatch(firestore);

  let totalGross = 0;
  let totalNet = 0;
  let totalAllowances = 0;
  let totalDeductions = 0;
  const advanceIdsToLink: string[] = [];

  for (const staff of staffList) {
    const lineId = standardOfficePayrollLineDocId(staff.staffCode, runId);
    const lineDoc = doc(linesCol, lineId);

    const parts = computeOfficeStaffLinePartsFromContext(staff, run, payrollCtx);
    const d8 = d8FromOfficeStaffParts(asOf, officePolicies, parts, null);

    const cashAdvanceRecovery = await fetchOfficeStaffCashAdvancesPendingSalaryRecovery(
      firestore,
      staff.id,
      run.payrollMonth,
    );
    const withCashAdvance = applyCashAdvanceRecoveryToOfficeD8Line(d8, cashAdvanceRecovery);
    if (withCashAdvance.advanceIds.length > 0) {
      advanceIdsToLink.push(...withCashAdvance.advanceIds);
    }

    const newLine: OfficePayrollLine = {
      id: lineId,
      officePayrollRunId: runId,
      payrollMonth: run.payrollMonth,
      ...(staff.linkedUserId?.trim() ? { subjectLinkedUserId: staff.linkedUserId.trim() } : {}),
      staffId: staff.id,
      staffName: staff.fullName,
      department: staff.department,
      positionTitle: staff.positionTitle,
      baseSalary: parts.effectiveBaseSalary,
      allowance: parts.allowance,
      bonus: parts.bonus,
      overtimeAmount: parts.overtimeAmount,
      otherIncome: parts.restDayWorked.amount,
      restDayWorkedAmount: parts.restDayWorked.amount > 0 ? parts.restDayWorked.amount : undefined,
      deductions: withCashAdvance.deductions,
      tax: d8.tax,
      socialSecurity: d8.socialSecurity,
      grossPay: d8.grossPay,
      netPay: withCashAdvance.netPay,
      d8Snapshot: withCashAdvance.snapshot,
      leaveSummary: parts.leaveSummary,
      attendanceSummary: parts.attendanceSummary,
      periodPreStatutoryDeductions: parts.payrollPreStatutoryDeductions.length
        ? parts.payrollPreStatutoryDeductions
        : undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    batch.set(lineDoc, stripUndefinedForFirestore(newLine));

    const linked = staff.linkedUserId?.trim();
    if (linked) {
      batch.set(
        officeStaffSelfPayrollLineIndexRef(firestore, staff.id, lineId),
        buildOfficeStaffSelfPayrollLineIndex({ ...newLine, subjectLinkedUserId: linked }),
      );
    }

    totalGross += d8.grossPay;
    totalNet += withCashAdvance.netPay;
    totalAllowances += parts.allowance + parts.bonus;
    totalDeductions += withCashAdvance.deductions;
  }

  const runRef = doc(firestore, 'office_payroll_runs', runId);
  const newStatus: PayrollRunStatus = options.newStatus ?? 'CALCULATED';
  batch.update(runRef, {
    status: newStatus,
    d8LifecycleStatus: runStatusToD8Lifecycle(newStatus),
    staffCount: staffList.length,
    grossAmount: totalGross,
    netAmount: totalNet,
    totalAllowances,
    totalDeductions,
    updatedAt: Date.now(),
  });

  await batch.commit();
  await linkCashAdvancesToPayrollRecoveryBatch(firestore, runId, advanceIdsToLink);

  return {
    staffCount: staffList.length,
    grossAmount: totalGross,
    netAmount: totalNet,
    totalAllowances,
    totalDeductions,
  };
}
