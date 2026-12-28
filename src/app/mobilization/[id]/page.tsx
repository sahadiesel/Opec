'use client';

import { useState, use, useEffect, useMemo, useRef } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { 
  ArrowLeft, 
  User, 
  Briefcase, 
  Calendar, 
  AlertCircle, 
  Clock, 
  Truck,
  XCircle,
  ClipboardCheck,
  Info,
  Waves,
  HardHat,
  Package,
  CheckCircle,
  Loader2,
  FileText,
  ChevronRight,
  MapPin,
  AlertTriangle,
  Building2,
  UserX,
  Pencil,
  Printer,
} from 'lucide-react';
import { useFirestore, useDoc, useMemoFirebase, useCollection, useFirebaseApp } from '@/firebase';
import { doc, collection, getDoc, updateDoc, deleteField } from 'firebase/firestore';
import { updateDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { ensureWorkerAssignedCustomerId } from '@/lib/client-portal/ensure-worker-assigned-customer';
import {
  formatDateThaiBE,
  formatDateTimeThaiBE,
  formatYmdLocalThaiBE,
  htmlDateValueToTimestampMs,
  timestampToHtmlDateValue,
} from '@/lib/date-thai';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import {
  Assignment,
  Worker,
  Customer,
  Position,
  User as AppUser,
  ChecklistItemStatus,
  Wave,
  WorkerCertificate,
  WorkerDocument,
  WorkerDocumentCatalogItem,
  WorkerDrugTest,
  WorkerMedicalRecord,
  WorkerRequirementSkip,
  PositionCertificateRequirement,
  PositionPPERequirement,
  PositionToolRequirement,
  MobilizationRequirementFulfillmentLine,
  DeploymentStatus,
  PurchaseOrder,
  MainContract,
  POLine,
  PositionRate,
  DrugTestPanelSubstance,
  MobDayChargeSpec,
} from '@/lib/types';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccess, canEdit, canView, isMatrixControlledRole } from '@/lib/permissions';
import { syncPoActiveAutoDailyForAssignment } from '@/lib/timesheet/po-active-auto-daily-sync';
import {
  mobStillUsesRegistryPosition,
  openMobPositionId,
  syncOpenMobPositionFromWorker,
} from '@/lib/timesheet/sync-open-mob-position';
import {
  applyMobFinalClearanceWorkStartFill,
  deleteDraftMobFinalClearanceTimesheetsInRange,
  upsertMobClearanceDailyTimesheet,
} from '@/lib/timesheet/mobilization-clearance-timesheet';
import {
  addDaysToYmd,
  assignmentAssignedYmd,
  assignmentHasMobLocationForPhase1,
  canSaveFinalClearanceBrief,
  canSaveFinalClearanceMob,
  canSaveFinalClearancePreMob,
  canSaveFinalClearanceWorkStart,
  isFinalClearanceBriefDone,
  isFinalClearanceMobDone,
  isFinalClearancePreMobDone,
  isFinalClearanceStep1Done,
  isFinalClearanceStep2Done,
  isFinalClearanceStep3Done,
  isMobUnassigned,
  isTravelReadyDisplay,
  mobStandbyMobDayChoiceLabel,
  mobStandbyMobDayStatusCode,
  thailandTodayYmd,
  travelReadyBadgeState,
  validateFinalClearanceDateOrder,
} from '@/lib/ops/mobilization-final-clearance';
import type { MobStep2Choice } from '@/lib/ops/mob-day-charge';
import {
  defaultMobDayCharges,
  defaultPackageHoursForWorkMode,
  formatMobDayChargeSummary,
  mobStep2ChoiceLabel,
  mobStep2ChoiceToLegacyEventType,
  normalizeMobDayChargeSpec,
} from '@/lib/ops/mob-day-charge';
import { buildMobDayChargeBahtPreviewRates } from '@/lib/ops/mob-day-charge-baht-preview';
import { MobDayChargeSideEditors } from '@/components/timesheet/mob-day-charge-side-editors';
import { resolveBillingSellWorkingDayRate } from '@/lib/commercial/position-rate-sell';
import { getEffectiveMobDemobLocations, resolveMatrixCostRate } from '@/lib/commercial/position-rate-matrix';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { isPoTimesheetScopeId } from '@/lib/constants/timesheet-po-scope';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import { resolveStorageAttachmentUrl } from '@/lib/storage/open-storage-download-url';
import { normalizePoActiveBundleId, resolvePoActiveBundleKeyForPo } from '@/lib/ops/po-active-bundle';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { computeMobCycleDrugReady, drugTestsForMobCycle } from '@/lib/safety/mob-cycle-drug-gate';
import { resolveVitalThresholds } from '@/lib/safety/vital-thresholds';
import {
  fulfillmentMapFromLines,
  liveMobilizationChecklist,
  offshoreSiteReadinessDone,
} from '@/lib/ops/mobilization-live-readiness';
import { MOBILIZATION_FULFILLMENT_SUBCOLLECTION } from '@/lib/store/mobilization-fulfillment';
import {
  computeMobDrugTestChecklistStatus,
  DRUG_TEST_PANEL_DOC_PATH,
  mobDrugTestGateMessageTh,
  resolveDrugTestValidityDays,
  resolveMobReferenceDateYmd,
} from '@/lib/drug-test-panel';
import {
  assignmentHasStaleFinalClearanceWhileAwaitingRemob,
  buildMobRemobClearanceDeleteFields,
} from '@/lib/timesheet/mob-finish-undo';
import { healOneTimesheetPerWorkerPoDayInMonth } from '@/lib/timesheet/enforce-one-timesheet-per-worker-po-day';
import { WorkerMobHistoryPanel } from './worker-mob-history-panel';

export default function MobilizationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const useMatrixGuards = isMatrixControlledRole(currentUser);
  const canViewMobilization = useMatrixGuards ? canAccess(currentUser, 'mobilization', 'view') : canView(currentUser, 'mobilization');
  const canEditMobilization = useMatrixGuards ? canAccess(currentUser, 'mobilization', 'edit') : canEdit(currentUser, 'mobilization');
  const canEditTimesheets = useMatrixGuards ? canAccess(currentUser, 'timesheets', 'edit') : canEdit(currentUser, 'timesheets');

  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [briefDateDraft, setBriefDateDraft] = useState('');
  const [standbyDateDraft, setStandbyDateDraft] = useState('');
  const [preMobDateDraft, setPreMobDateDraft] = useState('');
  const [workingStartDateDraft, setWorkingStartDateDraft] = useState('');
  const [siteInductionDraft, setSiteInductionDraft] = useState('');
  const [toolboxTalkDraft, setToolboxTalkDraft] = useState('');
  const [riskAssessmentDraft, setRiskAssessmentDraft] = useState('');
  const [siteReadinessSaving, setSiteReadinessSaving] = useState(false);
  const [unassignDialogOpen, setUnassignDialogOpen] = useState(false);
  const [autoDailySyncing, setAutoDailySyncing] = useState(false);
  const [clearanceSavingStep, setClearanceSavingStep] = useState<0 | 2 | 3>(0);
  /** แก้ไขวันที่หลังบันทึกแล้ว — ใช้ร่วมกับโหมดแก้ทั้งฟอร์ม (legacy cascade) */
  const [clearanceEditMode, setClearanceEditMode] = useState<0 | 1 | 2 | 3 | 4>(0);
  /** แก้ไขเฉพาะขั้น 2 (สถานที่) — ไม่ปลดล็อกวัน Pre-Mob / Mob / วันเริ่มงาน */
  const [clearanceFormEditing, setClearanceFormEditing] = useState(false);
  const [clearanceFormSaving, setClearanceFormSaving] = useState(false);
  const [step2CascadeOpen, setStep2CascadeOpen] = useState(false);
  const [preMobConfigOpen, setPreMobConfigOpen] = useState(false);
  const [step2ChoiceDraft, setStep2ChoiceDraft] = useState<MobStep2Choice>('MOB');
  const [billingChargeDraft, setBillingChargeDraft] = useState<MobDayChargeSpec>(() =>
    defaultMobDayCharges('MOB').billing,
  );
  const [payrollChargeDraft, setPayrollChargeDraft] = useState<MobDayChargeSpec>(() =>
    defaultMobDayCharges('MOB').payroll,
  );
  const [locationCustomDraft, setLocationCustomDraft] = useState('');
  const [tripMobDemobLocationDraft, setTripMobDemobLocationDraft] = useState('');
  const [locationSaving, setLocationSaving] = useState(false);
  const [viewingCert, setViewingCert] = useState<WorkerCertificate | null>(null);
  const [certPreviewUrl, setCertPreviewUrl] = useState('');
  const [certPreviewLoading, setCertPreviewLoading] = useState(false);
  const [certPreviewError, setCertPreviewError] = useState('');
  const certPreviewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const firebaseApp = useFirebaseApp();

  // Standardized fetch from 'mobilizations' top-level collection
  useEffect(() => {
    async function fetchMobilization() {
      if (!firestore || !canViewMobilization) return;
      try {
        const mobRef = doc(firestore, 'mobilizations', id);
        const snap = await getDoc(mobRef);
        if (snap.exists()) {
          setAssignment({ id: snap.id, ...(snap.data() as object) } as Assignment);
        }
      } catch (err) {
        console.error('Failed to fetch mobilization data', err);
      } finally {
        setIsLoading(false);
      }
    }
    fetchMobilization();
  }, [firestore, id, canViewMobilization]);

  useEffect(() => {
    let cancelled = false;
    const attachment = viewingCert?.attachment;
    const hasFile = Boolean(attachment?.downloadUrl || attachment?.storagePath);
    if (!viewingCert || !hasFile) {
      setCertPreviewUrl('');
      setCertPreviewLoading(false);
      setCertPreviewError('');
      return;
    }
    setCertPreviewLoading(true);
    setCertPreviewError('');
    setCertPreviewUrl('');
    void resolveStorageAttachmentUrl(firebaseApp, {
      downloadUrl: attachment?.downloadUrl,
      storagePath: attachment?.storagePath,
    })
      .then((url) => {
        if (!cancelled) setCertPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setCertPreviewError('เปิดเอกสารไม่ได้ กรุณาลองใหม่ หรือเปิดจากทะเบียนคนงาน');
      })
      .finally(() => {
        if (!cancelled) setCertPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseApp, viewingCert]);

  const workerRef = useMemoFirebase(() => (firestore && assignment ? doc(firestore, 'workers', assignment.workerId) : null), [firestore, assignment?.workerId]);
  const { data: worker } = useDoc<Worker>(workerRef as any);

  const workerCertsQuery = useMemoFirebase(() => (firestore && assignment ? collection(firestore, 'workers', assignment.workerId, 'certificates') : null), [firestore, assignment?.workerId]);
  const { data: workerCerts } = useCollection<WorkerCertificate>(workerCertsQuery as any);

  const workerDrugTestsQuery = useMemoFirebase(
    () => (firestore && assignment ? collection(firestore, 'workers', assignment.workerId, 'drug_tests') : null),
    [firestore, assignment?.workerId],
  );
  const { data: workerDrugTests } = useCollection<WorkerDrugTest>(workerDrugTestsQuery as any);

  const workerDocsQuery = useMemoFirebase(
    () => (firestore && assignment ? collection(firestore, 'workers', assignment.workerId, 'documents') : null),
    [firestore, assignment?.workerId],
  );
  const { data: workerDocs } = useCollection<WorkerDocument>(workerDocsQuery as never);
  const medicalsQuery = useMemoFirebase(
    () => (firestore && assignment ? collection(firestore, 'workers', assignment.workerId, 'medical_records') : null),
    [firestore, assignment?.workerId],
  );
  const { data: workerMedicals } = useCollection<WorkerMedicalRecord>(medicalsQuery as never);
  const skipsQuery = useMemoFirebase(
    () => (firestore && assignment ? collection(firestore, 'workers', assignment.workerId, 'requirement_skips') : null),
    [firestore, assignment?.workerId],
  );
  const { data: requirementSkips } = useCollection<WorkerRequirementSkip>(skipsQuery as never);
  const catalogQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'worker_document_catalog') : null),
    [firestore],
  );
  const { data: workerDocCatalog } = useCollection<WorkerDocumentCatalogItem>(catalogQuery as never);
  const certReqQuery = useMemoFirebase(
    () =>
      firestore && assignment?.positionId
        ? collection(firestore, 'positions', assignment.positionId, 'certificate_requirements')
        : null,
    [firestore, assignment?.positionId],
  );
  const { data: positionCertRequirements } = useCollection<PositionCertificateRequirement>(certReqQuery as never);
  const ppeReqQuery = useMemoFirebase(
    () =>
      firestore && assignment?.positionId
        ? collection(firestore, 'positions', assignment.positionId, 'ppe_requirements')
        : null,
    [firestore, assignment?.positionId],
  );
  const { data: ppeRequirements } = useCollection<PositionPPERequirement>(ppeReqQuery as never);
  const toolReqQuery = useMemoFirebase(
    () =>
      firestore && assignment?.positionId
        ? collection(firestore, 'positions', assignment.positionId, 'tool_requirements')
        : null,
    [firestore, assignment?.positionId],
  );
  const { data: toolRequirements } = useCollection<PositionToolRequirement>(toolReqQuery as never);
  const fulfillmentQuery = useMemoFirebase(
    () =>
      firestore && assignment
        ? collection(firestore, 'mobilizations', assignment.id, MOBILIZATION_FULFILLMENT_SUBCOLLECTION)
        : null,
    [firestore, assignment?.id],
  );
  const { data: fulfillmentLines } = useCollection<MobilizationRequirementFulfillmentLine>(fulfillmentQuery as never);

  const panelDocRef = useMemoFirebase(
    () => (firestore ? doc(firestore, DRUG_TEST_PANEL_DOC_PATH[0], DRUG_TEST_PANEL_DOC_PATH[1]) : null),
    [firestore],
  );
  const { data: drugPanelDoc } = useDoc<{
    substances?: DrugTestPanelSubstance[];
    validityDays?: number;
    minBodyTemperatureC?: number;
    maxBodyTemperatureC?: number;
    minBloodPressureSystolic?: number;
    maxBloodPressureSystolic?: number;
    minBloodPressureDiastolic?: number;
    maxBloodPressureDiastolic?: number;
    minAlcoholMgPercent?: number;
    maxAlcoholMgPercent?: number;
  }>(panelDocRef as any);
  const panelSubstances = useMemo(
    () => (drugPanelDoc?.substances ?? []).filter((s) => s?.id && (s.label || '').trim()),
    [drugPanelDoc?.substances],
  );
  const drugValidityDays = resolveDrugTestValidityDays(drugPanelDoc?.validityDays);
  const drugGateMessage = mobDrugTestGateMessageTh(drugValidityDays);

  const mobReferenceYmd = useMemo(() => {
    if (!assignment) return thailandTodayYmd();
    return resolveMobReferenceDateYmd(assignment);
  }, [assignment]);

  const vitalThresholds = useMemo(() => resolveVitalThresholds(drugPanelDoc), [drugPanelDoc]);
  const cycleDrugTests = useMemo(
    () =>
      assignment
        ? drugTestsForMobCycle(workerDrugTests || [], assignment.id, assignment.mobCycleNumber || 1)
        : [],
    [assignment, workerDrugTests],
  );

  const mobDrugOk = useMemo(() => {
    if (!assignment) return false;
    return computeMobCycleDrugReady({
      panelSubstances,
      tests: workerDrugTests || [],
      assignmentId: assignment.id,
      cycle: assignment.mobCycleNumber || 1,
      validityDays: drugValidityDays,
      vitalThresholds,
    });
  }, [assignment, panelSubstances, workerDrugTests, drugValidityDays, vitalThresholds]);

  const drugTestChecklistStatus = useMemo((): ChecklistItemStatus => {
    if (mobDrugOk) return 'pass';
    return computeMobDrugTestChecklistStatus(panelSubstances, cycleDrugTests, mobReferenceYmd, drugValidityDays);
  }, [mobDrugOk, panelSubstances, cycleDrugTests, mobReferenceYmd, drugValidityDays]);

  const catalogLookup = useMemo(() => {
    const map = new Map((workerDocCatalog || []).map((item) => [(item.itemCode || '').toLowerCase(), item]));
    return (code: string | undefined) => map.get((code || '').toLowerCase()) ?? null;
  }, [workerDocCatalog]);

  const readinessSourcesLoaded =
    workerDocs != null &&
    workerMedicals != null &&
    requirementSkips != null &&
    workerDocCatalog != null &&
    positionCertRequirements != null &&
    ppeRequirements != null &&
    toolRequirements != null &&
    fulfillmentLines != null;

  const liveChecklist = useMemo(() => {
    if (!assignment || !readinessSourcesLoaded) return null;
    return liveMobilizationChecklist({
      assignment,
      worker,
      documents: workerDocs || [],
      medicals: workerMedicals || [],
      certificates: workerCerts || [],
      requirements: (positionCertRequirements || []).filter((req) => req.required),
      skips: requirementSkips || [],
      catalogLookup,
      ppeRequirements: ppeRequirements || [],
      toolRequirements: toolRequirements || [],
      fulfillment: fulfillmentMapFromLines(fulfillmentLines || []),
    });
  }, [
    assignment,
    worker,
    workerDocs,
    workerMedicals,
    workerCerts,
    positionCertRequirements,
    requirementSkips,
    catalogLookup,
    ppeRequirements,
    toolRequirements,
    fulfillmentLines,
    readinessSourcesLoaded,
  ]);

  useEffect(() => {
    if (!firestore || !assignment || !liveChecklist || !canEditMobilization) return;
    const current = assignment.readinessSummary;
    if (
      current?.passportValid === liveChecklist.passportValid &&
      current?.medicalValid === liveChecklist.medicalValid &&
      current?.certificatesComplete === liveChecklist.certificatesComplete &&
      current?.ppeIssued === liveChecklist.ppeIssued &&
      current?.toolsIssued === liveChecklist.toolsIssued
    ) {
      return;
    }
    void updateDoc(doc(firestore, 'mobilizations', assignment.id), {
      readinessSummary: { ...current, ...liveChecklist },
      updatedAt: Date.now(),
    }).catch((e) => console.warn('[mob] live readiness sync', e));
  }, [firestore, assignment, liveChecklist, canEditMobilization]);

  const posRef = useMemoFirebase(() => (firestore && assignment ? doc(firestore, 'positions', assignment.positionId) : null), [firestore, assignment?.positionId]);
  const { data: position } = useDoc<Position>(posRef as any);

  const waveRef = useMemoFirebase(() => (firestore && assignment?.waveId ? doc(firestore, 'waves', assignment.waveId) : null), [firestore, assignment?.waveId]);
  const { data: wave } = useDoc<Wave>(waveRef as any);

  const customerRef = useMemoFirebase(() => (firestore && assignment ? doc(firestore, 'customers', assignment.customerId) : null), [firestore, assignment?.customerId]);
  const { data: customer } = useDoc<Customer>(customerRef as any);

  const poRef = useMemoFirebase(() => (firestore && assignment?.poId ? doc(firestore, 'purchase_orders', assignment.poId) : null), [firestore, assignment?.poId]);
  const { data: po } = useDoc<PurchaseOrder>(poRef as any);

  const poLinesQuery = useMemoFirebase(
    () =>
      firestore && assignment?.poId
        ? collection(firestore, 'purchase_orders', assignment.poId, 'po_lines')
        : null,
    [firestore, assignment?.poId],
  );
  const { data: poLines } = useCollection<POLine>(poLinesQuery as any);

  const primaryPoLine = useMemo(() => {
    const lid = (assignment?.poLineId || '').trim();
    if (!lid || !poLines?.length) return undefined;
    return poLines.find((l) => l.id === lid);
  }, [assignment?.poLineId, poLines]);

  const contractRef = useMemoFirebase(() => (firestore && assignment?.contractId ? doc(firestore, 'main_contracts', assignment.contractId) : null), [firestore, assignment?.contractId]);
  const { data: contract } = useDoc<MainContract>(contractRef as any);
  const billingMobLocations = useMemo(() => getEffectiveMobDemobLocations(contract), [contract]);
  const showTripMobDemobSelect = Boolean(contract?.tripBillMobDemobFee) && billingMobLocations.length > 0;

  const positionRatesQuery = useMemoFirebase(
    () =>
      firestore && assignment?.contractId
        ? collection(firestore, 'main_contracts', assignment.contractId, 'position_rates')
        : null,
    [firestore, assignment?.contractId],
  );
  const { data: positionRates } = useCollection<PositionRate>(positionRatesQuery as any);

  const mobChargePositionRate = useMemo(() => {
    const pid = (assignment?.positionId || '').trim();
    if (!pid || !positionRates?.length) return null;
    return positionRates.find((r) => r.positionId === pid && r.active !== false) ?? null;
  }, [assignment?.positionId, positionRates]);

  const mobChargePreviewRates = useMemo(() => {
    if (!assignment) return null;
    const workMode = (assignment.workMode === 'ONSHORE' ? 'ONSHORE' : 'OFFSHORE') as
      | 'ONSHORE'
      | 'OFFSHORE';
    const pkg = defaultPackageHoursForWorkMode(assignment.workMode);
    const sellWorking = primaryPoLine
      ? resolveBillingSellWorkingDayRate({
          poLine: primaryPoLine,
          workMode,
          contractRate: mobChargePositionRate ?? undefined,
        })
      : 0;
    const costWorking = Math.max(
      0,
      Number(primaryPoLine?.costBaselineSnapshot) ||
        (mobChargePositionRate
          ? resolveMatrixCostRate(
              mobChargePositionRate,
              workMode === 'ONSHORE' ? 'onshore_working_day' : 'offshore_working_day',
            ) ?? 0
          : 0),
    );
    const otMult =
      Number((primaryPoLine?.costOtRulesSnapshot as { afterShift?: number } | undefined)?.afterShift) ||
      1.5;
    return buildMobDayChargeBahtPreviewRates({
      packageHours: pkg,
      positionRate: mobChargePositionRate,
      sellWorkingDayRate: sellWorking,
      costWorkingDayRate: costWorking,
      otAfterShiftMultiplier: otMult,
      workMode: assignment.workMode,
    });
  }, [assignment, primaryPoLine, mobChargePositionRate]);

  useEffect(() => {
    if (!assignment) return;
    // Do not clobber in-progress Final Clearance form edits (e.g. Pre-Mob-only date change).
    if (clearanceFormEditing) return;
    const brief = (assignment.mobBriefDate || '').trim();
    setBriefDateDraft(brief || (assignment.mobBriefSkipped ? '' : thailandTodayYmd()));
    const preMob = (assignment.mobPreMobDate || '').trim();
    setPreMobDateDraft(preMob || thailandTodayYmd());
    const standby = (assignment.mobStandbyDate || '').trim();
    setStandbyDateDraft(standby || thailandTodayYmd());
    const work = (assignment.mobWorkingStartDate || '').trim();
    const baseStandby = standby || thailandTodayYmd();
    setWorkingStartDateDraft(work || addDaysToYmd(baseStandby, 1));
    setSiteInductionDraft((assignment.siteInductionYmd || '').trim());
    setToolboxTalkDraft((assignment.toolboxTalkYmd || '').trim());
    setRiskAssessmentDraft((assignment.riskAssessmentYmd || '').trim());
  }, [
    assignment?.id,
    assignment?.mobBriefDate,
    assignment?.mobBriefSkipped,
    assignment?.mobPreMobDate,
    assignment?.mobStandbyDate,
    assignment?.mobWorkingStartDate,
    assignment?.siteInductionYmd,
    assignment?.toolboxTalkYmd,
    assignment?.riskAssessmentYmd,
    clearanceFormEditing,
  ]);

  useEffect(() => {
    if (!assignment) return;
    if (clearanceFormEditing) return;
    setLocationCustomDraft((assignment.workLocation || '').trim());
    setTripMobDemobLocationDraft((assignment.tripMobDemobLocationKey || '').trim());
  }, [assignment?.id, assignment?.workLocation, assignment?.tripMobDemobLocationKey, clearanceFormEditing]);

  const readinessAssignment = useMemo(() => {
    if (!assignment || !liveChecklist) return assignment;
    return {
      ...assignment,
      readinessSummary: { ...assignment.readinessSummary, ...liveChecklist },
    };
  }, [assignment, liveChecklist]);

  /** เมื่อสถานที่บันทึกแล้วและ checklist ผ่านทีหลัง — stamp READY_TO_MOB อัตโนมัติ */
  useEffect(() => {
    if (!firestore || !assignment || !currentUser?.id || !canEditMobilization) return;
    if (isMobUnassigned(assignment)) return;
    if (!assignmentHasMobLocationForPhase1(assignment)) return;
    if (!readinessAssignment || !isTravelReadyDisplay(readinessAssignment, mobDrugOk)) return;
    if (isFinalClearanceStep1Done(assignment)) return;
    if (isFinalClearanceMobDone(assignment)) return;
    const now = Date.now();
    const today = thailandTodayYmd();
    void updateDoc(doc(firestore, 'mobilizations', assignment.id), {
      mobReadyToTravelDate: today,
      mobReadyToTravelAt: now,
      mobReadyToTravelByUserId: currentUser.id,
      mobilizationStatus: 'READY_TO_MOBILIZE',
      deploymentStatus: 'READY_TO_MOB',
      updatedAt: now,
    }).catch((e) => console.warn('[mob] auto READY_TO_MOB stamp', e));
  }, [
    firestore,
    assignment,
    currentUser?.id,
    canEditMobilization,
    mobDrugOk,
    readinessAssignment,
  ]);

  /** Waiting MOB หลังจบงานแต่ยังมีค่า Final clearance / ไซต์รอบเก่าค้าง — เคลียร์ให้เริ่มรอบใหม่ */
  const remobStaleHealKeyRef = useRef<string>('');
  useEffect(() => {
    if (!firestore || !assignment || !canEditMobilization) return;
    if (!assignmentHasStaleFinalClearanceWhileAwaitingRemob(assignment)) return;
    const healKey = `${assignment.id}:${assignment.mobCycleNumber ?? 1}:${assignment.mobLocationEndDate ?? ''}`;
    if (remobStaleHealKeyRef.current === healKey) return;
    remobStaleHealKeyRef.current = healKey;
    const now = Date.now();
    void updateDoc(doc(firestore, 'mobilizations', assignment.id), {
      ...buildMobRemobClearanceDeleteFields(deleteField()),
      updatedAt: now,
    })
      .then(async () => {
        const snap = await getDoc(doc(firestore, 'mobilizations', assignment.id));
        if (snap.exists()) {
          setAssignment({ id: snap.id, ...(snap.data() as object) } as Assignment);
        }
        const ym = thailandTodayYmd().slice(0, 7);
        if ((assignment.poId || '').trim() && (assignment.workerId || '').trim()) {
          await healOneTimesheetPerWorkerPoDayInMonth(firestore, {
            workerId: assignment.workerId,
            purchaseOrderId: assignment.poId,
            keepAssignmentId: assignment.id,
            monthYm: ym,
          });
        }
        setBriefDateDraft(thailandTodayYmd());
        setPreMobDateDraft(thailandTodayYmd());
        setStandbyDateDraft(thailandTodayYmd());
        setWorkingStartDateDraft(addDaysToYmd(thailandTodayYmd(), 1));
        setLocationCustomDraft('');
        setTripMobDemobLocationDraft('');
        setClearanceEditMode(0);
        toast({
          title: 'เริ่มรอบ Mobilization ใหม่',
          description: 'เคลียร์ค่า Final clearance / ไซต์รอบเก่าแล้ว — ระบุสถานที่และวัน Pre-Mob/Mob ใหม่',
        });
      })
      .catch((e: unknown) => {
        remobStaleHealKeyRef.current = '';
        toast({
          variant: 'destructive',
          title: 'เคลียร์ค่ารอบเก่าไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      });
  }, [firestore, assignment, canEditMobilization, toast]);

  const patchMobilization = (patch: Record<string, unknown>) => {
    if (!firestore || !canEditMobilization) return;
    const mobRef = doc(firestore, 'mobilizations', id);
    const next = { ...patch, updatedAt: Date.now() };
    updateDocumentNonBlocking(mobRef, next);
    setAssignment((prev) => (prev ? ({ ...prev, ...next } as Assignment) : null));
  };

  const workerTimesheetName =
    worker?.firstName || worker?.lastName
      ? `${worker?.firstName || ''} ${worker?.lastName || ''}`.trim()
      : (assignment?.workerName || '').trim();

  const adoptRegistryPosition = async (base: Assignment): Promise<Assignment> => {
    if (!firestore || !mobStillUsesRegistryPosition(base)) return base;
    const res = await syncOpenMobPositionFromWorker(firestore, base, worker);
    if (!res.updated) return base;
    setAssignment((prev) => (prev && prev.id === base.id ? { ...prev, positionId: res.positionId } : prev));
    return { ...base, positionId: res.positionId };
  };

  useEffect(() => {
    if (!firestore || !assignment || !worker || !canEditMobilization) return;
    if (!mobStillUsesRegistryPosition(assignment)) return;
    const next = openMobPositionId(assignment, worker);
    if (!next || next === (assignment.positionId || '').trim()) return;
    let cancelled = false;
    void syncOpenMobPositionFromWorker(firestore, assignment, worker)
      .then((res) => {
        if (cancelled || !res.updated) return;
        setAssignment((prev) =>
          prev && prev.id === assignment.id ? { ...prev, positionId: res.positionId } : prev,
        );
      })
      .catch((err) => console.error('[mob position sync]', err));
    return () => {
      cancelled = true;
    };
  }, [firestore, assignment, worker, canEditMobilization]);

  const travelReady = useMemo(
    () => (readinessAssignment ? isTravelReadyDisplay(readinessAssignment, mobDrugOk) : false),
    [readinessAssignment, mobDrugOk],
  );

  const travelBadge = useMemo(
    () =>
      readinessAssignment
        ? travelReadyBadgeState(readinessAssignment, mobDrugOk)
        : { ready: false, label: 'blocked' as const },
    [readinessAssignment, mobDrugOk],
  );

  const briefSaveGate = useMemo(() => {
    if (!assignment) return { ok: false as const, message: '' };
    return canSaveFinalClearanceBrief(assignment, {
      editingExisting: clearanceFormEditing || clearanceEditMode === 1,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
  }, [assignment, clearanceFormEditing, clearanceEditMode, mobDrugOk, travelReady, drugGateMessage]);

  const preMobSaveGate = useMemo(() => {
    if (!assignment) return { ok: false as const, message: '' };
    return canSaveFinalClearancePreMob(assignment, {
      editingExisting: clearanceFormEditing || clearanceEditMode === 2,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
  }, [assignment, clearanceFormEditing, clearanceEditMode, mobDrugOk, travelReady, drugGateMessage]);

  const mobSaveGate = useMemo(() => {
    if (!assignment) return { ok: false as const, message: '' };
    const drugOpts = { drugOk: mobDrugOk, drugMessage: drugGateMessage, travelReady };
    if (clearanceFormEditing || clearanceEditMode === 3) {
      return canSaveFinalClearanceMob(assignment, { editingExisting: true, ...drugOpts });
    }
    return canSaveFinalClearanceMob(assignment, drugOpts);
  }, [assignment, clearanceFormEditing, clearanceEditMode, mobDrugOk, travelReady, drugGateMessage]);

  const step3SaveGate = useMemo(() => {
    if (!assignment) return { ok: false as const, message: '' };
    return canSaveFinalClearanceWorkStart(assignment, {
      editingExisting: clearanceFormEditing || clearanceEditMode === 4,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
  }, [assignment, clearanceFormEditing, clearanceEditMode, mobDrugOk, drugGateMessage, travelReady]);

  const syncClearanceDraftsFromAssignment = (a: Assignment) => {
    setLocationCustomDraft((a.workLocation || '').trim());
    setTripMobDemobLocationDraft((a.tripMobDemobLocationKey || '').trim());
    // Prefer saved ymd; fall back to today only when the step has no saved date yet
    // (matches the non-edit draft init effect — avoids empty pickers after «แก้ไข»).
    const brief = (a.mobBriefDate || '').trim();
    const pre = (a.mobPreMobDate || '').trim();
    const standby = (a.mobStandbyDate || '').trim();
    const work = (a.mobWorkingStartDate || '').trim();
    setBriefDateDraft(brief || (a.mobBriefSkipped ? '' : thailandTodayYmd()));
    setPreMobDateDraft(pre || (a.mobPreMobSkipped ? '' : thailandTodayYmd()));
    setStandbyDateDraft(standby || (a.mobMobSkipped ? '' : thailandTodayYmd()));
    const baseStandby = standby || thailandTodayYmd();
    setWorkingStartDateDraft(work || addDaysToYmd(baseStandby, 1));
  };

  const beginClearanceFormEdit = () => {
    if (!assignment) return;
    syncClearanceDraftsFromAssignment(assignment);
    setClearanceEditMode(0);
    setClearanceFormEditing(true);
  };

  const cancelClearanceFormEdit = () => {
    if (assignment) syncClearanceDraftsFromAssignment(assignment);
    setClearanceFormEditing(false);
    setClearanceEditMode(0);
  };

  const beginStepDateEdit = (step: 1 | 2 | 3 | 4) => {
    if (!assignment || !canEditMobilization || isMobUnassigned(assignment)) return;
    // แก้วัน Mob หลังเริ่มงานแล้ว → ต้องย้อนขั้น 6 ก่อน (cascade)
    if (step === 3 && isFinalClearanceStep3Done(assignment)) {
      setStep2CascadeOpen(true);
      return;
    }
    syncClearanceDraftsFromAssignment(assignment);
    setClearanceFormEditing(false);
    setClearanceEditMode(step);
  };

  const cancelStepDateEdit = () => {
    if (assignment) syncClearanceDraftsFromAssignment(assignment);
    setClearanceEditMode(0);
  };

  const assignedYmdForOrder = useMemo(
    () => (assignment ? assignmentAssignedYmd(assignment) : ''),
    [assignment],
  );

  /**
   * ขอบเขตวันที่ขั้น 3–6 — ล็อกปฏิทินเฉพาะขั้นที่**บันทึกยืนยันแล้ว**
   * (draft / cascade อัตโนมัติห้ามมาบีบ min–max ของขั้นที่ยังไม่กด Brief/Pre-Mob/Mob/Start)
   * ลำดับจริงยังตรวจตอนบันทึกด้วย validateFinalClearanceDateOrder
   */
  const clearanceDateBounds = useMemo(() => {
    const isYmd = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    const assigned = assignedYmdForOrder;
    const briefSkipped = assignment?.mobBriefSkipped === true;
    const preSkipped = assignment?.mobPreMobSkipped === true;
    const mobSkipped = assignment?.mobMobSkipped === true;

    const briefDone = assignment ? isFinalClearanceBriefDone(assignment) : false;
    const preDone = assignment ? isFinalClearancePreMobDone(assignment) : false;
    const mobDone = assignment ? isFinalClearanceMobDone(assignment) : false;
    const workDone = assignment ? isFinalClearanceStep3Done(assignment) : false;

    const savedBrief = !briefSkipped ? (assignment?.mobBriefDate || '').trim() : '';
    const savedPre = !preSkipped ? (assignment?.mobPreMobDate || '').trim() : '';
    const savedMob = !mobSkipped ? (assignment?.mobStandbyDate || '').trim() : '';
    const savedWork = (assignment?.mobWorkingStartDate || '').trim();

    const dayBefore = (ymd: string) => (isYmd(ymd) ? addDaysToYmd(ymd, -1) : '');
    const dayAfter = (ymd: string) => (isYmd(ymd) ? addDaysToYmd(ymd, 1) : '');

    const briefMin = assigned || undefined;
    const briefMax =
      preDone && !preSkipped && isYmd(savedPre)
        ? dayBefore(savedPre)
        : mobDone && !mobSkipped && isYmd(savedMob)
          ? dayBefore(savedMob)
          : workDone && isYmd(savedWork)
            ? dayBefore(savedWork)
            : undefined;

    const preMin =
      briefDone && !briefSkipped && isYmd(savedBrief)
        ? dayAfter(savedBrief)
        : assigned || undefined;
    const preMax =
      mobDone && !mobSkipped && isYmd(savedMob)
        ? dayBefore(savedMob)
        : workDone && isYmd(savedWork)
          ? dayBefore(savedWork)
          : undefined;

    const mobMin =
      preDone && !preSkipped && isYmd(savedPre)
        ? dayAfter(savedPre)
        : briefDone && !briefSkipped && isYmd(savedBrief)
          ? dayAfter(savedBrief)
          : assigned || undefined;
    const mobMax = workDone && isYmd(savedWork) ? dayBefore(savedWork) : undefined;

    const workMin =
      mobDone && !mobSkipped && isYmd(savedMob)
        ? dayAfter(savedMob)
        : preDone && !preSkipped && isYmd(savedPre)
          ? dayAfter(savedPre)
          : briefDone && !briefSkipped && isYmd(savedBrief)
            ? dayAfter(savedBrief)
            : assigned || undefined;

    return {
      briefMin: briefMin && isYmd(briefMin) ? briefMin : undefined,
      briefMax: briefMax && isYmd(briefMax) ? briefMax : undefined,
      preMin: preMin && isYmd(preMin) ? preMin : undefined,
      preMax: preMax && isYmd(preMax) ? preMax : undefined,
      mobMin: mobMin && isYmd(mobMin) ? mobMin : undefined,
      mobMax: mobMax && isYmd(mobMax) ? mobMax : undefined,
      workMin: workMin && isYmd(workMin) ? workMin : undefined,
    };
  }, [assignment, assignedYmdForOrder]);

  const confirmStep2CascadeAndEdit = async () => {
    if (!firestore || !assignment) return;
    try {
      const standby = (assignment.mobStandbyDate || '').trim();
      const oldWork = (assignment.mobWorkingStartDate || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(standby) && /^\d{4}-\d{2}-\d{2}$/.test(oldWork)) {
        const after = addDaysToYmd(standby, 1);
        if (after <= oldWork) {
          await deleteDraftMobFinalClearanceTimesheetsInRange(
            firestore,
            assignment.workerId,
            assignment.id,
            after,
            oldWork,
          );
        }
      }
      const mobRef = doc(firestore, 'mobilizations', id);
      await updateDoc(mobRef, {
        mobWorkingStartDate: deleteField(),
        mobWorkingStartedAt: deleteField(),
        mobWorkingStartedByUserId: deleteField(),
        deploymentStatus: 'MOBILIZING',
        mobilizationStatus: 'MOBILIZING',
        mobLocationPhase: 'location_selected',
        updatedAt: Date.now(),
      });
      const snap = await getDoc(mobRef);
      if (snap.exists()) {
        setAssignment({ id: snap.id, ...(snap.data() as object) } as Assignment);
      }
      setClearanceEditMode(3);
      setStandbyDateDraft((assignment.mobStandbyDate || '').trim() || thailandTodayYmd());
      setStep2CascadeOpen(false);
      toast({
        title: 'ย้อนขั้นเริ่มงานแล้ว',
        description: 'แก้วัน Mob ได้ — บันทึกขั้นที่ 6 ใหม่หลังแก้เสร็จ',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ variant: 'destructive', title: 'ย้อนขั้นไม่สำเร็จ', description: msg });
    }
  };

  const runSaveBrief = async (opts?: { quiet?: boolean }) => {
    if (!firestore || !assignment || !currentUser?.id || !po) return false;
    const ymd = (briefDateDraft || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      toast({ variant: 'destructive', title: 'วันที่ไม่ถูกต้อง', description: 'เลือกวัน Brief (รูปแบบ yyyy-mm-dd)' });
      return false;
    }
    const orderGate = validateFinalClearanceDateOrder({
      assignedYmd: assignmentAssignedYmd(assignment),
      briefYmd: ymd,
      briefSkipped: false,
      preMobYmd: (preMobDateDraft || '').trim() || (assignment.mobPreMobDate || '').trim(),
      preMobSkipped: assignment.mobPreMobSkipped === true,
      mobYmd: (standbyDateDraft || '').trim() || (assignment.mobStandbyDate || '').trim(),
      mobSkipped: assignment.mobMobSkipped === true,
      workStartYmd: (workingStartDateDraft || '').trim() || (assignment.mobWorkingStartDate || '').trim(),
    });
    if (!orderGate.ok) {
      toast({ variant: 'destructive', title: 'ลำดับวันที่ไม่ถูกต้อง', description: orderGate.message });
      return false;
    }
    const editing = clearanceFormEditing || clearanceEditMode === 1;
    const gate = canSaveFinalClearanceBrief(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return false;
    }
    let line = primaryPoLine;
    if (!line && assignment.poId && assignment.poLineId) {
      const snap = await getDoc(doc(firestore, 'purchase_orders', assignment.poId, 'po_lines', assignment.poLineId));
      if (snap.exists()) line = { id: snap.id, ...(snap.data() as object) } as POLine;
    }
    if (!line?.id) {
      toast({
        variant: 'destructive',
        title: 'ไม่พบบรรทัด PO',
        description: 'ต้องมี poLineId และข้อมูลบรรทัด PO เพื่อบันทึก timesheet',
      });
      return false;
    }
    if (!canEditTimesheets) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อบันทึกลงตารางรายวัน' });
      return false;
    }
    setClearanceSavingStep(2);
    try {
      const asg = await adoptRegistryPosition(assignment);
      const prevBrief = (asg.mobBriefDate || '').trim();
      if (editing && prevBrief && /^\d{4}-\d{2}-\d{2}$/.test(prevBrief) && prevBrief !== ymd) {
        await deleteDraftMobFinalClearanceTimesheetsInRange(
          firestore,
          assignment.workerId,
          assignment.id,
          prevBrief,
          prevBrief,
        );
      }
      if (editing && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
        await deleteDraftMobFinalClearanceTimesheetsInRange(firestore, assignment.workerId, assignment.id, ymd, ymd);
      }
      await upsertMobClearanceDailyTimesheet(firestore, currentUser as AppUser, {
        assignment: asg,
        po,
        line,
        workerDisplayName: workerTimesheetName || asg.workerId,
        kind: 'brief_day',
        dateYmd: ymd,
        bypassPoMonthLock: true,
        overwriteConflictingEventType: true,
      });
      const now = Date.now();
      patchMobilization({
        mobBriefDate: ymd,
        mobBriefRecordedAt: now,
        mobBriefRecordedByUserId: currentUser.id,
        mobBriefSkipped: false,
      });
      setClearanceEditMode(0);
      if (!opts?.quiet) {
        toast({
          title: editing ? 'แก้ไขวัน Brief แล้ว' : 'บันทึก Brief แล้ว',
          description: `วันที่ ${ymd} · ลงเวลาได้ตั้งแต่วันนี้เป็นต้นไป`,
        });
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'บันทึก Brief ไม่สำเร็จ', description: msg });
      return false;
    } finally {
      setClearanceSavingStep(0);
    }
  };

  const runSkipBrief = async () => {
    if (!firestore || !assignment || !currentUser?.id || !canEditMobilization) return;
    const editing = clearanceEditMode === 1;
    if (isFinalClearanceBriefDone(assignment) && !editing) {
      toast({
        variant: 'destructive',
        title: 'ข้าม Brief ไม่ได้',
        description: 'วัน Brief บันทึกแล้ว — แก้วันที่ที่ตารางลงเวลา',
      });
      return;
    }
    const gate = canSaveFinalClearanceBrief(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return;
    }
    const prevBrief = (assignment.mobBriefDate || '').trim();
    const alreadySkipped = assignment.mobBriefSkipped === true && !/^\d{4}-\d{2}-\d{2}$/.test(prevBrief);
    if (alreadySkipped) {
      toast({ title: 'ข้าม Brief อยู่แล้ว' });
      return;
    }
    setClearanceSavingStep(2);
    try {
      if (/^\d{4}-\d{2}-\d{2}$/.test(prevBrief)) {
        if (!canEditTimesheets) {
          toast({
            variant: 'destructive',
            title: 'ไม่มีสิทธิ์',
            description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อลบวัน Brief ที่บันทึกไว้',
          });
          return;
        }
        await deleteDraftMobFinalClearanceTimesheetsInRange(
          firestore,
          assignment.workerId,
          assignment.id,
          prevBrief,
          prevBrief,
        );
      }
      const now = Date.now();
      const mobRef = doc(firestore, 'mobilizations', id);
      await updateDoc(mobRef, {
        mobBriefSkipped: true,
        mobBriefRecordedAt: now,
        mobBriefRecordedByUserId: currentUser.id,
        mobBriefDate: deleteField(),
        updatedAt: now,
      });
      const snap = await getDoc(mobRef);
      if (snap.exists()) {
        setAssignment({ id: snap.id, ...(snap.data() as object) } as Assignment);
      }
      setBriefDateDraft('');
      setClearanceEditMode(0);
      toast({
        title: 'ข้าม Brief แล้ว',
        description: /^\d{4}-\d{2}-\d{2}$/.test(prevBrief)
          ? `ลบวัน Brief ${prevBrief} แล้ว — ไปขั้น Pre-Mob ได้`
          : 'ไม่มีวัน Brief — ไปขั้น Pre-Mob ได้',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'ข้าม Brief ไม่สำเร็จ', description: msg });
    } finally {
      setClearanceSavingStep(0);
    }
  };

  const runSavePreMob = async (opts?: { quiet?: boolean }) => {
    if (!firestore || !assignment || !currentUser?.id || !po) return false;
    const ymd = (preMobDateDraft || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      toast({ variant: 'destructive', title: 'วันที่ไม่ถูกต้อง', description: 'เลือกวัน Pre-Mob (รูปแบบ yyyy-mm-dd)' });
      return false;
    }
    const orderGate = validateFinalClearanceDateOrder({
      assignedYmd: assignmentAssignedYmd(assignment),
      briefYmd: (briefDateDraft || '').trim() || (assignment.mobBriefDate || '').trim(),
      briefSkipped: assignment.mobBriefSkipped === true,
      preMobYmd: ymd,
      preMobSkipped: false,
      mobYmd: (standbyDateDraft || '').trim() || (assignment.mobStandbyDate || '').trim(),
      mobSkipped: assignment.mobMobSkipped === true,
      workStartYmd: (workingStartDateDraft || '').trim() || (assignment.mobWorkingStartDate || '').trim(),
    });
    if (!orderGate.ok) {
      toast({ variant: 'destructive', title: 'ลำดับวันที่ไม่ถูกต้อง', description: orderGate.message });
      return false;
    }
    const editing = clearanceFormEditing || clearanceEditMode === 2;
    const gate = canSaveFinalClearancePreMob(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return false;
    }
    let line = primaryPoLine;
    if (!line && assignment.poId && assignment.poLineId) {
      const snap = await getDoc(doc(firestore, 'purchase_orders', assignment.poId, 'po_lines', assignment.poLineId));
      if (snap.exists()) line = { id: snap.id, ...(snap.data() as object) } as POLine;
    }
    if (!line?.id) {
      toast({
        variant: 'destructive',
        title: 'ไม่พบบรรทัด PO',
        description: 'ต้องมี poLineId และข้อมูลบรรทัด PO เพื่อบันทึก timesheet',
      });
      return false;
    }
    if (!canEditTimesheets) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อบันทึกลงตารางรายวัน' });
      return false;
    }
    const defaults = defaultMobDayCharges('PRE_MOB');
    const billing = normalizeMobDayChargeSpec(defaults.billing);
    const payroll = normalizeMobDayChargeSpec(defaults.payroll);
    setClearanceSavingStep(2);
    try {
      const asg = await adoptRegistryPosition(assignment);
      const prevPreMob = (asg.mobPreMobDate || '').trim();
      if (editing && prevPreMob && /^\d{4}-\d{2}-\d{2}$/.test(prevPreMob) && prevPreMob !== ymd) {
        await deleteDraftMobFinalClearanceTimesheetsInRange(
          firestore,
          assignment.workerId,
          assignment.id,
          prevPreMob,
          prevPreMob,
        );
      }
      if (editing && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
        await deleteDraftMobFinalClearanceTimesheetsInRange(firestore, assignment.workerId, assignment.id, ymd, ymd);
      }
      await upsertMobClearanceDailyTimesheet(firestore, currentUser as AppUser, {
        assignment: asg,
        po,
        line,
        workerDisplayName: workerTimesheetName || asg.workerId,
        kind: 'standby_day',
        dateYmd: ymd,
        bypassPoMonthLock: true,
        billingCharge: billing,
        payrollCharge: payroll,
        overwriteConflictingEventType: true,
        remarkOverride: `Mob — Final clearance · Pre-Mob · SB 8 ชม. · วางบิล ${formatMobDayChargeSummary(billing)} · จ่าย ${formatMobDayChargeSummary(payroll)}`,
      });
      const now = Date.now();
      patchMobilization({
        mobPreMobDate: ymd,
        mobPreMobRecordedAt: now,
        mobPreMobRecordedByUserId: currentUser.id,
        mobPreMobSkipped: false,
        mobStep2Choice: 'PRE_MOB',
      });
      setClearanceEditMode(0);
      /** มี Mob หรือเริ่มงานแล้ว — ซิงค์ช่องว่างหลัง Premob ให้ขึ้นในตารางเพื่อแก้ได้ */
      if (isFinalClearanceMobDone(assignment) || isFinalClearanceStep3Done(assignment)) {
        try {
          const r = await syncPoActiveAutoDailyForAssignment(firestore, assignment.id, currentUser as AppUser, {
            ignoreBundleAutoDisabled: true,
          });
          if (r.created + r.updated > 0) {
            if (!opts?.quiet) {
              toast({
                title: editing ? 'แก้ไขวัน Pre-Mob และซิงค์ตารางแล้ว' : 'บันทึก Pre-Mob และซิงค์ตารางแล้ว',
                description: `วันที่ ${ymd} · สร้าง ${r.created} · อัปเดต ${r.updated} · ช่วงหลัง Premob พร้อมแก้ในตาราง`,
              });
            }
            return true;
          }
        } catch (e) {
          console.warn('[mob] auto daily after pre-mob edit', e);
        }
      }
      if (!opts?.quiet) {
        toast({
          title: editing ? 'แก้ไขวัน Pre-Mob แล้ว' : 'บันทึก Pre-Mob แล้ว',
          description: `วันที่ ${ymd} · SB 8 ชม. (วางบิล / จ่ายลูกจ้าง) · ลงเวลาได้ตั้งแต่วันนี้เป็นต้นไป`,
        });
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'บันทึก Pre-Mob ไม่สำเร็จ', description: msg });
      return false;
    } finally {
      setClearanceSavingStep(0);
    }
  };

  const runSkipPreMob = async () => {
    if (!firestore || !assignment || !currentUser?.id || !canEditMobilization) return;
    const editing = clearanceEditMode === 2;
    if (isFinalClearancePreMobDone(assignment) && !editing) {
      toast({
        variant: 'destructive',
        title: 'ข้าม Pre-Mob ไม่ได้',
        description: 'วัน Pre-Mob บันทึกแล้ว — แก้วันที่ที่ตารางลงเวลา',
      });
      return;
    }
    const gate = canSaveFinalClearancePreMob(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return;
    }
    const prevPre = (assignment.mobPreMobDate || '').trim();
    const alreadySkipped = assignment.mobPreMobSkipped === true && !/^\d{4}-\d{2}-\d{2}$/.test(prevPre);
    if (alreadySkipped) {
      toast({ title: 'ข้าม Pre-Mob อยู่แล้ว' });
      return;
    }
    setClearanceSavingStep(2);
    try {
      if (/^\d{4}-\d{2}-\d{2}$/.test(prevPre)) {
        if (!canEditTimesheets) {
          toast({
            variant: 'destructive',
            title: 'ไม่มีสิทธิ์',
            description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อลบวัน Pre-Mob ที่บันทึกไว้',
          });
          return;
        }
        await deleteDraftMobFinalClearanceTimesheetsInRange(
          firestore,
          assignment.workerId,
          assignment.id,
          prevPre,
          prevPre,
        );
        const workYmd = (assignment.mobWorkingStartDate || '').trim();
        if (workYmd === prevPre && isFinalClearanceStep3Done(assignment) && po) {
          let line = primaryPoLine;
          if (!line && assignment.poId && assignment.poLineId) {
            const snap = await getDoc(
              doc(firestore, 'purchase_orders', assignment.poId, 'po_lines', assignment.poLineId),
            );
            if (snap.exists()) line = { id: snap.id, ...(snap.data() as object) } as POLine;
          }
          if (line?.id) {
            await upsertMobClearanceDailyTimesheet(firestore, currentUser as AppUser, {
              assignment,
              po,
              line,
              workerDisplayName: workerTimesheetName || assignment.workerId,
              kind: 'work_day',
              dateYmd: workYmd,
              bypassPoMonthLock: true,
              overwriteConflictingEventType: true,
            });
          }
        } else if (isFinalClearanceStep3Done(assignment)) {
          try {
            await syncPoActiveAutoDailyForAssignment(firestore, assignment.id, currentUser as AppUser, {
              ignoreBundleAutoDisabled: true,
            });
          } catch (e) {
            console.warn('[mob] auto daily after skip pre-mob', e);
          }
        }
      }
      const now = Date.now();
      const mobRef = doc(firestore, 'mobilizations', id);
      await updateDoc(mobRef, {
        mobPreMobSkipped: true,
        mobPreMobRecordedAt: now,
        mobPreMobRecordedByUserId: currentUser.id,
        mobPreMobDate: deleteField(),
        updatedAt: now,
      });
      const snap = await getDoc(mobRef);
      if (snap.exists()) {
        setAssignment({ id: snap.id, ...(snap.data() as object) } as Assignment);
      }
      setPreMobDateDraft('');
      toast({
        title: 'ข้าม Pre-Mob แล้ว',
        description: /^\d{4}-\d{2}-\d{2}$/.test(prevPre)
          ? `ลบวัน Pre-Mob ${prevPre} แล้ว — ไม่มีวัน Standby · เริ่มที่วันทำงานได้`
          : 'ไม่มีวัน Pre-Mob — ไปขั้น Mob ได้',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'ข้าม Pre-Mob ไม่สำเร็จ', description: msg });
    } finally {
      setClearanceSavingStep(0);
    }
  };

  /** ไม่มี Mob — ไม่บันทึกวัน M1 · ตารางเวลาจะเริ่มที่วันทำงานเลย */
  const runSkipMob = async () => {
    if (!firestore || !assignment || !currentUser?.id || !canEditMobilization) return;
    const editing = clearanceEditMode === 3;
    if (isFinalClearanceMobDone(assignment) && !editing) {
      toast({
        variant: 'destructive',
        title: 'ข้าม Mob ไม่ได้',
        description: 'วัน Mob บันทึกแล้ว — แก้วันที่ที่ตารางลงเวลา',
      });
      return;
    }
    const gate = canSaveFinalClearanceMob(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return;
    }
    const prevMob = (assignment.mobStandbyDate || '').trim();
    const alreadySkipped = assignment.mobMobSkipped === true && !/^\d{4}-\d{2}-\d{2}$/.test(prevMob);
    if (alreadySkipped) {
      toast({ title: 'ข้าม Mob อยู่แล้ว' });
      return;
    }
    setClearanceSavingStep(2);
    try {
      if (/^\d{4}-\d{2}-\d{2}$/.test(prevMob)) {
        if (!canEditTimesheets) {
          toast({
            variant: 'destructive',
            title: 'ไม่มีสิทธิ์',
            description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อลบวัน Mob ที่บันทึกไว้',
          });
          return;
        }
        await deleteDraftMobFinalClearanceTimesheetsInRange(
          firestore,
          assignment.workerId,
          assignment.id,
          prevMob,
          prevMob,
        );
        const workYmd = (assignment.mobWorkingStartDate || '').trim();
        if (workYmd === prevMob && isFinalClearanceStep3Done(assignment) && po) {
          let line = primaryPoLine;
          if (!line && assignment.poId && assignment.poLineId) {
            const snap = await getDoc(
              doc(firestore, 'purchase_orders', assignment.poId, 'po_lines', assignment.poLineId),
            );
            if (snap.exists()) line = { id: snap.id, ...(snap.data() as object) } as POLine;
          }
          if (line?.id) {
            await upsertMobClearanceDailyTimesheet(firestore, currentUser as AppUser, {
              assignment,
              po,
              line,
              workerDisplayName: workerTimesheetName || assignment.workerId,
              kind: 'work_day',
              dateYmd: workYmd,
              bypassPoMonthLock: true,
              overwriteConflictingEventType: true,
            });
          }
        } else if (isFinalClearanceStep3Done(assignment)) {
          try {
            await syncPoActiveAutoDailyForAssignment(firestore, assignment.id, currentUser as AppUser, {
              ignoreBundleAutoDisabled: true,
            });
          } catch (e) {
            console.warn('[mob] auto daily after skip mob', e);
          }
        }
      }
      const now = Date.now();
      const mobRef = doc(firestore, 'mobilizations', id);
      await updateDoc(mobRef, {
        mobMobSkipped: true,
        mobStandbyRecordedAt: now,
        mobStandbyRecordedByUserId: currentUser.id,
        mobStandbyDate: deleteField(),
        mobStandbyDayEventType: deleteField(),
        mobStep2Choice: deleteField(),
        mobStep2BillingCharge: deleteField(),
        mobStep2PayrollCharge: deleteField(),
        updatedAt: now,
      });
      const snap = await getDoc(mobRef);
      if (snap.exists()) {
        setAssignment({ id: snap.id, ...(snap.data() as object) } as Assignment);
      }
      setStandbyDateDraft('');
      toast({
        title: 'ข้าม Mob แล้ว',
        description: /^\d{4}-\d{2}-\d{2}$/.test(prevMob)
          ? `ลบวัน M1 ${prevMob} แล้ว — ตารางเวลาเริ่มที่วันทำงานเลย`
          : 'ไม่มีวัน M1 — ไปขั้น Start working day ได้เลย · ตารางเวลาจะเริ่มที่วันทำงาน',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'ข้าม Mob ไม่สำเร็จ', description: msg });
    } finally {
      setClearanceSavingStep(0);
    }
  };

  const openPreMobChargeConfig = (choice: MobStep2Choice) => {
    if (choice === 'PRE_MOB') {
      void runSavePreMob();
      return;
    }
    setStep2ChoiceDraft(choice);
    const pkg = defaultPackageHoursForWorkMode(assignment?.workMode);
    const defaults = defaultMobDayCharges(choice, assignment?.workMode);
    const existingBilling =
      assignment?.mobStep2Choice === choice && assignment.mobStep2BillingCharge
        ? normalizeMobDayChargeSpec(assignment.mobStep2BillingCharge, pkg)
        : defaults.billing;
    const existingPayroll =
      assignment?.mobStep2Choice === choice && assignment.mobStep2PayrollCharge
        ? normalizeMobDayChargeSpec(assignment.mobStep2PayrollCharge, pkg)
        : defaults.payroll;
    setBillingChargeDraft(existingBilling);
    setPayrollChargeDraft(existingPayroll);
    setPreMobConfigOpen(true);
  };

  const runFinalClearanceStep2 = async (
    choice: MobStep2Choice,
    billingCharge: MobDayChargeSpec,
    payrollCharge: MobDayChargeSpec,
    opts?: { quiet?: boolean },
  ) => {
    if (!firestore || !assignment || !currentUser?.id || !po) return false;
    const ymd = (standbyDateDraft || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      toast({ variant: 'destructive', title: 'วันที่ไม่ถูกต้อง', description: 'เลือกวัน Mob (รูปแบบ yyyy-mm-dd)' });
      return false;
    }
    const orderGate = validateFinalClearanceDateOrder({
      assignedYmd: assignmentAssignedYmd(assignment),
      briefYmd: (briefDateDraft || '').trim() || (assignment.mobBriefDate || '').trim(),
      briefSkipped: assignment.mobBriefSkipped === true,
      preMobYmd: (preMobDateDraft || '').trim() || (assignment.mobPreMobDate || '').trim(),
      preMobSkipped: assignment.mobPreMobSkipped === true,
      mobYmd: ymd,
      mobSkipped: false,
      workStartYmd: (workingStartDateDraft || '').trim() || (assignment.mobWorkingStartDate || '').trim(),
    });
    if (!orderGate.ok) {
      toast({ variant: 'destructive', title: 'ลำดับวันที่ไม่ถูกต้อง', description: orderGate.message });
      return false;
    }
    const editing = clearanceFormEditing || clearanceEditMode === 3;
    const gate = canSaveFinalClearanceMob(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      drugMessage: drugGateMessage,
      travelReady,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return false;
    }
    let line = primaryPoLine;
    if (!line && assignment.poId && assignment.poLineId) {
      const snap = await getDoc(doc(firestore, 'purchase_orders', assignment.poId, 'po_lines', assignment.poLineId));
      if (snap.exists()) line = { id: snap.id, ...(snap.data() as object) } as POLine;
    }
    if (!line?.id) {
      toast({
        variant: 'destructive',
        title: 'ไม่พบบรรทัด PO',
        description: 'ต้องมี poLineId และข้อมูลบรรทัด PO เพื่อบันทึก timesheet',
      });
      return false;
    }
    if (!canEditTimesheets) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อบันทึกลงตารางรายวัน' });
      return false;
    }
    /** Mob = ตามค่าที่เลือก (มาตรฐาน M1) — Pre-Mob บันทึกแยกผ่าน runSavePreMob */
    const dayKind = mobStep2ChoiceToLegacyEventType(choice === 'PRE_MOB' ? 'MOB' : choice);
    const mobChoice: MobStep2Choice = 'MOB';
    const billing = normalizeMobDayChargeSpec(billingCharge);
    const payroll = normalizeMobDayChargeSpec(payrollCharge);
    setPreMobConfigOpen(false);
    setClearanceSavingStep(2);
    const statusCode = mobStandbyMobDayStatusCode(dayKind)!;
    const kindLabel = mobStep2ChoiceLabel(mobChoice);
    try {
      const asg = await adoptRegistryPosition(assignment);
      const prevStandby = (asg.mobStandbyDate || '').trim();
      if (editing && prevStandby && /^\d{4}-\d{2}-\d{2}$/.test(prevStandby) && prevStandby !== ymd) {
        await deleteDraftMobFinalClearanceTimesheetsInRange(firestore, assignment.workerId, assignment.id, prevStandby, prevStandby);
      }
      if (editing && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
        await deleteDraftMobFinalClearanceTimesheetsInRange(firestore, assignment.workerId, assignment.id, ymd, ymd);
      }
      await upsertMobClearanceDailyTimesheet(firestore, currentUser as AppUser, {
        assignment: asg,
        po,
        line,
        workerDisplayName: workerTimesheetName || asg.workerId,
        kind: dayKind,
        dateYmd: ymd,
        bypassPoMonthLock: true,
        billingCharge: billing,
        payrollCharge: payroll,
        /** ทับ W/SB ที่ auto สร้างผิดบนวัน Mob — วัน M1 ต้องเป็น M1 อย่างเดียว */
        overwriteConflictingEventType: true,
        remarkOverride: `Mob — Final clearance · Mob · วางบิล ${formatMobDayChargeSummary(billing)} · จ่าย ${formatMobDayChargeSummary(payroll)}`,
      });
      const now = Date.now();
      const keepActive = editing && isFinalClearanceStep3Done(assignment);
      patchMobilization({
        mobStandbyDate: ymd,
        mobStandbyDayEventType: dayKind,
        mobStep2Choice: mobChoice,
        mobStep2BillingCharge: billing,
        mobStep2PayrollCharge: payroll,
        mobStandbyRecordedAt: now,
        mobStandbyRecordedByUserId: currentUser.id,
        mobMobSkipped: false,
        ...(keepActive
          ? {
              mobilizationStatus: 'ACTIVE',
              deploymentStatus: 'ACTIVE',
            }
          : {
              mobilizationStatus: 'MOBILIZING',
              deploymentStatus: 'MOBILIZING',
            }),
      });
      setWorkingStartDateDraft((cur) => cur || addDaysToYmd(ymd, 1));
      setClearanceEditMode(0);
      if (keepActive) {
        try {
          const workYmd = (assignment.mobWorkingStartDate || '').trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(workYmd) && workYmd > ymd) {
            await applyMobFinalClearanceWorkStartFill(firestore, currentUser as AppUser, {
              assignment: {
                ...asg,
                mobStandbyDate: ymd,
                mobStandbyDayEventType: dayKind,
                mobWorkingStartDate: workYmd,
              },
              po,
              line,
              workerDisplayName: workerTimesheetName || assignment.workerId,
              standbyYmd: ymd,
              workYmd,
            });
          }
          const r = await syncPoActiveAutoDailyForAssignment(firestore, assignment.id, currentUser as AppUser, {
            ignoreBundleAutoDisabled: true,
          });
          if (!opts?.quiet) {
            toast({
              title: `แก้ไขวัน ${kindLabel} และซิงค์ตารางแล้ว`,
              description: `วันที่ ${ymd} = M1 · สร้าง ${r.created} · อัปเดต ${r.updated} · ข้าม ${r.skipped}`,
            });
          }
          return true;
        } catch (e) {
          console.warn('[mob] auto daily after mob date edit', e);
        }
      }
      if (!opts?.quiet) {
        toast({
          title: editing ? `แก้ไขวัน ${kindLabel} แล้ว` : `บันทึก ${kindLabel} (${statusCode}) แล้ว`,
          description: `วันที่ ${ymd} = M1 เท่านั้น · เริ่ม W วันถัดไป (${addDaysToYmd(ymd, 1)}) หลังกดเริ่มงาน — ออโต้จะลง W ให้ · วางบิล ${formatMobDayChargeSummary(billing)} · จ่าย ${formatMobDayChargeSummary(payroll)}`,
        });
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'บันทึกไม่สำเร็จ', description: msg });
      return false;
    } finally {
      setClearanceSavingStep(0);
    }
  };

  const runFinalClearanceStep3 = async (opts?: { quiet?: boolean }) => {
    if (!firestore || !assignment || !currentUser?.id || !po) return false;
    const mobSkipped = assignment.mobMobSkipped === true;
    // ใช้ draft เมื่อแก้ทั้งฟอร์ม — หลังบันทึก Mob ในรอบเดียวกัน assignment ใน closure อาจยังเป็นค่าเก่า
    const draftStandby = (standbyDateDraft || '').trim();
    const standbyYmd = /^\d{4}-\d{2}-\d{2}$/.test(draftStandby)
      ? draftStandby
      : (assignment.mobStandbyDate || '').trim();
    const hasStandby = /^\d{4}-\d{2}-\d{2}$/.test(standbyYmd);
    const workYmd = (workingStartDateDraft || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workYmd)) {
      toast({ variant: 'destructive', title: 'วันที่ไม่ถูกต้อง', description: 'เลือกวันเริ่มทำงาน' });
      return false;
    }
    if (!hasStandby && !mobSkipped) {
      toast({ variant: 'destructive', title: 'ยังไม่มีวัน Mob', description: 'บันทึกขั้นที่ 5 หรือกด «ไม่มี Mob» ก่อน' });
      return false;
    }
    if (hasStandby && workYmd <= standbyYmd) {
      toast({
        variant: 'destructive',
        title: 'วันเริ่มงานไม่ถูกต้อง',
        description: 'ต้องเลือกวันที่หลังวัน Mob — ช่วงว่างจะถูกบันทึกเป็น Standby อัตโนมัติ',
      });
      return false;
    }
    const orderGate = validateFinalClearanceDateOrder({
      assignedYmd: assignmentAssignedYmd(assignment),
      briefYmd: (briefDateDraft || '').trim() || (assignment.mobBriefDate || '').trim(),
      briefSkipped: assignment.mobBriefSkipped === true,
      preMobYmd: (preMobDateDraft || '').trim() || (assignment.mobPreMobDate || '').trim(),
      preMobSkipped: assignment.mobPreMobSkipped === true,
      mobYmd: hasStandby ? standbyYmd : '',
      mobSkipped: mobSkipped || !hasStandby,
      workStartYmd: workYmd,
    });
    if (!orderGate.ok) {
      toast({ variant: 'destructive', title: 'ลำดับวันที่ไม่ถูกต้อง', description: orderGate.message });
      return false;
    }
    const editing = clearanceFormEditing || clearanceEditMode === 4;
    const gate = canSaveFinalClearanceWorkStart(assignment, {
      editingExisting: editing,
      drugOk: mobDrugOk,
      travelReady,
      drugMessage: drugGateMessage,
    });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: 'ยังทำขั้นนี้ไม่ได้', description: gate.message });
      return false;
    }
    let line = primaryPoLine;
    if (!line && assignment.poId && assignment.poLineId) {
      const snap = await getDoc(doc(firestore, 'purchase_orders', assignment.poId, 'po_lines', assignment.poLineId));
      if (snap.exists()) line = { id: snap.id, ...(snap.data() as object) } as POLine;
    }
    if (!line?.id) {
      toast({
        variant: 'destructive',
        title: 'ไม่พบบรรทัด PO',
        description: 'ต้องมี poLineId และข้อมูลบรรทัด PO เพื่อบันทึก timesheet',
      });
      return false;
    }
    if (!canEditTimesheets) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ต้องมีสิทธิ์แก้ไข Timesheets เพื่อบันทึกวันทำงานลงตารางรายวัน' });
      return false;
    }
    setClearanceSavingStep(3);
    try {
      const asg = await adoptRegistryPosition(assignment);
      if (editing) {
        const oldW = (assignment.mobWorkingStartDate || '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(oldW)) {
          if (hasStandby) {
            const monthStart = `${standbyYmd.slice(0, 7)}-01`;
            const beforeStandby = addDaysToYmd(standbyYmd, -1);
            if (monthStart <= beforeStandby) {
              await deleteDraftMobFinalClearanceTimesheetsInRange(
                firestore,
                assignment.workerId,
                assignment.id,
                monthStart,
                beforeStandby,
              );
            }
            const afterStandby = addDaysToYmd(standbyYmd, 1);
            if (afterStandby <= oldW) {
              await deleteDraftMobFinalClearanceTimesheetsInRange(
                firestore,
                assignment.workerId,
                assignment.id,
                afterStandby,
                oldW,
              );
            }
          } else {
            await deleteDraftMobFinalClearanceTimesheetsInRange(
              firestore,
              assignment.workerId,
              assignment.id,
              oldW,
              oldW,
            );
          }
        }
      }

      if (hasStandby) {
        await applyMobFinalClearanceWorkStartFill(firestore, currentUser as AppUser, {
          assignment: {
            ...asg,
            mobStandbyDate: standbyYmd,
            mobWorkingStartDate: workYmd,
          },
          po,
          line,
          workerDisplayName: workerTimesheetName || asg.workerId,
          standbyYmd,
          workYmd,
        });
      } else {
        // ไม่มี Mob — บันทึกวันทำงานวันแรกทันที (รวมกรณีเลือกพรุ่งนี้หลังขั้นตอนอื่น)
        await upsertMobClearanceDailyTimesheet(firestore, currentUser as AppUser, {
          assignment: asg,
          po,
          line,
          workerDisplayName: workerTimesheetName || asg.workerId,
          kind: 'work_day',
          dateYmd: workYmd,
          bypassPoMonthLock: true,
          overwriteConflictingEventType: true,
        });
      }

      const now = Date.now();
      const workPatch = {
        mobWorkingStartDate: workYmd,
        mobWorkingStartedAt: now,
        mobWorkingStartedByUserId: currentUser.id,
        mobilizationStatus: 'ACTIVE' as const,
        deploymentStatus: 'ACTIVE' as const,
        mobLocationPhase: 'active_at_location',
        poActiveAutoWorkSuspended: deleteField(),
        poActiveStandbyAutoStartYmd: deleteField(),
        poActiveStandbyAutoEndYmd: deleteField(),
        updatedAt: now,
      };
      await updateDoc(doc(firestore, 'mobilizations', assignment.id), workPatch);
      setAssignment((prev) => (prev ? ({ ...prev, ...workPatch } as unknown as Assignment) : null));
      if (firestore && assignment.workerId && assignment.customerId) {
        void ensureWorkerAssignedCustomerId(firestore, assignment.workerId, assignment.customerId).catch((e) =>
          console.error('[mob] assignedCustomerIds', e),
        );
      }
      setClearanceEditMode(0);
      if (!opts?.quiet) {
        toast({
          title: editing ? 'แก้ไขวันเริ่มงานแล้ว' : 'เริ่มวันทำงานแล้ว',
          description: `ACTIVE ตั้งแต่ ${workYmd} — วัน Mob คงเป็น M1 · วันเริ่มงานลง W แล้ว · ระบบเติมรายวันถัดไปให้อัตโนมัติ`,
        });
      }
      try {
        const r = await syncPoActiveAutoDailyForAssignment(firestore, assignment.id, currentUser as AppUser, {
          ignoreBundleAutoDisabled: true,
        });
        if (!opts?.quiet && r.created + r.updated > 0) {
          toast({
            title: 'เติมรายวันอัตโนมัติแล้ว',
            description: `สร้าง ${r.created} · อัปเดต ${r.updated} · ข้าม ${r.skipped}`,
          });
        }
      } catch (e) {
        console.warn('[mob] auto daily after step3', e);
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'เริ่มวันทำงานไม่สำเร็จ', description: msg });
      return false;
    } finally {
      setClearanceSavingStep(0);
    }
  };

  const saveMobLocation = async (opts?: { quiet?: boolean }) => {
    if (!firestore || !assignment || !currentUser?.id || !canEditMobilization) return false;
    if (isMobUnassigned(assignment)) {
      if (!opts?.quiet) {
        toast({
          variant: 'destructive',
          title: 'แก้สถานที่ไม่ได้',
          description: 'รายการนี้ Unassign แล้ว',
        });
      }
      return false;
    }
    const custom = locationCustomDraft.trim();
    if (!custom) {
      if (!opts?.quiet) {
        toast({ variant: 'destructive', title: 'ระบุสถานที่', description: 'กรอกข้อความสถานที่ปฏิบัติงานก่อนบันทึก' });
      }
      return false;
    }
    setLocationSaving(true);
    try {
      const now = Date.now();
      const alreadyPastTravel = isFinalClearanceStep1Done(assignment);
      const billingKey = tripMobDemobLocationDraft.trim();
      const patch: Record<string, unknown> = {
        mobLocationKey: `custom:${custom.slice(0, 200)}`,
        workLocation: custom.slice(0, 500),
        workLocationUpdatedAt: now,
        workLocationUpdatedByUserId: currentUser.id,
        ...(billingKey ? { tripMobDemobLocationKey: billingKey } : {}),
      };
      // อย่าทับเฟส ACTIVE / MOBILIZING เมื่อแก้สถานที่หลังเดินทางแล้ว
      if (!alreadyPastTravel || !isFinalClearanceMobDone(assignment)) {
        patch.mobLocationPhase = 'location_selected';
      }
      if (readinessAssignment && isTravelReadyDisplay(readinessAssignment, mobDrugOk) && !alreadyPastTravel) {
        const today = thailandTodayYmd();
        patch.mobReadyToTravelDate = today;
        patch.mobReadyToTravelAt = now;
        patch.mobReadyToTravelByUserId = currentUser.id;
        patch.mobilizationStatus = 'READY_TO_MOBILIZE';
        patch.deploymentStatus = 'READY_TO_MOB';
      }
      patchMobilization(patch);
      if (!billingKey) {
        updateDocumentNonBlocking(doc(firestore, 'mobilizations', assignment.id), {
          tripMobDemobLocationKey: deleteField(),
          updatedAt: now,
        });
        setAssignment((prev) =>
          prev ? ({ ...prev, tripMobDemobLocationKey: undefined } as Assignment) : null,
        );
      }
      if (!opts?.quiet) {
        toast({
          title: 'บันทึกสถานที่แล้ว',
          description:
            readinessAssignment && isTravelReadyDisplay(readinessAssignment, mobDrugOk) && !alreadyPastTravel
              ? `${custom} · พร้อมเดินทาง (READY_TO_MOB)`
              : custom,
        });
      }
      return true;
    } finally {
      setLocationSaving(false);
    }
  };

  const saveOffshoreSiteReadiness = async () => {
    if (!firestore || !assignment || !currentUser || !canEditMobilization) return;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(siteInductionDraft) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(toolboxTalkDraft) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(riskAssessmentDraft)
    ) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่ครบ',
        description: 'ใส่วันที่ปฐมนิเทศ Toolbox talk และประเมินความเสี่ยง',
      });
      return;
    }
    setSiteReadinessSaving(true);
    try {
      const now = Date.now();
      const patch = {
        siteInductionYmd: siteInductionDraft,
        toolboxTalkYmd: toolboxTalkDraft,
        riskAssessmentYmd: riskAssessmentDraft,
        siteReadinessRecordedAt: now,
        siteReadinessRecordedByName: currentUser.displayName || currentUser.email || '',
        updatedAt: now,
      };
      await updateDoc(doc(firestore, 'mobilizations', assignment.id), patch);
      setAssignment((prev) => (prev ? { ...prev, ...patch } : prev));
      toast({ title: 'บันทึกแล้ว', description: 'ความพร้อมก่อนเริ่มงานถูกบันทึก' });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'ลองใหม่',
      });
    } finally {
      setSiteReadinessSaving(false);
    }
  };

  /** ปุ่มบันทึกท้ายขั้น 2 — เขียนเฉพาะสถานที่ปฏิบัติงานและจุดวางบิล ไม่ตรวจหรือแก้วันขั้น 3–6 */
  const saveStep2Location = async () => {
    if (!firestore || !assignment || !currentUser?.id || !canEditMobilization) return;
    if (isMobUnassigned(assignment)) {
      toast({ variant: 'destructive', title: 'แก้ไขไม่ได้', description: 'รายการนี้ Unassign แล้ว' });
      return;
    }
    const locDraft = locationCustomDraft.trim();
    const prevLoc = (assignment.workLocation || '').trim();
    const billDraft = tripMobDemobLocationDraft.trim();
    const prevBill = (assignment.tripMobDemobLocationKey || '').trim();
    if (!locDraft) {
      toast({ variant: 'destructive', title: 'ระบุสถานที่', description: 'กรอกข้อความสถานที่ปฏิบัติงานก่อนบันทึก' });
      return;
    }
    if (locDraft === prevLoc && billDraft === prevBill) {
      setClearanceFormEditing(false);
      toast({ title: 'ไม่มีการเปลี่ยนแปลง', description: 'แก้สถานที่ปฏิบัติงานหรือจุด Mob/Demob ก่อนกดบันทึก' });
      return;
    }
    setClearanceFormSaving(true);
    try {
      const ok = await saveMobLocation({ quiet: true });
      if (!ok) return;
      setClearanceFormEditing(false);
      toast({
        title: 'บันทึกสถานที่แล้ว',
        description: billDraft ? `${locDraft} · จุดวางบิลอัปเดตแล้ว` : locDraft,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ variant: 'destructive', title: 'บันทึกสถานที่ไม่สำเร็จ', description: msg });
    } finally {
      setClearanceFormSaving(false);
    }
  };

  const runUnassign = () => {
    if (!canEditMobilization) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ไม่สามารถ Unassign ได้' });
      return;
    }
    if (!assignment || !currentUser?.id) return;
    if (isMobUnassigned(assignment)) {
      toast({ variant: 'destructive', title: 'Unassign แล้ว', description: 'รายการนี้คืนสถานะไปแล้ว' });
      return;
    }
    const now = Date.now();
    patchMobilization({
      unassignedAt: now,
      unassignedByUserId: currentUser.id,
      mobilizationStatus: 'DEMOBILIZED',
      deploymentStatus: 'CLOSED',
    });
    if (firestore && assignment.workerId) {
      void updateDoc(doc(firestore, 'workers', assignment.workerId), {
        workerStatus: 'AVAILABLE',
        updatedAt: now,
      }).catch((e) => console.error('[mob] worker status after unassign', e));
    }
    setUnassignDialogOpen(false);
    toast({
      title: 'Unassign สำเร็จ',
      description: 'คนงานว่างสำหรับ PO ชุดอื่น — ประวัติ timesheet เดิมไม่ถูกลบ',
    });
  };

  const runPoActiveAutoDailySync = async () => {
    if (!firestore || !currentUser || !assignment) return;
    if (!canEditTimesheets) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ต้องมีสิทธิ์แก้ไข Timesheets' });
      return;
    }
    setAutoDailySyncing(true);
    try {
      const r = await syncPoActiveAutoDailyForAssignment(firestore, assignment.id, currentUser as AppUser, {
        ignoreBundleAutoDisabled: true,
      });
      toast({
        title: 'ซิงค์รายวัน PO Active แล้ว',
        description: `สร้าง ${r.created} · อัปเดต ${r.updated} · ข้าม ${r.skipped} (แถวที่ปิดบัญชีแล้วหรือแก้มือ)`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ variant: 'destructive', title: 'ซิงค์ไม่สำเร็จ', description: msg });
    } finally {
      setAutoDailySyncing(false);
    }
  };

  if (userLoading || !currentUser) return null;
  if (!canViewMobilization) {
    return (
      <AppShell user={currentUser as AppUser} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงเมนูนี้</div>
      </AppShell>
    );
  }
  if (isLoading) {
    return <div className="flex items-center justify-center min-h-screen"><Loader2 className="h-12 w-12 text-primary animate-spin" /></div>;
  }

  if (!assignment) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="text-center py-20 space-y-4">
          <AlertCircle className="h-12 w-12 text-destructive mx-auto" />
          <h2 className="text-xl font-bold">ไม่พบข้อมูลการเตรียมความพร้อม</h2>
          <Button variant="outline" onClick={() => router.push('/mobilization')}>กลับไปหน้ารายการ</Button>
        </div>
      </AppShell>
    );
  }

  const getChecklistIcon = (status: ChecklistItemStatus) => {
    switch(status) {
      case 'pass': return <CheckCircle className="h-5 w-5 text-green-600" />;
      case 'warning': return <AlertCircle className="h-5 w-5 text-amber-500" />;
      case 'fail': return <XCircle className="h-5 w-5 text-red-600" />;
      default: return <Clock className="h-5 w-5 text-muted-foreground" />;
    }
  };

  const workerId = assignment.workerId;
  const mobReturnPath = `/mobilization/${encodeURIComponent(assignment.id)}`;
  const workerManageHref = (tab: string) =>
    `/workers/${encodeURIComponent(workerId)}?tab=${encodeURIComponent(tab)}&returnTo=${encodeURIComponent(mobReturnPath)}`;

  const isFullyReady = assignment.readinessStatus === 'ready';

  const finalClearanceDeploymentLabel = (() => {
    const ds = assignment.deploymentStatus;
    const ms = assignment.mobilizationStatus;
    if (ds === 'ACTIVE' || ms === 'ACTIVE') {
      return 'เข้าหน้างานแล้ว (ACTIVE) — timesheet รายวัน / ศูนย์ลงเวลา PO Active';
    }
    if (ds === 'MOBILIZING' || ms === 'MOBILIZING') {
      return 'กำลังระดมพล / เดินทาง (MOBILIZING)';
    }
    if (ds === 'READY_TO_MOB' || ms === 'READY_TO_MOBILIZE') {
      return 'พร้อมเดินทาง — ยืนยันความพร้อมแล้ว (READY_TO_MOB)';
    }
    const byDeployment: Partial<Record<DeploymentStatus, string>> = {
      DRAFT: 'ร่าง (DRAFT) — ยังไม่ผ่านขั้น Final',
      READINESS_CHECK: 'ตรวจความพร้อม (READINESS_CHECK)',
      CLIENT_SUBMITTED: 'ส่งลูกค้าพิจารณา (CLIENT_SUBMITTED)',
      CLIENT_APPROVED: 'ลูกค้าอนุมัติ (CLIENT_APPROVED)',
      CONFIRMED: 'ยืนยันมอบหมาย (CONFIRMED)',
      DEMOBILIZED: 'สิ้นสุดการส่งตัว (DEMOBILIZED)',
      CLOSED: 'ปิดรายการ (CLOSED)',
    };
    if (ds && byDeployment[ds]) return byDeployment[ds]!;
    if (ms === 'PENDING') return 'รอดำเนินการ (PENDING)';
    if (ms === 'DEMOBILIZED') return 'ถอนกำลังแล้ว (DEMOBILIZED)';
    return `${ds || '—'}${ms ? ` · ${ms}` : ''}`;
  })();

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="w-full space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => router.push('/mobilization')}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Mobilization Command Center (การเตรียมส่งตัว)</h1>
              <div className="text-sm text-muted-foreground flex items-center gap-2">
                <span className="font-mono font-bold text-primary">{assignment.assignmentNo || assignment.id}</span>
                <Separator orientation="vertical" className="h-3" />
                <span>{worker?.firstName} {worker?.lastName}</span>
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <Badge variant="outline" className="text-sm py-1.5 px-4 border-primary/20 bg-primary/5 text-primary font-bold">
              MOB STATUS: {assignment.mobilizationStatus || 'PENDING'}
            </Badge>
            <Badge variant={isFullyReady ? 'default' : 'destructive'} className={isFullyReady ? 'bg-green-600' : ''}>
              READINESS: {assignment.readinessStatus.toUpperCase()}
            </Badge>
          </div>
        </div>

        {!isFullyReady && (
          <Alert variant="destructive" className="bg-destructive/5 border-destructive/20">
            <AlertTriangle className="h-5 w-5" />
            <AlertTitle className="font-bold">ตรวจพบรายการที่ไม่สมบูรณ์ (Incomplete Readiness)</AlertTitle>
            <AlertDescription>
              คนงานยังไม่ผ่านเกณฑ์ความพร้อมที่กำหนด กรุณาตรวจสอบแท็บ "ภาพรวมความพร้อม" เพื่อดูรายละเอียดสิ่งที่ขาดหายไป
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,48rem)_minmax(0,1fr)] gap-6">
          <div className="space-y-6">
            <Tabs defaultValue="overview" className="w-full">
              <TabsList className="grid grid-cols-5 w-full h-auto p-1 bg-muted/50">
                <TabsTrigger value="overview" className="gap-2 py-2 text-xs">ภาพรวมความพร้อม</TabsTrigger>
                <TabsTrigger value="docs" className="gap-2 py-2 text-xs">เอกสาร/ใบเซอร์</TabsTrigger>
                <TabsTrigger value="ppe" className="gap-2 py-2 text-xs">PPE/เครื่องมือ</TabsTrigger>
                <TabsTrigger value="approvals" className="gap-2 py-2 text-xs">การอนุมัติ</TabsTrigger>
                <TabsTrigger value="history" className="gap-2 py-2 text-xs">ประวัติ</TabsTrigger>
              </TabsList>

              <TabsContent value="overview" className="mt-6 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg flex items-center gap-2 text-primary">
                      <ClipboardCheck className="h-5 w-5" /> รายการตรวจสอบความสมบูรณ์ (Compliance Checklist)
                    </CardTitle>
                    <CardDescription>สรุปสถานะเอกสารและอุปกรณ์ก่อนยืนยันการระดมพล</CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader className="bg-muted/30">
                        <TableRow>
                          <TableHead className="w-[50px]"></TableHead>
                          <TableHead>หัวข้อการตรวจสอบ (Operational Item)</TableHead>
                          <TableHead className="w-[120px] text-left">สถานะ</TableHead>
                          <TableHead className="w-[100px] text-right pr-4">การจัดการ</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell>{getChecklistIcon(readinessAssignment?.readinessSummary.passportValid || 'missing')}</TableCell>
                          <TableCell className="font-medium text-sm">หนังสือเดินทาง / บัตรประชาชน (Passport/ID Valid)</TableCell>
                          <TableCell className="text-left capitalize text-xs">{readinessAssignment?.readinessSummary.passportValid}</TableCell>
                          <TableCell className="text-right p-2">
                            <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="เปิดทะเบียนลูกจ้าง — ข้อมูลบัตร/พาส">
                              <Link href={workerManageHref('info')}>
                                <ChevronRight className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>{getChecklistIcon(readinessAssignment?.readinessSummary.medicalValid || 'missing')}</TableCell>
                          <TableCell className="font-medium text-sm">ใบรับรองแพทย์ (Medical Certificate Valid)</TableCell>
                          <TableCell className="text-left capitalize text-xs">{readinessAssignment?.readinessSummary.medicalValid}</TableCell>
                          <TableCell className="text-right p-2">
                            <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="เปิดทะเบียน — ตรวจร่างกาย">
                              <Link href={workerManageHref('medical')}>
                                <ChevronRight className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>{getChecklistIcon(readinessAssignment?.readinessSummary.certificatesComplete || 'missing')}</TableCell>
                          <TableCell className="font-medium text-sm">ใบเซอร์บังคับประจำตำแหน่ง (Position Certificates)</TableCell>
                          <TableCell className="text-left capitalize text-xs">{readinessAssignment?.readinessSummary.certificatesComplete}</TableCell>
                          <TableCell className="text-right p-2">
                            <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="เปิดทะเบียน — ใบเซอร์">
                              <Link href={workerManageHref('certs')}>
                                <ChevronRight className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>{getChecklistIcon(drugTestChecklistStatus)}</TableCell>
                          <TableCell className="font-medium text-sm">
                            ตรวจความพร้อม สารเสพติดและอื่นๆ ก่อนเดินทาง
                            <span className="block text-[10px] font-normal text-muted-foreground">
                              ใช้ผลตรวจของรอบงานนี้เท่านั้น ต้อง NEGATIVE และยังไม่ถึงวันหมดอายุ ({drugValidityDays} วันนับจากวันตรวจ)
                            </span>
                          </TableCell>
                          <TableCell className="text-left capitalize text-xs">
                            {drugTestChecklistStatus === 'pass'
                              ? 'pass'
                              : drugTestChecklistStatus === 'fail'
                                ? 'fail'
                                : drugTestChecklistStatus === 'missing'
                                  ? 'missing (หมดอายุหรือยังไม่ครบ — ต้องตรวจซ้ำก่อนลง)'
                                  : drugTestChecklistStatus}
                          </TableCell>
                          <TableCell className="text-right p-2">
                            <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="เปิดหน้าตรวจความพร้อมก่อนเดินทาง">
                              <Link href={`/safety/boarding?assignment=${assignment.id}`}>
                                <ChevronRight className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>{getChecklistIcon(readinessAssignment?.readinessSummary.ppeIssued || 'missing')}</TableCell>
                          <TableCell className="font-medium text-sm">เบิกอุปกรณ์ PPE ครบถ้วน (PPE Issued)</TableCell>
                          <TableCell className="text-left capitalize text-xs">{readinessAssignment?.readinessSummary.ppeIssued}</TableCell>
                          <TableCell className="text-right p-2">
                            <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="เปิดทะเบียน — รายการ PPE">
                              <Link href={workerManageHref('ppe_list')}>
                                <ChevronRight className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>{getChecklistIcon(readinessAssignment?.readinessSummary.toolsIssued || 'missing')}</TableCell>
                          <TableCell className="font-medium text-sm">เบิกเครื่องมือช่าง (Tools Issued)</TableCell>
                          <TableCell className="text-left capitalize text-xs">{readinessAssignment?.readinessSummary.toolsIssued}</TableCell>
                          <TableCell className="text-right p-2">
                            <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="เปิดทะเบียน — รายการอุปกรณ์">
                              <Link href={workerManageHref('tools_list')}>
                                <ChevronRight className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                <TooltipProvider delayDuration={300}>
                  <Card className="border-primary/20 bg-primary/5">
                    <CardHeader className="space-y-1.5">
                      <CardTitle className="text-lg flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span>Final Clearance</span>
                        <span className="text-sm font-normal text-muted-foreground">
                          รอบที่ {assignment.mobCycleNumber ?? 1} · {finalClearanceDeploymentLabel}
                        </span>
                      </CardTitle>
                      <CardDescription>
                        วันที่ใช้เขตเวลาไทย (Bangkok) · Unassign คืนคนให้ไป PO ชุดอื่นได้ — ไม่ลบ timesheet เดิม
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      {clearanceFormEditing ? (
                        <Alert className="border-amber-300 bg-amber-50/90 dark:bg-amber-950/30">
                          <AlertTriangle className="h-4 w-4 text-amber-800" />
                          <AlertTitle className="text-amber-950 dark:text-amber-100">แก้ไขสถานที่ (ขั้น 2)</AlertTitle>
                          <AlertDescription className="text-xs text-amber-950/90 dark:text-amber-50/90">
                            ปุ่ม «บันทึก» นี้ใช้กับสถานที่ปฏิบัติงานและจุด Mob/Demob เท่านั้น — ไม่เกี่ยวกับวัน Pre-Mob, Mob หรือวันเริ่มงาน
                            แก้วันเหล่านั้นที่ตารางลงเวลา
                          </AlertDescription>
                        </Alert>
                      ) : null}

                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-bold text-muted-foreground uppercase">ขั้น 1 · สถานะความพร้อมเดินทาง</p>
                          {travelBadge.ready ? (
                            <Badge className="bg-green-600 hover:bg-green-600 text-white">
                              {travelBadge.label === 'passed' ? 'ผ่านขั้นเดินทางแล้ว' : 'พร้อมเดินทาง'}
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
                            >
                              ยังไม่พร้อมเดินทาง
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          ต้องผ่าน พาส/บัตร · แพทย์ · ใบเซอร์ตามตำแหน่ง · ผลตรวจรอบนี้ · PPE · เครื่องมือ
                          {travelBadge.label === 'passed' ? (
                            <span className="block mt-1 text-emerald-800 dark:text-emerald-200">
                              พนักงานอยู่ในสถานะเดินทาง/กำลังทำงานแล้ว — ไม่บล็อกด้วย checklist ที่หมดอายุหลังเดินทาง
                              {assignment.mobReadyToTravelAt
                                ? ` · stamp ${formatDateTimeThaiBE(assignment.mobReadyToTravelAt)}`
                                : ''}
                            </span>
                          ) : !travelReady ? (
                            <span className="block mt-1 text-amber-800 dark:text-amber-200">
                              {[
                                readinessAssignment?.readinessSummary?.passportValid !== 'pass' ? 'พาส/บัตร' : null,
                                readinessAssignment?.readinessSummary?.medicalValid !== 'pass' ? 'แพทย์' : null,
                                readinessAssignment?.readinessSummary?.certificatesComplete !== 'pass' ? 'ใบเซอร์' : null,
                                !mobDrugOk ? 'สารเสพติดรอบนี้' : null,
                                readinessAssignment?.readinessSummary?.ppeIssued !== 'pass' ? 'PPE' : null,
                                readinessAssignment?.readinessSummary?.toolsIssued !== 'pass' ? 'เครื่องมือ' : null,
                              ]
                                .filter(Boolean)
                                .join(' · ') || 'ตรวจ checklist'}
                              {' '}ยังไม่ผ่าน
                            </span>
                          ) : isFinalClearanceStep1Done(assignment) ? (
                            <span className="block mt-1">
                              stamp READY_TO_MOB แล้ว
                              {assignment.mobReadyToTravelAt
                                ? ` · ${formatDateTimeThaiBE(assignment.mobReadyToTravelAt)}`
                                : ''}
                            </span>
                          ) : null}
                        </p>
                      </div>

                      <Separator />

                      <div className="space-y-3">
                        <p className="text-xs font-bold text-muted-foreground uppercase">ขั้น 2 · กรุณาระบุสถานที่ที่จะ MOB งานนี้</p>
                        <div className={showTripMobDemobSelect ? 'grid gap-3 sm:grid-cols-2' : 'space-y-1.5'}>
                          <div className="space-y-1.5">
                            <Label htmlFor="mob-work-location">2.1 สถานที่ปฏิบัติงาน</Label>
                            <Input
                              id="mob-work-location"
                              className="h-11 flex-1 min-w-0"
                              value={locationCustomDraft}
                              onChange={(e) => setLocationCustomDraft(e.target.value)}
                              placeholder="เช่น Rig A / ฐานส่งตัว"
                              disabled={
                                !canEditMobilization ||
                                isMobUnassigned(assignment) ||
                                clearanceFormSaving ||
                                (!clearanceFormEditing && Boolean((assignment.workLocation || '').trim()))
                              }
                            />
                          </div>
                          {showTripMobDemobSelect ? (
                            <div className="space-y-1.5">
                              <Label htmlFor="mob-trip-demob-location">2.2 จุด Mob/Demob สำหรับวางบิล</Label>
                              <Select
                                value={tripMobDemobLocationDraft || '__none__'}
                                onValueChange={(v) =>
                                  setTripMobDemobLocationDraft(v === '__none__' ? '' : v)
                                }
                                disabled={
                                  !canEditMobilization ||
                                  isMobUnassigned(assignment) ||
                                  clearanceFormSaving ||
                                  (!clearanceFormEditing && Boolean((assignment.tripMobDemobLocationKey || '').trim()))
                                }
                              >
                                <SelectTrigger id="mob-trip-demob-location" className="h-11">
                                  <SelectValue placeholder="เลือกจุดตามสัญญา" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__none__">— ยังไม่ระบุ (ถามตอนออกบิล) —</SelectItem>
                                  {billingMobLocations.map((loc) => (
                                    <SelectItem key={loc.key} value={loc.key}>
                                      {loc.label || loc.key}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          ) : null}
                        </div>
                        {showTripMobDemobSelect ? (
                          <p className="text-xs text-muted-foreground">
                            ถ้าบันทึกจุดนี้แล้ว ตอนสร้างใบแจ้งหนี้จะไม่ถามซ้ำ (งานเก่าที่ยังไม่ระบุยังถามตอนวางบิลได้)
                          </p>
                        ) : null}
                        {(assignment.workLocation || '').trim() ? (
                          <p className="text-xs text-muted-foreground">
                            ปัจจุบัน: <strong>{assignment.workLocation}</strong>
                            {(assignment.tripMobDemobLocationKey || '').trim()
                              ? ` · วางบิล ${
                                  billingMobLocations.find((l) => l.key === assignment.tripMobDemobLocationKey)
                                    ?.label || assignment.tripMobDemobLocationKey
                                }`
                              : ''}
                            {!clearanceFormEditing ? ' · กด «แก้ไข» ด้านล่างเพื่อเปลี่ยน' : null}
                          </p>
                        ) : (
                          <p className="text-xs text-amber-800 dark:text-amber-200">
                            ยังไม่บันทึกสถานที่ — กรอกแล้วกด «บันทึก» ด้านล่าง
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          {!clearanceFormEditing ? (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-11 w-36"
                              disabled={
                                !canEditMobilization ||
                                isMobUnassigned(assignment) ||
                                clearanceSavingStep !== 0 ||
                                clearanceFormSaving
                              }
                              onClick={beginClearanceFormEdit}
                            >
                              <Pencil className="h-4 w-4 mr-1" />
                              แก้ไข
                            </Button>
                          ) : (
                            <Button type="button" variant="ghost" className="h-11" onClick={cancelClearanceFormEdit} disabled={clearanceFormSaving}>
                              ยกเลิก
                            </Button>
                          )}
                          <Button
                            type="button"
                            className="h-11 w-36"
                            disabled={
                              (!(
                                clearanceFormEditing ||
                                !(assignment.workLocation || '').trim()
                              ) ||
                              !canEditMobilization ||
                              isMobUnassigned(assignment) ||
                              clearanceFormSaving ||
                              clearanceSavingStep !== 0)
                            }
                            onClick={() => void saveStep2Location()}
                          >
                            {clearanceFormSaving || locationSaving ? (
                              <Loader2 className="h-4 w-4 animate-spin mr-1" />
                            ) : null}
                            บันทึก
                          </Button>
                        </div>
                      </div>

                      <Separator />

                      <div className="space-y-2">
                        <p className="text-xs font-bold text-muted-foreground uppercase">ขั้น 3 · เลือกวัน Brief</p>
                        {assignment.poLineId && !primaryPoLine ? (
                          <p className="text-xs text-amber-800 dark:text-amber-200">กำลังโหลดบรรทัด PO…</p>
                        ) : null}
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                          <DatePickerThaiBE
                            className="h-11 flex-1 min-w-0"
                            value={htmlDateValueToTimestampMs(briefDateDraft)}
                            minYmd={clearanceDateBounds.briefMin}
                            maxYmd={clearanceDateBounds.briefMax}
                            onChange={(ms) => {
                              const v = timestampToHtmlDateValue(ms);
                              setBriefDateDraft(v);
                              if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
                                if (!isFinalClearancePreMobDone(assignment)) {
                                  setPreMobDateDraft(addDaysToYmd(v, 1));
                                }
                                if (!isFinalClearanceMobDone(assignment)) {
                                  setStandbyDateDraft(addDaysToYmd(v, 2));
                                }
                                if (!isFinalClearanceStep3Done(assignment)) {
                                  setWorkingStartDateDraft(addDaysToYmd(v, 3));
                                }
                              }
                            }}
                            disabled={
                              !canEditMobilization ||
                              isMobUnassigned(assignment) ||
                              clearanceSavingStep !== 0 ||
                              clearanceFormSaving ||
                              (isFinalClearanceBriefDone(assignment) && clearanceEditMode !== 1)
                            }
                          />
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  variant="outline"
                                  className="border-violet-600 text-violet-800 h-11 w-36"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    !primaryPoLine ||
                                    (isFinalClearanceBriefDone(assignment) && clearanceEditMode !== 1) ||
                                    !briefSaveGate.ok
                                  }
                                  onClick={() => void runSaveBrief()}
                                >
                                  {clearanceSavingStep === 2 ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  ) : (
                                    <Briefcase className="h-4 w-4 mr-2" />
                                  )}
                                  Brief
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {isFinalClearanceBriefDone(assignment) && clearanceEditMode !== 1
                                ? 'บันทึก / ข้าม Brief แล้ว — กด «แก้ไข» เพื่อเปลี่ยนวันที่'
                                : !briefSaveGate.ok
                                  ? briefSaveGate.message
                                  : clearanceEditMode === 1
                                    ? 'บันทึกวัน Brief ที่แก้แล้ว'
                                    : 'บันทึกวัน Brief ลงตารางรายวันทันที'}
                            </TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="h-11 w-36"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    (clearanceEditMode !== 1 &&
                                      isFinalClearanceBriefDone(assignment)) ||
                                    !briefSaveGate.ok
                                  }
                                  onClick={() => void runSkipBrief()}
                                >
                                  ไม่มี Brief
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {assignment.mobBriefSkipped && !(assignment.mobBriefDate || '').trim()
                                ? 'ข้าม Brief อยู่แล้ว'
                                : isFinalClearanceBriefDone(assignment) && clearanceEditMode !== 1
                                ? 'บันทึก Brief แล้ว — กด «แก้ไข» เพื่อเปลี่ยน'
                                : !briefSaveGate.ok
                                  ? briefSaveGate.message
                                  : 'ข้ามวัน Brief — ไปขั้น Pre-Mob ได้เลย'}
                            </TooltipContent>
                          </Tooltip>
                          {isFinalClearanceBriefDone(assignment) ? (
                            clearanceEditMode === 1 ? (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-11 w-36 shrink-0"
                                disabled={clearanceSavingStep !== 0}
                                onClick={cancelStepDateEdit}
                              >
                                ยกเลิก
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                className="h-11 w-36 shrink-0"
                                disabled={
                                  !canEditMobilization ||
                                  isMobUnassigned(assignment) ||
                                  clearanceSavingStep !== 0 ||
                                  clearanceFormSaving ||
                                  clearanceEditMode !== 0
                                }
                                onClick={() => beginStepDateEdit(1)}
                              >
                                <Pencil className="h-4 w-4 mr-1" />
                                แก้ไข
                              </Button>
                            )
                          ) : null}
                        </div>
                        {isFinalClearanceBriefDone(assignment) ? (
                          <p className="text-sm">
                            {assignment.mobBriefSkipped ? (
                              <>ข้าม Brief แล้ว · {formatDateTimeThaiBE(assignment.mobBriefRecordedAt)}</>
                            ) : (
                              <>
                                บันทึกแล้ว — วันที่ {formatYmdLocalThaiBE(assignment.mobBriefDate)} ·{' '}
                                {formatDateTimeThaiBE(assignment.mobBriefRecordedAt)}
                              </>
                            )}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Brief = วันรับ Briefing · หรือกด «ไม่มี Brief» หากไม่ต้องการ ·
                            เลือกวันแล้วระบบตั้งวัน Pre-Mob = +1 · Mob = +2 · วันเริ่มงาน = +3 ให้อัตโนมัติ ·
                            ต้องไม่ก่อนวันมอบหมาย และต้องก่อนวัน Pre-Mob
                          </p>
                        )}
                      </div>

                      <Separator />

                      <div className="space-y-2">
                        <p className="text-xs font-bold text-muted-foreground uppercase">ขั้น 4 · เลือกวัน PRE-MOB</p>
                        {assignment.poLineId && !primaryPoLine ? (
                          <p className="text-xs text-amber-800 dark:text-amber-200">กำลังโหลดบรรทัด PO…</p>
                        ) : null}
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                          <DatePickerThaiBE
                            className="h-11 flex-1 min-w-0"
                            value={htmlDateValueToTimestampMs(preMobDateDraft)}
                            minYmd={clearanceDateBounds.preMin}
                            maxYmd={clearanceDateBounds.preMax}
                            onChange={(ms) => {
                              const v = timestampToHtmlDateValue(ms);
                              setPreMobDateDraft(v);
                              if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
                                // Mob = Pre-Mob + 1 · Start work day = Mob + 1 (ปรับเองภายหลังได้)
                                if (!isFinalClearanceMobDone(assignment)) {
                                  setStandbyDateDraft(addDaysToYmd(v, 1));
                                }
                                if (!isFinalClearanceStep3Done(assignment)) {
                                  setWorkingStartDateDraft(addDaysToYmd(v, 2));
                                }
                              }
                            }}
                            disabled={
                              !canEditMobilization ||
                              isMobUnassigned(assignment) ||
                              clearanceSavingStep !== 0 ||
                              clearanceFormSaving ||
                              (isFinalClearancePreMobDone(assignment) && clearanceEditMode !== 2)
                            }
                          />
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  variant="outline"
                                  className="border-amber-600 text-amber-800 h-11 w-36"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    !primaryPoLine ||
                                    (isFinalClearancePreMobDone(assignment) && clearanceEditMode !== 2) ||
                                    !preMobSaveGate.ok
                                  }
                                  onClick={() => openPreMobChargeConfig('PRE_MOB')}
                                >
                                  {clearanceSavingStep === 2 ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  ) : (
                                    <Truck className="h-4 w-4 mr-2" />
                                  )}
                                  Pre-Mob
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {isFinalClearancePreMobDone(assignment) && clearanceEditMode !== 2
                                ? 'บันทึก / ข้าม Pre-Mob แล้ว — กด «แก้ไข» เพื่อเปลี่ยนวันที่'
                                : !preMobSaveGate.ok
                                  ? preMobSaveGate.message
                                  : clearanceEditMode === 2
                                    ? 'บันทึกวัน Pre-Mob ที่แก้แล้ว'
                                    : 'บันทึก SB 8 ชม. ในตารางรายวันทันที'}
                            </TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="h-11 w-36"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    (clearanceEditMode !== 2 &&
                                      isFinalClearancePreMobDone(assignment)) ||
                                    !preMobSaveGate.ok
                                  }
                                  onClick={() => void runSkipPreMob()}
                                >
                                  ไม่มี Pre-Mob
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {assignment.mobPreMobSkipped && !(assignment.mobPreMobDate || '').trim()
                                ? 'ข้าม Pre-Mob อยู่แล้ว'
                                : isFinalClearancePreMobDone(assignment) && clearanceEditMode !== 2
                                ? 'บันทึก Pre-Mob แล้ว — กด «แก้ไข» เพื่อเปลี่ยน'
                                : !preMobSaveGate.ok
                                  ? preMobSaveGate.message
                                  : 'ข้ามวัน Pre-Mob — ไปขั้น Mob ได้เลย'}
                            </TooltipContent>
                          </Tooltip>
                          {isFinalClearancePreMobDone(assignment) ? (
                            clearanceEditMode === 2 ? (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-11 w-36 shrink-0"
                                disabled={clearanceSavingStep !== 0}
                                onClick={cancelStepDateEdit}
                              >
                                ยกเลิก
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                className="h-11 w-36 shrink-0"
                                disabled={
                                  !canEditMobilization ||
                                  isMobUnassigned(assignment) ||
                                  clearanceSavingStep !== 0 ||
                                  clearanceFormSaving ||
                                  clearanceEditMode !== 0
                                }
                                onClick={() => beginStepDateEdit(2)}
                              >
                                <Pencil className="h-4 w-4 mr-1" />
                                แก้ไข
                              </Button>
                            )
                          ) : null}
                        </div>
                        {isFinalClearancePreMobDone(assignment) ? (
                          <p className="text-sm">
                            {assignment.mobPreMobSkipped ? (
                              <>ข้าม Pre-Mob แล้ว · {formatDateTimeThaiBE(assignment.mobPreMobRecordedAt)}</>
                            ) : (
                              <>
                                บันทึกแล้ว — วันที่ {formatYmdLocalThaiBE(assignment.mobPreMobDate)} · SB 8 ชม. ·{' '}
                                {formatDateTimeThaiBE(assignment.mobPreMobRecordedAt)}
                              </>
                            )}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Pre-Mob = PM · หรือกด «ไม่มี Pre-Mob» หากไม่ต้องการวันนี้ ·
                            เลือกวันแล้วระบบตั้งวัน Mob = +1 และวันเริ่มงาน = +2 ให้อัตโนมัติ ·
                            ต้องไม่ก่อนวันมอบหมาย · หลังวัน Brief (ถ้ามี) และก่อนวัน Mob
                          </p>
                        )}
                      </div>

                      <Separator />

                      <div className="space-y-2">
                        <p className="text-xs font-bold text-muted-foreground uppercase">ขั้น 5 · Mob</p>
                        {assignment.poLineId && !primaryPoLine ? (
                          <p className="text-xs text-amber-800 dark:text-amber-200">กำลังโหลดบรรทัด PO…</p>
                        ) : null}
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                          <DatePickerThaiBE
                            className="h-11 flex-1 min-w-0"
                            value={htmlDateValueToTimestampMs(standbyDateDraft)}
                            minYmd={clearanceDateBounds.mobMin}
                            maxYmd={clearanceDateBounds.mobMax}
                            onChange={(ms) => {
                              const v = timestampToHtmlDateValue(ms);
                              setStandbyDateDraft(v);
                              if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
                              if (!isFinalClearanceStep3Done(assignment)) {
                                // Start work day = Mob + 1 (ปรับเองภายหลังได้)
                                setWorkingStartDateDraft(addDaysToYmd(v, 1));
                                return;
                              }
                              if (clearanceFormEditing || clearanceEditMode === 3) {
                                setWorkingStartDateDraft((cur) => {
                                  const c = (cur || '').trim();
                                  if (!/^\d{4}-\d{2}-\d{2}$/.test(c) || c <= v) return addDaysToYmd(v, 1);
                                  return cur;
                                });
                              }
                            }}
                            disabled={
                              !canEditMobilization ||
                              isMobUnassigned(assignment) ||
                              clearanceSavingStep !== 0 ||
                              clearanceFormSaving ||
                              (isFinalClearanceMobDone(assignment) && clearanceEditMode !== 3)
                            }
                          />
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  variant="outline"
                                  className="border-blue-600 text-blue-700 h-11 w-36"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    !primaryPoLine ||
                                    (isFinalClearanceMobDone(assignment) && clearanceEditMode !== 3) ||
                                    !mobSaveGate.ok
                                  }
                                  onClick={() => openPreMobChargeConfig('MOB')}
                                >
                                  {clearanceSavingStep === 2 ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  ) : (
                                    <Truck className="h-4 w-4 mr-2" />
                                  )}
                                  Mob
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {isFinalClearanceMobDone(assignment) && clearanceEditMode !== 3
                                ? 'บันทึก Mob แล้ว — กด «แก้ไข» เพื่อเปลี่ยนวันที่'
                                : !mobSaveGate.ok
                                  ? mobSaveGate.message
                                  : clearanceEditMode === 3
                                    ? 'บันทึกวัน Mob ที่แก้แล้ว'
                                    : 'เปิดหน้าต่างกำหนดค่า M1 แล้วบันทึก · ต้องทำ Pre-Mob หรือข้ามก่อน'}
                            </TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="h-11 w-36"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    (clearanceEditMode !== 3 &&
                                      isFinalClearanceMobDone(assignment)) ||
                                    !mobSaveGate.ok
                                  }
                                  onClick={() => void runSkipMob()}
                                >
                                  ไม่มี Mob
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {assignment.mobMobSkipped && !(assignment.mobStandbyDate || '').trim()
                                ? 'ข้าม Mob อยู่แล้ว'
                                : isFinalClearanceMobDone(assignment) && clearanceEditMode !== 3
                                ? 'บันทึก / ข้าม Mob แล้ว — กด «แก้ไข» เพื่อเปลี่ยน'
                                : !mobSaveGate.ok
                                  ? mobSaveGate.message
                                  : 'ข้ามวัน Mob — ไม่บันทึกวัน M1 · ตารางเวลาเริ่มที่วันทำงานเลย'}
                            </TooltipContent>
                          </Tooltip>
                          {isFinalClearanceMobDone(assignment) ? (
                            clearanceEditMode === 3 ? (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-11 w-36 shrink-0"
                                disabled={clearanceSavingStep !== 0}
                                onClick={cancelStepDateEdit}
                              >
                                ยกเลิก
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                className="h-11 w-36 shrink-0"
                                disabled={
                                  !canEditMobilization ||
                                  isMobUnassigned(assignment) ||
                                  clearanceSavingStep !== 0 ||
                                  clearanceFormSaving ||
                                  clearanceEditMode !== 0
                                }
                                onClick={() => beginStepDateEdit(3)}
                              >
                                <Pencil className="h-4 w-4 mr-1" />
                                แก้ไข
                              </Button>
                            )
                          ) : null}
                        </div>
                        {isFinalClearanceMobDone(assignment) ? (
                          <div className="space-y-1 text-sm">
                            {assignment.mobMobSkipped ? (
                              <p>
                                ข้าม Mob แล้ว — ไม่มีวัน M1 · ตารางเวลาเริ่มที่วันทำงานเลย ·{' '}
                                {formatDateTimeThaiBE(assignment.mobStandbyRecordedAt)}
                              </p>
                            ) : (
                              <p>
                                บันทึกแล้ว — วันที่ {formatYmdLocalThaiBE(assignment.mobStandbyDate)} ·{' '}
                                {assignment.mobStep2Choice
                                  ? mobStep2ChoiceLabel(assignment.mobStep2Choice)
                                  : mobStandbyMobDayChoiceLabel(assignment.mobStandbyDayEventType ?? 'mobilization_day')}{' '}
                                ({mobStandbyMobDayStatusCode(assignment.mobStandbyDayEventType) ?? 'MO'}) ·{' '}
                                {formatDateTimeThaiBE(assignment.mobStandbyRecordedAt)}
                              </p>
                            )}
                            {assignment.mobStep2BillingCharge || assignment.mobStep2PayrollCharge ? (
                              <p className="text-xs text-muted-foreground">
                                วางบิล {formatMobDayChargeSummary(assignment.mobStep2BillingCharge)} · จ่ายลูกจ้าง{' '}
                                {formatMobDayChargeSummary(assignment.mobStep2PayrollCharge)}
                                <span className="text-muted-foreground/80"> — ใช้เฉพาะคนนี้ในงานนี้</span>
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Mob = วัน M1 (MO) · หรือกด «ไม่มี Mob» หากไม่ต้องการวันเดินทาง — ตารางเวลาจะเริ่มที่วันทำงานเลย ·
                            ต้องหลังวัน Pre-Mob และก่อนวันเริ่มงาน
                          </p>
                        )}
                      </div>

                      <Separator />

                      {assignment.workMode === 'OFFSHORE' ? (
                        <div className="space-y-3 rounded-md border p-3">
                          <p className="text-xs font-bold text-muted-foreground uppercase">ก่อนเริ่มงาน offshore</p>
                          <p className="text-xs text-muted-foreground">
                            บันทึกปฐมนิเทศหน้างาน Toolbox talk และการประเมินความเสี่ยงก่อนเริ่มวันทำงาน
                          </p>
                          <div className="grid gap-3 md:grid-cols-3">
                            <div className="space-y-1">
                              <Label>ปฐมนิเทศหน้างาน</Label>
                              <DatePickerThaiBE
                                value={htmlDateValueToTimestampMs(siteInductionDraft)}
                                onChange={(ms) => setSiteInductionDraft(timestampToHtmlDateValue(ms))}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Toolbox talk</Label>
                              <DatePickerThaiBE
                                value={htmlDateValueToTimestampMs(toolboxTalkDraft)}
                                onChange={(ms) => setToolboxTalkDraft(timestampToHtmlDateValue(ms))}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>ประเมินความเสี่ยง</Label>
                              <DatePickerThaiBE
                                value={htmlDateValueToTimestampMs(riskAssessmentDraft)}
                                onChange={(ms) => setRiskAssessmentDraft(timestampToHtmlDateValue(ms))}
                              />
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!canEditMobilization || siteReadinessSaving}
                            onClick={() => void saveOffshoreSiteReadiness()}
                          >
                            บันทึกความพร้อมก่อนเริ่มงาน
                          </Button>
                          {!offshoreSiteReadinessDone(assignment) ? (
                            <p className="text-xs text-amber-800">ยังบันทึกไม่ครบ — เริ่มงาน offshore ไม่ได้</p>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="space-y-2">
                        <p className="text-xs font-bold text-muted-foreground uppercase">ขั้น 6 · START WORKING DAY</p>
                        {assignment.poLineId && !primaryPoLine ? (
                          <p className="text-xs text-amber-800 dark:text-amber-200">กำลังโหลดบรรทัด PO…</p>
                        ) : null}
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                          <DatePickerThaiBE
                            className="h-11 flex-1 min-w-0"
                            value={htmlDateValueToTimestampMs(workingStartDateDraft)}
                            minYmd={clearanceDateBounds.workMin}
                            onChange={(ms) => setWorkingStartDateDraft(timestampToHtmlDateValue(ms))}
                            disabled={
                              !canEditMobilization ||
                              isMobUnassigned(assignment) ||
                              clearanceSavingStep !== 0 ||
                              clearanceFormSaving ||
                              !isFinalClearanceStep2Done(assignment) ||
                              (isFinalClearanceStep3Done(assignment) && clearanceEditMode !== 4)
                            }
                          />
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex shrink-0">
                                <Button
                                  className="bg-blue-900 hover:bg-blue-950 h-11 w-[18.5rem]"
                                  disabled={
                                    !canEditMobilization ||
                                    isMobUnassigned(assignment) ||
                                    clearanceSavingStep !== 0 ||
                                    clearanceFormSaving ||
                                    !primaryPoLine ||
                                    !isFinalClearanceStep2Done(assignment) ||
                                    (isFinalClearanceStep3Done(assignment) && clearanceEditMode !== 4) ||
                                    !step3SaveGate.ok
                                  }
                                  onClick={() => void runFinalClearanceStep3()}
                                >
                                  {clearanceSavingStep === 3 ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  ) : (
                                    <CheckCircle className="h-4 w-4 mr-2" />
                                  )}
                                  Start working day
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
                              {isFinalClearanceStep3Done(assignment) && clearanceEditMode !== 4
                                ? 'เริ่มวันทำงานแล้ว — กด «แก้ไข» เพื่อเปลี่ยนวันที่'
                                : !step3SaveGate.ok
                                  ? step3SaveGate.message
                                  : clearanceEditMode === 4
                                    ? 'บันทึกวันเริ่มงานที่แก้แล้ว'
                                    : 'วันเริ่มงานต้องหลังวัน Mob — ระบบจะเติมวัน Standby ในช่วงว่างอัตโนมัติ · ถ้าต่อจากเดือนก่อนจะเติมวันทำงานต้นเดือนจนถึงก่อนวัน Mob'}
                            </TooltipContent>
                          </Tooltip>
                          {isFinalClearanceStep3Done(assignment) ? (
                            clearanceEditMode === 4 ? (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-11 w-36 shrink-0"
                                disabled={clearanceSavingStep !== 0}
                                onClick={cancelStepDateEdit}
                              >
                                ยกเลิก
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                className="h-11 w-36 shrink-0"
                                disabled={
                                  !canEditMobilization ||
                                  isMobUnassigned(assignment) ||
                                  clearanceSavingStep !== 0 ||
                                  clearanceFormSaving ||
                                  clearanceEditMode !== 0
                                }
                                onClick={() => beginStepDateEdit(4)}
                              >
                                <Pencil className="h-4 w-4 mr-1" />
                                แก้ไข
                              </Button>
                            )
                          ) : null}
                        </div>
                        {isFinalClearanceStep3Done(assignment) ? (
                          <p className="text-sm">
                            เริ่มแล้ว — วันที่ {formatYmdLocalThaiBE(assignment.mobWorkingStartDate)} ·{' '}
                            {formatDateTimeThaiBE(assignment.mobWorkingStartedAt)}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            วันเริ่มงานต้องหลังวัน Mob (และไม่ก่อนวันมอบหมาย)
                          </p>
                        )}
                      </div>

                      <Separator />

                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="text-xs text-muted-foreground max-w-xl">
                          <strong>Unassign</strong> — คืนสถานะลูกจ้างให้ไปมอบหมาย PO Active ชุดอื่นได้ (ประวัติ timesheet ไม่ถูกลบ)
                          {isMobUnassigned(assignment) ? (
                            <span className="block mt-1 text-amber-800">
                              รายการนี้ Unassign แล้วเมื่อ {formatDateTimeThaiBE(assignment.unassignedAt)}
                            </span>
                          ) : null}
                        </div>
                        <Button
                          variant="destructive"
                          className="h-11 w-[18.5rem] shrink-0"
                          disabled={!canEditMobilization || isMobUnassigned(assignment)}
                          onClick={() => setUnassignDialogOpen(true)}
                        >
                          <UserX className="h-4 w-4 mr-2" />
                          Unassign
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </TooltipProvider>
              </TabsContent>

              <TabsContent value="docs" className="mt-6 space-y-6">
                <Card>
                  <CardHeader><CardTitle className="text-base">ใบรับรองและเอกสารที่เกี่ยวข้อง (Compliance Proofs)</CardTitle></CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {workerCerts?.length ? (
                        workerCerts.map((cert) => (
                          <button
                            key={cert.id}
                            type="button"
                            className="flex w-full items-center justify-between rounded-lg border p-3 text-left transition-colors hover:bg-muted/30"
                            onClick={() => setViewingCert(cert)}
                          >
                            <div className="flex items-center gap-3">
                              <div className="rounded bg-blue-100 p-2 text-blue-700">
                                <FileText className="h-4 w-4" />
                              </div>
                              <div>
                                <p className="text-sm font-bold">{cert.certificateName}</p>
                                <p className="text-[10px] text-muted-foreground">
                                  หมดอายุ: {formatDateThaiBE(cert.expiryDate)}
                                  {cert.attachment?.downloadUrl || cert.attachment?.storagePath ? ' · กดเพื่อดูเอกสาร' : ' · ยังไม่มีไฟล์แนบ'}
                                </p>
                              </div>
                            </div>
                            <Badge
                              variant={cert.status === 'valid' ? 'outline' : 'destructive'}
                              className={cert.status === 'valid' ? 'text-green-600 border-green-200' : ''}
                            >
                              {cert.status.toUpperCase()}
                            </Badge>
                          </button>
                        ))
                      ) : (
                        <p className="text-sm text-muted-foreground">ยังไม่มีใบรับรองในทะเบียน</p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="ppe" className="mt-6">
                <div className="py-20 text-center space-y-4 border-2 border-dashed rounded-lg bg-muted/10">
                  <Package className="h-12 w-12 mx-auto text-muted-foreground/30" />
                  <div className="space-y-1">
                    <p className="font-bold text-muted-foreground">รายการเบิก-คืน PPE และเครื่องมือ</p>
                    <p className="text-xs text-muted-foreground">กรุณาจัดการที่โมดูล คลังอุปกรณ์ (Store / Inventory)</p>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="approvals" className="mt-6">
                <Card>
                  <CardHeader><CardTitle>สถานะการอนุมัติและหมายเหตุ</CardTitle></CardHeader>
                  <CardContent className="space-y-4">
                    <div className="p-4 border rounded-lg bg-green-50/50 flex items-center justify-between">
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-green-700 uppercase">Client Consideration</p>
                        <p className="text-sm font-medium">ลูกค้าอนุมัติพนักงานรายนี้เข้าโครงการแล้ว</p>
                      </div>
                      <Badge className="bg-green-600">{assignment.clientApprovalStatus}</Badge>
                    </div>
                    <Separator />
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-muted-foreground uppercase">หมายเหตุจากการพิจารณา:</p>
                      <p className="text-sm italic">{assignment.clientComments || 'ไม่มีหมายเหตุเพิ่มเติม'}</p>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="history" className="mt-6">
                {firestore ? (
                  <WorkerMobHistoryPanel
                    firestore={firestore}
                    workerId={assignment.workerId}
                    currentAssignment={assignment}
                  />
                ) : null}
              </TabsContent>
            </Tabs>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-3 border-b">
                <CardTitle className="text-sm font-bold flex items-center gap-2 text-primary">
                  <User className="h-4 w-4" /> ข้อมูลคนงาน (Worker Context)
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-4 space-y-4">
                {worker ? (
                  <>
                    <div className="flex items-center gap-3">
                      <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center font-bold text-primary text-xl">
                        {worker.firstName.charAt(0)}
                      </div>
                      <div>
                        <h3 className="font-bold text-base">{worker.firstName} {worker.lastName}</h3>
                        <p className="text-xs text-muted-foreground flex items-center gap-1 font-medium">
                          <Briefcase className="h-3 w-3 shrink-0" />
                          {position?.positionName || position?.positionNameTh || '—'}
                        </p>
                      </div>
                    </div>
                    <Separator />
                    <Button variant="outline" size="sm" className="w-full text-xs h-8" asChild>
                      <Link href={`/workers/${worker.id}?returnTo=${encodeURIComponent(mobReturnPath)}`}>
                        ดูประวัติคนงานแบบเต็ม <ChevronRight className="h-3 w-3 ml-1" />
                      </Link>
                    </Button>
                  </>
                ) : <div className="animate-pulse h-20 bg-muted rounded" />}
              </CardContent>
            </Card>

            <Card className="bg-primary/5 border-primary/10 shadow-none">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-widest text-muted-foreground">ข้อมูลโครงการ & สัญญา</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 pt-2">
                <div className="space-y-1">
                  <p className="text-[9px] text-muted-foreground uppercase font-bold">ลูกค้า (Client):</p>
                  <p className="text-xs font-bold flex items-center gap-1"><Building2 className="h-3 w-3" /> {customer?.name || '...'}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-[9px] text-muted-foreground uppercase font-bold">ใบสั่งซื้อ (Purchase Order):</p>
                  <p className="text-xs font-bold text-primary flex items-center gap-1"><FileText className="h-3 w-3" /> {po?.poCode || '...'}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-[9px] text-muted-foreground uppercase font-bold">ชุด PO Active:</p>
                  <p className="text-xs font-mono font-medium break-all">
                    {assignment.poActiveBundleId
                      ? normalizePoActiveBundleId(assignment.poActiveBundleId)
                      : po
                        ? normalizePoActiveBundleId(resolvePoActiveBundleKeyForPo(po))
                        : '—'}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[9px] text-muted-foreground uppercase font-bold">Wave (legacy):</p>
                  <p className="text-xs font-bold text-primary flex items-center gap-1">
                    <Waves className="h-3 w-3" />
                    {assignment.waveId && !isPoTimesheetScopeId(assignment.waveId)
                      ? wave?.waveCode || assignment.waveId.slice(0, 12) + '…'
                      : 'ไม่ใช้ Wave (PO scope)'}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[9px] text-muted-foreground uppercase font-bold">สถานที่ปฏิบัติงาน:</p>
                  <p className="text-xs font-medium flex items-center gap-1">
                    <MapPin className="h-3 w-3" />
                    {(assignment.workLocation || wave?.siteLocation || '—').toString()}
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card className="border-blue-200 bg-blue-50/80 text-blue-950">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Info className="h-4 w-4 shrink-0" />
                  Final clearance — 6 ขั้น (เฟส 3 · PO workflow)
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm space-y-2 pt-0">
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>
                    <strong>พร้อมเดินทาง</strong> — พาส/บัตร · แพทย์ · ใบเซอร์ตามตำแหน่ง · ผลตรวจรอบนี้ · PPE · เครื่องมือ
                  </li>
                  <li>
                    <strong>สถานที่</strong> — ระบุไซต์ปฏิบัติงาน · ถ้าพร้อมเดินทางจะ stamp{' '}
                    <span className="font-mono">READY_TO_MOB</span> อัตโนมัติ
                  </li>
                  <li>
                    <strong>Brief</strong> — วันรับ Briefing หรือกด «ไม่มี Brief»
                  </li>
                  <li>
                    <strong>Pre-Mob</strong> — SB 8 ชม. หรือกด «ไม่มี Pre-Mob»
                  </li>
                  <li>
                    <strong>Mob</strong> — วัน M1 (แก้ค่าวางบิล/จ่ายได้) →{' '}
                    <span className="font-mono">MOBILIZING</span> · หรือกด «ไม่มี Mob» — ตารางเวลาเริ่มที่วันทำงานเลย
                  </li>
                  <li>
                    <strong>Start working day</strong> — งาน offshore ต้องบันทึกปฐมนิเทศ Toolbox talk และประเมินความเสี่ยงก่อน · ค่าเริ่มต้น = วันรุ่งขึ้นหลัง Mob →{' '}
                    <span className="font-mono">ACTIVE</span>
                  </li>
                </ol>
                <p className="text-xs text-blue-900/90">
                  ห้ามข้ามขั้น — ถ้ากดเมื่อยังไม่ครบขั้นก่อนหน้า ระบบจะแจ้งเตือนและไม่บันทึก · ขั้น 3–6 จะเขียนลง{' '}
                  <span className="font-mono">daily_timesheets</span> ทันที (ไม่เขียนลงงวด PO+เดือนที่ล็อกแล้ว)
                  · หลังบันทึกแล้ว กด «แก้ไข» ที่ขั้น 3–6 เพื่อเปลี่ยนวันที่ (ลำดับ Assign ≤ Brief ก่อน Pre-Mob ก่อน Mob ก่อนวันเริ่มงาน) — ปุ่มแก้ไข/บันทึกของขั้น 2 ใช้กับสถานที่เท่านั้น
                </p>
              </CardContent>
            </Card>

            {assignment.poId && assignment.waveId && (
              <Card className="border-green-200 bg-green-50/50">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base text-green-900">ขั้นตอนถัดไป: ลงเวลา</CardTitle>
                  <CardDescription>
                    {isPoTimesheetScopeId(assignment.waveId)
                      ? 'โหมด PO (ไม่มี Wave จริง) — เปิด Wave Board ด้วยขอบเขต PO + synthetic wave'
                      : 'PO / Wave ของคนนี้ถูกผูกไว้แล้ว — เปิด Wave Board จากลิงก์นี้ได้ทันที'}
                    {assignment.deploymentStatus === 'ACTIVE' && (
                      <span className="block mt-1 text-green-800 font-medium">
                        สถานะ deployment = ACTIVE แล้ว — เหมาะสมสำหรับลงเวลาต่อเนื่อง
                      </span>
                    )}
                    {assignment.deploymentStatus &&
                      assignment.deploymentStatus !== 'ACTIVE' && (
                        <span className="block mt-1 text-amber-900/90 text-xs">
                          แนะนำให้ทำขั้น 6 «Start working day» ให้ครบก่อนลงเวลา
                        </span>
                      )}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  <Button className="bg-green-700 hover:bg-green-800" asChild>
                    <Link
                      href={`/timesheets/wave-board?poId=${encodeURIComponent(assignment.poId)}&waveId=${encodeURIComponent(assignment.waveId)}`}
                    >
                      {isPoTimesheetScopeId(assignment.waveId)
                        ? 'ไป Wave Board (ขอบเขต PO)'
                        : 'ไปลงเวลา Wave Board (PO / Wave นี้)'}
                    </Link>
                  </Button>
                  <Button variant="outline" asChild>
                    <Link href="/timesheets">ดูศูนย์ลงเวลา</Link>
                  </Button>
                </CardContent>
              </Card>
            )}

            {assignment.poId && assignment.waveId && (
              <Card className="border-amber-200/80 bg-amber-50/40">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base text-amber-950">สร้างรายวันอัตโนมัติ (เฟส 4 · PO Active)</CardTitle>
                  <CardDescription>
                    สร้าง/อัปเดต <span className="font-mono">daily_timesheets</span> แบบ <span className="font-mono">work_day</span> ตั้งแต่วันเริ่มทำงานจนถึงวันนี้ (
                    Bangkok) หรือจบงาน — ไม่ทับแถวที่ปิดการเงินแล้วหรือแถวที่ไม่ใช่ auto (
                    <span className="font-mono">poActiveAutoDaily</span>)
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      !canEditTimesheets ||
                      !firestore ||
                      autoDailySyncing ||
                      assignment.deploymentStatus !== 'ACTIVE' ||
                      isMobUnassigned(assignment)
                    }
                    onClick={runPoActiveAutoDailySync}
                  >
                    {autoDailySyncing ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        กำลังซิงค์…
                      </>
                    ) : (
                      <>
                        <Calendar className="h-4 w-4 mr-2" />
                        ซิงค์รายวันอัตโนมัติ
                      </>
                    )}
                  </Button>
                  {assignment.deploymentStatus !== 'ACTIVE' ? (
                    <span className="text-xs text-muted-foreground">ใช้ได้เมื่อสถานะ deployment = ACTIVE</span>
                  ) : null}
                  {!canEditTimesheets ? (
                    <span className="text-xs text-muted-foreground">ต้องมีสิทธิ์แก้ไข Timesheets</span>
                  ) : null}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>


      <Dialog
        open={!!viewingCert}
        onOpenChange={(open) => {
          if (!open) setViewingCert(null);
        }}
      >
        <DialogContent className="!flex max-h-[90vh] max-w-4xl flex-col gap-3 overflow-hidden">
          <DialogHeader className="pr-8">
            <DialogTitle>{viewingCert?.certificateName || 'เอกสารใบรับรอง'}</DialogTitle>
            <DialogDescription>
              {viewingCert
                ? `หมดอายุ: ${formatDateThaiBE(viewingCert.expiryDate)}${
                    viewingCert.certificateNo ? ` · เลขที่ ${viewingCert.certificateNo}` : ''
                  }`
                : null}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/20">
            {certPreviewLoading ? (
              <div className="flex h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                กำลังเปิดเอกสาร…
              </div>
            ) : certPreviewError ? (
              <div className="flex h-48 items-center justify-center px-4 text-center text-sm text-destructive">
                {certPreviewError}
              </div>
            ) : certPreviewUrl ? (
              isPdfAttachment(viewingCert?.attachment) ? (
                <iframe
                  ref={certPreviewIframeRef}
                  src={certPreviewUrl}
                  title={viewingCert?.certificateName || 'เอกสารใบรับรอง'}
                  className="h-[min(70vh,720px)] w-full border-0"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={certPreviewUrl}
                  alt={viewingCert?.certificateName || 'เอกสารใบรับรอง'}
                  className="mx-auto max-h-[min(70vh,720px)] w-auto max-w-full object-contain p-2"
                />
              )
            ) : (
              <div className="flex h-48 items-center justify-center px-4 text-center text-sm text-muted-foreground">
                ยังไม่มีไฟล์แนบสำหรับใบรับรองนี้ — ไปอัปโหลดที่ทะเบียนคนงาน
              </div>
            )}
          </div>

          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="secondary"
              disabled={!certPreviewUrl}
              onClick={() => {
                const url = certPreviewUrl;
                if (!url || !viewingCert) return;
                const title = viewingCert.certificateName || 'certificate';
                const isPdf = isPdfAttachment(viewingCert.attachment);
                if (isPdf) {
                  const frame = certPreviewIframeRef.current;
                  try {
                    frame?.contentWindow?.focus();
                    frame?.contentWindow?.print();
                    return;
                  } catch {
                    /* cross-origin — fall through */
                  }
                  const w = window.open(url, '_blank', 'noopener,noreferrer');
                  if (!w) {
                    toast({
                      variant: 'destructive',
                      title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
                      description: 'อนุญาต pop-up แล้วลองอีกครั้ง หรือเปิดเอกสารแล้วกด Ctrl+P',
                    });
                  }
                  return;
                }
                const w = window.open('', '_blank', 'noopener,noreferrer');
                if (!w) {
                  toast({
                    variant: 'destructive',
                    title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
                    description: 'อนุญาต pop-up แล้วลองอีกครั้ง',
                  });
                  return;
                }
                w.document.write(
                  `<!DOCTYPE html><html><head><title>${title.replace(/[<>&"]/g, '')}</title>` +
                    '<style>html,body{margin:0;padding:0}img{display:block;max-width:100%;height:auto;margin:0 auto}' +
                    '@media print{html,body{margin:0}}</style></head><body>' +
                    `<img src="${url}" alt="" onload="window.focus();window.print()" />` +
                    '</body></html>',
                );
                w.document.close();
              }}
            >
              <Printer className="mr-2 h-4 w-4" />
              พิมพ์
            </Button>
            <Button type="button" variant="outline" onClick={() => setViewingCert(null)}>
              ปิด
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={preMobConfigOpen}
        onOpenChange={(open) => {
          if (!open && clearanceSavingStep !== 2) setPreMobConfigOpen(false);
        }}
      >
        <DialogContent className="flex max-h-[min(90vh,40rem)] w-[calc(100vw-1.5rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:w-full">
          <DialogHeader className="shrink-0 space-y-1 border-b px-5 py-4 text-left">
            <DialogTitle>
              กำหนดค่า {mobStep2ChoiceLabel(step2ChoiceDraft)} — วางบิล / จ่ายลูกจ้าง
            </DialogTitle>
            <DialogDescription>
              ใช้เฉพาะคนนี้ในงานนี้ · ราคา M1 ในสัญญาอ้างอิงแพ็กชม.มาตรฐาน
              (Offshore 12 ชม. / Onshore 8 ชม.) — แก้ชม.หรือจำนวนเงินได้แยกฝั่งขาย/จ่าย · แสดงประมาณการบาทเมื่อเปลี่ยนชม.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
            <MobDayChargeSideEditors
              billing={billingChargeDraft}
              payroll={payrollChargeDraft}
              onBillingChange={setBillingChargeDraft}
              onPayrollChange={setPayrollChargeDraft}
              packageHours={defaultPackageHoursForWorkMode(assignment?.workMode)}
              disabled={clearanceSavingStep === 2}
              previewRates={mobChargePreviewRates}
              includeD1={false}
              layout="grid"
              compact
            />
          </div>
          <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={clearanceSavingStep === 2}
              onClick={() => setPreMobConfigOpen(false)}
            >
              ยกเลิก
            </Button>
            <Button
              type="button"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={clearanceSavingStep === 2}
              onClick={() =>
                void runFinalClearanceStep2(step2ChoiceDraft, billingChargeDraft, payrollChargeDraft)
              }
            >
              {clearanceSavingStep === 2 ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              บันทึก {mobStep2ChoiceLabel(step2ChoiceDraft)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>


      <AlertDialog open={step2CascadeOpen} onOpenChange={setStep2CascadeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>แก้ไขวัน Mob หลังเริ่มงานแล้ว?</AlertDialogTitle>
            <AlertDialogDescription>
              ระบบจะย้อนขั้นที่ 6 (วันเริ่มทำงาน) และลบรายวันที่สร้างจาก Mob ในช่วงหลังวัน Mob จนถึงวันเริ่มงานเดิม (เฉพาะแถว Draft ที่มาจาก Final
              clearance) — จากนั้นให้บันทึก Mob และขั้นที่ 6 ใหม่
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void confirmStep2CascadeAndEdit();
              }}
            >
              ยืนยัน ย้อนขั้นที่ 6 และแก้ Mob
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={unassignDialogOpen} onOpenChange={setUnassignDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unassign จาก PO นี้?</AlertDialogTitle>
            <AlertDialogDescription>
              คืนสถานะลูกจ้างให้ไปมอบหมาย PO Active ชุดอื่นได้ ประวัติ timesheet เดิมจะไม่ถูกลบ
              {assignment.deploymentStatus === 'ACTIVE' ? (
                <span className="mt-2 block font-medium text-amber-900">
                  คำเตือน: สถานะปัจจุบันเป็น ACTIVE — ตรวจสอบว่าปิดงาน / ลงเวลาครบก่อนปลดถ้าจำเป็น
                </span>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                runUnassign();
              }}
            >
              ยืนยัน Unassign
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
