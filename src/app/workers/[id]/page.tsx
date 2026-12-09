'use client';

import { useState, use, useEffect, useMemo, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  ArrowLeft,
  AlertTriangle,
  User,
  FileText,
  Stethoscope,
  AlertCircle,
  History,
  Info,
  Package,
  HardHat,
  Wrench,
  Clock,
} from 'lucide-react';
import { PayrollScopeTag } from '@/components/hr/payroll-scope-tag';
import { isWorkerRegistryOperable } from '@/lib/hr/registry-operable';
import { useFirestore, useDoc, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { doc, collection, query, where, getDocs, updateDoc, deleteField } from 'firebase/firestore';
import {
  computeWorkerStoreEquipmentReadiness,
  MOBILIZATION_STATUSES_NOT_CLOSED,
} from '@/lib/store/mobilization-fulfillment';
import { updateDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { isStoredExpiryPast } from '@/lib/date-thai';
import { describeWorkerRateEdit } from '@/lib/hr/worker-rate-edit-guard';
import {
  Worker,
  WorkerCertificate,
  WorkerMedicalRecord,
  WorkerDrugTest,
  WorkerDocument,
  DailyTimesheet,
  User as AppUser,
  Position,
  PositionCertificateRequirement,
  PositionPPERequirement,
  PositionToolRequirement,
  ReadinessStatus,
  WorkerDocumentCatalogItem,
  DrugTestPanelConfig,
  Assignment,
  WorkerStoreEquipmentReadiness,
  WorkerRequirementSkip,
} from '@/lib/types';
import {
  mandatoryCertificateComplianceMet,
  partitionMandatoryCertificateRequirements,
  resolveCredentialHasExpiry,
  workerHasValidCertificateRequirement,
  buildManualRequirementSkipPredicate,
} from '@/lib/position-certificate-compliance';
import {
  computeDrugPanelWorkerFields,
  computeDrugPanelMobDrugOk,
  DRUG_TEST_PANEL_DOC_PATH,
  resolveDrugTestValidityDays,
} from '@/lib/drug-test-panel';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import { effectiveWorkerJobStatus } from '@/lib/ops/worker-effective-job-status';
import { commitEmploymentTenure, employmentEndReasonLabelTh } from '@/lib/hr/employment-tenure';
import { normalizeStaffDateYmd } from '@/lib/payroll/office-staff-date-ymd';
import {
  normalHoursCountedAsWork,
  otHoursCountedForWaveMonth,
  standbyHoursCountedForWaveMonth,
} from '@/lib/timesheet/wave-month-utils';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/use-permissions';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccess, canView, isMatrixControlledRole } from '@/lib/permissions';
import {
  canViewWorkerLaborCostFromUser,
  canEditWorkerLaborCostFromUser,
  canViewWorkerBankPayrollFieldsFromUser,
} from '@/lib/payroll/labor-cost-model';
import { WorkerInfoTab } from './_components/worker-info-tab';
import {
  loadAssignedContractLaborQuotes,
  type AssignedContractLaborQuote,
} from '@/lib/payroll/timesheet-labor-base-cost';
import { WorkerCredentialsTab } from './_components/worker-credentials-tab';
import { WorkerMedicalTab } from './_components/worker-medical-tab';
import { WorkerDrugTab } from './_components/worker-drug-tab';
import { WorkerWorklogTab } from './_components/worker-worklog-tab';
import { WorkerPositionStoreTab } from './_components/worker-position-store-tab';
import { WorkerMonthlyTimesheetTab } from './_components/worker-monthly-timesheet-tab';

const DAY_MS = 24 * 60 * 60 * 1000;

const WORKER_TAB_VALUES = [
  'info',
  'monthly_timesheet',
  'credentials',
  'medical',
  'drug',
  'worklog',
  'ppe_list',
  'tools_list',
] as const;
type WorkerProfileTab = (typeof WORKER_TAB_VALUES)[number];

function resolveSafeInternalReturnPath(raw: string | null | undefined, fallback = '/workers'): string {
  const t = (raw || '').trim();
  if (!t.startsWith('/') || t.startsWith('//')) return fallback;
  return t;
}

/** รองรับลิงก์เก่า ?tab=attendance / certs / docs */
function normalizeWorkerProfileTabParam(s: string | null): WorkerProfileTab | null {
  if (s == null) return null;
  const mapped =
    s === 'attendance'
      ? 'monthly_timesheet'
      : s === 'certs' || s === 'docs'
        ? 'credentials'
        : s;
  return (WORKER_TAB_VALUES as readonly string[]).includes(mapped) ? (mapped as WorkerProfileTab) : null;
}

function WorkerDetailContent({ id }: { id: string }) {
  const searchParams = useSearchParams();
  const backHref = resolveSafeInternalReturnPath(searchParams.get('returnTo'));
  const tabFromUrl = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<WorkerProfileTab>(() =>
    normalizeWorkerProfileTabParam(tabFromUrl) ?? 'info',
  );
  useEffect(() => {
    const t = normalizeWorkerProfileTabParam(searchParams.get('tab'));
    if (t) setActiveTab(t);
  }, [searchParams]);
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading: authHydrationLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const useMatrixGuards = isMatrixControlledRole(currentUser);
  const canViewWorkerProfile = useMatrixGuards ? canAccess(currentUser, 'workers', 'view') : canView(currentUser, 'workers');

  /** ห้าม subscribe Firestore ก่อน Auth + โปรไฟล์พร้อม — ไม่งั้น rules จะ deny list (หน้า /workers รอแบบนี้อยู่แล้ว) */
  const dataLayerReady = Boolean(
    firestore &&
      !authHydrationLoading &&
      firebaseUser &&
      !userLoading &&
      currentUser &&
      canViewWorkerProfile,
  );

  // --- Data queries (unchanged) ---
  const workerRef = useMemoFirebase(
    () => (dataLayerReady ? doc(firestore!, 'workers', id) : null),
    [firestore, id, dataLayerReady],
  );
  const { data: worker, isLoading: isWorkerLoading } = useDoc<Worker>(workerRef as any);

  const certsQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'workers', id, 'certificates') : null),
    [firestore, id, dataLayerReady],
  );
  const { data: certs } = useCollection<WorkerCertificate>(certsQuery as any);

  const medicalsQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'workers', id, 'medical_records') : null),
    [firestore, id, dataLayerReady],
  );
  const { data: medicals } = useCollection<WorkerMedicalRecord>(medicalsQuery as any);

  const drugTestsQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'workers', id, 'drug_tests') : null),
    [firestore, id, dataLayerReady],
  );
  const { data: drugTests } = useCollection<WorkerDrugTest>(drugTestsQuery as any);

  const docsQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'workers', id, 'documents') : null),
    [firestore, id, dataLayerReady],
  );
  const { data: workerDocs } = useCollection<WorkerDocument>(docsQuery as any);

  const requirementSkipsQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'workers', id, 'requirement_skips') : null),
    [firestore, id, dataLayerReady],
  );
  const { data: requirementSkips } = useCollection<WorkerRequirementSkip>(requirementSkipsQuery as any);

  const positionsQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'positions') : null),
    [firestore, dataLayerReady],
  );
  const { data: allPositions } = useCollection<Position>(positionsQuery as any);
  const workerDocCatalogQuery = useMemoFirebase(
    () => (dataLayerReady ? collection(firestore!, 'worker_document_catalog') : null),
    [firestore, dataLayerReady],
  );
  const { data: workerDocCatalog } = useCollection<WorkerDocumentCatalogItem>(workerDocCatalogQuery as any);

  const positionCertsQuery = useMemoFirebase(() => {
    if (!dataLayerReady || !worker?.currentPositionId) return null;
    return collection(firestore!, 'positions', worker.currentPositionId, 'certificate_requirements');
  }, [firestore, dataLayerReady, worker?.currentPositionId]);
  const { data: positionCertRequirements } = useCollection<PositionCertificateRequirement>(
    positionCertsQuery as any,
  );

  const drugPanelRef = useMemoFirebase(
    () =>
      dataLayerReady ? doc(firestore!, DRUG_TEST_PANEL_DOC_PATH[0], DRUG_TEST_PANEL_DOC_PATH[1]) : null,
    [firestore, dataLayerReady],
  );
  const { data: drugPanelConfig } = useDoc<DrugTestPanelConfig>(drugPanelRef as any);
  const workerTimesheetsQuery = useMemoFirebase(
    () =>
      dataLayerReady
        ? query(collection(firestore!, 'daily_timesheets'), where('workerId', '==', id))
        : null,
    [firestore, id, dataLayerReady],
  );
  const {
    data: workerTimesheetsAll,
    isLoading: workerTsLoading,
    error: workerTsError,
  } = useCollection<DailyTimesheet>(workerTimesheetsQuery as any);

  const workerMobsQuery = useMemoFirebase(() => {
    if (!dataLayerReady) return null;
    return query(
      collection(firestore!, 'mobilizations'),
      where('workerId', '==', id),
      where('deploymentStatus', 'in', [...MOBILIZATION_STATUSES_NOT_CLOSED]),
    );
  }, [firestore, id, dataLayerReady]);
  const { data: workerMobilizations } = useCollection<Assignment>(workerMobsQuery as any);

  const panelSubstances = drugPanelConfig?.substances ?? [];
  const drugValidityDays = resolveDrugTestValidityDays(drugPanelConfig?.validityDays);

  // --- UI state ---
  /** แก้แยกส่วน: ข้อมูลส่วนตัว vs ตั้งค่าลูกจ้าง */
  const [editingSection, setEditingSection] = useState<'profile' | 'settings' | null>(null);
  const [rateEditNotice, setRateEditNotice] = useState<ReturnType<typeof describeWorkerRateEdit>>(null);
  const [rateEditSaving, setRateEditSaving] = useState(false);
  const [editedWorker, setEditedWorker] = useState<Partial<Worker>>({});
  const [activateLoginBusy, setActivateLoginBusy] = useState(false);
  const [assignedLaborQuotes, setAssignedLaborQuotes] = useState<AssignedContractLaborQuote[] | null>(null);

  const isEditingProfile = editingSection === 'profile';
  const isEditingSettings = editingSection === 'settings';
  const isEditingAny = editingSection !== null;

  useEffect(() => {
    if (!firestore || !workerMobilizations) return;
    let cancelled = false;
    void loadAssignedContractLaborQuotes(firestore, workerMobilizations, allPositions)
      .then((rows) => {
        if (!cancelled) setAssignedLaborQuotes(rows);
      })
      .catch(() => {
        if (!cancelled) setAssignedLaborQuotes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [firestore, workerMobilizations, allPositions]);

  // --- Derived data (unchanged) ---
  const workerTimesheets = useMemo(() => {
    return workerTimesheetsAll || [];
  }, [workerTimesheetsAll]);

  const workLogRows = useMemo(() => {
    const grouped = new Map<
      string,
      {
        assignmentId: string;
        projectName: string;
        startDate: string;
        endDate: string;
        normalHours: number;
        otHours: number;
        standbyHours: number;
        totalHours: number;
      }
    >();
    workerTimesheets.forEach((ts) => {
      const key = ts.assignmentId || ts.id;
      const workHours = normalHoursCountedAsWork(ts);
      const otHours = otHoursCountedForWaveMonth(ts);
      const standbyHours = standbyHoursCountedForWaveMonth(ts);
      const row = grouped.get(key) || {
        assignmentId: ts.assignmentId || '-',
        projectName: ts.remark || '-',
        startDate: ts.date,
        endDate: ts.date,
        normalHours: 0,
        otHours: 0,
        standbyHours: 0,
        totalHours: 0,
      };
      row.projectName = ts.remark || row.projectName || '-';
      row.startDate = row.startDate < ts.date ? row.startDate : ts.date;
      row.endDate = row.endDate > ts.date ? row.endDate : ts.date;
      row.normalHours += workHours;
      row.otHours += otHours;
      row.standbyHours += standbyHours;
      row.totalHours += workHours + otHours;
      grouped.set(key, row);
    });
    return [...grouped.values()].sort((a, b) => b.totalHours - a.totalHours);
  }, [workerTimesheets]);

  const totalWorkedHours = useMemo(() => {
    return workLogRows.reduce((sum, row) => sum + Number(row.totalHours || 0), 0);
  }, [workLogRows]);

  const { check, payroll } = usePermissions(currentUser);
  const canEditWorker = useMatrixGuards
    ? canAccess(currentUser, 'workers', 'edit')
    : check('workers', 'edit') || payroll('worker', 'edit');
  const workerOperable = !worker || isWorkerRegistryOperable(worker);
  const canMutateWorkerRecords = canEditWorker && workerOperable;
  const canViewLaborCost = useMemo(() => canViewWorkerLaborCostFromUser(currentUser), [currentUser]);
  const canEditLaborCost = useMemo(
    () => canEditWorkerLaborCostFromUser(currentUser) && canEditWorker,
    [currentUser, canEditWorker],
  );
  const canViewBankPayrollProfile = useMemo(
    () => canViewWorkerBankPayrollFieldsFromUser(currentUser),
    [currentUser],
  );

  const currentPositionForLabor = useMemo(() => {
    const pid = (isEditingAny ? editedWorker.currentPositionId : worker?.currentPositionId) || '';
    if (!pid || !allPositions?.length) return null;
    return allPositions.find((p) => p.id === pid) ?? null;
  }, [isEditingAny, editedWorker.currentPositionId, worker?.currentPositionId, allPositions]);

  const beginEditSection = (section: 'profile' | 'settings') => {
    if (!worker || !canEditWorker) return;
    setEditedWorker({ ...worker });
    setEditingSection(section);
  };

  const cancelEditSection = () => {
    setEditingSection(null);
    setEditedWorker({});
    setRateEditNotice(null);
  };

  // --- Business logic: save master ---
  const handleActivateWorkerLogin = async () => {
    if (!firebaseUser || !worker || !canEditWorker) return;
    const loginEmail = String(worker.email ?? '').trim().toLowerCase();
    if (!loginEmail.includes('@')) {
      toast({
        variant: 'destructive',
        title: 'อีเมลไม่ถูกต้อง',
        description: 'บันทึกอีเมลในทะเบียนให้ครบก่อน (โหมดแก้ไข → บันทึก)',
      });
      return;
    }
    if (isEditingAny) {
      toast({
        variant: 'destructive',
        title: 'บันทึกการแก้ไขก่อน',
        description: 'ออกจากโหมดแก้ไขและบันทึกข้อมูล แล้วจึงกดเปิดใช้อีเมลล็อกอิน',
      });
      return;
    }
    setActivateLoginBusy(true);
    try {
      const token = await firebaseUser.getIdToken();
      const res = await fetch('/api/workers/activate-login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ workerId: worker.id, loginEmail }),
      });
      let data: { error?: string } = {};
      try {
        data = (await res.json()) as { error?: string };
      } catch {
        data = {};
      }
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'เปิดใช้บัญชีไม่สำเร็จ',
          description: data.error || res.statusText,
        });
        return;
      }
      toast({
        title: 'เปิดใช้อีเมลล็อกอินแล้ว',
        description:
          'รหัสเริ่มต้น: opecopec — แนะนำให้พนักงานเข้า My Profile เพื่อเปลี่ยนรหัส หรือใช้ Forgot password ที่หน้าเข้าสู่ระบบ',
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'เกิดข้อผิดพลาด',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setActivateLoginBusy(false);
    }
  };

  const tenurePatchRef = useRef<Partial<Worker> | undefined>(undefined);

  const WORKER_PROFILE_KEYS = [
    'thaiNationalId',
    'nameTitle',
    'firstNameTh',
    'lastNameTh',
    'nameTitleEn',
    'firstName',
    'lastName',
    'nickname',
    'nationality',
    'contactPhone',
    'email',
    'currentPositionId',
    'address',
    'skills',
    'emergencyContactName',
    'emergencyContactPhone',
    'bankName',
    'bankAccountName',
    'bankAccountNumber',
    'socialSecurityHospital',
    'disciplinaryNotes',
  ] as const;

  const WORKER_SETTINGS_KEYS = [
    'payrollEngagementKind',
    'startDate',
    'employmentEndDate',
    'employmentEndReason',
    'employmentEndReasonNote',
    'employmentTenures',
    'laborCostUsePositionDefault',
    'laborCostCustomOnshore',
    'laborCostCustomOffshore',
  ] as const;

  const pickWorkerPatch = (
    keys: readonly string[],
    extra?: Partial<Worker>,
  ): Partial<Worker> => {
    const merged = { ...worker, ...editedWorker } as Partial<Worker>;
    const out: Partial<Worker> = {};
    for (const key of keys) {
      if (key in merged) {
        (out as Record<string, unknown>)[key] = (merged as Record<string, unknown>)[key];
      }
    }
    return { ...out, ...extra };
  };

  const persistWorkerMaster = (patch: Partial<Worker>, successDescription: string) => {
    if (!workerRef) return;
    const base: Partial<Worker> & { updatedAt: number } = { ...patch, updatedAt: Date.now() };
    if (!canViewLaborCost) {
      delete base.laborCostUsePositionDefault;
      delete base.laborCostCustomOnshore;
      delete base.laborCostCustomOffshore;
    }
    if (!canViewBankPayrollProfile) {
      delete base.bankName;
      delete base.bankAccountName;
      delete base.bankAccountNumber;
    }
    const payload = sanitizeFirestorePayload(base);
    setRateEditSaving(true);
    updateDoc(workerRef, payload)
      .then(() => {
        setEditingSection(null);
        setEditedWorker({});
        setRateEditNotice(null);
        calculateAndStoreReadiness();
        toast({ title: 'บันทึกสำเร็จ', description: successDescription });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        toast({
          variant: 'destructive',
          title: 'บันทึกไม่สำเร็จ',
          description: msg.includes('permission') || msg.includes('Permission')
            ? 'สิทธิ์ไม่เพียงพอ (Firestore) — ต้องใช้บัญชี HR/Operations ที่อนุญาตแก้ไขทะเบียนคนงาน'
            : msg,
        });
      })
      .finally(() => setRateEditSaving(false));
  };

  const handleSaveProfile = () => {
    if (!canEditWorker) {
      toast({
        variant: 'destructive',
        title: 'ไม่มีสิทธิ์แก้ไข',
        description: 'ทะเบียนคนงานแก้ได้เฉพาะ HR Manager / Admin ตามนโยบายสิทธิ์',
      });
      return;
    }
    if (!workerRef || !worker) return;
    const merged = { ...worker, ...editedWorker };
    const filled = (v: unknown) => String(v ?? '').trim().length > 0;
    const missing: string[] = [];
    if (!filled(merged.workerCode)) missing.push('รหัสคนงาน');
    if (!filled(merged.thaiNationalId)) missing.push('เลขบัตรประชาชน');
    if (!filled(merged.nameTitle)) missing.push('คำนำหน้าชื่อ (ภาษาไทย)');
    if (!filled(merged.firstNameTh)) missing.push('ชื่อ (ภาษาไทย)');
    if (!filled(merged.lastNameTh)) missing.push('นามสกุล (ภาษาไทย)');
    if (!filled(merged.firstName)) missing.push('ชื่อ (ภาษาอังกฤษ)');
    if (!filled(merged.lastName)) missing.push('นามสกุล (ภาษาอังกฤษ)');
    if (!filled(merged.contactPhone)) missing.push('เบอร์โทรศัพท์');
    if (!filled(merged.address)) missing.push('ที่อยู่');
    if (!filled(merged.emergencyContactName)) missing.push('ชื่อผู้ติดต่อฉุกเฉิน');
    if (!filled(merged.emergencyContactPhone)) missing.push('เบอร์โทรฉุกเฉิน');
    if (missing.length > 0) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลไม่ครบ',
        description: `ยังไม่ได้ใส่: ${missing.join(', ')}`,
      });
      return;
    }
    persistWorkerMaster(pickWorkerPatch(WORKER_PROFILE_KEYS), 'บันทึกข้อมูลส่วนตัวแล้ว');
  };

  const handleSaveSettings = () => {
    if (!canEditWorker) {
      toast({
        variant: 'destructive',
        title: 'ไม่มีสิทธิ์แก้ไข',
        description: 'ทะเบียนคนงานแก้ได้เฉพาะ HR Manager / Admin ตามนโยบายสิทธิ์',
      });
      return;
    }
    if (!workerRef || !worker || !currentUser) return;
    const beforeKind = worker.payrollEngagementKind === 'LUMP_SUM' ? 'LUMP_SUM' : 'COMPANY';
    const editedKind = editedWorker.payrollEngagementKind;
    const afterKind =
      editedKind === 'LUMP_SUM' ? 'LUMP_SUM' : editedKind === 'COMPANY' ? 'COMPANY' : beforeKind;
    const draftStart = normalizeStaffDateYmd(editedWorker.startDate ?? worker.startDate);
    const draftEnd = normalizeStaffDateYmd(editedWorker.employmentEndDate ?? worker.employmentEndDate);
    const draftEndReason = editedWorker.employmentEndReason ?? worker.employmentEndReason;
    if (!draftStart) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลไม่ครบ',
        description: 'กรุณาระบุวันที่เริ่มงานในกล่องตั้งค่าลูกจ้าง',
      });
      return;
    }
    if (afterKind === 'LUMP_SUM' && !draftEnd) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลไม่ครบ',
        description: 'ลูกจ้างแบบเหมาต้องระบุวันสิ้นสุดงานตามสัญญา',
      });
      return;
    }
    if (draftEnd && !draftEndReason) {
      toast({
        variant: 'destructive',
        title: 'ระบุเหตุผลสิ้นสุดงาน',
        description: 'เมื่อมีวันสิ้นสุดงาน ให้เลือกเหตุผล เช่น ลาออก / ให้ออก / ป่วย·อุบัติเหตุ',
      });
      return;
    }
    const tenure = commitEmploymentTenure({
      existingTenures: editedWorker.employmentTenures ?? worker.employmentTenures,
      legacyStart: worker.startDate,
      legacyEnd: worker.employmentEndDate,
      startDate: editedWorker.startDate ?? worker.startDate,
      endDate: editedWorker.employmentEndDate ?? worker.employmentEndDate,
      endReason: editedWorker.employmentEndReason ?? worker.employmentEndReason,
      endReasonNote: editedWorker.employmentEndReasonNote ?? worker.employmentEndReasonNote,
      actor: {
        uid: currentUser.id,
        name: currentUser.displayName || currentUser.email || currentUser.id,
      },
      now: Date.now(),
    });
    if (!tenure.ok) {
      toast({ variant: 'destructive', title: 'ช่วงการจ้างไม่ถูกต้อง', description: tenure.error });
      return;
    }
    const tenurePatch: Partial<Worker> = {};
    if (!tenure.skipped) {
      const job = effectiveWorkerJobStatus(worker, workerMobilizations ?? []);
      const endYmd = normalizeStaffDateYmd(tenure.employmentEndDate);
      const todayYmd = thailandTodayYmd();
      const pastContractEnd = Boolean(endYmd && endYmd < todayYmd);
      if (pastContractEnd && (job === 'ASSIGNED' || job === 'ON_SITE')) {
        toast({
          variant: 'destructive',
          title: 'เลยกำหนดสัญญาแล้วยังมอบหมายงานอยู่',
          description: 'ต้อง Unassign ออกจากงานก่อน หรือขยายวันสิ้นสุดสัญญา แล้วค่อยบันทึก',
        });
        return;
      }
      tenurePatch.startDate = tenure.startDate;
      tenurePatch.employmentEndDate = tenure.employmentEndDate;
      tenurePatch.employmentEndReason = tenure.endReason;
      tenurePatch.employmentEndReasonNote = tenure.endReasonNote;
      tenurePatch.employmentTenures = tenure.tenures;
      if (pastContractEnd) {
        tenurePatch.readinessManualHold = true;
        tenurePatch.readinessManualHoldReason =
          tenure.endReason === 'RESIGNED'
            ? 'RESIGNED'
            : tenure.endReason === 'MEDICAL_UNABLE'
              ? 'SICK'
              : 'OTHER';
        tenurePatch.readinessManualHoldReasonNote =
          tenure.endReason === 'DISMISSED_DISCIPLINE' || tenure.endReason === 'MEDICAL_UNABLE'
            ? employmentEndReasonLabelTh(tenure.endReason) || tenure.endReasonNote || ''
            : tenure.endReasonNote || '';
        tenurePatch.readinessManualHoldReasonAt = Date.now();
        tenurePatch.readinessManualHoldReasonByUserId = currentUser.id;
        if (worker.workerStatus === 'AVAILABLE' || worker.workerStatus === 'INACTIVE' || worker.workerStatus === 'ON_LEAVE') {
          tenurePatch.workerStatus = 'INACTIVE';
        }
      } else {
        tenurePatch.readinessManualHold = false;
        tenurePatch.readinessManualHoldReason = deleteField() as unknown as Worker['readinessManualHoldReason'];
        tenurePatch.readinessManualHoldReasonNote = deleteField() as unknown as string;
        tenurePatch.readinessManualHoldReasonAt = deleteField() as unknown as number;
        tenurePatch.readinessManualHoldReasonByUserId = deleteField() as unknown as string;
        if (worker.workerStatus === 'INACTIVE') tenurePatch.workerStatus = 'AVAILABLE';
      }
    }
    const openAssignmentCount = (workerMobilizations ?? []).filter((a) => {
      const s = a.deploymentStatus;
      return s !== 'DEMOBILIZED' && s !== 'CLOSED';
    }).length;
    const notice = describeWorkerRateEdit({
      before: worker,
      after: editedWorker,
      openAssignmentCount,
    });
    const settingsPatch = pickWorkerPatch(WORKER_SETTINGS_KEYS, tenurePatch);
    tenurePatchRef.current = settingsPatch;
    if (notice) {
      setRateEditNotice(notice);
      return;
    }
    persistWorkerMaster(settingsPatch, 'บันทึกตั้งค่าลูกจ้างแล้ว');
  };

  // --- Business logic: readiness calculation (unchanged) ---
  const calculateAndStoreReadiness = async () => {
    if (!firestore || !worker) return;

    let newStatus: ReadinessStatus = 'READY';
    const now = Date.now();
    const compliance = { level: 'ok' as 'ok' | 'warning' | 'blocked' };
    let nearestExpiryInDays: number | null = null;
    let nearestExpiryAt: number | null = null;
    const catalogByCode = new Map((workerDocCatalog || []).map((x) => [(x.itemCode || '').toLowerCase(), x]));
    const catalogLookup = (code: string | undefined) =>
      catalogByCode.get((code || '').toLowerCase());
    const markExpiryByPolicy = (code: string, expiryDate?: number) => {
      const exp = Number(expiryDate || 0);
      if (exp <= 0) return;
      const remainingDays = Math.ceil((exp - now) / DAY_MS);
      const policy = catalogByCode.get((code || '').toLowerCase());
      const alertBefore = Number(policy?.alertBeforeExpiryDays || 0);
      const blockBefore = Number(policy?.blockBeforeExpiryDays || 0);
      if (nearestExpiryInDays === null || remainingDays < nearestExpiryInDays) {
        nearestExpiryInDays = remainingDays;
        nearestExpiryAt = exp;
      }
      if (blockBefore > 0 && remainingDays <= blockBefore) {
        compliance.level = 'blocked';
      } else if (compliance.level !== 'blocked' && alertBefore > 0 && remainingDays <= alertBefore) {
        compliance.level = 'warning';
      }
    };

    if (worker.currentPositionId) {
      const reqsRef = collection(firestore, 'positions', worker.currentPositionId, 'certificate_requirements');
      const reqsSnap = await getDocs(query(reqsRef, where('required', '==', true)));
      const mandatoryReqs = reqsSnap.docs.map(d => d.data() as PositionCertificateRequirement);
      const manualSkipReq = buildManualRequirementSkipPredicate(requirementSkips);

      if (
        !mandatoryCertificateComplianceMet(
          mandatoryReqs,
          certs || [],
          workerDocs || [],
          now,
          manualSkipReq,
          catalogLookup,
        )
      ) {
        newStatus = 'MISSING_CERTIFICATE';
      }

      const { standalone, orGroups } = partitionMandatoryCertificateRequirements(mandatoryReqs);
      const markReqExpiry = (req: PositionCertificateRequirement) => {
        const catalogItem = catalogLookup(req.certificateCode);
        const requiresExpiry = resolveCredentialHasExpiry(req.hasExpiry, catalogItem);
        const reqType = req.requirementType || 'certificate';
        if (reqType === 'document') {
          const matchedDoc = workerDocs?.find(
            (d) => (d.documentType || '').toLowerCase() === (req.certificateCode || '').toLowerCase(),
          );
          if (matchedDoc && requiresExpiry) {
            markExpiryByPolicy(req.certificateCode, Number(matchedDoc.expiryDate || 0));
          }
        } else {
          const certRecord = certs?.find(
            (c) => c.certificateCode === req.certificateCode && c.status === 'valid',
          );
          if (certRecord && requiresExpiry) {
            markExpiryByPolicy(req.certificateCode, certRecord.expiryDate);
          }
        }
      };

      for (const req of standalone) {
        if (manualSkipReq(req)) continue;
        if (workerHasValidCertificateRequirement(req, certs || [], workerDocs || [], now, catalogLookup)) {
          markReqExpiry(req);
        }
      }
      for (const [, groupReqs] of orGroups) {
        const applicable = groupReqs.filter((r) => !manualSkipReq(r));
        const satisfied = applicable.find((req) =>
          workerHasValidCertificateRequirement(req, certs || [], workerDocs || [], now, catalogLookup),
        );
        if (satisfied) markReqExpiry(satisfied);
      }
    }

    if (newStatus === 'READY') {
      const latestMedical = medicals?.sort((a, b) => b.expiryDate - a.expiryDate)[0];
      if (!latestMedical || latestMedical.expiryDate < now || latestMedical.fitStatus === 'unfit') {
        newStatus = 'MEDICAL_EXPIRED';
      }
    }

    const drugFields = computeDrugPanelWorkerFields(panelSubstances, drugTests || []);
    const drugPanelMobValid = computeDrugPanelMobDrugOk(
      panelSubstances,
      drugTests || [],
      thailandTodayYmd(),
      drugValidityDays,
    );

    if (newStatus === 'READY') {
      const hasExpiredIdentityDoc = (workerDocs || []).some((d) => {
        const catalogItem = catalogByCode.get((d.documentType || '').toLowerCase());
        const requiresExpiry = resolveCredentialHasExpiry(undefined, catalogItem);
        if (!requiresExpiry) return false;
        return isStoredExpiryPast(d.expiryDate, now);
      });
      if (hasExpiredIdentityDoc) {
        newStatus = 'DOCUMENT_EXPIRED';
      }
    }

    if (newStatus === 'READY' && compliance.level === 'blocked') {
      newStatus = 'BLOCKED';
    }

    const complianceAlertLevel = compliance.level;

    let storeEquipmentReadiness: WorkerStoreEquipmentReadiness = 'na';
    try {
      const mobsSnap = await getDocs(
        query(
          collection(firestore, 'mobilizations'),
          where('workerId', '==', worker.id),
          where('deploymentStatus', 'in', [...MOBILIZATION_STATUSES_NOT_CLOSED]),
        ),
      );
      const openMobs = mobsSnap.docs.map((d) => ({ ...d.data(), id: d.id } as Assignment));
      const posReqCache = new Map<string, { ppe: PositionPPERequirement[]; tools: PositionToolRequirement[] }>();
      const loadPositionReqs = async (positionId: string) => {
        if (posReqCache.has(positionId)) return posReqCache.get(positionId)!;
        const ppeRef = collection(firestore, 'positions', positionId, 'ppe_requirements');
        const toolRef = collection(firestore, 'positions', positionId, 'tool_requirements');
        const [ppeSnap, toolSnap] = await Promise.all([getDocs(ppeRef), getDocs(toolRef)]);
        const ppe = ppeSnap.docs.map((d) => ({ ...d.data(), id: d.id } as PositionPPERequirement));
        const tools = toolSnap.docs.map((d) => ({ ...d.data(), id: d.id } as PositionToolRequirement));
        const v = { ppe, tools };
        posReqCache.set(positionId, v);
        return v;
      };
      storeEquipmentReadiness = await computeWorkerStoreEquipmentReadiness(
        firestore,
        worker.id,
        openMobs,
        async (pid) => loadPositionReqs(pid),
      );
    } catch (e) {
      console.error(e);
    }

    if (
      worker.readinessStatus !== newStatus ||
      (worker.complianceAlertLevel || 'ok') !== complianceAlertLevel ||
      Number(worker.nearestExpiryInDays ?? -1) !== Number(nearestExpiryInDays ?? -1) ||
      worker.drugPanelSummaryKind !== drugFields.drugPanelSummaryKind ||
      worker.drugPanelSummaryText !== drugFields.drugPanelSummaryText ||
      Number(worker.drugPanelPassedCount ?? -1) !== drugFields.drugPanelPassedCount ||
      Number(worker.drugPanelTotalCount ?? -1) !== drugFields.drugPanelTotalCount ||
      worker.drugPanelMobValid !== drugPanelMobValid ||
      (worker.storeEquipmentReadiness || 'na') !== storeEquipmentReadiness
    ) {
      updateDocumentNonBlocking(workerRef!, {
        readinessStatus: newStatus,
        complianceAlertLevel,
        nearestExpiryInDays: nearestExpiryInDays ?? null,
        nearestExpiryAt: nearestExpiryAt ?? null,
        drugPanelSummaryKind: drugFields.drugPanelSummaryKind,
        drugPanelSummaryText: drugFields.drugPanelSummaryText,
        drugPanelPassedCount: drugFields.drugPanelPassedCount,
        drugPanelTotalCount: drugFields.drugPanelTotalCount,
        drugPanelMobValid,
        storeEquipmentReadiness,
      });
    }
  };

  const drugTestsSyncKey = useMemo(
    () =>
      (drugTests || [])
        .map(
          (t) =>
            `${t.id}:${t.substanceKey || ''}:${t.result || ''}:${Number(t.testDate || 0)}`,
        )
        .sort()
        .join('|'),
    [drugTests],
  );

  useEffect(() => {
    if (worker && certs && medicals && drugTests) {
      calculateAndStoreReadiness();
    }
  }, [
    worker?.currentPositionId,
    worker?.id,
    certs?.length,
    medicals?.length,
    drugTestsSyncKey,
    workerDocs?.length,
    requirementSkips?.length,
    workerDocCatalog?.length,
    panelSubstances.length,
    drugValidityDays,
    workerMobilizations?.length,
  ]);

  // --- Render ---
  if (authHydrationLoading || userLoading) {
    return (
      <AppShell user={currentUser as AppUser} onLogout={() => {}}>
        <div className="flex items-center justify-center min-h-[50vh]">
          <div className="animate-pulse text-muted-foreground">กำลังตรวจสอบสิทธิ์…</div>
        </div>
      </AppShell>
    );
  }
  if (!firebaseUser || !currentUser) {
    return (
      <AppShell user={currentUser as AppUser} onLogout={() => {}}>
        <div className="flex items-center justify-center min-h-[50vh]">
          <div className="animate-pulse text-muted-foreground">กำลังโหลดโปรไฟล์ผู้ใช้…</div>
        </div>
      </AppShell>
    );
  }
  if (!canViewWorkerProfile) {
    return (
      <AppShell user={currentUser as AppUser} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงเมนูนี้</div>
      </AppShell>
    );
  }
  if (isWorkerLoading || !worker) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="flex items-center justify-center min-h-[50vh]">
          <div className="animate-pulse text-muted-foreground">กำลังโหลดข้อมูลคนงาน (Loading Worker Data)...</div>
        </div>
      </AppShell>
    );
  }

  const workerProfileTabTriggerClassName =
    'flex h-auto min-h-10 w-full flex-col gap-1 px-1.5 py-2 text-center justify-center text-[10px] sm:flex-row sm:gap-1.5 sm:px-2 sm:text-xs md:text-sm whitespace-normal leading-snug [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold';

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 max-w-[1400px] mx-auto">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href={backHref}><ArrowLeft className="h-5 w-5" /></Link>
          </Button>
          <div className="flex-1">
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight text-primary">
                {worker.firstName} {worker.lastName}
              </h1>
              <Badge variant="outline" className="font-mono text-primary border-primary/20 bg-primary/5">
                CODE: {worker.workerCode || 'N/A'}
              </Badge>
              <Badge variant="secondary" className="font-mono">
                ID: {worker.thaiNationalId}
              </Badge>
              {worker.readinessStatus === 'READY' && worker.complianceAlertLevel === 'warning' && (
                <Badge variant="outline" className="gap-1 border-orange-500 text-orange-700 bg-orange-50">
                  <AlertTriangle className="h-3 w-3" /> WARNING ({worker.nearestExpiryInDays ?? '-'} วัน)
                </Badge>
              )}
              {worker.readinessStatus === 'READY' && worker.storeEquipmentReadiness === 'pending' && (
                <>
                  <Badge variant="outline" className="gap-1 border-amber-500 text-amber-900 bg-amber-50">
                    <Package className="h-3 w-3" /> คลัง: PPE/อุปกรณ์ค้าง
                  </Badge>
                  <Button variant="outline" size="sm" className="h-8 text-xs border-amber-500 text-amber-900" asChild>
                    <Link href="/store/issue">ไปเบิกคลัง</Link>
                  </Button>
                </>
              )}
            </div>
            <p className="text-muted-foreground mt-1 flex items-center gap-2">
              <Info className="h-4 w-4" /> <strong>Worker Payroll</strong> — ประวัติลูกจ้าง, ใบรับรอง และข้อมูลประกอบ timesheet
            </p>
            <PayrollScopeTag scope="worker" showHint={false} className="mt-2" />
          </div>
        </div>

        {/* Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab((v as WorkerProfileTab) || 'info')}
          className="w-full"
        >
          <TabsList className="grid h-auto w-full grid-cols-4 gap-1 p-1 sm:grid-cols-8 sm:p-1.5 bg-muted/60 rounded-md">
            <TabsTrigger value="info" className={workerProfileTabTriggerClassName}>
              <User className="h-4 w-4" /> ข้อมูลประวัติ (Info)
            </TabsTrigger>
            <TabsTrigger value="monthly_timesheet" className={workerProfileTabTriggerClassName}>
              <Clock className="h-4 w-4" /> สรุปลงเวลารายเดือน
            </TabsTrigger>
            <TabsTrigger value="credentials" className={workerProfileTabTriggerClassName}>
              <FileText className="h-4 w-4" /> เอกสาร/ใบเซอร์
            </TabsTrigger>
            <TabsTrigger value="medical" className={workerProfileTabTriggerClassName}>
              <Stethoscope className="h-4 w-4" /> ตรวจร่างกาย
            </TabsTrigger>
            <TabsTrigger value="drug" className={workerProfileTabTriggerClassName}>
              <AlertCircle className="h-4 w-4" /> สารเสพติด
            </TabsTrigger>
            <TabsTrigger value="worklog" className={workerProfileTabTriggerClassName}>
              <History className="h-4 w-4" /> ประวัติชั่วโมงงาน
            </TabsTrigger>
            <TabsTrigger value="ppe_list" className={workerProfileTabTriggerClassName}>
              <HardHat className="h-4 w-4" /> รายการ PPE
            </TabsTrigger>
            <TabsTrigger value="tools_list" className={workerProfileTabTriggerClassName}>
              <Wrench className="h-4 w-4" /> รายการอุปกรณ์
            </TabsTrigger>
          </TabsList>

          <TabsContent value="info" className="mt-6 space-y-6">
            <WorkerInfoTab
              worker={worker}
              isEditingProfile={isEditingProfile}
              isEditingSettings={isEditingSettings}
              editedWorker={editedWorker}
              setEditedWorker={setEditedWorker}
              allPositions={allPositions}
              currentPosition={currentPositionForLabor}
              canEditWorker={canEditWorker}
              canViewLaborCost={canViewLaborCost}
              canEditLaborCost={canEditLaborCost}
              canViewBankPayrollProfile={canViewBankPayrollProfile}
              canActivateWorkerLogin={canMutateWorkerRecords}
              onActivateWorkerLogin={handleActivateWorkerLogin}
              activateWorkerLoginBusy={activateLoginBusy}
              openMobilizations={workerMobilizations}
              assignedLaborQuotes={workerMobilizations ? assignedLaborQuotes : null}
              sectionSaving={rateEditSaving}
              onBeginEditProfile={() => beginEditSection('profile')}
              onCancelEditProfile={cancelEditSection}
              onSaveProfile={handleSaveProfile}
              onBeginEditSettings={() => beginEditSection('settings')}
              onCancelEditSettings={cancelEditSection}
              onSaveSettings={handleSaveSettings}
            />
          </TabsContent>

          <TabsContent value="monthly_timesheet" className="mt-6">
            <WorkerMonthlyTimesheetTab
              rows={workerTimesheetsAll}
              isLoading={workerTsLoading}
              error={workerTsError}
              currentUser={currentUser}
            />
          </TabsContent>

          {worker && !workerOperable ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              ลูกจ้างพ้นสภาพหรือลาออกแล้ว — เพิ่มหรือแก้เอกสาร ใบเซอร์ ตรวจร่างกาย และสารเสพติดไม่ได้
              แก้ได้เฉพาะวันที่เริ่มงานและวันที่สิ้นสุดการทำงานในแท็บข้อมูลประวัติ
            </p>
          ) : null}

          <TabsContent value="credentials" className="mt-6">
            <WorkerCredentialsTab
              workerId={id}
              firestore={firestore}
              certs={certs}
              certsQuery={certsQuery as any}
              workerDocs={workerDocs}
              docsQuery={docsQuery as any}
              workerDocCatalog={workerDocCatalog}
              positionCertRequirements={positionCertRequirements}
              requirementSkips={requirementSkips}
              currentPositionId={worker?.currentPositionId}
              currentUserId={currentUser?.id}
              canEdit={canMutateWorkerRecords}
            />
          </TabsContent>

          <TabsContent value="medical" className="mt-6">
            <WorkerMedicalTab
              workerId={id}
              firestore={firestore}
              medicals={medicals}
              medicalsQuery={medicalsQuery as any}
              canEdit={canMutateWorkerRecords}
            />
          </TabsContent>

          <TabsContent value="drug" className="mt-6">
            <WorkerDrugTab
              workerId={id}
              firestore={firestore}
              drugTests={drugTests}
              drugTestsQuery={drugTestsQuery as any}
              panelSubstances={panelSubstances}
              validityDays={drugValidityDays}
              canEdit={canMutateWorkerRecords}
              currentUser={currentUser}
            />
          </TabsContent>

          <TabsContent value="worklog" className="mt-6">
            <WorkerWorklogTab workLogRows={workLogRows} totalWorkedHours={totalWorkedHours} />
          </TabsContent>

          <TabsContent value="ppe_list" className="mt-6">
            <WorkerPositionStoreTab
              firestore={firestore!}
              worker={worker}
              mobilizations={workerMobilizations ?? undefined}
              kind="ppe"
            />
          </TabsContent>

          <TabsContent value="tools_list" className="mt-6">
            <WorkerPositionStoreTab
              firestore={firestore!}
              worker={worker}
              mobilizations={workerMobilizations ?? undefined}
              kind="tool"
            />
          </TabsContent>
        </Tabs>
        <AlertDialog open={rateEditNotice !== null} onOpenChange={(open) => !open && !rateEditSaving && setRateEditNotice(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{rateEditNotice?.title}</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p>การแก้นี้ไม่เขียนทับวันที่ลงไว้แล้ว ตรวจให้ครบก่อนยืนยัน</p>
                  <ul className="list-disc space-y-1 pl-4">
                    {(rateEditNotice?.bullets ?? []).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={rateEditSaving}>ยกเลิก</AlertDialogCancel>
              <Button
                type="button"
                disabled={rateEditSaving}
                onClick={() =>
                  persistWorkerMaster(tenurePatchRef.current ?? {}, 'บันทึกตั้งค่าลูกจ้างแล้ว')
                }
              >
                ยืนยันและบันทึก
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </AppShell>
  );
}

export default function WorkerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">กำลังโหลด…</div>
      }
    >
      <WorkerDetailContent id={id} />
    </Suspense>
  );
}
