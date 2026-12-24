'use client';

import { useState, use, useMemo, useEffect, useRef, useCallback, Suspense } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { 
  ArrowLeft, 
  Coins, 
  Users, 
  Calendar, 
  Lock, 
  AlertCircle,
  AlertTriangle,
  CheckCircle2, 
  History,
  Calculator,
  ShieldCheck,
  Loader2,
  ChevronRight,
  TrendingUp,
  Info,
  XCircle,
  Clock,
  Building2,
  Briefcase,
  ShieldAlert,
  Printer,
} from 'lucide-react';
import { PayslipDialog } from '@/components/payroll/payslip-dialog';
import { buildPayslipFromOfficeLine } from '@/lib/payroll/payslip-model';
import { useFirestore, useDoc, useMemoFirebase, useCollection } from '@/firebase';
import { doc, collection, updateDoc, type DocumentData } from 'firebase/firestore';
import type { CompanyDocumentProfileForPayrollWht } from '@/lib/payroll/payroll-worker-wht-types';
import { OfficePayrollWhtSingleDialog } from '@/components/payroll/office-payroll-wht-single-dialog';
import { OfficePayrollWhtBatchDialog } from '@/components/payroll/office-payroll-wht-batch-dialog';
import { canPreviewOfficePayrollWht } from '@/lib/payroll/payroll-office-wht-permissions';
import { 
  OfficePayrollRun, 
  OfficePayrollLine, 
  User as AppUser, 
  PayrollRunStatus,
  OfficeStaff
} from '@/lib/types';
import { formatDateThaiBE, formatDateTimeThaiBE, formatPayrollYearMonthEnAbbrev } from '@/lib/date-thai';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';
import { PayrollScopeTag } from '@/components/hr/payroll-scope-tag';
import { useRouter, useSearchParams } from 'next/navigation';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { canView, canExecuteBankCashbookPayments } from '@/lib/permissions';
import { canApproveOfficePayrollAsManager, canSubmitOfficeRunForManagerReview } from '@/lib/permission-core';
import { submitOfficeRunForManagerReview } from '@/lib/payroll/office-submit-hr-review';
import { usePermissions } from '@/hooks/use-permissions';
import { Label } from '@/components/ui/label';
import { runStatusToD8Lifecycle } from '@/lib/payroll/d8';
import {
  applyStandardOfficeRunLines,
  isOfficeStaffEligibleForStandardOfficeRun,
} from '@/lib/payroll/office-payroll-run-apply';
import {
  loadOfficeScanAttendanceBlockersForRun,
  scanAttendanceBlockerSummaryTh,
  type OfficeScanAttendanceBlocker,
} from '@/lib/payroll/office-scan-attendance-readiness';
import {
  officeRunNeedsMyProfileIndexSync,
  syncOfficeRunMyProfileIndex,
} from '@/lib/payroll/sync-office-run-my-profile-index';
import { useAppUser } from '@/hooks/use-app-user';
import { useCompanyDocumentProfile } from '@/hooks/use-company-document-profile';
import {
  buildOfficePayrollLinesListPrintHtml,
  capOfficePayrollLinePrintRows,
} from '@/lib/documents/office-payroll-lines-list-print';
import { openStandardPrintWindow } from '@/lib/documents/standard-document-print';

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

function OfficePayrollDetailPageInner({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromParam = searchParams.get('from');
  const backHref = officePayrollReturnHref(fromParam, id);
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const isAuthorized = useMemo(() => canView(currentUser, 'office_payroll'), [currentUser]);
  const canOpenAccountingPayoutDetail = useMemo(
    () => canExecuteBankCashbookPayments(currentUser),
    [currentUser],
  );
  const { check } = usePermissions(currentUser);
  const canMutate = check('office_payroll', 'edit');

  const runRef = useMemoFirebase(() => (firestore && isAuthorized ? doc(firestore, 'office_payroll_runs', id) : null), [firestore, id, isAuthorized]);
  const { data: run, isLoading: isRunLoading } = useDoc<OfficePayrollRun>(runRef as any);

  const linesQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'office_payroll_runs', id, 'lines') : null), [firestore, id, isAuthorized]);
  const { data: lines, isLoading: isLinesLoading } = useCollection<OfficePayrollLine>(linesQuery as any);
  const { profile: companyProfile } = useCompanyDocumentProfile();

  const companyProfileWhtRef = useMemoFirebase(
    () => (firestore && isAuthorized ? doc(firestore, 'system', 'company_profile') : null),
    [firestore, isAuthorized],
  );
  const { data: companyProfileForWht } = useDoc<CompanyDocumentProfileForPayrollWht>(companyProfileWhtRef as any);

  const linesSorted = useMemo(() => {
    const list = [...(lines ?? [])];
    list.sort((a, b) =>
      (a.staffName || '').localeCompare(b.staffName || '', 'th', {
        sensitivity: 'base',
        numeric: true,
      }),
    );
    return list;
  }, [lines]);

  const officeWhtPeriodLabel = useMemo(() => {
    if (!run) return '';
    return `${run.payrollPeriodStart} → ${run.payrollPeriodEnd} (${run.payrollMonth})`;
  }, [run]);

  const canOfficeWhtPreview =
    !!run &&
    canPreviewOfficePayrollWht(currentUser as AppUser, run.status) &&
    linesSorted.length > 0;
  const officeWhtDisabledReason =
    linesSorted.length === 0
      ? 'ยังไม่มีรายการจ่ายในทะเบียนงวดนี้'
      : !run || !canPreviewOfficePayrollWht(currentUser as AppUser, run.status)
        ? 'งวดนี้ยังไม่พร้อมใบหัก ณ ที่จ่าย (ต้องคำนวณแล้ว)'
        : undefined;

  const isLocked = run?.status === 'LOCKED';

  const [isProcessing, setIsProcessing] = useState(false);
  const [listPrintBusy, setListPrintBusy] = useState(false);
  const [scanAttendanceBlockers, setScanAttendanceBlockers] = useState<OfficeScanAttendanceBlocker[]>([]);
  const [loadingScanAttendanceBlockers, setLoadingScanAttendanceBlockers] = useState(false);
  const autoMyProfileSyncDone = useRef(false);

  useEffect(() => {
    if (!firestore || !canMutate || !lines?.length || autoMyProfileSyncDone.current) return;
    if (!isLocked && !officeRunNeedsMyProfileIndexSync(lines)) return;
    autoMyProfileSyncDone.current = true;
    void syncOfficeRunMyProfileIndex(firestore, id, lines, 'office_payroll_runs', run?.payrollMonth)
      .then(({ synced, skipped }) => {
        if (synced > 0) {
          toast({
            title: 'อัปเดต My Profile แล้ว',
            description: `สร้าง index สลิป ${synced} รายการ${skipped ? ` (ข้าม ${skipped})` : ''}`,
          });
        }
      })
      .catch((e) => {
        autoMyProfileSyncDone.current = false;
        console.warn('[office-payroll] My Profile index sync failed', e);
      });
  }, [firestore, canMutate, lines, id, isLocked, toast, run?.payrollMonth]);

  const handlePrintSettlementList = useCallback(async () => {
    if (!run || linesSorted.length === 0) {
      toast({
        variant: 'destructive',
        title: 'ไม่มีรายการให้พิมพ์',
        description: 'ยังไม่มีบรรทัดจ่ายในงวดนี้ — คำนวณเงินเดือนก่อน',
      });
      return;
    }

    const fmtBaht = (n: number) => `฿${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    setListPrintBusy(true);
    try {
      const sourceRows = linesSorted.map((line) => ({
        staffName: line.staffName || '—',
        department: line.department || '—',
        positionTitle: line.positionTitle || '—',
        baseSalaryLabel: fmtBaht(line.baseSalary),
        grossLabel: fmtBaht(line.grossPay),
        deductionsLabel: `-${fmtBaht(line.deductions)}`,
        netLabel: fmtBaht(line.netPay),
      }));
      const { rows, truncated } = capOfficePayrollLinePrintRows(sourceRows);
      const generatedAt = new Date().toLocaleString('th-TH', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const body = buildOfficePayrollLinesListPrintHtml({
        runNo: run.payrollRunNo || run.id,
        payrollMonthLabel: formatPayrollYearMonthEnAbbrev(run.payrollMonth),
        runStatus: run.status,
        rows,
        staffCountLabel: String(run.staffCount),
        grossTotalLabel: fmtBaht(run.grossAmount),
        deductionsTotalLabel: fmtBaht(run.totalDeductions),
        netTotalLabel: fmtBaht(run.netAmount),
        generatedAt,
        printedBy: currentUser?.displayName,
        truncated,
      });
      const ok = await openStandardPrintWindow({
        windowTitle: 'Office-Payroll-Lines',
        suggestedFileName: `Office-Payroll-${run.payrollRunNo || run.id}`,
        bodyInnerHtml: body,
        htmlLang: 'th',
      });
      if (!ok) {
        toast({
          variant: 'destructive',
          title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
          description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
        });
      }
    } finally {
      setListPrintBusy(false);
    }
  }, [run, linesSorted, currentUser?.displayName, toast]);

  // STRICT ENFORCEMENT: Only from 'office_staff' collection
  const staffQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'office_staff') : null), [firestore, isAuthorized]);
  const { data: allStaff } = useCollection<OfficeStaff>(staffQuery as any);

  const staffListForPayroll = useMemo(() => {
    if (!allStaff) return [];
    if (lines && lines.length > 0) {
      const byId = new Map(allStaff.map((s) => [s.id, s]));
      const staffList: OfficeStaff[] = [];
      for (const line of lines) {
        const s = byId.get(line.staffId);
        if (s) staffList.push(s);
      }
      return staffList;
    }
    return allStaff.filter((s) => isOfficeStaffEligibleForStandardOfficeRun(s, run));
  }, [allStaff, lines]);

  useEffect(() => {
    if (!firestore || !run || staffListForPayroll.length === 0) {
      setScanAttendanceBlockers([]);
      return;
    }

    let cancelled = false;
    setLoadingScanAttendanceBlockers(true);
    void loadOfficeScanAttendanceBlockersForRun(firestore, run, staffListForPayroll)
      .then((blockers) => {
        if (!cancelled) setScanAttendanceBlockers(blockers);
      })
      .catch(() => {
        if (!cancelled) setScanAttendanceBlockers([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingScanAttendanceBlockers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [firestore, run, staffListForPayroll]);

  const canSubmitForReview = useMemo(
    () => Boolean(currentUser && canSubmitOfficeRunForManagerReview(currentUser) && canMutate),
    [currentUser, canMutate]
  );
  const canManagerApprove = useMemo(
    () => Boolean(currentUser && canApproveOfficePayrollAsManager(currentUser) && canMutate),
    [currentUser, canMutate]
  );

  const handleSubmitForReview = async () => {
    if (!firestore || !run || !currentUser) return;
    try {
      await submitOfficeRunForManagerReview(firestore, run.id, currentUser);
      toast({
        title: 'ส่งขออนุมัติแล้ว',
        description: `${run.payrollRunNo} → รอผู้จัดการ (ศูนย์อนุมัติ Payroll)`,
      });
    } catch (e) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'ส่งไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'ลองอีกครั้ง',
      });
    }
  };

  const handleUpdateStatus = async (newStatus: PayrollRunStatus) => {
    if (!firestore || !run || !runRef || !currentUser) return;
    const updateData: Record<string, unknown> = {
      status: newStatus,
      d8LifecycleStatus: runStatusToD8Lifecycle(newStatus),
      updatedAt: Date.now(),
    };

    if (newStatus === 'HR_REVIEW') {
      await handleSubmitForReview();
      return;
    }

    if (newStatus === 'HR_APPROVED') {
      updateData.managerApprovedBy = currentUser.displayName;
      updateData.managerApprovedAt = Date.now();
      updateData.hrApprovedBy = currentUser.displayName;
    }
    try {
      await updateDoc(runRef, updateData as DocumentData);
      toast({ title: 'อัปเดตสถานะสำเร็จ', description: `เปลี่ยนสถานะงวดเป็น ${newStatus}` });
    } catch (e) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'บันทึกสถานะงวดไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'ลองใหม่หรือตรวจสิทธิ์ Firestore',
      });
    }
  };

  const handleCalculate = async () => {
    if (!firestore || !run || !allStaff) return;
    if (scanAttendanceBlockers.length > 0) {
      toast({
        variant: 'destructive',
        title: 'การบันทึกเวลาจากการสแกนยังไม่ครบ',
        description: scanAttendanceBlockers.map(scanAttendanceBlockerSummaryTh).join('\n'),
      });
      return;
    }
    setIsProcessing(true);

    try {
      const staffList = staffListForPayroll;

      if (staffList.length === 0) {
        toast({
          variant: 'destructive',
          title: 'ไม่มีรายชื่อ',
          description: 'ยังไม่มีบรรทัดรายคน หรือไม่มีพนักงานที่พร้อมคำนวณ (ACTIVE / ไม่ใช่ executive / ไม่ถูกกันจากงวดนี้)',
        });
        return;
      }

      if (lines && lines.length > 0) {
        const byId = new Map(allStaff.map((s) => [s.id, s]));
        for (const line of lines) {
          if (!byId.get(line.staffId)) {
            toast({
              variant: 'destructive',
              title: 'ข้อมูลไม่สอดคล้อง',
              description: `ไม่พบทะเบียนพนักงาน: ${line.staffName} (${line.staffId})`,
            });
            return;
          }
        }
      }

      await applyStandardOfficeRunLines(firestore, id, run, staffList, { newStatus: 'CALCULATED' });
      toast({ title: "คำนวณยอดสำเร็จ", description: `ประมวลผลพนักงาน ${staffList.length} รายเรียบร้อยแล้ว` });
    } catch (e) {
      console.error(e);
      toast({ variant: "destructive", title: "Error", description: e instanceof Error ? e.message : "เกิดข้อผิดพลาดในการคำนวณ" });
    } finally {
      setIsProcessing(false);
    }
  };

  if (userLoading || !currentUser) return null;
  if (isRunLoading) {
    return <div className="flex items-center justify-center min-h-screen"><Loader2 className="h-12 w-12 text-primary animate-spin" /></div>;
  }

  if (!isAuthorized) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
          <ShieldAlert className="h-12 w-12 text-destructive opacity-50" />
          <h2 className="text-xl font-bold">ไม่มีสิทธิ์เข้าถึง (Access Restricted)</h2>
          <p className="text-muted-foreground">เฉพาะฝ่ายบริหารบุคคลและผู้จัดการฝ่ายการเงินเท่านั้นที่สามารถเข้าถึงข้อมูลรายละเอียดเงินเดือนได้</p>
        </div>
      </AppShell>
    );
  }

  if (!run) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="text-center py-20">
          <AlertCircle className="h-12 w-12 text-destructive mx-auto mb-4" />
          <h2 className="text-xl font-bold">ไม่พบข้อมูลใบลงเวลา</h2>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="max-w-[1600px] mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => router.push(backHref)} aria-label="กลับ">
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="space-y-2">
              <PayrollScopeTag scope="office" showHint={false} />
              <h1 className="text-2xl font-bold tracking-tight">รายละเอียดงวดจ่ายพนักงานออฟฟิศ</h1>
              <div className="text-sm text-muted-foreground flex items-center gap-2">
                <span className="font-mono font-bold text-primary">{run.payrollRunNo}</span>
                <Separator orientation="vertical" className="h-3" />
                <span>งวดเดือน: {formatPayrollYearMonthEnAbbrev(run.payrollMonth)}</span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {firestore && run ? (
              <OfficePayrollWhtBatchDialog
                firestore={firestore}
                run={run}
                linesSorted={linesSorted}
                periodLabel={officeWhtPeriodLabel}
                companyProfile={companyProfileForWht ?? null}
                currentUser={currentUser as AppUser}
                disabled={!canOfficeWhtPreview}
                disabledTitle={officeWhtDisabledReason}
              />
            ) : null}
            <Button variant="outline" size="sm" asChild className="gap-1">
              <Link href={`/office-payroll/${id}/print`}>
                <Printer className="h-4 w-4" />
                สลิปทั้งงวด
              </Link>
            </Button>
            <Badge variant={isLocked ? 'default' : 'outline'} className={isLocked ? 'bg-primary py-1.5 px-4' : 'py-1.5 px-4'}>
              {isLocked && <Lock className="h-3 w-3 mr-2" />}
              STATUS: {run.status}
            </Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Alert className="bg-blue-50 border-blue-200 text-blue-800 shadow-sm min-w-0 h-full">
            <ShieldAlert className="h-4 w-4 text-blue-600" />
            <AlertTitle className="font-bold text-sm">ระบบจ่ายเงินพนักงานภายใน (Internal Staff Payroll)</AlertTitle>
            <AlertDescription className="text-xs leading-snug">
              งวดนี้เฉพาะพนักงานที่ <b>ไม่ใช่ผู้บริหาร</b> (ผู้บริหารอยู่เมนูบัญชี) — หักภาษีประมาณการจากฐานรายได้รายเดือน × 12 หักลดหย่อน 60,000 บ./ปี แล้วใช้ขั้นบันได หาร 12 ต่อเดือน; ประกันสังคมตามเพดานใน HR settings
            </AlertDescription>
          </Alert>
          <Alert className="shadow-sm min-w-0 h-full">
            <Info className="h-4 w-4" />
            <AlertTitle className="font-bold text-sm">เฉพาะงวดนี้ (ไม่รวมงวดอื่นในเดือนเดียวกัน)</AlertTitle>
            <AlertDescription className="text-xs leading-snug">
              รายชื่อและยอดบนหน้านี้คือ <strong>งวด {run.payrollRunNo}</strong> เท่านั้น — หากมีหลายงวดแยกใน {formatPayrollYearMonthEnAbbrev(run.payrollMonth)} (
              {run.payrollMonth}) ให้ดูยอดรวมและรายชื่อ unique ทุกงวดได้ที่{' '}
              <Link className="font-medium underline" href={`/office-payroll/month/${encodeURIComponent(run.payrollMonth)}`}>
                มุมมองรวมรายเดือน
              </Link>
              หรือ <Link className="font-medium underline" href="/office-payroll">รายการงวดจ่าย</Link>
            </AlertDescription>
          </Alert>
        </div>
        {!canMutate && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertTitle>โหมดดูอย่างเดียว</AlertTitle>
            <AlertDescription>คุณมีสิทธิ์ดูข้อมูลนี้เท่านั้น การคำนวณและอนุมัติทำได้เฉพาะผู้มีสิทธิ์แก้ไขโมดูลเงินเดือนพนักงาน</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard
            title="จำนวนพนักงาน"
            value={`${run.staffCount} คน`}
            sub={`เฉพาะงวด ${run.payrollRunNo}`}
            icon={Users}
            colorClass="border-l-blue-600"
          />
          <StatCard
            title="ยอดจ่ายรวม (Gross)"
            value={`฿${run.grossAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            sub="Base + Allowances ของงวดนี้"
            icon={Calculator}
            colorClass="border-l-amber-500"
          />
          <StatCard
            title="หักภาษี/SSO"
            value={`฿${run.totalDeductions.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            sub="Statutory ของงวดนี้"
            icon={TrendingUp}
            colorClass="border-l-red-500"
          />
          <StatCard
            title="ยอดจ่ายสุทธิ (Net)"
            value={`฿${run.netAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            sub="Net ของงวดนี้"
            icon={Coins}
            colorClass="border-l-green-600"
          />
        </div>

        <Tabs defaultValue="lines" className="w-full">
          <TabsList className="grid grid-cols-5 w-full md:w-fit h-auto p-1 bg-muted/50">
            <TabsTrigger value="lines" className="gap-2 py-2 px-6">รายการเงินเดือน</TabsTrigger>
            <TabsTrigger value="summary" className="gap-2 py-2 px-6">สรุปยอด</TabsTrigger>
            <TabsTrigger value="approvals" className="gap-2 py-2 px-6">การอนุมัติ</TabsTrigger>
            <TabsTrigger value="details" className="gap-2 py-2 px-6">ข้อมูลงวด</TabsTrigger>
            <TabsTrigger value="history" className="gap-2 py-2 px-6">ประวัติ</TabsTrigger>
          </TabsList>

          <TabsContent value="lines" className="mt-6 space-y-6">
            {!isLocked && canMutate && (run.status === 'DRAFT' || run.status === 'CALCULATED') && (
              <>
                {loadingScanAttendanceBlockers && staffListForPayroll.length > 0 && (
                  <p className="text-sm text-muted-foreground flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> กำลังตรวจสอบการบันทึกเวลาจากการสแกน…
                  </p>
                )}
                {!loadingScanAttendanceBlockers && scanAttendanceBlockers.length > 0 && (
                  <Alert className="bg-amber-50 border-amber-300 dark:bg-amber-950/30 dark:border-amber-800">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertTitle className="font-bold">
                      การบันทึกเวลาจากการสแกนยังไม่ครบ — แก้ไขก่อนคำนวณเงินเดือน ({scanAttendanceBlockers.length} คน)
                    </AlertTitle>
                    <AlertDescription className="text-sm leading-snug space-y-1">
                      {scanAttendanceBlockers.map((b) => (
                        <p key={b.staff.id}>{scanAttendanceBlockerSummaryTh(b)}</p>
                      ))}
                      <p className="pt-1">
                        ไปที่{' '}
                        <Link href="/hr/attendance" className="underline font-semibold">
                          หน้าจัดการลงเวลา
                        </Link>{' '}
                        เพื่อขอแก้ไขเวลาให้ครบ (เข้างานและออกงาน)
                      </p>
                    </AlertDescription>
                  </Alert>
                )}
              </>
            )}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between border-b pb-4">
                <div>
                  <CardTitle className="text-lg">รายการจ่ายเงินพนักงานบริษัท (Internal Settlement)</CardTitle>
                  <CardDescription>รายชื่อและยอดเฉพาะงวด {run.payrollRunNo} — ไม่รวมงวดอื่นในเดือนเดียวกัน</CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {linesSorted.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10 gap-2"
                      disabled={listPrintBusy}
                      onClick={() => void handlePrintSettlementList()}
                    >
                      {listPrintBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Printer className="h-4 w-4" />
                      )}
                      พิมพ์รายการ
                    </Button>
                  )}
                  {!isLocked && canMutate && (run.status === 'DRAFT' || run.status === 'CALCULATED') && (
                    <Button
                      onClick={handleCalculate}
                      disabled={isProcessing || loadingScanAttendanceBlockers || scanAttendanceBlockers.length > 0}
                      className="bg-blue-600 hover:bg-blue-700"
                    >
                      {isProcessing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Calculator className="h-4 w-4 mr-2" />}
                      {run.status === 'DRAFT' ? 'คำนวณเงินเดือนพนักงาน' : 'คำนวณใหม่ (Refresh)'}
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <Table className="table-fixed w-full">
                  <TableHeader className="bg-muted/30">
                    <TableRow>
                      <TableHead className="h-10 w-[24%] px-3 py-2">พนักงาน & ตำแหน่ง</TableHead>
                      <TableHead className="h-10 w-[13%] px-3 py-2 text-center">ฐานเงินเดือน</TableHead>
                      <TableHead className="h-10 w-[13%] px-3 py-2 text-center">ยอดรวม (Gross)</TableHead>
                      <TableHead className="h-10 w-[13%] px-3 py-2 text-center">รายการหัก</TableHead>
                      <TableHead className="h-10 w-[13%] px-3 py-2 text-center font-bold">สุทธิ (Net)</TableHead>
                      <TableHead className="h-10 w-[8%] px-1 py-2 text-center">ใบหักฯ</TableHead>
                      <TableHead className="h-10 w-[8%] px-3 py-2 text-center">สลิป</TableHead>
                      <TableHead className="h-10 w-[8%] px-3 py-2 text-center">จัดการ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLinesLoading && (
                      <TableRow>
                        <TableCell colSpan={8} className="py-12 text-center text-muted-foreground">
                          <Loader2 className="h-6 w-6 inline animate-spin mr-2" />
                          กำลังโหลดรายการ…
                        </TableCell>
                      </TableRow>
                    )}
                    {!isLinesLoading &&
                      (lines ?? []).map((line) => {
                        const slipModel = buildPayslipFromOfficeLine(line, run, companyProfile ?? undefined);
                        return (
                          <TableRow key={line.id} className="hover:bg-muted/20">
                            <TableCell className="px-3 py-2.5 align-middle">
                              <div className="flex flex-col leading-tight">
                                <span className="font-bold text-sm text-primary">{line.staffName}</span>
                                <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                                  <Building2 className="h-2.5 w-2.5 shrink-0" /> {line.department} | {line.positionTitle}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="px-3 py-2.5 text-center align-middle tabular-nums">
                              <span className="text-sm font-medium">฿{line.baseSalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </TableCell>
                            <TableCell className="px-3 py-2.5 text-center align-middle tabular-nums font-medium">
                              ฿{line.grossPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </TableCell>
                            <TableCell className="px-3 py-2.5 text-center align-middle tabular-nums text-red-600">
                              -฿{line.deductions.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </TableCell>
                            <TableCell className="px-3 py-2.5 text-center align-middle tabular-nums font-black text-green-700">
                              ฿{line.netPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </TableCell>
                            <TableCell className="px-1 py-2.5 text-center align-middle">
                              <div className="flex justify-center">
                                {firestore && run ? (
                                  <OfficePayrollWhtSingleDialog
                                    firestore={firestore}
                                    run={run}
                                    line={line}
                                    periodLabel={officeWhtPeriodLabel}
                                    companyProfile={companyProfileForWht ?? null}
                                    currentUser={currentUser as AppUser}
                                    disabled={!canOfficeWhtPreview}
                                    disabledTitle={officeWhtDisabledReason}
                                  />
                                ) : (
                                  '—'
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="px-3 py-2.5 text-center align-middle">
                              <div className="flex justify-center">
                                <PayslipDialog model={slipModel} />
                              </div>
                            </TableCell>
                            <TableCell className="px-3 py-2.5 text-center align-middle">
                              <div className="flex justify-center">
                                <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="รายละเอียดรายคน">
                                <Link
                                  href={withOfficePayrollFromQuery(
                                    `/office-payroll/${id}/staff/${encodeURIComponent(line.staffId)}`,
                                    fromParam,
                                  )}
                                >
                                  <ChevronRight className="h-4 w-4" />
                                </Link>
                              </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    {!isLinesLoading && (!lines || lines.length === 0) && (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-20 text-muted-foreground italic">
                          ยังไม่มีข้อมูลรายการจ่ายเงิน กรุณากดปุ่ม &quot;คำนวณเงินเดือนพนักงาน&quot;
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="summary" className="mt-6 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>สรุปยอดรวม (งวดนี้เท่านั้น)</CardTitle>
                <CardDescription className="text-xs">
                  ยอดตามเอกสาร {run.payrollRunNo} — ดูรวมทุกงวดในเดือนได้ที่{' '}
                  <Link className="font-medium underline" href={`/office-payroll/month/${encodeURIComponent(run.payrollMonth)}`}>
                    มุมมองรวมรายเดือน
                  </Link>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <div className="flex justify-between border-b pb-2">
                      <span className="text-muted-foreground">ยอดเงินเดือนพื้นฐาน (Total Base Salary)</span>
                      <span className="font-bold">฿{(run.grossAmount - run.totalAllowances).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between border-b pb-2">
                      <span className="text-muted-foreground">รวมเบี้ยเลี้ยง/โบนัส (Total Allowances)</span>
                      <span className="font-bold">฿{run.totalAllowances.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between border-b pb-2 pt-2 bg-muted/20 px-2 rounded">
                      <span className="font-black text-primary">ยอดรวมก่อนหัก (Total Gross)</span>
                      <span className="font-black text-primary">฿{run.grossAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between border-b pb-2 text-red-600">
                      <span>รวมรายการหักทั้งหมด (Total Deductions)</span>
                      <span className="font-bold">฿{run.totalDeductions.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between border-b pb-2 pt-2 bg-green-50 px-2 rounded text-green-700">
                      <span className="font-black">ยอดจ่ายสุทธิ (Net Payable)</span>
                      <span className="font-black text-lg">฿{run.netAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="approvals" className="mt-6 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
              <Card className={run.status === 'CALCULATED' || run.status === 'HR_REVIEW' ? 'border-blue-500 bg-blue-50/20' : ''}>
                <CardHeader>
                  <CardTitle className="text-sm font-bold uppercase text-primary flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" /> 1. ฝ่ายเงินเดือน (เตรียมรายการ)
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1 text-sm text-muted-foreground">
                    {run.submittedForReviewBy ? (
                      <p>ส่งขออนุมัติโดย {run.submittedForReviewBy}</p>
                    ) : (
                      <p>รอส่งคิวอนุมัติ (หลังคำนวณ)</p>
                    )}
                    {run.submittedForReviewAt != null && (
                      <p className="text-xs tabular-nums">{formatDateTimeThaiBE(run.submittedForReviewAt)}</p>
                    )}
                  </div>
                  <Button
                    className="w-full bg-primary"
                    disabled={!canSubmitForReview || run.status !== 'CALCULATED'}
                    onClick={() => void handleUpdateStatus('HR_REVIEW')}
                  >
                    ส่งอนุมัติ
                  </Button>
                </CardContent>
              </Card>

              <Card className={run.status === 'HR_REVIEW' || run.status === 'HR_APPROVED' ? 'border-blue-500 bg-blue-50/20' : ''}>
                <CardHeader>
                  <CardTitle className="text-sm font-bold uppercase text-primary flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" /> 2. ผู้จัดการ (Ops / HR)
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center gap-2">
                    {run.managerApprovedBy || run.hrApprovedBy ? (
                      <CheckCircle2 className="text-green-600 h-4 w-4" />
                    ) : (
                      <Clock className="text-muted-foreground h-4 w-4" />
                    )}
                    <span className="text-sm">
                      {run.managerApprovedBy || run.hrApprovedBy
                        ? `อนุมัติโดย ${run.managerApprovedBy || run.hrApprovedBy}`
                        : 'รอผู้จัดการอนุมัติ (หน้านี้หรือศูนย์อนุมัติ)'}
                    </span>
                  </div>
                  {run.managerApprovedAt != null && (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {formatDateTimeThaiBE(run.managerApprovedAt)}
                    </p>
                  )}
                  <Button
                    className="w-full"
                    variant="default"
                    disabled={!canManagerApprove || run.status !== 'HR_REVIEW'}
                    onClick={() => void handleUpdateStatus('HR_APPROVED')}
                  >
                    อนุมัติ
                  </Button>
                </CardContent>
              </Card>

              <Card className={run.status === 'HR_APPROVED' || run.status === 'FINANCE_APPROVED' || isLocked ? 'border-blue-500 bg-blue-50/20' : ''}>
                <CardHeader>
                  <CardTitle className="text-sm font-bold uppercase text-primary flex items-center gap-2">
                    <Coins className="h-4 w-4" /> 3. ฝ่ายบัญชี (ตัดจ่าย · cashbook · ล็อก)
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    ขั้นตอนการเงินไม่อยู่ในหน้า HR อีกต่อไป — หลังผู้จัดการอนุมัติแล้ว ฝ่ายบัญชีเปิดเมนู{' '}
                    <b>บัญชี → พนักงานออฟฟิศ (ตัดจ่าย)</b> เลือกบัญชีตัดยอด บันทึก cashbook และล็อกงวด
                  </p>
                  <div className="text-sm space-y-1">
                    <p>
                      สถานะการเงิน:{' '}
                      {run.financeApprovedBy ? (
                        <span className="font-medium text-foreground">อนุมัติ/จ่าย {run.financeApprovedBy}</span>
                      ) : (
                        <span>รอฝ่ายบัญชีดำเนินการ</span>
                      )}
                    </p>
                    {isLocked ? (
                      <p className="text-xs text-muted-foreground">ล็อกงวดแล้ว — {formatDateThaiBE(run.lockedAt!)}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">ล็อกงวด: ทำที่หน้าบัญชีหลังจ่ายแล้ว</p>
                    )}
                  </div>
                  {['HR_APPROVED', 'FINANCE_APPROVED', 'LOCKED', 'PAID'].includes(run.status) ? (
                    canOpenAccountingPayoutDetail ? (
                      <Button className="w-full" variant="default" asChild>
                        <Link href={`/accounting/office-payroll/${id}`}>เปิดหน้าทำจ่าย (บัญชี)</Link>
                      </Button>
                    ) : (
                      <Button className="w-full" variant="outline" disabled>
                        เปิดหน้าทำจ่าย (บัญชี) — เฉพาะผู้จัดการบัญชี
                      </Button>
                    )
                  ) : (
                    <Button className="w-full" variant="outline" disabled>
                      เปิดหน้าทำจ่าย (บัญชี) — หลังผู้จัดการอนุมัติ
                    </Button>
                  )}
                </CardContent>
              </Card>
            </div>
            <p className="text-xs text-muted-foreground text-center">
              ศูนย์อนุมัติ: <Link className="underline font-medium" href="/hr/payroll-approval">/hr/payroll-approval</Link> (Office tab)
            </p>
          </TabsContent>

          <TabsContent value="details" className="mt-6 space-y-6">
            <Card>
              <CardHeader><CardTitle>ข้อมูลพื้นฐานของงวด (Run Info)</CardTitle></CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-1">
                    <Label className="text-xs uppercase text-muted-foreground">เลขที่งวด:</Label>
                    <p className="font-bold">{run.payrollRunNo}</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs uppercase text-muted-foreground">ประจำเดือน:</Label>
                    <p className="font-bold">{formatPayrollYearMonthEnAbbrev(run.payrollMonth)}</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs uppercase text-muted-foreground">วันที่เริ่มงวด:</Label>
                    <p className="font-bold">{run.payrollPeriodStart}</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs uppercase text-muted-foreground">วันที่สิ้นงวด:</Label>
                    <p className="font-bold">{run.payrollPeriodEnd}</p>
                  </div>
                </div>
                <Separator />
                <div className="space-y-2">
                  <Label>หมายเหตุงวดการจ่าย:</Label>
                  <p className="text-sm italic">{run.notes || 'ไม่มีหมายเหตุ'}</p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="history" className="mt-6 space-y-6">
            <Card>
              <CardHeader><CardTitle className="text-lg flex items-center gap-2"><History className="h-5 w-5" /> ประวัติกิจกรรม (Run History)</CardTitle></CardHeader>
              <CardContent>
                <div className="space-y-6 text-sm">
                  <div className="flex gap-4 border-l-2 border-primary/20 pl-4 relative pb-4">
                    <div className="absolute -left-[9px] top-0 h-4 w-4 rounded-full bg-primary" />
                    <div>
                      <p className="font-bold uppercase">STATUS: {run.status}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTimeThaiBE(run.updatedAt)}</p>
                      <p className="text-xs mt-1">Current processing stage</p>
                    </div>
                  </div>
                  <div className="flex gap-4 border-l-2 border-primary/20 pl-4 relative">
                    <div className="absolute -left-[9px] top-0 h-4 w-4 rounded-full bg-slate-300" />
                    <div>
                      <p className="font-bold uppercase text-muted-foreground">RUN CREATED</p>
                      <p className="text-xs text-muted-foreground">{formatDateTimeThaiBE(run.createdAt)}</p>
                      <p className="text-xs mt-1">Initial draft established</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <div className="flex justify-between items-center bg-primary/5 p-6 rounded-lg border border-dashed border-primary/30">
          <div className="flex items-center gap-3">
            <Info className="h-6 w-6 text-primary" />
            <div className="space-y-0.5">
              <p className="font-bold text-primary flex items-center gap-2">คำแนะนำขั้นตอนถัดไป (Workflow Process)</p>
              <p className="text-sm text-muted-foreground">
                {run.status === 'DRAFT' && "ขั้นตอนถัดไป: ฝ่ายเงินเดือนกดคำนวณเงินเดือนจากฐานข้อมูล Office Staff"}
                {run.status === 'CALCULATED' && "ขั้นตอนถัดไป: ฝ่ายเงินเดือนกด «ส่งอนุมัติ» เพื่อส่งคิวให้ผู้จัดการ (หรือศูนย์อนุมัติ)"}
                {run.status === 'HR_REVIEW' && "ขั้นตอนถัดไป: ผู้จัดการ (Ops/HR) อนุมัติรายการ หรือกดอนุมัติในศูนย์อนุมัติ"}
                {run.status === 'HR_APPROVED' &&
                  'ขั้นตอนถัดไป: ฝ่ายบัญชีทำจ่ายที่เมนู «พนักงานออฟฟิศ (ตัดจ่าย)» — เลือกบัญชีตัดยอดและลง cashbook'}
                {run.status === 'FINANCE_APPROVED' &&
                  'ขั้นตอนถัดไป: ฝ่ายบัญชีล็อกงวดที่หน้าทำจ่าย (Accounting · Office payroll)'}
                {isLocked && "สถานะสิ้นสุด: ข้อมูลถูกล็อกและบันทึก Snapshot ไว้เรียบร้อยแล้ว"}
              </p>
            </div>
          </div>
          {!isLocked && (
            <Button variant="outline" className="gap-2" onClick={() => router.push(backHref)}>
              {fromParam === 'approval' ? 'กลับหน้าอนุมัติ' : 'กลับไปหน้ารายการ'} <ChevronRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </AppShell>
  );
}

function StatCard({ title, value, sub, icon: Icon, colorClass }: any) {
  return (
    <Card className={`hover:shadow-md transition-all border-l-4 ${colorClass} shadow-sm`}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 px-3 py-2 pb-0.5">
        <CardTitle className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{title}</CardTitle>
        <Icon className="h-3.5 w-3.5 opacity-50 text-primary" />
      </CardHeader>
      <CardContent className="px-3 pb-2.5 pt-0">
        <div className="text-lg font-black leading-tight text-primary truncate">{value}</div>
        <p className="text-[10px] font-medium text-muted-foreground mt-0.5 leading-tight">{sub}</p>
      </CardContent>
    </Card>
  );
}

export default function OfficePayrollDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">กำลังโหลด…</div>
      }
    >
      <OfficePayrollDetailPageInner params={params} />
    </Suspense>
  );
}
