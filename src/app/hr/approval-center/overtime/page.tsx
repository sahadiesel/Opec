'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  writeBatch,
  limit,
} from 'firebase/firestore';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useAppUser } from '@/hooks/use-app-user';
import { useFirestore, useCollection, useMemoFirebase } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { canViewHrApprovalSubsection } from '@/lib/navigation/nav-access';
import {
  canApproveAttendanceCorrectionRequest,
  isPayrollOfficer,
  isSystemAdmin,
} from '@/lib/permissions';
import { isSimpleAdmin } from '@/lib/simple-tier-model';
import type { OfficeStaff, User } from '@/lib/types';
import type { AttendanceOvertimeRequestDoc } from '@/lib/attendance/types';
import { ATTENDANCE_OVERTIME_REQUESTS_COLLECTION } from '@/lib/attendance/constants';
import {
  formatAttendanceOvertimeDurationTh,
  formatAttendanceOvertimeHours,
} from '@/lib/attendance/overtime-display';
import {
  formatAttendanceHmRange,
  normalizeAttendanceHmInput,
} from '@/lib/attendance/overtime-time';
import { DEFAULT_MONTHLY_WORK_NORM, otHoursFromWorkNormHmRange } from '@/lib/hr/monthly-work-norm-policy';
import { monthlyWorkNormFromPolicyRecord } from '@/lib/payroll/office-payroll-period-deductions';
import { formatDateThaiBE } from '@/lib/date-thai';
import { loadPayrollPoliciesFromFirestore, resolvePayrollPoliciesForDate } from '@/lib/payroll/d8';
import {
  HR_OFFICE_ONSHORE_LABOR_POLICY_ID,
  HR_WORKER_GLOBAL_LABOR_POLICY_ID,
} from '@/lib/payroll/d8/hr-statutory-policy-ids';
import {
  computeOfficeOvertimePayForApprovedRequest,
  isOfficeRestOrHolidayDay,
} from '@/lib/payroll/office-overtime-pay';
import { validateOfficeOvertimeHmRange } from '@/lib/payroll/office-overtime-interval-pay';
import {
  officeOnshoreLaborContextFromPolicy,
  overlayOfficeMultipliersOnMonthlyWorkNorm,
  resolveOfficeOnshoreRestFromPolicies,
} from '@/lib/payroll/office-onshore-labor-policy';

export default function AttendanceOvertimeApprovalPage() {
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [approveRangeById, setApproveRangeById] = useState<
    Record<string, { start: string; end: string; hours: string }>
  >({});
  const [normByAsOf, setNormByAsOf] = useState<Record<string, ReturnType<typeof monthlyWorkNormFromPolicyRecord>>>({});
  const [laborCtxLoaded, setLaborCtxLoaded] = useState<ReturnType<typeof resolveOfficeOnshoreRestFromPolicies> | null>(
    null,
  );

  const approvalGate = useMemo(
    () =>
      !!currentUser &&
      canViewHrApprovalSubsection(currentUser as User, isSystemAdmin(currentUser) || isSimpleAdmin(currentUser)),
    [currentUser],
  );

  const canApprove = useMemo(() => canApproveAttendanceCorrectionRequest(currentUser), [currentUser]);

  const pendingQ = useMemoFirebase(
    () =>
      firestore && approvalGate
        ? query(
            collection(firestore, ATTENDANCE_OVERTIME_REQUESTS_COLLECTION),
            where('status', '==', 'PENDING_MANAGER_APPROVAL'),
            orderBy('requestedAt', 'desc'),
            limit(100),
          )
        : null,
    [firestore, approvalGate],
  );

  const { data: pendingRows, isLoading } = useCollection<AttendanceOvertimeRequestDoc>(pendingQ as any);

  useEffect(() => {
    if (!pendingRows?.length || !firestore) return;
    for (const row of pendingRows) {
      void loadNormForDate(row.workDateYmd);
    }
  }, [pendingRows, firestore]);

  useEffect(() => {
    if (!pendingRows?.length) return;
    const next: Record<string, { start: string; end: string; hours: string }> = {};
    for (const row of pendingRows) {
      next[row.id] = {
        start: row.requestedOtStartHm ?? '',
        end: row.requestedOtEndHm ?? '',
        hours: String(row.requestedOtHours ?? ''),
      };
    }
    setApproveRangeById(next);
  }, [pendingRows]);

  async function loadLaborContext() {
    if (!firestore || laborCtxLoaded) return laborCtxLoaded;
    const policies = await loadPayrollPoliciesFromFirestore(firestore);
    const laborRec = policies.find((p) => p.id === HR_WORKER_GLOBAL_LABOR_POLICY_ID) ?? null;
    const officeRec = policies.find((p) => p.id === HR_OFFICE_ONSHORE_LABOR_POLICY_ID) ?? null;
    const ctx = resolveOfficeOnshoreRestFromPolicies(officeRec, laborRec);
    setLaborCtxLoaded(ctx);
    return ctx;
  }

  async function loadNormForDate(asOfYmd: string) {
    if (!firestore || normByAsOf[asOfYmd]) return normByAsOf[asOfYmd];
    const policies = await loadPayrollPoliciesFromFirestore(firestore);
    const resolved = resolvePayrollPoliciesForDate(asOfYmd, policies, 'office');
    const officeRec = policies.find((p) => p.id === HR_OFFICE_ONSHORE_LABOR_POLICY_ID) ?? null;
    let norm = monthlyWorkNormFromPolicyRecord(resolved.monthlyWorkNorm);
    if (officeRec) {
      norm = overlayOfficeMultipliersOnMonthlyWorkNorm(
        norm,
        officeOnshoreLaborContextFromPolicy(officeRec).office,
      );
    }
    setNormByAsOf((prev) => ({ ...prev, [asOfYmd]: norm }));
    return norm;
  }

  const handleApprove = async (row: AttendanceOvertimeRequestDoc) => {
    if (!firestore || !currentUser || !canApprove) return;
    const draft = approveRangeById[row.id];
    const startRaw = draft?.start ?? row.requestedOtStartHm ?? '';
    const endRaw = draft?.end ?? row.requestedOtEndHm ?? '';
    const startHm = normalizeAttendanceHmInput(startRaw);
    const endHm = normalizeAttendanceHmInput(endRaw);
    const hasTimeRange = !!(startHm && endHm);
    let approvedHours = 0;

    if (hasTimeRange) {
      const norm = (await loadNormForDate(row.workDateYmd)) ?? monthlyWorkNormFromPolicyRecord(null);
      const rangeErr = validateOfficeOvertimeHmRange(startRaw, endRaw, norm);
      if (rangeErr) {
        toast({ variant: 'destructive', title: 'ช่วงเวลา OT ไม่ถูกต้อง', description: rangeErr });
        return;
      }
      const hours = otHoursFromWorkNormHmRange(startHm!, endHm!, norm);
      if (hours === null || hours <= 0) {
        toast({ variant: 'destructive', title: 'ช่วงเวลา OT ไม่ถูกต้อง', description: 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม' });
        return;
      }
      approvedHours = hours;
    } else {
      const hoursRaw = draft?.hours ?? String(row.requestedOtHours);
      approvedHours = Number(hoursRaw);
      if (!Number.isFinite(approvedHours) || approvedHours <= 0 || approvedHours > 24) {
        toast({ variant: 'destructive', title: 'ชั่วโมง OT ไม่ถูกต้อง', description: 'กรอก 0.25–24 ชม. หรือระบุช่วงเวลา' });
        return;
      }
    }

    setBusyId(row.id);
    try {
      let monthlySalary = 0;
      if (row.subjectType === 'office_staff') {
        const staffSnap = await getDoc(doc(firestore, 'office_staff', row.subjectId));
        if (staffSnap.exists()) {
          monthlySalary = Number((staffSnap.data() as OfficeStaff).monthlySalary) || 0;
        }
      }

      const norm = (await loadNormForDate(row.workDateYmd)) ?? monthlyWorkNormFromPolicyRecord(null);
      const laborCtx = (await loadLaborContext()) ?? resolveOfficeOnshoreRestFromPolicies(null, null);
      const isHoliday = isOfficeRestOrHolidayDay(
        row.workDateYmd,
        laborCtx.weeklyRestPattern,
        laborCtx.calendarHolidays,
      );
      const pay = computeOfficeOvertimePayForApprovedRequest(monthlySalary, norm, {
        workDateYmd: row.workDateYmd,
        approvedHours,
        approvedStartHm: hasTimeRange ? startHm : null,
        approvedEndHm: hasTimeRange ? endHm : null,
        isHoliday,
      });

      const amount = 'totalAmount' in pay ? pay.totalAmount : pay.amount;
      const hourlyRate = pay.hourlyRate;
      const multiplier = 'effectiveMultiplier' in pay ? pay.effectiveMultiplier : pay.multiplier;
      const payHours = 'totalHours' in pay ? pay.totalHours : pay.approvedHours;
      /** ชม.ที่บันทึก = ความยาวช่วงเวลา (หักพัก) — แยกจากชม.ที่ได้ค่าจ้างตาม A/B/C */
      const recordedHours =
        hasTimeRange && startHm && endHm
          ? (otHoursFromWorkNormHmRange(startHm, endHm, norm) ?? payHours)
          : payHours;
      const segments =
        'segments' in pay
          ? pay.segments.map((seg) => ({
              category: seg.category,
              startHm: seg.startHm,
              endHm: seg.endHm,
              hours: seg.hours,
              multiplier: seg.multiplier,
              amount: seg.amount,
              label: seg.label,
            }))
          : undefined;

      const now = Date.now();
      const batch = writeBatch(firestore);
      const reqRef = doc(firestore, ATTENDANCE_OVERTIME_REQUESTS_COLLECTION, row.id);
      batch.update(reqRef, {
        status: 'APPROVED',
        approvedOtHours: Math.round(recordedHours * 100) / 100,
        ...(hasTimeRange
          ? { approvedOtStartHm: startHm, approvedOtEndHm: endHm }
          : {}),
        monthlySalarySnapshot: pay.monthlySalary,
        hourlyRateSnapshot: hourlyRate,
        otMultiplierSnapshot: multiplier,
        otPayAmountSnapshot: amount,
        ...(segments ? { otPaySegmentsSnapshot: segments } : {}),
        reviewedByUid: currentUser.id,
        reviewedByName: currentUser.displayName || currentUser.email || currentUser.id,
        reviewedAt: now,
      });

      const priorApproved = await getDocs(
        query(
          collection(firestore, ATTENDANCE_OVERTIME_REQUESTS_COLLECTION),
          where('subjectKey', '==', row.subjectKey),
          where('workDateYmd', '==', row.workDateYmd),
          where('status', '==', 'APPROVED'),
          limit(20),
        ),
      );
      for (const snap of priorApproved.docs) {
        if (snap.id === row.id) continue;
        batch.update(snap.ref, {
          status: 'SUPERSEDED',
          reviewedByUid: currentUser.id,
          reviewedByName: currentUser.displayName || currentUser.email || currentUser.id,
          reviewedAt: now,
          rejectReason: `ถูกแทนที่ด้วยคำขอแก้ไข OT (${formatAttendanceOvertimeDurationTh(recordedHours)})`,
        });
      }

      await batch.commit();

      const segmentNote =
        segments && segments.length > 1
          ? ` · ${segments.map((s) => `${s.startHm}–${s.endHm}×${s.multiplier}`).join(', ')}`
          : '';
      toast({
        title: 'อนุมัติ OT แล้ว',
        description: hasTimeRange && startHm && endHm
          ? `${formatAttendanceHmRange(startHm, endHm)} · ${formatAttendanceOvertimeDurationTh(recordedHours)} · ประมาณ ${amount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท${segmentNote} (รวมในงวดเงินเดือนเมื่อคำนวณใหม่)`
          : `${formatAttendanceOvertimeDurationTh(recordedHours)} · ประมาณ ${amount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท (รวมในงวดเงินเดือนเมื่อคำนวณใหม่)`,
      });
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'อนุมัติไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusyId(null);
    }
  };

  const openReject = (id: string) => {
    setRejectTargetId(id);
    setRejectReason('');
    setRejectOpen(true);
  };

  const confirmReject = async () => {
    if (!firestore || !currentUser || !rejectTargetId || !canApprove) return;
    const rr = rejectReason.trim();
    if (rr.length < 2) {
      toast({ variant: 'destructive', title: 'ระบุเหตุผล', description: 'กรุณากรอกเหตุผลปฏิเสธ' });
      return;
    }
    setBusyId(rejectTargetId);
    try {
      const reqRef = doc(firestore, ATTENDANCE_OVERTIME_REQUESTS_COLLECTION, rejectTargetId);
      const batch = writeBatch(firestore);
      batch.update(reqRef, {
        status: 'REJECTED',
        reviewedByUid: currentUser.id,
        reviewedByName: currentUser.displayName || currentUser.email || currentUser.id,
        reviewedAt: Date.now(),
        rejectReason: rr,
      });
      await batch.commit();
      toast({ title: 'ปฏิเสธคำขอแล้ว' });
      setRejectOpen(false);
      setRejectTargetId(null);
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusyId(null);
    }
  };

  if (userLoading || !currentUser) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">กำลังโหลด…</div>
    );
  }

  if (!approvalGate) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="mx-auto max-w-lg py-20 text-center text-muted-foreground">ไม่มีสิทธิ์เข้าหน้านี้</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" asChild className="gap-1">
            <Link href="/hr/approval-center">
              <ArrowLeft className="h-4 w-4" />
              กลับศูนย์อนุมัติ
            </Link>
          </Button>
        </div>

        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">อนุมัติ OT (ล่วงเวลา)</h1>
          <p className="mt-2 text-sm text-muted-foreground max-w-2xl">
            คำขอจากฝ่ายเงินเดือน — ปรับช่วงเวลาที่อนุมัติได้ · ค่า OT แบ่งตามตัวคูณ A/B/C ใน HR Settings
          </p>
          {isPayrollOfficer(currentUser) && !canApprove ? (
            <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
              บทบาทของคุณส่งคำขอได้ที่หน้าสรุปลงเวลา — การอนุมัติเป็นหน้าที่ผู้จัดการ HR / ปฏิบัติการ
            </p>
          ) : null}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">คิวรออนุมัติ OT</CardTitle>
            <CardDescription>แสดงล่าสุด 100 รายการ</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading ? (
              <div className="flex justify-center py-10 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin" />
              </div>
            ) : !pendingRows?.length ? (
              <p className="text-sm text-muted-foreground py-6 text-center">ไม่มีคำขอ OT ที่รออนุมัติ</p>
            ) : (
              pendingRows.map((row) => {
                const draft = approveRangeById[row.id];
                const rowNorm = normByAsOf[row.workDateYmd] ?? DEFAULT_MONTHLY_WORK_NORM;
                const hasRequestedRange = !!(row.requestedOtStartHm && row.requestedOtEndHm);
                const computedHours =
                  draft?.start && draft?.end
                    ? otHoursFromWorkNormHmRange(
                        normalizeAttendanceHmInput(draft.start) ?? '',
                        normalizeAttendanceHmInput(draft.end) ?? '',
                        rowNorm,
                      )
                    : null;

                return (
                <div key={row.id} className="rounded-lg border bg-card p-4 space-y-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold">{row.subjectNameSnapshot}</div>
                      <div className="text-xs text-muted-foreground font-mono">{row.subjectKey}</div>
                      <div className="text-sm mt-1">
                        วันที่ {formatDateThaiBE(row.workDateYmd)} · งวด {row.payrollMonth}
                      </div>
                    </div>
                    <Badge variant="secondary">รออนุมัติ</Badge>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-md bg-muted/50 p-3 text-sm">
                      <div className="text-xs font-semibold text-muted-foreground">
                        {row.previousOtHours != null && Number(row.previousOtHours) > 0
                          ? 'ขอแก้ไข OT'
                          : 'ขอ OT'}
                      </div>
                      {hasRequestedRange ? (
                        <div className="font-mono text-lg font-bold">
                          {formatAttendanceHmRange(row.requestedOtStartHm!, row.requestedOtEndHm!)}
                          <span className="text-sm font-normal text-muted-foreground ml-2">
                            ({formatAttendanceOvertimeDurationTh(Number(row.requestedOtHours))})
                          </span>
                        </div>
                      ) : row.previousOtHours != null && Number(row.previousOtHours) > 0 ? (
                        <div className="font-mono text-lg font-bold">
                          {formatAttendanceOvertimeDurationTh(Number(row.previousOtHours))} →{' '}
                          {formatAttendanceOvertimeDurationTh(Number(row.requestedOtHours))}
                        </div>
                      ) : (
                        <div className="font-mono text-lg font-bold">
                          {formatAttendanceOvertimeDurationTh(Number(row.requestedOtHours))}
                        </div>
                      )}
                    </div>
                    <div className="space-y-2">
                      {hasRequestedRange || draft?.start || draft?.end ? (
                        <>
                          <Label className="text-xs">ช่วงเวลาที่อนุมัติ (แก้ไขได้)</Label>
                          <div className="grid grid-cols-2 gap-2">
                            <Input
                              type="time"
                              className="font-mono"
                              disabled={!canApprove || busyId === row.id}
                              value={draft?.start ?? ''}
                              onChange={(e) =>
                                setApproveRangeById((prev) => ({
                                  ...prev,
                                  [row.id]: {
                                    start: e.target.value,
                                    end: prev[row.id]?.end ?? '',
                                    hours: prev[row.id]?.hours ?? '',
                                  },
                                }))
                              }
                            />
                            <Input
                              type="time"
                              className="font-mono"
                              disabled={!canApprove || busyId === row.id}
                              value={draft?.end ?? ''}
                              onChange={(e) =>
                                setApproveRangeById((prev) => ({
                                  ...prev,
                                  [row.id]: {
                                    start: prev[row.id]?.start ?? '',
                                    end: e.target.value,
                                    hours: prev[row.id]?.hours ?? '',
                                  },
                                }))
                              }
                            />
                          </div>
                          {computedHours != null ? (
                            <p className="text-xs text-muted-foreground font-mono">
                              รวม {formatAttendanceOvertimeDurationTh(computedHours)}
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <Label htmlFor={`ot-approve-${row.id}`} className="text-xs">
                            ชั่วโมงที่อนุมัติ (คำขอเก่า — แก้ไขได้)
                          </Label>
                          <Input
                            id={`ot-approve-${row.id}`}
                            type="number"
                            min={0.25}
                            max={24}
                            step={0.25}
                            className="font-mono"
                            disabled={!canApprove || busyId === row.id}
                            value={draft?.hours ?? ''}
                            onChange={(e) =>
                              setApproveRangeById((prev) => ({
                                ...prev,
                                [row.id]: {
                                  start: prev[row.id]?.start ?? '',
                                  end: prev[row.id]?.end ?? '',
                                  hours: e.target.value,
                                },
                              }))
                            }
                          />
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-sm">
                    <span className="text-muted-foreground">เหตุผล: </span>
                    {row.reason}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    ผู้ขอ: {row.requestedByName || row.requestedByUid} ·{' '}
                    {new Date(row.requestedAt).toLocaleString('th-TH')}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      disabled={!canApprove || busyId === row.id}
                      onClick={() => void handleApprove(row)}
                    >
                      {busyId === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'อนุมัติ'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canApprove || busyId === row.id}
                      onClick={() => openReject(row.id)}
                    >
                      ปฏิเสธ
                    </Button>
                  </div>
                </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>ปฏิเสธคำขอ OT</DialogTitle>
            <DialogDescription>ระบุเหตุผลให้ฝ่ายเงินเดือนทราบ</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>
              ยกเลิก
            </Button>
            <Button variant="destructive" onClick={() => void confirmReject()} disabled={!!busyId}>
              ยืนยันปฏิเสธ
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
