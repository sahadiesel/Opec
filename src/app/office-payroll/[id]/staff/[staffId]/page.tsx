'use client';

import { use, useCallback, useEffect, useMemo, useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Loader2,
  ArrowLeft,
  User as UserIcon,
  Building2,
  Lock,
  Info,
  ExternalLink,
  ShieldAlert,
  Plus,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PayslipDialog } from '@/components/payroll/payslip-dialog';
import { buildPayslipFromOfficeLine } from '@/lib/payroll/payslip-model';
import { useFirestore, useDoc, useMemoFirebase, useCollection } from '@/firebase';
import { collection, doc } from 'firebase/firestore';
import { OfficePayrollLine, OfficePayrollPitMode, OfficePayrollRun, User } from '@/lib/types';
import { formatDateTimeThaiBE, formatPayrollYearMonthMmYyyyThaiBE } from '@/lib/date-thai';
import { useAppUser } from '@/hooks/use-app-user';
import { canView } from '@/lib/permissions';
import { canApproveOfficePayrollAsManager } from '@/lib/permission-core';
import { useCompanyDocumentProfile } from '@/hooks/use-company-document-profile';
import { PayrollScopeTag } from '@/components/hr/payroll-scope-tag';
import { usePermissions } from '@/hooks/use-permissions';
import { useToast } from '@/hooks/use-toast';
import { PayrollService } from '@/lib/services/payroll-service';
import { pickOfficePayrollLineForStaff } from '@/lib/payroll/office-payroll-line-ids';
import { hrAllowanceTotal, snapshotDeductionLabel } from '@/lib/payroll/payslip-deduction-display';

const OFFICE_PAYROLL_LIST_HREF = '/office-payroll';
const OFFICE_PAYROLL_APPROVAL_HREF = '/hr/payroll-approval';

function officePayrollReturnHref(from: string | null | undefined, runId?: string): string {
  if (from === 'approval') {
    return runId
      ? `${OFFICE_PAYROLL_APPROVAL_HREF}?run=${encodeURIComponent(runId)}`
      : OFFICE_PAYROLL_APPROVAL_HREF;
  }
  return OFFICE_PAYROLL_LIST_HREF;
}

function withOfficePayrollFromQuery(path: string, from: string | null | undefined): string {
  if (from !== 'approval') return path;
  return path.includes('?') ? `${path}&from=approval` : `${path}?from=approval`;
}

function OfficePayrollStaffLinePageInner({
  params,
}: {
  params: Promise<{ id: string; staffId: string }>;
}) {
  const { id: runId, staffId: staffIdParam } = use(params);
  const staffId = decodeURIComponent(staffIdParam);
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromParam = searchParams.get('from');
  const runBackHref = withOfficePayrollFromQuery(`/office-payroll/${runId}`, fromParam);
  const listOrApprovalHref = officePayrollReturnHref(fromParam, runId);
  const { toast } = useToast();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { payroll, check } = usePermissions(currentUser);
  const firestore = useFirestore();
  const { profile: companyProfile } = useCompanyDocumentProfile();

  const isAuthorized = useMemo(
    () => canView(currentUser, 'office_payroll') || canApproveOfficePayrollAsManager(currentUser),
    [currentUser],
  );

  const runRef = useMemoFirebase(
    () => (firestore && isAuthorized ? doc(firestore, 'office_payroll_runs', runId) : null),
    [firestore, runId, isAuthorized],
  );
  const { data: run, isLoading: runLoading } = useDoc<OfficePayrollRun>(runRef as any);

  const linesQuery = useMemoFirebase(
    () =>
      firestore && isAuthorized
        ? collection(firestore, 'office_payroll_runs', runId, 'lines')
        : null,
    [firestore, isAuthorized, runId],
  );
  const { data: lineRows, isLoading: lineLoading } = useCollection<OfficePayrollLine>(linesQuery as any);
  const line = useMemo(() => pickOfficePayrollLineForStaff(lineRows, staffId), [lineRows, staffId]);

  const [allowanceRows, setAllowanceRows] = useState<Array<{ label: string; amount: string }>>([
    { label: '', amount: '' },
  ]);
  const [deductionRows, setDeductionRows] = useState<Array<{ label: string; amount: string }>>([
    { label: '', amount: '' },
  ]);
  const [adjNotes, setAdjNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [recalcOpen, setRecalcOpen] = useState(false);
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [deductSocialSecurity, setDeductSocialSecurity] = useState(true);
  const [pitMode, setPitMode] = useState<OfficePayrollPitMode>('SYSTEM');
  const [pitManualPercent, setPitManualPercent] = useState('');
  const [pitManualAmountBaht, setPitManualAmountBaht] = useState('');

  useEffect(() => {
    if (!line) {
      setAllowanceRows([{ label: '', amount: '' }]);
      setDeductionRows([{ label: '', amount: '' }]);
      setAdjNotes('');
      setDeductSocialSecurity(true);
      setPitMode('SYSTEM');
      setPitManualPercent('');
      setPitManualAmountBaht('');
      return;
    }
    const a = line.hrLineAdjustments?.allowanceItems?.length
      ? line.hrLineAdjustments.allowanceItems.map((x) => ({
          label: x.label,
          amount: String(x.amount),
        }))
      : [{ label: '', amount: '' }];
    const d = line.hrLineAdjustments?.deductionItems?.length
      ? line.hrLineAdjustments.deductionItems.map((x) => ({
          label: x.label,
          amount: String(x.amount),
        }))
      : [{ label: '', amount: '' }];
    setAllowanceRows(a);
    setDeductionRows(d);
    setAdjNotes(line.hrLineAdjustments?.notes?.trim() ? line.hrLineAdjustments.notes!.trim() : '');
    setDeductSocialSecurity(line.hrLineAdjustments?.deductSocialSecurity !== false);
    const pm = line.hrLineAdjustments?.pitMode ?? 'SYSTEM';
    setPitMode(pm);
    setPitManualPercent(pm === 'MANUAL_PERCENT' ? String(line.hrLineAdjustments?.pitManualPercent ?? '') : '');
    setPitManualAmountBaht(pm === 'MANUAL_AMOUNT' ? String(line.hrLineAdjustments?.pitManualAmountBaht ?? '') : '');
  }, [line]);

  const runBlockedForHrEditBool =
    run != null &&
    ['HR_REVIEW', 'HR_APPROVED', 'LOCKED', 'PAID', 'CANCELLED', 'FINANCE_APPROVED'].includes(
      run.status,
    );

  /** สิทธิ์แก้ — ใช้ทั้ง matrix edit_batch และ module edit (เดียวกับหน้ารายละเอียดงวด) */
  const canEditOfficePayroll = Boolean(
    firestore &&
      currentUser &&
      line &&
      run &&
      (payroll('payroll_office', 'edit_batch') || check('office_payroll', 'edit')),
  );
  const canSaveAdjustments = canEditOfficePayroll && !runBlockedForHrEditBool;

  const buildHrAdjustmentInput = useCallback(() => {
    const allowanceItems = allowanceRows
      .filter((r) => r.label.trim() && Number(r.amount) > 0)
      .map((r) => ({ label: r.label.trim(), amount: Number(r.amount) }));
    const deductionItems = deductionRows
      .filter((r) => r.label.trim() && Number(r.amount) > 0)
      .map((r) => ({ label: r.label.trim(), amount: Number(r.amount) }));
    return {
      allowanceItems,
      deductionItems,
      notes: adjNotes.trim() ? adjNotes.trim() : undefined,
      deductSocialSecurity,
      pitMode,
      pitManualPercent:
        pitMode === 'FLAT_3_PERCENT'
          ? 3
          : pitMode === 'MANUAL_PERCENT'
            ? Number(pitManualPercent) || 0
            : null,
      pitManualAmountBaht: pitMode === 'MANUAL_AMOUNT' ? Number(pitManualAmountBaht) || 0 : null,
    };
  }, [
    allowanceRows,
    deductionRows,
    adjNotes,
    deductSocialSecurity,
    pitMode,
    pitManualPercent,
    pitManualAmountBaht,
  ]);

  const handleSave = useCallback(async () => {
    if (!firestore || !currentUser || !line || !run || !canSaveAdjustments) return;
    setSaving(true);
    try {
      const svc = new PayrollService(firestore);
      await svc.applyOfficeLineHrAdjustments(
        runId,
        line.id,
        currentUser as User,
        buildHrAdjustmentInput(),
      );
      toast({
        title: 'บันทึกการปรับยอดแล้ว',
        description:
          'คำนวณ gross / ประกันสังคม / ภงด. / net ใหม่ตามการตั้งค่าและนโยบาย HR',
      });
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaving(false);
    }
  }, [
    firestore,
    currentUser,
    line,
    run,
    runId,
    canSaveAdjustments,
    buildHrAdjustmentInput,
    toast,
  ]);

  const handleRecalculateFromAttendance = useCallback(async () => {
    if (!firestore || !currentUser || !line || !canSaveAdjustments) return;
    setRecalcBusy(true);
    try {
      const svc = new PayrollService(firestore);
      /** บันทึกโหมดภงด./ปสง./รายรับ·หักในฟอร์มก่อน — ไม่เช่นนั้นคำนวณใหม่จะใช้ค่าเก่าในงวด */
      await svc.applyOfficeLineHrAdjustments(
        runId,
        line.id,
        currentUser as User,
        buildHrAdjustmentInput(),
      );
      await svc.recalculateOfficePayrollLinePreserveHrAdjustments(
        runId,
        staffId,
        currentUser as User,
      );
      setRecalcOpen(false);
      toast({
        title: 'คำนวณใหม่รายคนแล้ว',
        description:
          'บันทึกการตั้งค่าภงด./ปสง./รายรับ·หักจากฟอร์ม แล้วดึงเวลาสแกน / OT / ลา ณ ปัจจุบัน คำนวณฐาน·หักสาย·ภงด.·ปสง. ใหม่ (คนอื่นในงวดไม่เปลี่ยน)',
      });
      router.refresh();
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'คำนวณใหม่ไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRecalcBusy(false);
    }
  }, [
    firestore,
    currentUser,
    line,
    canSaveAdjustments,
    runId,
    staffId,
    buildHrAdjustmentInput,
    toast,
    router,
  ]);

  const slipModel = useMemo(
    () => (line && run ? buildPayslipFromOfficeLine(line, run, companyProfile ?? undefined) : null),
    [line, run, companyProfile],
  );

  if (userLoading || !currentUser) return null;

  if (!isAuthorized) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
          <ShieldAlert className="h-12 w-12 text-destructive opacity-50" />
          <h2 className="text-xl font-bold">ไม่มีสิทธิ์เข้าถึง</h2>
        </div>
      </AppShell>
    );
  }

  if (runLoading || lineLoading) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="flex min-h-[40vh] items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-primary" />
        </div>
      </AppShell>
    );
  }

  if (!run) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <p className="text-center text-muted-foreground py-20">ไม่พบงวดเงินเดือน</p>
        <div className="text-center">
          <Button variant="outline" onClick={() => router.push(listOrApprovalHref)}>
            {fromParam === 'approval' ? 'กลับหน้าอนุมัติ' : 'กลับรายการ'}
          </Button>
        </div>
      </AppShell>
    );
  }

  const isLocked = run.status === 'LOCKED';

  if (!line) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="max-w-lg mx-auto space-y-4 py-12 text-center">
          <p className="text-muted-foreground">ไม่พบรายการจ่ายของพนักงานนี้ในงวดนี้ หรือรหัสพนักงานไม่ตรง</p>
          <Button asChild>
            <Link href={runBackHref}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              กลับงวดเงินเดือน
            </Link>
          </Button>
        </div>
      </AppShell>
    );
  }

  const snap = line.d8Snapshot;
  const hrExtra = hrAllowanceTotal(line);
  const bundleNoHr =
    (line.allowance ?? 0) + (line.bonus ?? 0) + (line.overtimeAmount ?? 0) + (line.otherIncome ?? 0);
  const att = line.attendanceSummary;
  const contractBaseSalary =
    att?.preEmploymentDeductionAmount || att?.postEmploymentDeductionAmount
      ? Math.round(
          (line.baseSalary +
            (att.preEmploymentDeductionAmount ?? 0) +
            (att.postEmploymentDeductionAmount ?? 0)) *
            100,
        ) / 100
      : null;

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push(runBackHref)} aria-label="กลับงวด">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <PayrollScopeTag scope="office" showHint={false} />
            <h1 className="text-xl font-bold">รายละเอียดจ่ายเงินพนักงาน (รายคน)</h1>
            <p className="text-sm text-muted-foreground font-mono">
              {run.payrollRunNo} · {formatPayrollYearMonthMmYyyyThaiBE(run.payrollMonth)}
            </p>
          </div>
        </div>

        {isLocked && (
          <Alert>
            <Lock className="h-4 w-4" />
            <AlertTitle>งวดนี้ถูกล็อก</AlertTitle>
            <AlertDescription>แก้ไขรายเดิมผ่านคำขอแก้ไขพิเศษ (ถ้าเปิดใช้) — หน้านี้แสดง snapshot ตอนล็อก</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <UserIcon className="h-4 w-4" />
                ข้อมูลพนักงาน
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                <span className="font-bold text-primary">{line.staffName}</span>
              </p>
              <p className="text-muted-foreground flex items-start gap-1.5">
                <Building2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                {line.department} | {line.positionTitle}
              </p>
              <p className="text-xs font-mono text-muted-foreground">staffId: {line.staffId}</p>
              <Button variant="outline" size="sm" className="mt-2 gap-1" asChild>
                <Link href={`/office-staff/${line.staffId}`}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  ข้อมูลพนักงาน (Office Staff)
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">สลิป (งวดนี้)</CardTitle>
              <CardDescription>ดู/พิมพ์รายรับรายหักตาม line นี้</CardDescription>
            </CardHeader>
            <CardContent>
              {slipModel ? (
                <PayslipDialog model={slipModel} />
              ) : (
                <p className="text-sm text-muted-foreground">สร้างรูปแบบสลิปไม่สำเร็จ</p>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between space-y-0">
            <div className="space-y-1.5">
              <CardTitle>ยอดรายเดือน (งวด internal)</CardTitle>
              <CardDescription>ฐานและหัก ตามที่คำนวณ/capture บน line</CardDescription>
            </div>
            {canEditOfficePayroll ? (
              <div className="flex flex-col items-stretch sm:items-end gap-1 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!canSaveAdjustments}
                  title={
                    runBlockedForHrEditBool
                      ? `งวดสถานะ ${run.status} — ส่งกลับเป็น CALCULATED ก่อน`
                      : 'ดึงเวลาสแกน/OT/ลา แล้วคำนวณใหม่เฉพาะคนนี้'
                  }
                  onClick={() => setRecalcOpen(true)}
                >
                  <RefreshCw className="h-4 w-4 mr-2" />
                  คำนวณใหม่จากเวลา (คนนี้เท่านั้น)
                </Button>
                {runBlockedForHrEditBool ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-500 max-w-[16rem] sm:text-right leading-snug">
                    งวด{run.status === 'HR_REVIEW' ? 'รอผู้จัดการอนุมัติ' : `สถานะ ${run.status}`} —
                    ส่งกลับเป็น CALCULATED ก่อนจึงแก้/คำนวณใหม่ได้
                  </p>
                ) : null}
              </div>
            ) : null}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>รายการ</TableHead>
                  <TableHead className="text-right">จำนวน</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>ฐานเงินเดือน</TableCell>
                  <TableCell className="text-right tabular-nums">฿{line.baseSalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                </TableRow>
                {contractBaseSalary != null && contractBaseSalary !== line.baseSalary ? (
                  <TableRow>
                    <TableCell className="text-muted-foreground text-xs">
                      ฐานตามสัญญา (ก่อนหักวันก่อนเริ่มงาน
                      {att?.preEmploymentDays ? ` ${att.preEmploymentDays} วัน` : ''})
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground text-xs">
                      ฿{contractBaseSalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </TableCell>
                  </TableRow>
                ) : null}
                <TableRow>
                  <TableCell>เบี้ยเลี้ยง / โบนัส / โอที / รายได้อื่น (ถ้ามี)</TableCell>
                  <TableCell className="text-right tabular-nums">฿{bundleNoHr.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                </TableRow>
                {hrExtra > 0 ? (
                  <TableRow>
                    <TableCell>รายรับเพิ่ม (บันทึก HR)</TableCell>
                    <TableCell className="text-right tabular-nums text-primary">
                      ฿{hrExtra.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </TableCell>
                  </TableRow>
                ) : null}
                <TableRow>
                  <TableCell className="font-bold">Gross</TableCell>
                  <TableCell className="text-right font-bold tabular-nums">฿{line.grossPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="text-red-700">รวมหัก (PIT+SS+อื่น รวมใน d8)</TableCell>
                  <TableCell className="text-right text-red-700 tabular-nums">
                    -฿{line.deductions.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-bold text-primary">Net</TableCell>
                  <TableCell className="text-right font-black text-primary tabular-nums">
                    ฿{line.netPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground mt-3 flex items-start gap-1">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              Gross = ฐาน + รายได้เสริมบรรทัด + รายรับเพิ่ม (HR) — หักรวมรวมประกันสังคม ภงด. และหักตามนโยบาย/หักเพิ่มที่บันทึก
            </p>
          </CardContent>
        </Card>

        {snap && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Snapshot การคำนวณ (D8)</CardTitle>
              <CardDescription>
                อ้างอิง {snap.asOfDate} · {formatDateTimeThaiBE(snap.frozenAt)}
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm space-y-3">
              {snap.policiesApplied?.length ? (
                <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                  {snap.policiesApplied.map((p) => (
                    <li key={p.policyId + p.effectiveFrom}>
                      {p.policyName} ({p.kind})
                    </li>
                  ))}
                </ul>
              ) : null}
              {snap.earningsComponents?.pit_monthly_base_after_ss != null ? (
                <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs space-y-1">
                  <p className="font-medium text-foreground">ฐานภงด. (โหมดระบบ = HR Settings)</p>
                  <div className="flex justify-between gap-4">
                    <span className="text-muted-foreground">รายเดือนหลังหัก ปสง. (นำไป ×12)</span>
                    <span className="tabular-nums">
                      ฿{Number(snap.earningsComponents.pit_monthly_base_after_ss).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <p className="text-muted-foreground pt-1">
                    โหมดที่บันทึก: {line.hrLineAdjustments?.pitMode ?? 'SYSTEM'}
                    {line.hrLineAdjustments?.pitMode === 'FLAT_3_PERCENT'
                      ? ' (หัก 3%)'
                      : line.hrLineAdjustments?.pitMode === 'NONE'
                        ? ' (ไม่หัก)'
                        : ''}
                  </p>
                </div>
              ) : null}
              {snap.deductions && Object.keys(snap.deductions).length > 0 ? (
                <div>
                  <p className="font-medium mb-1">รายการหัก (ใน snapshot):</p>
                  <ul className="space-y-1">
                    {Object.entries(snap.deductions).map(([k, v]) => (
                      <li key={k} className="flex justify-between gap-4">
                        <span className="text-xs">{snapshotDeductionLabel(k, line)}</span>
                        <span className="tabular-nums">฿{Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}

        <p className="text-xs text-muted-foreground text-center">
          ลูกจ้างภาคสนาม: ใช้หน้า{' '}
          <Link className="text-primary underline" href="/payroll/batches">
            งวดจ่ายลูกจ้าง
          </Link>{' '}
          แล้วกดรายคนจากตาราง
        </p>

        <Card>
          <CardHeader>
            <CardTitle>ปรับยอด (รายรับเพิ่ม / หักเพิ่มเติม)</CardTitle>
            <CardDescription>
              รายรับเพิ่มรวมใน gross — ปสง. คิดจากฐานเงินเดือน — ภงด. โหมดระบบใช้สูตรเดียวกับหน้า HR Settings
              (ฐานรายเดือนหลังหัก ปสง. ×12) หรือเลือกหัก 3% / กำหนดเอง — หักเพิ่มเป็นรายการแยก
              {runBlockedForHrEditBool ? (
                <span className="block mt-1 text-amber-700 dark:text-amber-500">
                  งวดนี้ไม่เปิดให้แก้ไขการปรับยอด (ส่งอนุมัติผู้จัดการแล้ว / อนุมัติแล้ว / ล็อก / จ่ายแล้ว)
                </span>
              ) : null}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="rounded-lg border bg-muted/20 p-4 space-y-4">
              <div>
                <p className="font-semibold text-sm mb-2">ประกันสังคม</p>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={deductSocialSecurity}
                    onCheckedChange={(v) => setDeductSocialSecurity(v === true)}
                    disabled={!canSaveAdjustments}
                  />
                  <span>หักประกันสังคมในงวดนี้</span>
                </label>
                <p className="text-[11px] text-muted-foreground mt-1 pl-6">
                  ไม่ติ๊กเมื่อผู้รับเงินหักประกันสังคมกับบริษัทอื่นแล้ว
                </p>
              </div>
              <Separator />
              <div className="space-y-2">
                <p className="font-semibold text-sm">ภาษีหัก ณ ที่จ่าย (ภงด.)</p>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={pitMode !== 'NONE'}
                    onCheckedChange={(v) => {
                      if (v === true) {
                        setPitMode('SYSTEM');
                      } else {
                        setPitMode('NONE');
                        setPitManualPercent('');
                        setPitManualAmountBaht('');
                      }
                    }}
                    disabled={!canSaveAdjustments}
                  />
                  <span>หักภาษี ณ ที่จ่ายในงวดนี้</span>
                </label>
                <p className="text-[11px] text-muted-foreground pl-6">
                  ไม่ติ๊กเมื่อไม่ต้องหัก (เช่น ฝึกงานที่ยังไม่เข้าทำงานเต็มตัว)
                </p>
                {pitMode !== 'NONE' ? (
                  <div className="space-y-2 pl-6 pt-1">
                    <Select
                      value={pitMode}
                      onValueChange={(v) => {
                        const next = v as OfficePayrollPitMode;
                        setPitMode(next);
                        if (next === 'FLAT_3_PERCENT') {
                          setPitManualPercent('3');
                          setPitManualAmountBaht('');
                        } else if (next !== 'MANUAL_PERCENT') {
                          setPitManualPercent('');
                        }
                        if (next !== 'MANUAL_AMOUNT') {
                          setPitManualAmountBaht('');
                        }
                      }}
                      disabled={!canSaveAdjustments}
                    >
                      <SelectTrigger className="max-w-md">
                        <SelectValue placeholder="เลือกวิธีคำนวณภาษี" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="SYSTEM">คำนวณจากระบบ (นโยบาย HR / D8)</SelectItem>
                        <SelectItem value="FLAT_3_PERCENT">หัก 3% (เช่น ฝึกงาน)</SelectItem>
                        <SelectItem value="MANUAL_PERCENT">กำหนดเองเป็น % ของ Gross</SelectItem>
                        <SelectItem value="MANUAL_AMOUNT">กำหนดเองเป็นจำนวนเงิน (บาท)</SelectItem>
                      </SelectContent>
                    </Select>
                    {pitMode === 'SYSTEM' ? (
                      <p className="text-[11px] text-muted-foreground">
                        ตามหน้า HR Settings: (Gross หลังหักสาย/ขาด/ลา − ปสง.) ×12 → ลดหย่อนรายปี → ขั้นบันได ÷12
                        (เช่น Gross 34,825 → ภงด. ≈ 405.83)
                      </p>
                    ) : null}
                    {pitMode === 'FLAT_3_PERCENT' ? (
                      <p className="text-[11px] text-muted-foreground">
                        หัก 3% ของฐานรายได้หลังหักขาด/สาย/ลา (ก่อน ปสง.)
                      </p>
                    ) : null}
                    {pitMode === 'MANUAL_PERCENT' ? (
                      <div className="flex items-center gap-2 max-w-xs">
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step={0.01}
                          placeholder="เช่น 10"
                          value={pitManualPercent}
                          onChange={(e) => setPitManualPercent(e.target.value)}
                          disabled={!canSaveAdjustments}
                        />
                        <span className="text-sm text-muted-foreground">% ของ Gross</span>
                      </div>
                    ) : null}
                    {pitMode === 'MANUAL_AMOUNT' ? (
                      <div className="flex items-center gap-2 max-w-xs">
                        <Input
                          type="number"
                          min={0}
                          step={0.01}
                          placeholder="บาท"
                          value={pitManualAmountBaht}
                          onChange={(e) => setPitManualAmountBaht(e.target.value)}
                          disabled={!canSaveAdjustments}
                        />
                        <span className="text-sm text-muted-foreground">บาท</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            <Separator />

            <div className="space-y-3">
              <Label className="font-semibold">รายรับเพิ่ม (+)</Label>
              {allowanceRows.map((row, i) => (
                <div key={i} className="flex gap-2 items-end flex-wrap">
                  <div className="flex-1 min-w-[140px]">
                    <Input
                      placeholder="เช่น เบี้ยเลี้ยงพิเศษ โบนัสย่อย"
                      value={row.label}
                      onChange={(e) => {
                        const next = [...allowanceRows];
                        next[i] = { ...next[i], label: e.target.value };
                        setAllowanceRows(next);
                      }}
                      disabled={!canSaveAdjustments}
                    />
                  </div>
                  <div className="w-32">
                    <Input
                      type="number"
                      placeholder="บาท"
                      value={row.amount}
                      onChange={(e) => {
                        const next = [...allowanceRows];
                        next[i] = { ...next[i], amount: e.target.value };
                        setAllowanceRows(next);
                      }}
                      disabled={!canSaveAdjustments}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={!canSaveAdjustments}
                    onClick={() => setAllowanceRows((rows) => rows.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canSaveAdjustments}
                onClick={() => setAllowanceRows((r) => [...r, { label: '', amount: '' }])}
              >
                <Plus className="h-4 w-4 mr-1" /> เพิ่มรายการ
              </Button>
            </div>

            <Separator />

            <div className="space-y-3">
              <Label className="font-semibold">รายการหักเพิ่ม (นอกเหนือจาก SS / ภงด. อัตโนมัติ)</Label>
              {deductionRows.map((row, i) => (
                <div key={i} className="flex gap-2 items-end flex-wrap">
                  <div className="flex-1 min-w-[140px]">
                    <Input
                      placeholder="เช่น เงินกู้ ค่าปรับ"
                      value={row.label}
                      onChange={(e) => {
                        const next = [...deductionRows];
                        next[i] = { ...next[i], label: e.target.value };
                        setDeductionRows(next);
                      }}
                      disabled={!canSaveAdjustments}
                    />
                  </div>
                  <div className="w-32">
                    <Input
                      type="number"
                      placeholder="บาท"
                      value={row.amount}
                      onChange={(e) => {
                        const next = [...deductionRows];
                        next[i] = { ...next[i], amount: e.target.value };
                        setDeductionRows(next);
                      }}
                      disabled={!canSaveAdjustments}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={!canSaveAdjustments}
                    onClick={() => setDeductionRows((rows) => rows.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canSaveAdjustments}
                onClick={() => setDeductionRows((r) => [...r, { label: '', amount: '' }])}
              >
                <Plus className="h-4 w-4 mr-1" /> เพิ่มรายการหัก
              </Button>
            </div>

            <div className="space-y-2">
              <Label>หมายเหตุ</Label>
              <Textarea
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                disabled={!canSaveAdjustments}
                rows={2}
              />
            </div>

            <Button type="button" disabled={!canSaveAdjustments || saving} onClick={() => void handleSave()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              บันทึกการปรับยอด
            </Button>
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={recalcOpen} onOpenChange={setRecalcOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>คำนวณใหม่จากเวลา — เฉพาะคนนี้</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="text-sm text-muted-foreground space-y-2">
                <p>
                  ระบบจะ<strong className="text-foreground">บันทึกการตั้งค่าภงด. / ปสง. / รายรับ·หักจากฟอร์มนี้ก่อน</strong>{' '}
                  แล้วดึงเวลาสแกน / OT / ลา / หักสาย·ขาด ณ ปัจจุบัน มาคำนวณ Gross · ปสง. · ภงด. ใหม่
                </p>
                <p>
                  ถ้าเปลี่ยนโหมดภาษี (เช่น เป็นหัก 3%) ในฟอร์มด้านล่าง — กดยืนยันนี้จะใช้ค่านั้นทันที ไม่ต้องกดบันทึกแยกก่อน —{' '}
                  <strong className="text-foreground">ไม่กระทบ</strong> พนักงานคนอื่นในงวดเดียวกัน
                </p>
                <p className="text-xs opacity-90">
                  ถ้าต้องการคำนวณใหม่ทั้งงวด (และล้างรายการปรับยอดรายคน) ใช้ปุ่ม「คำนวณใหม่ (Refresh)」ที่หน้ารายการงวด
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={recalcBusy}>ยกเลิก</AlertDialogCancel>
            <Button type="button" disabled={recalcBusy} onClick={() => void handleRecalculateFromAttendance()}>
              {recalcBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              ยืนยันคำนวณใหม่
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}

export default function OfficePayrollStaffLinePage({
  params,
}: {
  params: Promise<{ id: string; staffId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">กำลังโหลด…</div>
      }
    >
      <OfficePayrollStaffLinePageInner params={params} />
    </Suspense>
  );
}
