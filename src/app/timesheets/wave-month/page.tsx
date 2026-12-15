'use client';

import { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  CalendarRange,
  ChevronLeft,
  FileText,
  ImagePlus,
  Loader2,
  Lock,
  Printer,
  Send,
  Trash2,
  Unlock,
  Waves,
  Sparkles,
} from 'lucide-react';
import { useFirestore, useCollection, useMemoFirebase, useDoc } from '@/firebase';
import { collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import type {
  Assignment,
  Customer,
  DailyTimesheet,
  DailyTimesheetStatus,
  MainContract,
  PoMonthTimesheetReview,
  PayrollBatch,
  Position,
  PositionRate,
  POLine,
  PurchaseOrder,
  RateConditionEventType,
  User,
  Wave,
  WaveMonthTimesheetReview,
  Worker,
  TimesheetRetroAdjustment,
  PoActiveBundle,
} from '@/lib/types';
import { positionListPrimaryName, type PositionDoc } from '@/lib/position-display';
import { useToast } from '@/hooks/use-toast';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccess, canEdit, canView, isMatrixControlledRole } from '@/lib/permissions';
import { PageGuidance } from '@/components/layout/page-guidance';
import { PayrollScopeTag } from '@/components/hr/payroll-scope-tag';
import {
  isYmdWithinAssignmentMobTimesheetWindow,
  isYmdEditableForAssignmentTimesheet,
  waveMonthCellTimesheetVisible,
  waveRoundMonthLabel,
} from '@/lib/constants/timesheet-ui';
import { TIMESHEET_WAVE_EVENT_OPTIONS } from '@/lib/constants/rate-condition-event-labels';
import {
  PREMOB_BOARD_EVENT,
  boardSelectionFromTimesheet,
  storedEventFromBoardSelection,
} from '@/lib/timesheet/board-day-code';
import { compareAssignmentWorkerNamesTh } from '@/lib/ops/mobilization-worker-name';
import { assignmentOverlapsYearMonthForPoDailyBoard } from '@/lib/ops/timesheet-hub-po-month';
import { syncPoActiveAutoDailyForAssignment, purgeStalePoActiveAutoDailyForCalendarMonth } from '@/lib/timesheet/po-active-auto-daily-sync';
import {
  mobStillUsesRegistryPosition,
  openMobPositionId,
  syncOpenMobPositionFromWorker,
} from '@/lib/timesheet/sync-open-mob-position';
import { isAssignmentEligibleForPoActiveAutoDaily } from '@/lib/timesheet/po-active-auto-daily-build';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import {
  buildTimesheetFieldsFromMobCharges,
  defaultChargesForEventType,
  defaultPackageHoursForWorkMode,
  formatMobDayChargeSummary,
  normalizeMobDayChargeSpec,
  resolveTimesheetBillingCharge,
  resolveTimesheetPayrollCharge,
} from '@/lib/ops/mob-day-charge';
import { buildMobDayChargeBahtPreviewRates } from '@/lib/ops/mob-day-charge-baht-preview';
import { MobDayChargeSideEditors } from '@/components/timesheet/mob-day-charge-side-editors';
import { OtHoursAndTierFields } from '@/components/timesheet/ot-hours-tier-fields';
import {
  formatTimesheetOtHoursHint,
  inferTimesheetOtTierFromTimesheet,
  resolveOtTierForRetroForm,
  retroOtHoursDeltaPayload,
  timesheetOtHoursPayload,
  timesheetOtTierLabel,
  totalTimesheetOtHours,
  type TimesheetOtTier,
} from '@/lib/timesheet/ot-tier';
import { resolveBillingSellWorkingDayRate } from '@/lib/commercial/position-rate-sell';
import { resolveMatrixCostRate } from '@/lib/commercial/position-rate-matrix';
import { rosterDeploymentTier } from '@/lib/ops/assignment-roster';
import {
  isWaveMonthAttachmentPdf,
  lastDayOfCalendarMonth,
  listDaysInMonth,
  mobilizationsEligibleForWaveMonthGrid,
  resolveTimesheetForWaveMonthCell,
  sumWorkHoursForWaveMonthRow,
  sumStandbyHoursForWaveMonthRow,
  sumOtHoursForWaveMonthRow,
  timesheetWaveMonthCellDisplay,
  timesheetWaveMonthCellDisplayWithRetro,
  timesheetEventCellBadgeClasses,
  timesheetRetroCellRingClasses,
  hasActiveRetroAdjustments,
  retroAddedOtHours,
  retroAddedM1Trips as sumRetroAddedM1Trips,
  retroAddedD1Trips as sumRetroAddedD1Trips,
  retroCellKey,
  isRetroOnlyPayrollMonth,
} from '@/lib/timesheet/wave-month-utils';
import {
  computeWorkDayAddAmountBaht,
  createTimesheetRetroAdjustment,
  createWorkDayPayrollAdjustment,
  lockedTimesheetPayBaht,
  setAbsoluteWorkDayRetroOt,
  voidApprovedRetroAdjustmentsForTimesheet,
} from '@/lib/services/timesheet-retro-adjustment-service';
import {
  computeRetroAdjustmentPayFromFirestore,
  retroContractRatesUrl,
  RetroRateMatrixMissingError,
  type RetroMissingRateInfo,
} from '@/lib/payroll/retro-adjustment-pay';
import { OPEN_WAVE_STATUSES_FOR_TIMESHEET } from '@/lib/constants/timesheet-wave';
import { poTimesheetScopeId } from '@/lib/constants/timesheet-po-scope';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { TimesheetService } from '@/lib/services/timesheet-service';
import { cn } from '@/lib/utils';
import { formatPayrollYearMonthThaiBE } from '@/lib/date-thai';
import { buildWaveMonthTimesheetGridPrintHtml } from '@/lib/documents/wave-month-timesheet-grid-print';
import { openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import {
  ensureOpenPayrollPeriodForWaveMonthReview,
  markTimesheetsReadyForPayrollAfterMonthApproval,
} from '@/lib/timesheet/wave-month-payroll-bridge';
import {
  TimesheetPoMonthPanel,
  type TimesheetPoMonthPanelHandle,
  type TimesheetPoMonthToolbarSnapshot,
} from '@/components/timesheet/timesheet-po-month-panel';
import { WorkerMonthClosureCell, workerMonthClosureSummaryText } from '@/components/timesheet/worker-month-closure-cell';
import type { WorkerMonthTimesheetClosure, MobDayChargeSpec } from '@/lib/types';
import {
  clearWorkerMonthDeferred,
  fetchWorkerClosuresForPoIdsAndMonth,
  partialCloseWorkersForPoMonth,
  releaseWorkersForBilling,
  reopenWorkerMonthClosureForEdit,
  setWorkerMonthDeferred,
  workerClosureByPoWorkerKey,
} from '@/lib/timesheet/worker-month-closure';
import {
  DEFERRED_SHIP_TIMESHEET_ALERT_DAYS,
  deferredClosureAgeDays,
  isDeferredClosureOverdue,
} from '@/lib/commercial/partial-po-month-billing';
import { isCommittedNormalPayrollBatch } from '@/lib/payroll/committed-normal-batch';
import { resolveBillingModeFromMaps } from '@/lib/commercial/resolve-billing-mode';
import {
  finishedTripPickNote,
  listFinishedTripCandidates,
  shiftYearMonth,
  type TripInvoiceCoverage,
} from '@/lib/timesheet/finished-trip-billing';
import { releaseFinishedTripWorkersForBilling } from '@/lib/services/trip-billing-service';
import { isPoMonthDocumentGated, isPoMonthFullGridLock } from '@/lib/timesheet/po-month-review-status';
import { isWorkerMonthClosureGridLocked } from '@/lib/timesheet/worker-month-closure';
import { ensureWorkerMonthlyPayrollPeriodForYearMonth, workerPayrollPeriodIdForYearMonth } from '@/lib/timesheet/po-month-timesheet-bridge';
import { suggestContiguousYmdRanges, ymdInRanges, type YmdRange } from '@/lib/timesheet/ymd-ranges';
import { isSystemAdmin } from '@/lib/permission-core';
import { normalizePoActiveBundleId, resolvePoActiveBundleKeyForPo } from '@/lib/ops/po-active-bundle';
import {
  buildEligibleMainContractIdSet,
  filterPoActiveWorkflowPurchaseOrders,
  PO_ACTIVE_MAIN_CONTRACT_STATUS_IN,
} from '@/lib/ops/po-active-eligibility';
import {
  canCorrectTimesheetOtDirect,
  isMonthTimesheetRowLocked,
  isTimesheetPayrollLocked,
  isWaveMonthReviewLocked,
} from '@/lib/timesheet/wave-month-lock-flags';
import {
  buildSyntheticTimesheetForRetro,
  defaultApplyPayrollYmAfter,
  sumAdjustmentOtHours,
} from '@/lib/timesheet/wave-month-retro-helpers';

function ymNow(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function chunkIds<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Firestore `in` — ใช้ช่วงที่ปลอดภัยสำหรับ mobilizations.poId */
const FIRESTORE_IN_CHUNK_PO = 30;

/** ตัวเลือกประเภทวัน — ให้ตรงกับหน้าลงรายวัน (wave-board) · ไม่มี Travel Day */
const EVENT_TYPE_OPTIONS = TIMESHEET_WAVE_EVENT_OPTIONS;

/** ค่าใน dropdown — ล้างช่องวันนั้น (ลบ timesheet / แสดงเป็นว่าง) */
const WAVE_MONTH_EVENT_CLEAR = '__wave_month_empty__';

type WaveMonthEventSelectValue =
  | RateConditionEventType
  | typeof PREMOB_BOARD_EVENT
  | typeof WAVE_MONTH_EVENT_CLEAR;

type CellEditContext = {
  wave: Wave;
  po: PurchaseOrder | undefined;
  monthReview: WaveMonthTimesheetReview | undefined;
  workerId: string;
  workerName: string;
  assignment: Assignment;
  cellDate: string;
  timesheet: DailyTimesheet | undefined;
  poLine?: POLine | null;
  positionRate?: PositionRate | null;
};

async function loadCellEditRateContext(
  firestore: import('firebase/firestore').Firestore,
  assignment: Assignment,
  po: PurchaseOrder | undefined,
): Promise<{ poLine: POLine | null; positionRate: PositionRate | null }> {
  const poId = (assignment.poId || po?.id || '').trim();
  const poLineId = (assignment.poLineId || '').trim();
  const contractId = (assignment.contractId || po?.contractId || '').trim();
  const positionId = (assignment.positionId || '').trim();
  let poLine: POLine | null = null;
  let positionRate: PositionRate | null = null;
  try {
    if (poId && poLineId) {
      const lineSnap = await getDoc(doc(firestore, 'purchase_orders', poId, 'po_lines', poLineId));
      if (lineSnap.exists()) {
        poLine = { id: lineSnap.id, ...(lineSnap.data() as object) } as POLine;
      }
    }
    if (contractId && positionId) {
      const ratesSnap = await getDocs(collection(firestore, 'main_contracts', contractId, 'position_rates'));
      const rates = ratesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as PositionRate));
      positionRate = rates.find((r) => r.positionId === positionId && r.active !== false) ?? null;
    }
  } catch {
    /* preview optional */
  }
  return { poLine, positionRate };
}

type RetroEditContext = {
  timesheet: DailyTimesheet;
  workerName: string;
  po: PurchaseOrder | undefined;
  /** มีเอกสาร daily_timesheets จริง (ไม่ใช่ใบสังเคราะห์ตอนเซลล์ว่าง) */
  persisted: boolean;
  /** ชม. OT ที่แสดงบนตารางตอนเปิดฟอร์ม (base + retro) */
  displayOtHours: number;
  /** ชม. OT จาก retro ที่จ่ายเข้าสลิปแล้ว (applied) — ห้าม void */
  appliedOtHours: number;
  /** ชม. OT จาก retro ที่รอจ่าย (approved) — จะถูกแทนที่เมื่อบันทึกยอดใหม่ */
  approvedOtHours: number;
  /** อัตรา OT ของรายการรอจ่าย / บนใบงาน — ใช้เป็นค่าเริ่มต้นในฟอร์ม */
  pendingOtTier: TimesheetOtTier;
};

type WaveMonthClosePick = {
  key: string;
  poId: string;
  workerId: string;
  name: string;
  poCode: string;
  openDates: string[];
  note?: string;
};

export default function WaveMonthTimesheetSummaryPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const useMatrixGuards = isMatrixControlledRole(currentUser);
  const canViewTs = useMemo(
    () => (useMatrixGuards ? canAccess(currentUser, 'timesheets', 'view') : canView(currentUser, 'timesheets')),
    [currentUser, useMatrixGuards],
  );
  const canEditTs = useMemo(
    () => (useMatrixGuards ? canAccess(currentUser, 'timesheets', 'edit') : canEdit(currentUser, 'timesheets')),
    [currentUser, useMatrixGuards],
  );

  const [monthYm, setMonthYm] = useState(ymNow);
  const [bundleFilterId, setBundleFilterId] = useState<string | null>(null);
  const [urlHighlightPo, setUrlHighlightPo] = useState('');
  const [mobAssignments, setMobAssignments] = useState<Assignment[]>([]);
  const [mobLoading, setMobLoading] = useState(false);
  const [extraWaves, setExtraWaves] = useState<Wave[]>([]);
  const [cellEdit, setCellEdit] = useState<CellEditContext | null>(null);
  const [retroEdit, setRetroEdit] = useState<RetroEditContext | null>(null);
  const [retroEvent, setRetroEvent] = useState<WaveMonthEventSelectValue>('work_day');
  const [retroAddedOt, setRetroAddedOt] = useState(0);
  const [retroOtTier, setRetroOtTier] = useState<TimesheetOtTier>('ot15');
  const [retroAddedStandby, setRetroAddedStandby] = useState(0);
  const [retroAddedM1Trips, setRetroAddedM1Trips] = useState(0);
  const [retroAddedD1Trips, setRetroAddedD1Trips] = useState(0);
  const [retroApplyYm, setRetroApplyYm] = useState('');
  const [retroReason, setRetroReason] = useState('');
  const [retroSaving, setRetroSaving] = useState(false);
  const [retroPayPreview, setRetroPayPreview] = useState<number | null>(null);
  const [retroPayPreviewLoading, setRetroPayPreviewLoading] = useState(false);
  const [retroPayMissing, setRetroPayMissing] = useState<RetroMissingRateInfo[]>([]);
  const [retroPayContractId, setRetroPayContractId] = useState('');
  const [retroPayRateSource, setRetroPayRateSource] = useState<'worker_custom' | 'contract_matrix' | null>(null);
  /** ot = แก้ OT/SB/M1/D1 เดิม · add = เพิ่มวัน · reverse = หักวันที่จ่ายไปแล้ว */
  const [workDayRetroMode, setWorkDayRetroMode] = useState<'ot' | 'add' | 'reverse'>('ot');
  const [editDate, setEditDate] = useState('');
  const [editEvent, setEditEvent] = useState<WaveMonthEventSelectValue>('work_day');
  const [editHours, setEditHours] = useState(12);
  const [editOtHours, setEditOtHours] = useState(0);
  const [editOtTier, setEditOtTier] = useState<TimesheetOtTier>('ot15');
  const [editRemark, setEditRemark] = useState('');
  const [editBillingCharge, setEditBillingCharge] = useState<MobDayChargeSpec>({ kind: 'M1', hours: 12 });
  const [editPayrollCharge, setEditPayrollCharge] = useState<MobDayChargeSpec>({ kind: 'M1', hours: 12 });
  const [savingCell, setSavingCell] = useState(false);
  /** ยืนยันใน Dialog เดียว — ไม่ใช้ AlertDialog ซ้อน (กันค้าง overlay/focus) */
  const [cellSaveAwaitingConfirm, setCellSaveAwaitingConfirm] = useState(false);
  const [gridPrintBusy, setGridPrintBusy] = useState(false);
  const payrollAutoHealRef = useRef<Set<string>>(new Set());
  const poMonthPanelRef = useRef<TimesheetPoMonthPanelHandle>(null);
  const [poToolbarSnapshots, setPoToolbarSnapshots] = useState<TimesheetPoMonthToolbarSnapshot[]>([]);

  const onEmbeddedToolbarSnapshot = useCallback((snapshots: TimesheetPoMonthToolbarSnapshot[]) => {
    setPoToolbarSnapshots(snapshots);
  }, []);

  const displayToolbarSnapshots = useMemo(() => {
    if (poToolbarSnapshots.length <= 1) return poToolbarSnapshots;
    const bundleSnap = poToolbarSnapshots.find((s) => s.isBundle);
    if (bundleSnap) return [bundleSnap];
    const seen = new Set<string>();
    return poToolbarSnapshots.filter((s) => {
      if (seen.has(s.poId)) return false;
      seen.add(s.poId);
      return true;
    });
  }, [poToolbarSnapshots]);

  useEffect(() => {
    payrollAutoHealRef.current.clear();
  }, [monthYm]);

  useEffect(() => {
    if (!cellEdit) return;
    setCellSaveAwaitingConfirm(false);
    const ts = cellEdit.timesheet;
    const pkg = defaultPackageHoursForWorkMode(cellEdit.assignment?.workMode);
    setEditDate(ts?.date ?? cellEdit.cellDate);
    setEditEvent(
      (ts ? boardSelectionFromTimesheet(ts) : 'work_day') as WaveMonthEventSelectValue,
    );
    const nh = typeof ts?.normalHours === 'number' ? ts.normalHours : pkg;
    const et = (ts?.eventType as RateConditionEventType) ?? 'work_day';
    const needsPkg =
      et === 'mobilization_day' || et === 'demobilization_day' || et === 'standby_day';
    setEditHours(needsPkg ? (nh > 0 ? nh : pkg) : nh > 0 ? nh : pkg);
    setEditOtHours(totalTimesheetOtHours(ts));
    setEditOtTier(inferTimesheetOtTierFromTimesheet(ts));
    setEditRemark(ts?.remark ?? '');
    if (ts && needsPkg) {
      setEditBillingCharge(resolveTimesheetBillingCharge(ts));
      setEditPayrollCharge(resolveTimesheetPayrollCharge(ts));
    } else if (et === 'mobilization_day') {
      setEditBillingCharge({ kind: 'M1', hours: pkg });
      setEditPayrollCharge({ kind: 'M1', hours: pkg });
    } else if (et === 'demobilization_day') {
      setEditBillingCharge({ kind: 'D1', hours: pkg });
      setEditPayrollCharge({ kind: 'D1', hours: pkg });
    } else {
      setEditBillingCharge({ kind: 'STANDBY', hours: pkg });
      setEditPayrollCharge({ kind: 'STANDBY', hours: pkg });
    }
  }, [cellEdit]);

  const monthCellPreviewRates = useMemo(() => {
    if (!cellEdit) return null;
    const workMode = (cellEdit.assignment.workMode === 'ONSHORE' ? 'ONSHORE' : 'OFFSHORE') as
      | 'ONSHORE'
      | 'OFFSHORE';
    const pkg = defaultPackageHoursForWorkMode(cellEdit.assignment.workMode);
    const line = cellEdit.poLine;
    const positionRate = cellEdit.positionRate ?? null;
    const sellWorking = line
      ? resolveBillingSellWorkingDayRate({
          poLine: line,
          workMode,
          contractRate: positionRate ?? undefined,
        })
      : 0;
    const costWorking = Math.max(
      0,
      Number(line?.costBaselineSnapshot) ||
        (positionRate
          ? resolveMatrixCostRate(
              positionRate,
              workMode === 'ONSHORE' ? 'onshore_working_day' : 'offshore_working_day',
            ) ?? 0
          : 0),
    );
    const otMult =
      Number((line?.costOtRulesSnapshot as { afterShift?: number } | undefined)?.afterShift) || 1.5;
    return buildMobDayChargeBahtPreviewRates({
      packageHours: pkg,
      positionRate,
      sellWorkingDayRate: sellWorking,
      costWorkingDayRate: costWorking,
      otAfterShiftMultiplier: otMult,
      workMode: cellEdit.assignment.workMode,
    });
  }, [cellEdit]);

  useEffect(() => {
    if (!retroEdit) return;
    const ts = retroEdit.timesheet;
    const ev = (ts.eventType as RateConditionEventType) || 'work_day';
    setRetroEvent(boardSelectionFromTimesheet(ts) as WaveMonthEventSelectValue);
    /** OT = ยอดรวมที่ต้องการบนตาราง — เติมค่าที่แสดงอยู่ตอนเปิดฟอร์ม */
    setRetroAddedOt(ev === 'work_day' ? Math.max(0, Number(retroEdit.displayOtHours) || 0) : 0);
    setRetroOtTier(retroEdit.pendingOtTier);
    setRetroAddedStandby(0);
    setRetroAddedM1Trips(ev === 'mobilization_day' ? 1 : 0);
    setRetroAddedD1Trips(ev === 'demobilization_day' ? 1 : 0);
    setRetroReason('');
    setRetroPayPreview(null);
    setRetroPayMissing([]);
    setRetroPayContractId('');
    setRetroPayRateSource(null);
  }, [retroEdit]);

  const onRetroEventChange = useCallback(
    (next: WaveMonthEventSelectValue) => {
      setRetroEvent(next);
      if (next === WAVE_MONTH_EVENT_CLEAR) {
        setRetroAddedOt(0);
        setRetroAddedStandby(0);
        setRetroAddedM1Trips(0);
        setRetroAddedD1Trips(0);
        return;
      }
      /** ค่าเริ่มต้นหลังเปลี่ยนประเภท — 0 เพื่อให้แค่เปลี่ยนประเภทวันได้โดยไม่สร้างยอดจ่ายเพิ่มอัตโนมัติ */
      setRetroAddedOt(next === 'work_day' ? Math.max(0, Number(retroEdit?.displayOtHours) || 0) : 0);
      setRetroAddedStandby(0);
      setRetroAddedM1Trips(0);
      setRetroAddedD1Trips(0);
    },
    [retroEdit],
  );

  /** ชม. OT ที่จะสร้าง/แทนที่รายการรอจ่าย (หลังหักฐานสลิป + applied) */
  const retroOtPayHours = useMemo(() => {
    if (!retroEdit || retroEvent !== 'work_day') {
      return Math.max(0, Number(retroAddedOt) || 0);
    }
    const ts = retroEdit.timesheet;
    const locked = isTimesheetPayrollLocked(ts);
    const base = locked ? totalTimesheetOtHours(ts) : 0;
    const applied = Math.max(0, Number(retroEdit.appliedOtHours) || 0);
    const target = Math.max(0, Math.min(24, Number(retroAddedOt) || 0));
    return Math.max(0, target - base - applied);
  }, [retroEdit, retroEvent, retroAddedOt]);

  useEffect(() => {
    if (!firestore || !retroEdit || retroEvent === WAVE_MONTH_EVENT_CLEAR || workDayRetroMode !== 'ot') {
      setRetroPayPreview(null);
      setRetroPayPreviewLoading(false);
      setRetroPayMissing([]);
      setRetroPayContractId('');
      setRetroPayRateSource(null);
      return;
    }
    const ot =
      retroEvent === 'work_day'
        ? Math.max(0, Number(retroOtPayHours) || 0)
        : Math.max(0, Number(retroAddedOt) || 0);
    const sb = Math.max(0, Number(retroAddedStandby) || 0);
    const m1 = Math.max(0, Number(retroAddedM1Trips) || 0);
    const d1 = Math.max(0, Number(retroAddedD1Trips) || 0);
    if (ot + sb + m1 + d1 <= 0) {
      setRetroPayPreview(null);
      setRetroPayPreviewLoading(false);
      setRetroPayMissing([]);
      setRetroPayContractId('');
      setRetroPayRateSource(null);
      return;
    }
    let cancelled = false;
    setRetroPayPreviewLoading(true);
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const retroStored = storedEventFromBoardSelection(retroEvent) as RateConditionEventType;
          const tsForPay: DailyTimesheet = { ...retroEdit.timesheet, eventType: retroStored };
          const result = await computeRetroAdjustmentPayFromFirestore(firestore, tsForPay, {
            ...retroOtHoursDeltaPayload(retroOtTier, retroStored === 'work_day' ? ot : 0),
            addedStandbyHours:
              retroStored === 'mobilization_day' ||
              retroStored === 'demobilization_day' ||
              retroStored === 'standby_day'
                ? sb
                : undefined,
            addedM1Trips: retroEvent === 'mobilization_day' ? m1 : undefined,
            addedD1Trips: retroEvent === 'demobilization_day' ? d1 : undefined,
          });
          if (cancelled) return;
          setRetroPayPreview(result.ok ? result.amountBaht : null);
          setRetroPayMissing(result.missingRates);
          setRetroPayContractId(result.contractId);
          setRetroPayRateSource(result.rateSource ?? null);
        } catch {
          if (!cancelled) {
            setRetroPayPreview(null);
            setRetroPayMissing([]);
            setRetroPayRateSource(null);
          }
        } finally {
          if (!cancelled) setRetroPayPreviewLoading(false);
        }
      })();
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [
    firestore,
    retroEdit,
    retroEvent,
    retroAddedOt,
    retroOtTier,
    retroOtPayHours,
    retroAddedStandby,
    retroAddedM1Trips,
    retroAddedD1Trips,
    workDayRetroMode,
  ]);

  useEffect(() => {
    if (!firestore || !retroEdit || workDayRetroMode === 'ot') return;
    let cancelled = false;
    setRetroPayPreviewLoading(true);
    setRetroPayMissing([]);
    void (async () => {
      try {
        if (workDayRetroMode === 'reverse') {
          const lockedAmt = lockedTimesheetPayBaht(retroEdit.timesheet);
          if (!cancelled) setRetroPayPreview(lockedAmt > 0 ? lockedAmt : null);
          return;
        }
        const amount = await computeWorkDayAddAmountBaht(firestore, retroEdit.timesheet);
        if (!cancelled) setRetroPayPreview(amount);
      } catch {
        if (!cancelled) setRetroPayPreview(null);
      } finally {
        if (!cancelled) setRetroPayPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firestore, retroEdit, workDayRetroMode]);

  useEffect(() => {
    if (editEvent !== 'work_day') setEditOtHours(0);
  }, [editEvent]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const p = new URLSearchParams(window.location.search);
    const m = p.get('month');
    if (m && /^\d{4}-\d{2}$/.test(m)) setMonthYm(m);
    const b = (p.get('poActiveBundleId') || '').trim();
    setBundleFilterId(b ? normalizePoActiveBundleId(b) : null);
    setUrlHighlightPo((p.get('highlightPo') || '').trim());
  }, []);

  const replaceWaveMonthQuery = useCallback(
    (mutate: (p: URLSearchParams) => void) => {
      const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
      mutate(p);
      if (!p.get('month') || !/^\d{4}-\d{2}$/.test(p.get('month')!)) {
        p.set('month', monthYm);
      }
      if (bundleFilterId && !p.get('poActiveBundleId')) {
        p.set('poActiveBundleId', bundleFilterId);
      }
      router.replace(`/timesheets/wave-month?${p.toString()}`);
      const nextMonth = p.get('month')!;
      if (/^\d{4}-\d{2}$/.test(nextMonth)) setMonthYm(nextMonth);
      const b = (p.get('poActiveBundleId') || '').trim();
      setBundleFilterId(b ? normalizePoActiveBundleId(b) : null);
      setUrlHighlightPo((p.get('highlightPo') || '').trim());
    },
    [router, monthYm, bundleFilterId],
  );

  const poQuery = useMemoFirebase(
    () =>
      firestore && canViewTs
        ? query(collection(firestore, 'purchase_orders'), where('status', 'in', ['pending', 'active']))
        : null,
    [firestore, canViewTs],
  );
  const { data: pos, isLoading: posLoading } = useCollection<PurchaseOrder>(poQuery as any);

  const contractsQuery = useMemoFirebase(() => {
    if (!firestore || !canViewTs) return null;
    return query(
      collection(firestore, 'main_contracts'),
      where('status', 'in', [...PO_ACTIVE_MAIN_CONTRACT_STATUS_IN]),
    );
  }, [firestore, canViewTs]);
  const { data: activeContracts, isLoading: contractsLoading } = useCollection<MainContract>(contractsQuery as any);

  const poActiveWorkflowPos = useMemo(() => {
    if (contractsLoading || activeContracts === undefined) return [];
    const eligible = buildEligibleMainContractIdSet(activeContracts);
    return filterPoActiveWorkflowPurchaseOrders(pos, eligible);
  }, [pos, activeContracts, contractsLoading]);

  const customersQuery = useMemoFirebase(
    () => (firestore && canViewTs ? collection(firestore, 'customers') : null),
    [firestore, canViewTs],
  );
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const openPoIdSet = useMemo(() => new Set(poActiveWorkflowPos.map((p) => p.id)), [poActiveWorkflowPos]);

  const customerNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of customers ?? []) m.set(c.id, c.name);
    return m;
  }, [customers]);

  const poById = useMemo(() => new Map(poActiveWorkflowPos.map((p) => [p.id, p])), [poActiveWorkflowPos]);

  const bundleOptions = useMemo(() => {
    const m = new Map<string, { key: string; customerId: string; poCodes: string[]; workMode?: string }>();
    for (const p of poActiveWorkflowPos) {
      const key = resolvePoActiveBundleKeyForPo(p);
      const ex = m.get(key) ?? {
        key,
        customerId: (p.customerId || '').trim(),
        poCodes: [],
        workMode: p.poWorkMode,
      };
      ex.poCodes.push(p.poCode ?? p.id);
      m.set(key, ex);
    }
    return [...m.values()].sort((a, b) => {
      const ca = customerNameById.get(a.customerId) ?? a.customerId;
      const cb = customerNameById.get(b.customerId) ?? b.customerId;
      return ca.localeCompare(cb, 'th') || a.key.localeCompare(b.key);
    });
  }, [poActiveWorkflowPos, customerNameById]);

  const effectiveBundleId = useMemo(() => {
    if (bundleFilterId) return bundleFilterId;
    if (bundleOptions.length === 1) return bundleOptions[0]!.key;
    if (bundleOptions.length > 1) return null;
    if (urlHighlightPo && poById.has(urlHighlightPo)) {
      return resolvePoActiveBundleKeyForPo(poById.get(urlHighlightPo)!);
    }
    return null;
  }, [bundleFilterId, urlHighlightPo, poById, bundleOptions]);

  const scopedPoIdSet = useMemo(() => {
    if (!effectiveBundleId) {
      if (bundleOptions.length > 1) return new Set<string>();
      return openPoIdSet;
    }
    const s = new Set<string>();
    for (const p of poActiveWorkflowPos) {
      if (resolvePoActiveBundleKeyForPo(p) === effectiveBundleId) s.add(p.id);
    }
    return s;
  }, [effectiveBundleId, bundleOptions.length, poActiveWorkflowPos, openPoIdSet]);

  const scopedPoIdsList = useMemo(() => [...scopedPoIdSet].sort(), [scopedPoIdSet]);

  const activeBundleLabel = useMemo(() => {
    if (!effectiveBundleId) return null;
    const opt = bundleOptions.find((b) => b.key === effectiveBundleId);
    if (!opt) return effectiveBundleId;
    const name = customerNameById.get(opt.customerId) ?? opt.customerId;
    const mode = opt.workMode === 'ONSHORE' ? 'Onshore' : opt.workMode === 'OFFSHORE' ? 'Offshore' : '';
    return `${name}${mode ? ` · ${mode}` : ''} (PO: ${opt.poCodes.join(', ')})`;
  }, [effectiveBundleId, bundleOptions, customerNameById]);

  const needsBundlePick = bundleOptions.length > 1 && !effectiveBundleId;

  const bundleRefForAuto = useMemoFirebase(
    () =>
      firestore && effectiveBundleId && !effectiveBundleId.startsWith('orphan:')
        ? doc(firestore, 'po_active_bundles', effectiveBundleId)
        : null,
    [firestore, effectiveBundleId],
  );
  const { data: bundleForAutoSwitch } = useDoc<PoActiveBundle>(bundleRefForAuto as any);
  const bundleAutoDailyDisabled = bundleForAutoSwitch?.poActiveAutoDailyDisabled === true;
  const showAutoMasterSwitch = Boolean(effectiveBundleId && !effectiveBundleId.startsWith('orphan:'));
  const [autoMasterSaving, setAutoMasterSaving] = useState(false);
  const [autoGenBusy, setAutoGenBusy] = useState(false);

  const waveQuery = useMemoFirebase(() => {
    if (!firestore || !canViewTs) return null;
    return query(collection(firestore, 'waves'), where('status', 'in', OPEN_WAVE_STATUSES_FOR_TIMESHEET));
  }, [firestore, canViewTs]);
  const { data: allOpenWaves, isLoading: wavesLoading } = useCollection<Wave>(waveQuery as any);

  const sortedWaves = useMemo(() => {
    const list = (allOpenWaves ?? []).filter((w) => scopedPoIdSet.has(w.poId));
    const poById = new Map((pos ?? []).map((p) => [p.id, p]));
    return [...list].sort((a, b) => {
      const pa = poById.get(a.poId)?.poCode ?? '';
      const pb = poById.get(b.poId)?.poCode ?? '';
      if (pa !== pb) return pa.localeCompare(pb, 'th');
      return (a.waveCode || '').localeCompare(b.waveCode || '', 'th');
    });
  }, [allOpenWaves, scopedPoIdSet, pos]);

  const sortedWaveIdSet = useMemo(() => new Set(sortedWaves.map((w) => w.id)), [sortedWaves]);

  const monthStart = `${monthYm}-01`;
  const monthEnd = lastDayOfCalendarMonth(monthYm);
  const days = useMemo(() => listDaysInMonth(monthYm), [monthYm]);

  const tsQuery = useMemoFirebase(() => {
    if (!firestore || !canViewTs) return null;
    return query(
      collection(firestore, 'daily_timesheets'),
      where('date', '>=', monthStart),
      where('date', '<=', monthEnd),
    );
  }, [firestore, canViewTs, monthStart, monthEnd]);

  const [allMonthSheetsRaw, setAllMonthSheetsRaw] = useState<DailyTimesheet[] | null>(null);
  const [tsLoadingSoft, setTsLoadingSoft] = useState(true);

  useEffect(() => {
    if (!tsQuery) {
      setAllMonthSheetsRaw(null);
      setTsLoadingSoft(false);
      return;
    }
    setTsLoadingSoft(true);
    const unsub = onSnapshot(
      tsQuery,
      (snap) => {
        setAllMonthSheetsRaw(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as DailyTimesheet)),
        );
        setTsLoadingSoft(false);
      },
      (err) => {
        console.warn('[wave-month] daily_timesheets snapshot:', err.code, err.message);
        setAllMonthSheetsRaw([]);
        setTsLoadingSoft(false);
      },
    );
    return () => unsub();
  }, [tsQuery]);

  /** สอดคล้อง Wave Board (โหลดตาม PO): รวมรายการที่ wave ปิดแล้วแต่ยังอยู่ใน PO ที่เปิด */
  const monthSheetsForOpenPos = useMemo(() => {
    if (!allMonthSheetsRaw?.length || scopedPoIdSet.size === 0) return [];
    return allMonthSheetsRaw.filter((t) => scopedPoIdSet.has(t.purchaseOrderId));
  }, [allMonthSheetsRaw, scopedPoIdSet]);

  const reviewsQuery = useMemoFirebase(
    () =>
      firestore && canViewTs && monthYm && /^\d{4}-\d{2}$/.test(monthYm)
        ? query(collection(firestore, 'wave_month_timesheet_reviews'), where('yearMonth', '==', monthYm))
        : null,
    [firestore, canViewTs, monthYm],
  );

  const [monthReviewRows, setMonthReviewRows] = useState<WaveMonthTimesheetReview[] | null>(null);

  useEffect(() => {
    if (!reviewsQuery) {
      setMonthReviewRows(null);
      return;
    }
    const unsub = onSnapshot(
      reviewsQuery,
      (snap) => {
        setMonthReviewRows(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as WaveMonthTimesheetReview)),
        );
      },
      (err) => {
        console.warn('[wave-month] wave_month_timesheet_reviews snapshot:', err.code, err.message);
        setMonthReviewRows([]);
      },
    );
    return () => unsub();
  }, [reviewsQuery]);

  const reviewByWaveId = useMemo(() => {
    const m = new Map<string, WaveMonthTimesheetReview>();
    for (const r of monthReviewRows ?? []) {
      m.set(r.waveId, r);
    }
    return m;
  }, [monthReviewRows]);

  const poMonthQuery = useMemoFirebase(
    () =>
      firestore && canViewTs && monthYm && /^\d{4}-\d{2}$/.test(monthYm)
        ? query(collection(firestore, 'po_month_timesheet_reviews'), where('yearMonth', '==', monthYm))
        : null,
    [firestore, canViewTs, monthYm],
  );
  const { data: poMonthRows } = useCollection<PoMonthTimesheetReview>(poMonthQuery as any);
  const poMonthByPoId = useMemo(() => {
    const m = new Map<string, PoMonthTimesheetReview>();
    for (const r of poMonthRows ?? []) m.set(r.poId, r);
    return m;
  }, [poMonthRows]);

  const payrollPeriodIdForMonth = useMemo(
    () => (/^\d{4}-\d{2}$/.test(monthYm) ? workerPayrollPeriodIdForYearMonth(monthYm) : ''),
    [monthYm],
  );
  const payrollBatchesQuery = useMemoFirebase(
    () =>
      firestore && canViewTs && payrollPeriodIdForMonth
        ? query(
            collection(firestore, 'payroll_batches'),
            where('payrollPeriodId', '==', payrollPeriodIdForMonth),
          )
        : null,
    [firestore, canViewTs, payrollPeriodIdForMonth],
  );
  const { data: payrollBatchesForMonth } = useCollection<PayrollBatch>(payrollBatchesQuery as any);
  const hasPayrollBatchForMonth = useMemo(
    () => (payrollBatchesForMonth ?? []).some((b) => (Number(b.totalWorkers) || 0) > 0),
    [payrollBatchesForMonth],
  );
  const payrollMonthCommitted = useMemo(
    () => (payrollBatchesForMonth ?? []).some((b) => isCommittedNormalPayrollBatch(b)),
    [payrollBatchesForMonth],
  );
  const existingPayrollBatchId = useMemo(() => {
    const hit = (payrollBatchesForMonth ?? []).find((b) => (Number(b.totalWorkers) || 0) > 0);
    return hit?.id ?? null;
  }, [payrollBatchesForMonth]);

  const [workerClosureRows, setWorkerClosureRows] = useState<WorkerMonthTimesheetClosure[]>([]);
  const [workerClosureLoading, setWorkerClosureLoading] = useState(false);
  const [partialWorkflowBusy, setPartialWorkflowBusy] = useState(false);
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [closePicks, setClosePicks] = useState<WaveMonthClosePick[]>([]);
  const [closeSelected, setCloseSelected] = useState<Set<string>>(() => new Set());
  const [closeRanges, setCloseRanges] = useState<YmdRange[]>([]);
  const [billingDialogOpen, setBillingDialogOpen] = useState(false);
  const [billingPicks, setBillingPicks] = useState<WaveMonthClosePick[]>([]);
  const [billingSelected, setBillingSelected] = useState<Set<string>>(() => new Set());

  const refreshWorkerClosures = useCallback(async () => {
    if (!firestore || !monthYm || scopedPoIdsList.length === 0) {
      setWorkerClosureRows([]);
      return;
    }
    const rows = await fetchWorkerClosuresForPoIdsAndMonth(firestore, scopedPoIdsList, monthYm);
    setWorkerClosureRows(rows);
  }, [firestore, monthYm, scopedPoIdsList]);

  useEffect(() => {
    let cancelled = false;
    if (!firestore || !monthYm || scopedPoIdsList.length === 0) {
      setWorkerClosureRows([]);
      return;
    }
    setWorkerClosureLoading(true);
    void fetchWorkerClosuresForPoIdsAndMonth(firestore, scopedPoIdsList, monthYm)
      .then((rows) => {
        if (!cancelled) setWorkerClosureRows(rows);
      })
      .catch((err: unknown) => {
        console.warn('[wave-month] worker_month_timesheet_closures:', err);
        if (!cancelled) setWorkerClosureRows([]);
      })
      .finally(() => {
        if (!cancelled) setWorkerClosureLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [firestore, monthYm, scopedPoIdsList]);

  const workerClosureByKey = useMemo(
    () => workerClosureByPoWorkerKey(workerClosureRows),
    [workerClosureRows],
  );

  const retroAdjustmentsQuery = useMemoFirebase(
    () =>
      firestore && canViewTs && monthYm && /^\d{4}-\d{2}$/.test(monthYm)
        ? query(collection(firestore, 'timesheet_retro_adjustments'), where('sourceYearMonth', '==', monthYm))
        : null,
    [firestore, canViewTs, monthYm],
  );
  const { data: retroAdjustmentRows } = useCollection<TimesheetRetroAdjustment>(retroAdjustmentsQuery as any);
  const retroByTimesheetId = useMemo(() => {
    const m = new Map<string, TimesheetRetroAdjustment[]>();
    for (const r of retroAdjustmentRows ?? []) {
      if (r.status === 'void') continue;
      const list = m.get(r.sourceTimesheetId) ?? [];
      list.push(r);
      m.set(r.sourceTimesheetId, list);
    }
    return m;
  }, [retroAdjustmentRows]);

  const retroByCellKey = useMemo(() => {
    const m = new Map<string, TimesheetRetroAdjustment[]>();
    for (const r of retroAdjustmentRows ?? []) {
      if (r.status === 'void') continue;
      if (!r.assignmentId || !r.workDateYmd) continue;
      const k = retroCellKey(r.assignmentId, r.workDateYmd);
      const list = m.get(k) ?? [];
      list.push(r);
      m.set(k, list);
    }
    return m;
  }, [retroAdjustmentRows]);

  const retroOnlyPayrollMonth = useMemo(
    () => isRetroOnlyPayrollMonth(monthYm, monthSheetsForOpenPos, poMonthRows ?? undefined),
    [monthYm, monthSheetsForOpenPos, poMonthRows],
  );

  /** งวดที่ส่งจ่ายแล้ว — การแก้วัน/OT ไปงวดถัดไป งวดที่ยังเป็นร่างยังจ่ายในเดือนเดียวกันได้ */
  useEffect(() => {
    if (!retroEdit || !/^\d{4}-\d{2}$/.test(monthYm)) return;
    setRetroApplyYm(
      payrollMonthCommitted
        ? defaultApplyPayrollYmAfter(monthYm)
        : hasPayrollBatchForMonth || retroOnlyPayrollMonth
          ? monthYm
          : defaultApplyPayrollYmAfter(monthYm),
    );
  }, [retroEdit, monthYm, hasPayrollBatchForMonth, payrollMonthCommitted, retroOnlyPayrollMonth]);

  /** คน ACTIVE ในชุดนี้ที่ยังแก้ตารางได้ — ใช้ทั้งซิงก์เงียบและปุ่ม Auto gen */
  const poActiveAutoDailyEligibleIds = useMemo(() => {
    const ids: string[] = [];
    for (const a of mobAssignments) {
      if (!isAssignmentEligibleForPoActiveAutoDaily(a)) continue;
      if (!assignmentOverlapsYearMonthForPoDailyBoard(a, monthYm)) continue;
      if (isWaveMonthReviewLocked(reviewByWaveId.get(a.waveId))) continue;
      if (isPoMonthFullGridLock(poMonthByPoId.get(a.poId))) continue;
      const workerClosure = workerClosureByKey.get(`${a.poId}|${a.workerId}`);
      if (workerClosure && isWorkerMonthClosureGridLocked(workerClosure.status)) continue;
      ids.push(a.id);
    }
    return ids;
  }, [mobAssignments, monthYm, reviewByWaveId, poMonthByPoId, workerClosureByKey]);

  const silentPoActiveAutoDailyIds = useMemo(() => {
    const today = thailandTodayYmd();
    if (!today.startsWith(monthYm)) return [];
    return poActiveAutoDailyEligibleIds;
  }, [monthYm, poActiveAutoDailyEligibleIds]);

  const poActiveAutoDailySyncLockRef = useRef(false);
  /** กันยิงซ้ำทั้งเดือน — คีย์ต่อเดือนปฏิทิน + วันนี้เขตไทย (วันใหม่จะรันเติมย้อนหลังในเดือนอีกครั้ง) */
  const waveMonthPoAutoHealSucceededKeyRef = useRef<string>('');

  useEffect(() => {
    waveMonthPoAutoHealSucceededKeyRef.current = '';
  }, [monthYm]);

  const runWaveMonthPoActiveAutoHeal = useCallback(async () => {
    if (!firestore || !currentUser || !canEditTs || silentPoActiveAutoDailyIds.length === 0) return;
    if (bundleAutoDailyDisabled) return;
    const todayYmd = thailandTodayYmd();
    if (!todayYmd.startsWith(monthYm)) return;
    const idsFingerprint = [...silentPoActiveAutoDailyIds].sort().join(',');
    const runKey = `${monthYm}|${todayYmd}|${idsFingerprint}`;
    if (waveMonthPoAutoHealSucceededKeyRef.current === runKey) return;
    if (poActiveAutoDailySyncLockRef.current) return;
    poActiveAutoDailySyncLockRef.current = true;
    try {
      for (const a of mobAssignments) {
        if ((a.mobLocationEndDate || '').trim()) {
          try {
            await purgeStalePoActiveAutoDailyForCalendarMonth(firestore, a.id, monthYm);
          } catch {
            /* best-effort */
          }
        }
      }
      for (const aid of silentPoActiveAutoDailyIds) {
        try {
          await syncPoActiveAutoDailyForAssignment(firestore, aid, currentUser, {
            backfillCalendarMonthYm: monthYm,
          });
        } catch {
          /* สิทธิ์/เครือข่ายรายแถว — ไม่รบกวนผู้ใช้ */
        }
      }
      waveMonthPoAutoHealSucceededKeyRef.current = runKey;
    } finally {
      poActiveAutoDailySyncLockRef.current = false;
    }
  }, [firestore, currentUser, canEditTs, silentPoActiveAutoDailyIds, mobAssignments, monthYm, bundleAutoDailyDisabled]);

  useEffect(() => {
    void runWaveMonthPoActiveAutoHeal();
  }, [runWaveMonthPoActiveAutoHeal]);

  useEffect(() => {
    if (!canEditTs || !firestore) return;
    const iv = window.setInterval(() => {
      void runWaveMonthPoActiveAutoHeal();
    }, 45_000);
    return () => window.clearInterval(iv);
  }, [canEditTs, firestore, runWaveMonthPoActiveAutoHeal]);

  useEffect(() => {
    if (!canEditTs || !firestore) return;
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      void runWaveMonthPoActiveAutoHeal();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [canEditTs, firestore, runWaveMonthPoActiveAutoHeal]);

  const handleBundleAutoDailyToggle = useCallback(
    async (autoOn: boolean) => {
      if (!firestore || !effectiveBundleId || effectiveBundleId.startsWith('orphan:')) return;
      setAutoMasterSaving(true);
      try {
        await setDoc(
          doc(firestore, 'po_active_bundles', effectiveBundleId),
          {
            poActiveAutoDailyDisabled: !autoOn,
            updatedAt: Date.now(),
          },
          { merge: true },
        );
        toast({
          title: autoOn ? 'เปิดลงเวลาอัตโนมัติแล้ว' : 'ปิดลงเวลาอัตโนมัติแล้ว',
          description: autoOn
            ? 'Scheduler จะลงวันนี้เป็นต้นไป — ช่องว่างเก่าในเดือนนี้กด Auto gen เพื่อเติมช่วงที่ยังอยู่ในรอบทำงาน'
            : 'ต้องลงมือหรือกด Auto gen เพื่อเติมช่วงที่ขาด · ข้อมูลแถวเดิมไม่ถูกลบ',
        });
        if (autoOn) {
          waveMonthPoAutoHealSucceededKeyRef.current = '';
          void runWaveMonthPoActiveAutoHeal();
        }
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'บันทึกไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setAutoMasterSaving(false);
      }
    },
    [firestore, effectiveBundleId, toast, runWaveMonthPoActiveAutoHeal],
  );

  const handleWaveMonthAutoGen = useCallback(async () => {
    if (!firestore || !currentUser || !canEditTs) {
      toast({ variant: 'destructive', title: 'ไม่พร้อม', description: 'ไม่มีสิทธิ์แก้ไข timesheet หรือไม่ได้เชื่อมต่อ' });
      return;
    }
    if (poActiveAutoDailyEligibleIds.length === 0) {
      toast({
        title: 'ไม่มีแถว ACTIVE ที่เติมได้',
        description:
          'ลงเวลาอัตโนมัติเฉพาะคนสถานะปฏิบัติงาน (ACTIVE) ที่ผูก PO ครบ และยังไม่ปิดงวด — คนที่รอ Mob / ยังไม่กดเริ่มวันทำงานจะยังไม่มี W',
      });
      return;
    }
    setAutoGenBusy(true);
    let created = 0;
    let updated = 0;
    let skipped = 0;
    try {
      for (const a of mobAssignments) {
        if ((a.mobLocationEndDate || '').trim()) {
          try {
            await purgeStalePoActiveAutoDailyForCalendarMonth(firestore, a.id, monthYm);
          } catch {
            /* best-effort */
          }
        }
      }
      for (const aid of poActiveAutoDailyEligibleIds) {
        const r = await syncPoActiveAutoDailyForAssignment(firestore, aid, currentUser, {
          backfillCalendarMonthYm: monthYm,
          ignoreBundleAutoDisabled: true,
        });
        created += r.created;
        updated += r.updated;
        skipped += r.skipped;
      }
      waveMonthPoAutoHealSucceededKeyRef.current = '';
      toast({
        title: 'Auto gen เสร็จแล้ว',
        description: `สร้าง ${created} · อัปเดต ${updated} · ข้าม ${skipped} — ช่วงรอ remob / ยังไม่เริ่มวันทำงานจะไม่ถูกเติม W`,
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Auto gen ไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setAutoGenBusy(false);
    }
  }, [
    firestore,
    currentUser,
    canEditTs,
    poActiveAutoDailyEligibleIds,
    mobAssignments,
    monthYm,
    toast,
  ]);

  useEffect(() => {
    if (!firestore || !currentUser || !monthReviewRows?.length) return;
    const actorName = currentUser.displayName || currentUser.email || currentUser.id;
    for (const r of monthReviewRows) {
      if (r.status !== 'approved') continue;
      if (payrollAutoHealRef.current.has(r.id)) continue;
      payrollAutoHealRef.current.add(r.id);
      void (async () => {
        try {
          const { updated } = await markTimesheetsReadyForPayrollAfterMonthApproval(firestore, r);
          await ensureOpenPayrollPeriodForWaveMonthReview(firestore, r, actorName);
          if (updated > 0) {
            toast({
              title: 'ตั้งค่าพร้อมจ่าย payroll',
              description: `อัปเดต readyForPayroll ให้ ${updated} รายการ timesheet`,
            });
          }
        } catch (err) {
          payrollAutoHealRef.current.delete(r.id);
          console.error('[wave-month] payroll bridge', err);
        }
      })();
    }
  }, [firestore, currentUser, monthReviewRows, toast]);

  useEffect(() => {
    const poIdsList = [...scopedPoIdSet];
    if (!firestore || !canViewTs || poIdsList.length === 0) {
      setMobAssignments([]);
      setMobLoading(false);
      return;
    }
    let cancelled = false;
    setMobLoading(true);
    void (async () => {
      try {
        const chunks = chunkIds(poIdsList, FIRESTORE_IN_CHUNK_PO);
        const snaps = await Promise.all(
          chunks.map((ids) =>
            getDocs(query(collection(firestore, 'mobilizations'), where('poId', 'in', ids))),
          ),
        );
        if (cancelled) return;
        const merged: Assignment[] = [];
        const seen = new Set<string>();
        for (const snap of snaps) {
          for (const d of snap.docs) {
            if (seen.has(d.id)) continue;
            seen.add(d.id);
            merged.push({ id: d.id, ...(d.data() as object) } as Assignment);
          }
        }
        setMobAssignments(merged);
      } catch (e) {
        console.error(e);
        setMobAssignments([]);
      } finally {
        if (!cancelled) setMobLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firestore, canViewTs, scopedPoIdSet]);

  const workersQuery = useMemoFirebase(
    () => (firestore && canViewTs ? collection(firestore, 'workers') : null),
    [firestore, canViewTs],
  );
  const { data: allWorkers } = useCollection<Worker>(workersQuery as any);

  const positionsQuery = useMemoFirebase(
    () => (firestore && canViewTs ? collection(firestore, 'positions') : null),
    [firestore, canViewTs],
  );
  const { data: positionsCatalog } = useCollection<Position>(positionsQuery as any);
  const positionLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of positionsCatalog ?? []) {
      m.set(p.id, positionListPrimaryName(p as PositionDoc));
    }
    return m;
  }, [positionsCatalog]);

  const positionSyncInflightRef = useRef(new Set<string>());
  useEffect(() => {
    if (!firestore || !canEditTs || mobAssignments.length === 0 || !allWorkers?.length) return;
    const workerById = new Map(allWorkers.map((w) => [w.id, w]));
    const targets = mobAssignments.filter((a) => {
      const worker = workerById.get(a.workerId);
      if (!worker || !mobStillUsesRegistryPosition(a)) return false;
      const next = openMobPositionId(a, worker);
      if (!next || next === (a.positionId || '').trim()) return false;
      return !positionSyncInflightRef.current.has(`${a.id}:${next}`);
    });
    if (targets.length === 0) return;
    void (async () => {
      const updates = new Map<string, string>();
      for (const assignment of targets) {
        const worker = workerById.get(assignment.workerId);
        const next = openMobPositionId(assignment, worker);
        const key = `${assignment.id}:${next}`;
        positionSyncInflightRef.current.add(key);
        try {
          const res = await syncOpenMobPositionFromWorker(firestore, assignment, worker);
          if (res.updated) updates.set(assignment.id, res.positionId);
        } catch (err) {
          console.error('[wave-month position sync]', assignment.id, err);
        } finally {
          positionSyncInflightRef.current.delete(key);
        }
      }
      if (updates.size === 0) return;
      setMobAssignments((prev) =>
        prev.map((m) => {
          const nextId = updates.get(m.id);
          return nextId ? { ...m, positionId: nextId } : m;
        }),
      );
    })();
  }, [firestore, canEditTs, mobAssignments, allWorkers]);

  const waveIdsWithEligibleMobInMonth = useMemo(() => {
    const s = new Set<string>();
    const byWave = new Map<string, Assignment[]>();
    for (const m of mobAssignments) {
      if (!scopedPoIdSet.has(m.poId)) continue;
      const wid = (m.waveId || '').trim();
      if (!wid) continue;
      const list = byWave.get(wid) ?? [];
      list.push(m);
      byWave.set(wid, list);
    }
    for (const [waveId, waveMobs] of byWave) {
      if (mobilizationsEligibleForWaveMonthGrid(waveMobs, monthYm, monthSheetsForOpenPos).length > 0) {
        s.add(waveId);
      }
    }
    return s;
  }, [mobAssignments, monthYm, monthSheetsForOpenPos, scopedPoIdSet]);

  const missingWaveIdsForMonth = useMemo(
    () => [...waveIdsWithEligibleMobInMonth].filter((id) => !sortedWaveIdSet.has(id)).sort(),
    [waveIdsWithEligibleMobInMonth, sortedWaveIdSet],
  );

  const missingWaveIdsKey = missingWaveIdsForMonth.join(',');

  useEffect(() => {
    if (!firestore || !canViewTs || missingWaveIdsForMonth.length === 0) {
      setExtraWaves([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const waves: Wave[] = [];
        await Promise.all(
          missingWaveIdsForMonth.map(async (wid) => {
            const snap = await getDoc(doc(firestore, 'waves', wid));
            if (snap.exists()) waves.push({ id: snap.id, ...(snap.data() as object) } as Wave);
          }),
        );
        if (!cancelled) setExtraWaves(waves);
      } catch (e) {
        console.error('[wave-month] fetch extra waves', e);
        if (!cancelled) setExtraWaves([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firestore, canViewTs, missingWaveIdsKey]);

  const displayWaves = useMemo(() => {
    const byId = new Map<string, Wave>();
    for (const w of sortedWaves) byId.set(w.id, w);
    for (const w of extraWaves) {
      if (!byId.has(w.id)) byId.set(w.id, w);
    }
    for (const wid of missingWaveIdsForMonth) {
      if (byId.has(wid)) continue;
      const m = mobAssignments.find((x) => x.waveId === wid);
      if (!m) continue;
      byId.set(wid, {
        id: wid,
        waveCode: `…${wid.slice(-8)}`,
        poId: m.poId,
        poLineId: m.poLineId ?? '',
        customerId: m.customerId ?? '',
        projectName: m.projectName ?? '',
        siteLocation: '',
        startDate: '',
        endDate: '',
        status: 'CLOSED',
        plannedWorkers: 0,
        assignedWorkers: 0,
        rotationPattern: '',
        createdAt: 0,
        updatedAt: 0,
      });
    }
    const list = [...byId.values()];
    list.sort((a, b) => {
      const pa = poById.get(a.poId)?.poCode ?? '';
      const pb = poById.get(b.poId)?.poCode ?? '';
      if (pa !== pb) return pa.localeCompare(pb, 'th');
      return (a.waveCode || '').localeCompare(b.waveCode || '', 'th');
    });
    return list;
  }, [sortedWaves, extraWaves, poById, missingWaveIdsForMonth, mobAssignments]);

  const sheetsByWaveWorker = useMemo(() => {
    const m = new Map<string, DailyTimesheet[]>();
    for (const t of monthSheetsForOpenPos) {
      const k = `${t.waveId}|${t.workerId}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(t);
    }
    return m;
  }, [monthSheetsForOpenPos]);

  const eligibleMobsByWaveId = useMemo(() => {
    const map = new Map<string, Assignment[]>();
    for (const wave of displayWaves) {
      const waveMobsAll = mobAssignments.filter((m) => m.waveId === wave.id);
      map.set(wave.id, mobilizationsEligibleForWaveMonthGrid(waveMobsAll, monthYm, monthSheetsForOpenPos));
    }
    return map;
  }, [displayWaves, mobAssignments, monthYm, monthSheetsForOpenPos]);

  const tableRows = useMemo(() => {
    const out: {
      wave: Wave;
      po: PurchaseOrder | undefined;
      rw: { workerId: string; name: string };
      rosterAssignment: Assignment;
    }[] = [];
    for (const wave of displayWaves) {
      const po = poById.get(wave.poId);
      let roster = [...(eligibleMobsByWaveId.get(wave.id) ?? [])];
      roster.sort((a, b) => compareAssignmentWorkerNamesTh(a, b, allWorkers));
      for (const asgn of roster) {
        const wid = asgn.workerId;
        const w = allWorkers?.find((x) => x.id === wid);
        const name = w ? `${w.firstName || ''} ${w.lastName || ''}`.trim() || w.workerCode : wid;
        out.push({ wave, po, rw: { workerId: wid, name }, rosterAssignment: asgn });
      }
    }
    out.sort((a, b) => {
      const c = a.rw.name.localeCompare(b.rw.name, 'th', { sensitivity: 'base', numeric: true });
      if (c !== 0) return c;
      return `${a.wave.id}\0${a.rosterAssignment.id}`.localeCompare(`${b.wave.id}\0${b.rosterAssignment.id}`);
    });
    return out;
  }, [displayWaves, eligibleMobsByWaveId, allWorkers, poById]);

  /** รวมชม.ทำงานต่อแถว — สอดคล้องช่องรายวัน (ไม่บวกซ้ำจาก mobilization/PO อื่นของคนเดียวกัน) */
  const rowWorkHoursMonthTotalByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const tr of tableRows) {
      const { wave, rw, rosterAssignment } = tr;
      const key = `${wave.id}|${rw.workerId}|${rosterAssignment.id}`;
      /** mobilization อื่นของคน+PO เดียวกัน (รวมคนละ wave) — จับคู่หลัง remob / เอกสารเก่า */
      const alternateMobIds = mobAssignments
        .filter(
          (m) =>
            m.workerId === rw.workerId &&
            m.id !== rosterAssignment.id &&
            (m.poId || '').trim() === (rosterAssignment.poId || '').trim(),
        )
        .map((m) => m.id);
      m.set(
        key,
        sumWorkHoursForWaveMonthRow(
          rosterAssignment,
          wave.id,
          rw.workerId,
          rosterAssignment.id,
          days,
          sheetsByWaveWorker,
          monthSheetsForOpenPos,
          poTimesheetScopeId(rosterAssignment.poId),
          alternateMobIds,
          { onlyWithinMobWindow: true },
        ),
      );
    }
    return m;
  }, [tableRows, days, sheetsByWaveWorker, monthSheetsForOpenPos, mobAssignments]);

  /** รวมชม. standby ต่อแถว — สอดคล้องช่อง SB ในกริด */
  const rowStandbyHoursMonthTotalByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const tr of tableRows) {
      const { wave, rw, rosterAssignment } = tr;
      const key = `${wave.id}|${rw.workerId}|${rosterAssignment.id}`;
      const alternateMobIds = mobAssignments
        .filter(
          (m) =>
            m.workerId === rw.workerId &&
            m.id !== rosterAssignment.id &&
            (m.poId || '').trim() === (rosterAssignment.poId || '').trim(),
        )
        .map((m) => m.id);
      m.set(
        key,
        sumStandbyHoursForWaveMonthRow(
          rosterAssignment,
          wave.id,
          rw.workerId,
          rosterAssignment.id,
          days,
          sheetsByWaveWorker,
          monthSheetsForOpenPos,
          poTimesheetScopeId(rosterAssignment.poId),
          alternateMobIds,
          { onlyWithinMobWindow: true },
        ),
      );
    }
    return m;
  }, [tableRows, days, sheetsByWaveWorker, monthSheetsForOpenPos, mobAssignments]);

  /** รวมชม. OT ต่อแถว — รวมแก้ไขย้อนหลัง */
  const rowOtHoursMonthTotalByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const tr of tableRows) {
      const { wave, rw, rosterAssignment } = tr;
      const key = `${wave.id}|${rw.workerId}|${rosterAssignment.id}`;
      const alternateMobIds = mobAssignments
        .filter(
          (mob) =>
            mob.workerId === rw.workerId &&
            mob.id !== rosterAssignment.id &&
            (mob.poId || '').trim() === (rosterAssignment.poId || '').trim(),
        )
        .map((mob) => mob.id);
      let sum = sumOtHoursForWaveMonthRow(
        rosterAssignment,
        wave.id,
        rw.workerId,
        rosterAssignment.id,
        days,
        sheetsByWaveWorker,
        monthSheetsForOpenPos,
        poTimesheetScopeId(rosterAssignment.poId),
        alternateMobIds,
        { onlyWithinMobWindow: true },
      );
      for (const d of days) {
        const ts = resolveTimesheetForWaveMonthCell(
          wave.id,
          rw.workerId,
          d,
          rosterAssignment.id,
          sheetsByWaveWorker,
          monthSheetsForOpenPos,
          poTimesheetScopeId(rosterAssignment.poId),
          rosterAssignment,
          alternateMobIds,
        );
        if (ts) sum += retroAddedOtHours(retroByTimesheetId.get(ts.id) ?? []);
      }
      m.set(key, sum);
    }
    return m;
  }, [tableRows, days, sheetsByWaveWorker, monthSheetsForOpenPos, mobAssignments, retroByTimesheetId]);

  /**
   * คนละหนึ่งแถวต่อ PO ในงวดเดือน: หลาย wave/mobilization ของ PO เดียวกันเลือกแถวเดียว
   * — คนที่อยู่หลาย PO ในชุดเดียวกันต้องยังเห็นแยกแถว (กันวันของ PO อื่นหายหลัง dedupe)
   */
  const dedupedTableRows = useMemo(() => {
    type Row = (typeof tableRows)[number];
    type Scored = {
      tr: Row;
      waveMatchCount: number;
      assignmentMatchCount: number;
      poMatchCount: number;
    };

    const scoreRow = (tr: Row): Scored => {
      const { wave, rw, rosterAssignment } = tr;
      const alternateMobIds = mobAssignments
        .filter(
          (m) =>
            m.workerId === rw.workerId &&
            m.id !== rosterAssignment.id &&
            (m.poId || '').trim() === (rosterAssignment.poId || '').trim(),
        )
        .map((m) => m.id);
      const scope = poTimesheetScopeId(rosterAssignment.poId);
      const poId = (rosterAssignment.poId || '').trim();
      let waveMatchCount = 0;
      let assignmentMatchCount = 0;
      let poMatchCount = 0;
      for (const d of days) {
        const ts = resolveTimesheetForWaveMonthCell(
          wave.id,
          rw.workerId,
          d,
          rosterAssignment.id,
          sheetsByWaveWorker,
          monthSheetsForOpenPos,
          scope,
          rosterAssignment,
          alternateMobIds,
        );
        if (ts?.waveId === wave.id) waveMatchCount++;
        if (ts?.assignmentId === rosterAssignment.id) assignmentMatchCount++;
        if (ts && (ts.purchaseOrderId || '').trim() === poId) poMatchCount++;
      }
      return { tr, waveMatchCount, assignmentMatchCount, poMatchCount };
    };

    const better = (a: Scored, b: Scored): boolean => {
      const aTier = rosterDeploymentTier(a.tr.rosterAssignment.deploymentStatus);
      const bTier = rosterDeploymentTier(b.tr.rosterAssignment.deploymentStatus);
      if (aTier !== bTier) return aTier > bTier;
      if (a.assignmentMatchCount !== b.assignmentMatchCount) return a.assignmentMatchCount > b.assignmentMatchCount;
      if (a.waveMatchCount !== b.waveMatchCount) return a.waveMatchCount > b.waveMatchCount;
      if (a.poMatchCount !== b.poMatchCount) return a.poMatchCount > b.poMatchCount;
      const aOpen = OPEN_WAVE_STATUSES_FOR_TIMESHEET.includes(a.tr.wave.status) ? 1 : 0;
      const bOpen = OPEN_WAVE_STATUSES_FOR_TIMESHEET.includes(b.tr.wave.status) ? 1 : 0;
      if (aOpen !== bOpen) return aOpen > bOpen;
      if (a.tr.wave.updatedAt !== b.tr.wave.updatedAt) return a.tr.wave.updatedAt > b.tr.wave.updatedAt;
      return (
        `${a.tr.wave.id}\0${a.tr.rosterAssignment.id}`.localeCompare(
          `${b.tr.wave.id}\0${b.tr.rosterAssignment.id}`,
        ) < 0
      );
    };

    const scored = tableRows.map(scoreRow);
    /** คนละหนึ่งแถวต่อ PO — ชุด PO Active หลายใบต้องไม่หุบวันของ PO อื่นหาย */
    const bestByWorkerPo = new Map<string, Scored>();
    for (const s of scored) {
      const poId = (s.tr.rosterAssignment.poId || s.tr.po?.id || '').trim();
      const key = `${s.tr.rw.workerId}\0${poId}`;
      const cur = bestByWorkerPo.get(key);
      if (!cur || better(s, cur)) bestByWorkerPo.set(key, s);
    }

    const out = scored.filter((s) => {
      const poId = (s.tr.rosterAssignment.poId || s.tr.po?.id || '').trim();
      const key = `${s.tr.rw.workerId}\0${poId}`;
      return bestByWorkerPo.get(key) === s;
    }).map((s) => s.tr);
    out.sort((a, b) => {
      const c = a.rw.name.localeCompare(b.rw.name, 'th', { sensitivity: 'base', numeric: true });
      if (c !== 0) return c;
      return `${a.wave.id}\0${a.rosterAssignment.id}`.localeCompare(`${b.wave.id}\0${b.rosterAssignment.id}`);
    });
    return out;
  }, [tableRows, days, sheetsByWaveWorker, monthSheetsForOpenPos, mobAssignments]);

  const isRowLockedForWorker = useCallback(
    (
      po: PurchaseOrder | undefined,
      monthReview: WaveMonthTimesheetReview | undefined,
      workerId: string,
      ymd?: string,
    ) => {
      const closure = po?.id ? workerClosureByKey.get(`${po.id}|${workerId}`) : undefined;
      return isMonthTimesheetRowLocked(
        po?.id ? poMonthByPoId.get(po.id) : undefined,
        monthReview,
        closure,
        ymd,
      );
    },
    [workerClosureByKey, poMonthByPoId],
  );

  const overdueDeferredClosures = useMemo(() => {
    return workerClosureRows
      .filter((c) => c.yearMonth === monthYm && isDeferredClosureOverdue(c))
      .sort((a, b) => deferredClosureAgeDays(b) - deferredClosureAgeDays(a));
  }, [workerClosureRows, monthYm]);

  const collectOpenClosePicks = useCallback((): WaveMonthClosePick[] => {
    const seen = new Set<string>();
    const out: WaveMonthClosePick[] = [];
    for (const tr of dedupedTableRows) {
      const po = tr.po;
      if (!po?.id) continue;
      const key = `${po.id}|${tr.rw.workerId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const closure = workerClosureByKey.get(key);
      if (closure?.status === 'deferred') continue;
      const closed = closure?.closedDateRanges ?? [];
      const legacyFullMonth = !!closure && isWorkerMonthClosureGridLocked(closure.status) && closed.length === 0;
      if (legacyFullMonth) continue;
      const dates = monthSheetsForOpenPos
        .filter((t) => t.workerId === tr.rw.workerId && t.purchaseOrderId === po.id)
        .map((t) => String(t.date || '').slice(0, 10))
        .filter((ymd) => ymd.startsWith(`${monthYm}-`) && !ymdInRanges(ymd, closed));
      const openDates = [...new Set(dates)].sort();
      if (openDates.length === 0) continue;
      out.push({
        key,
        poId: po.id,
        workerId: tr.rw.workerId,
        name: tr.rw.name,
        poCode: po.poCode || po.id,
        openDates,
      });
    }
    out.sort((a, b) => a.name.localeCompare(b.name, 'th', { sensitivity: 'base' }));
    return out;
  }, [dedupedTableRows, workerClosureByKey, monthSheetsForOpenPos, monthYm]);

  const contractsById = useMemo(() => {
    const m = new Map<string, MainContract>();
    for (const c of activeContracts ?? []) m.set(c.id, c);
    return m;
  }, [activeContracts]);

  const [tripLookbackSheets, setTripLookbackSheets] = useState<DailyTimesheet[]>([]);
  const [tripInvoiceCoverage, setTripInvoiceCoverage] = useState<TripInvoiceCoverage[]>([]);

  const tripScopedPoIds = useMemo(
    () => scopedPoIdsList.filter((id) => resolveBillingModeFromMaps(poById.get(id), contractsById) === 'TRIP'),
    [scopedPoIdsList, poById, contractsById],
  );

  useEffect(() => {
    if (!firestore || tripScopedPoIds.length === 0 || !/^\d{4}-\d{2}$/.test(monthYm)) return;
    let cancelled = false;
    const start = `${shiftYearMonth(monthYm, -18)}-01`;
    const end = lastDayOfCalendarMonth(monthYm);
    void (async () => {
      const sheets: DailyTimesheet[] = [];
      const coverage: TripInvoiceCoverage[] = [];
      for (const poId of tripScopedPoIds) {
        try {
          const snap = await getDocs(
            query(
              collection(firestore, 'daily_timesheets'),
              where('purchaseOrderId', '==', poId),
              where('date', '>=', start),
              where('date', '<=', end),
            ),
          );
          for (const d of snap.docs) {
            sheets.push({ id: d.id, ...(d.data() as object) } as DailyTimesheet);
          }
        } catch (err) {
          console.warn('[wave-month] trip lookback timesheets:', err);
        }
        try {
          const invSnap = await getDocs(query(collection(firestore, 'commercial_invoices'), where('poId', '==', poId)));
          for (const d of invSnap.docs) {
            const inv = d.data() as {
              status?: string;
              supersededByInvoiceId?: string;
              periodStart?: string;
              periodEnd?: string;
              coveredWorkerIds?: string[];
              memberWorkerNames?: string[];
              lines?: Array<{ workerId?: string; workerName?: string; timesheetIds?: string[] }>;
            };
            if (inv.status === 'VOID' || inv.status === 'REVISED') continue;
            if (String(inv.supersededByInvoiceId || '').trim()) continue;
            const periodStart = String(inv.periodStart || '').slice(0, 10);
            const periodEnd = String(inv.periodEnd || '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) continue;
            const timesheetIds = [
              ...new Set(
                (inv.lines ?? []).flatMap((line) => (line.timesheetIds ?? []).map((id) => String(id || '').trim()).filter(Boolean)),
              ),
            ];
            if (timesheetIds.length > 0) {
              coverage.push({ periodStart, periodEnd, timesheetIds });
              continue;
            }
            const workerIds = new Set<string>();
            for (const workerId of inv.coveredWorkerIds ?? []) {
              const id = String(workerId || '').trim();
              if (id) workerIds.add(id);
            }
            for (const line of inv.lines ?? []) {
              const id = String(line.workerId || '').trim();
              if (id) workerIds.add(id);
            }
            for (const workerId of workerIds) {
              coverage.push({ workerId, periodStart, periodEnd });
            }
            for (const name of inv.memberWorkerNames ?? []) {
              const workerName = String(name || '').trim();
              if (workerName) coverage.push({ workerName, periodStart, periodEnd });
            }
            for (const line of inv.lines ?? []) {
              const workerName = String(line.workerName || '').trim();
              if (workerName) coverage.push({ workerName, periodStart, periodEnd });
            }
          }
        } catch (err) {
          console.warn('[wave-month] trip invoice coverage:', err);
        }
      }
      if (!cancelled) {
        setTripLookbackSheets(sheets);
        setTripInvoiceCoverage(coverage);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firestore, tripScopedPoIds, monthYm]);

  const collectBillingPicks = useCallback((): WaveMonthClosePick[] => {
    const nameByKey = new Map<string, { name: string; poCode: string }>();
    for (const tr of dedupedTableRows) {
      if (!tr.po?.id) continue;
      nameByKey.set(`${tr.po.id}|${tr.rw.workerId}`, { name: tr.rw.name, poCode: tr.po.poCode || tr.po.id });
    }
    const out: WaveMonthClosePick[] = [];
    const pushed = new Set<string>();
    for (const c of workerClosureRows) {
      if (c.yearMonth !== monthYm) continue;
      if (c.status === 'deferred' || c.status === 'open' || c.status === 'rejected') continue;
      const ranges = c.closedDateRanges ?? [];
      const pending =
        ranges.length === 0
          ? c.status === 'entry_locked' || c.status === 'pending_manager_review'
          : ranges.some((r) => !r.billingReleased);
      if (!pending) continue;
      const key = `${c.poId}|${c.workerId}`;
      const meta = nameByKey.get(key);
      pushed.add(key);
      out.push({
        key,
        poId: c.poId,
        workerId: c.workerId,
        name: meta?.name || c.workerName || c.workerId,
        poCode: meta?.poCode || c.poId,
        openDates: ranges.filter((r) => !r.billingReleased).flatMap((r) => [r.startYmd, r.endYmd]),
      });
    }
    /**
     * รายเดือน: คนที่มีวันในเดือนนี้ที่ยังไม่ส่งออกบิล ต้องเลือกได้ทันที
     * ไม่ต้องปิดงวด Payroll ทั้ง POk่อน — งานข้ามเดือนส่งทีละเดือนปฏิทิน (ต.ค. / พ.ย. / ธ.ค.)
     * สัญญา Trip ไม่เข้าก้อนนี้
     */
    for (const tr of dedupedTableRows) {
      const po = tr.po;
      if (!po?.id) continue;
      if (resolveBillingModeFromMaps(po, contractsById) === 'TRIP') continue;
      const key = `${po.id}|${tr.rw.workerId}`;
      if (pushed.has(key)) continue;
      const closure = workerClosureByKey.get(key);
      if (closure?.status === 'deferred' || closure?.status === 'rejected') continue;
      const ranges = closure?.closedDateRanges ?? [];
      const alreadySent =
        closure?.status === 'approved' && (ranges.length === 0 || ranges.every((r) => r.billingReleased));
      if (alreadySent) continue;
      const monthSheets = monthSheetsForOpenPos.filter(
        (t) =>
          t.workerId === tr.rw.workerId &&
          t.purchaseOrderId === po.id &&
          String(t.date || '').startsWith(`${monthYm}-`),
      );
      if (monthSheets.length === 0) continue;
      const unbilledDates = monthSheets
        .filter((t) => t.readyForBilling !== true)
        .map((t) => String(t.date || '').slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort();
      const poGated = isPoMonthDocumentGated(poMonthByPoId.get(po.id));
      if (!poGated && unbilledDates.length === 0) continue;
      pushed.add(key);
      out.push({
        key,
        poId: po.id,
        workerId: tr.rw.workerId,
        name: tr.rw.name,
        poCode: po.poCode || po.id,
        openDates: unbilledDates,
      });
    }
    if (tripScopedPoIds.length > 0) {
      const tripPoSet = new Set(tripScopedPoIds);
      const seenSheet = new Set<string>();
      const tripSheets = [];
      for (const t of [...tripLookbackSheets, ...monthSheetsForOpenPos]) {
        if (!tripPoSet.has(t.purchaseOrderId) || seenSheet.has(t.id)) continue;
        seenSheet.add(t.id);
        tripSheets.push({
          id: t.id,
          workerId: t.workerId,
          workerName: t.workerNameSnapshot,
          poId: t.purchaseOrderId,
          date: t.date,
          eventType: t.eventType,
          readyForBilling: t.readyForBilling,
        });
      }
      for (const candidate of listFinishedTripCandidates({
        monthYm,
        sheets: tripSheets,
        invoices: tripInvoiceCoverage,
      })) {
        const key = `${candidate.poId}|${candidate.workerId}`;
        const note = finishedTripPickNote(candidate);
        if (pushed.has(key)) {
          const existing = out.find((p) => p.key === key);
          if (existing && !existing.note) existing.note = note;
          continue;
        }
        const closure = workerClosureByKey.get(key);
        if (closure?.status === 'deferred' || closure?.status === 'rejected') continue;
        const meta = nameByKey.get(key);
        pushed.add(key);
        out.push({
          key,
          poId: candidate.poId,
          workerId: candidate.workerId,
          name: meta?.name || candidate.workerName,
          poCode: meta?.poCode || poById.get(candidate.poId)?.poCode || candidate.poId,
          openDates: candidate.unbilledDates,
          note,
        });
      }
    }
    out.sort((a, b) => a.name.localeCompare(b.name, 'th', { sensitivity: 'base' }));
    return out;
  }, [
    workerClosureRows,
    dedupedTableRows,
    monthYm,
    contractsById,
    poMonthByPoId,
    workerClosureByKey,
    monthSheetsForOpenPos,
    tripScopedPoIds,
    tripLookbackSheets,
    tripInvoiceCoverage,
    poById,
  ]);

  const openCloseDialog = useCallback(() => {
    if (payrollMonthCommitted) {
      toast({
        variant: 'destructive',
        title: 'ปิดงวดจ่ายซ้ำไม่ได้',
        description: `งวด ${monthYm} ส่งจ่ายแล้ว การเพิ่มหรือลดวันและแก้ OT ให้ทำที่ตาราง ระบบจะนำไปงวดถัดไป การออกบิลลูกค้าใช้ปุ่มส่งรอออกบิล`,
      });
      return;
    }
    const picks = collectOpenClosePicks();
    setClosePicks(picks);
    setCloseSelected(new Set());
    setCloseRanges(suggestContiguousYmdRanges(picks.flatMap((p) => p.openDates)));
    setCloseDialogOpen(true);
  }, [collectOpenClosePicks, payrollMonthCommitted, monthYm, toast]);

  const openBillingDialog = useCallback(() => {
    const picks = collectBillingPicks();
    setBillingPicks(picks);
    setBillingSelected(new Set());
    setBillingDialogOpen(true);
  }, [collectBillingPicks]);

  useEffect(() => {
    if (!billingDialogOpen) return;
    const picks = collectBillingPicks();
    const handle = window.setTimeout(() => setBillingPicks(picks), 0);
    return () => window.clearTimeout(handle);
  }, [billingDialogOpen, collectBillingPicks]);

  const handlePartialCloseSelected = useCallback(async () => {
    if (!firestore || !currentUser || !canEditTs) return;
    if (payrollMonthCommitted) {
      toast({
        variant: 'destructive',
        title: 'ปิดงวดจ่ายซ้ำไม่ได้',
        description: `งวด ${monthYm} ส่งจ่ายแล้ว ไม่สร้างรายการ payroll ซ้อน`,
      });
      return;
    }
    const ranges = closeRanges.filter((r) => r.startYmd && r.endYmd && r.startYmd <= r.endYmd);
    if (ranges.length === 0) {
      toast({ variant: 'destructive', title: 'ระบุช่วงวันที่', description: 'ใส่วันเริ่มและวันสิ้นสุดของงวดที่จะปิด' });
      return;
    }
    const byPo = new Map<string, Array<{ workerId: string; workerName?: string }>>();
    for (const pick of closePicks) {
      if (!closeSelected.has(pick.key)) continue;
      const list = byPo.get(pick.poId) ?? [];
      list.push({ workerId: pick.workerId, workerName: pick.name });
      byPo.set(pick.poId, list);
    }
    if (byPo.size === 0) {
      toast({ variant: 'destructive', title: 'ไม่ได้เลือกคนงาน' });
      return;
    }
    setPartialWorkflowBusy(true);
    try {
      let total = 0;
      for (const [poId, workers] of byPo) {
        const res = await partialCloseWorkersForPoMonth(firestore, {
          poId,
          yearMonth: monthYm,
          workers,
          actor: currentUser as User,
          dateRanges: ranges,
        });
        total += res.closed;
      }
      await refreshWorkerClosures();
      setCloseDialogOpen(false);
      const actorName = currentUser.displayName || currentUser.email || currentUser.id;
      await ensureWorkerMonthlyPayrollPeriodForYearMonth(firestore, monthYm, actorName);
      toast({
        title: `ปิดงวด ${total} คน`,
        description: 'วันที่ในช่วงที่ปิดจ่าย Payroll ได้แล้ว · วันที่นอกช่วงยังลงงานและปิดงวดรอบถัดไปได้',
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ปิดงวดไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setPartialWorkflowBusy(false);
    }
  }, [
    firestore,
    currentUser,
    canEditTs,
    closeRanges,
    closePicks,
    closeSelected,
    monthYm,
    payrollMonthCommitted,
    refreshWorkerClosures,
    toast,
  ]);

  const handleSendPartialForReview = useCallback(async () => {
    if (!firestore || !currentUser || !canEditTs) return;
    const byPo = new Map<string, string[]>();
    for (const pick of billingPicks) {
      if (!billingSelected.has(pick.key)) continue;
      const list = byPo.get(pick.poId) ?? [];
      list.push(pick.workerId);
      byPo.set(pick.poId, list);
    }
    if (byPo.size === 0) {
      toast({ variant: 'destructive', title: 'ไม่ได้เลือกคนงาน' });
      return;
    }
    setPartialWorkflowBusy(true);
    try {
      let released = 0;
      for (const [poId, workerIds] of byPo) {
        const po = poById.get(poId);
        if (po && resolveBillingModeFromMaps(po, contractsById) === 'TRIP') {
          const res = await releaseFinishedTripWorkersForBilling(firestore, po, monthYm, workerIds);
          released += res.released;
          continue;
        }
        const res = await releaseWorkersForBilling(firestore, {
          poId,
          yearMonth: monthYm,
          workerIds,
          actor: currentUser as User,
        });
        released += res.released;
      }
      await refreshWorkerClosures();
      setBillingDialogOpen(false);
      toast({
        title: `ส่งรอออกบิล ${released} คน`,
        description: 'ไม่ต้องรอผู้จัดการ — ไปสร้างใบแจ้งหนี้จากรายชื่อที่ส่งมาได้เลย',
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ส่งออกบิลไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setPartialWorkflowBusy(false);
    }
  }, [
    firestore,
    currentUser,
    canEditTs,
    billingPicks,
    billingSelected,
    monthYm,
    refreshWorkerClosures,
    toast,
    poById,
    contractsById,
  ]);

  const handleMarkWorkerDeferred = useCallback(
    async (poId: string, workerId: string, workerName: string) => {
      if (!firestore || !currentUser || !canEditTs) return;
      setPartialWorkflowBusy(true);
      try {
        await setWorkerMonthDeferred(firestore, {
          poId,
          yearMonth: monthYm,
          workerId,
          workerName,
          actor: currentUser as User,
        });
        await refreshWorkerClosures();
        toast({ title: 'ตั้งรอ timesheet แล้ว', description: workerName });
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'บันทึกไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setPartialWorkflowBusy(false);
      }
    },
    [firestore, currentUser, canEditTs, monthYm, refreshWorkerClosures, toast],
  );

  const handleClearWorkerDeferred = useCallback(
    async (poId: string, workerId: string, workerName: string) => {
      if (!firestore || !currentUser || !canEditTs) return;
      setPartialWorkflowBusy(true);
      try {
        await clearWorkerMonthDeferred(firestore, {
          poId,
          yearMonth: monthYm,
          workerId,
          workerName,
          actor: currentUser as User,
        });
        await refreshWorkerClosures();
        toast({ title: 'กลับเป็นพร้อมปิดงวด', description: workerName });
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'บันทึกไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setPartialWorkflowBusy(false);
      }
    },
    [firestore, currentUser, canEditTs, monthYm, refreshWorkerClosures, toast],
  );

  const handleReopenWorkerClosure = useCallback(
    async (poId: string, workerId: string, workerName: string) => {
      if (!firestore || !currentUser || !canEditTs) return;
      setPartialWorkflowBusy(true);
      try {
        await reopenWorkerMonthClosureForEdit(firestore, {
          poId,
          yearMonth: monthYm,
          workerId,
          workerName,
          actor: currentUser as User,
        });
        await refreshWorkerClosures();
        toast({
          title: 'ยกเลิกปิดงวดแล้ว',
          description: `${workerName} — แก้ชม./OT/ประเภทวันได้จนกว่าจะปิดงวดใหม่`,
        });
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'ยกเลิกปิดงวดไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setPartialWorkflowBusy(false);
      }
    },
    [firestore, currentUser, canEditTs, monthYm, refreshWorkerClosures, toast],
  );

  const handlePrintGridTable = useCallback(async () => {
    if (dedupedTableRows.length === 0) {
      toast({
        variant: 'destructive',
        title: 'ไม่มีตารางให้พิมพ์',
        description: 'ยังไม่มีแถวในงวดที่เลือก — เลือกชุด PO และเดือนก่อน',
      });
      return;
    }

    setGridPrintBusy(true);
    try {
      const printRows = dedupedTableRows.map((tr) => {
        const { wave, rw, rosterAssignment } = tr;
        const alternateMobIds = mobAssignments
          .filter(
            (m) =>
              m.workerId === rw.workerId &&
              m.id !== rosterAssignment.id &&
              (m.poId || '').trim() === (rosterAssignment.poId || '').trim(),
          )
          .map((m) => m.id);
        const dayCells = days.map((d) => {
          const tsRaw = resolveTimesheetForWaveMonthCell(
            wave.id,
            rw.workerId,
            d,
            rosterAssignment.id,
            sheetsByWaveWorker,
            monthSheetsForOpenPos,
            poTimesheetScopeId(rosterAssignment.poId),
            rosterAssignment,
            alternateMobIds,
          );
          if (!waveMonthCellTimesheetVisible(rosterAssignment, d, tsRaw)) return '-';
          if (tsRaw) return timesheetWaveMonthCellDisplay(tsRaw);
          return '-';
        });
        const rowKey = `${wave.id}|${rw.workerId}|${rosterAssignment.id}`;
        const positionLabel =
          positionLabelById.get((rosterAssignment.positionId || '').trim()) ||
          rosterAssignment.positionId ||
          '—';
        return {
          workerName: rw.name,
          waveCode: wave.waveCode?.trim() || wave.id,
          positionLabel,
          dayCells,
          workHoursTotal: String(rowWorkHoursMonthTotalByKey.get(rowKey) ?? 0),
          standbyHoursTotal: String(rowStandbyHoursMonthTotalByKey.get(rowKey) ?? 0),
        };
      });

      const generatedAt = new Date().toLocaleString('th-TH', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const summaryLine = `Wave ในตาราง ${displayWaves.length} · PO ในชุด ${scopedPoIdSet.size}`;
      const body = buildWaveMonthTimesheetGridPrintHtml({
        monthLabel: formatPayrollYearMonthThaiBE(monthYm),
        monthYm,
        bundleLabel: activeBundleLabel,
        summaryLine,
        dayHeaders: days.map((d) => d.slice(8, 10)),
        rows: printRows,
        generatedAt,
        printedBy: currentUser?.displayName,
      });

      const ok = await openStandardPrintWindow({
        windowTitle: 'Wave-Month-Timesheet-Grid',
        suggestedFileName: `Timesheet-Grid-${monthYm}${effectiveBundleId ? `-${effectiveBundleId.slice(0, 12)}` : ''}`,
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
      setGridPrintBusy(false);
    }
  }, [
    dedupedTableRows,
    days,
    mobAssignments,
    sheetsByWaveWorker,
    monthSheetsForOpenPos,
    positionLabelById,
    rowWorkHoursMonthTotalByKey,
    rowStandbyHoursMonthTotalByKey,
    displayWaves.length,
    scopedPoIdSet.size,
    monthYm,
    activeBundleLabel,
    effectiveBundleId,
    currentUser?.displayName,
    toast,
  ]);

  const openCellEdit = useCallback(
    async (
      wave: Wave,
      po: PurchaseOrder | undefined,
      monthReview: WaveMonthTimesheetReview | undefined,
      rw: { workerId: string; name: string },
      cellDate: string,
      ts: DailyTimesheet | undefined,
      waveMobs: Assignment[],
    ) => {
      if (!canEditTs) {
        toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'คุณไม่มีสิทธิ์แก้ไขลงเวลา' });
        return;
      }
      const tsLocked = isTimesheetPayrollLocked(ts);
      /**
       * ใบงาน LOCKED / เดือนมี payroll ปิดแล้ว / คนปิดงวดแล้ว
       * → เปิดฟอร์มแก้ไขย้อนหลังชุดเดียว (แบบ Natthawut)
       * ห้ามเปิด «แก้ไขลงเวลารายวัน» แม้ใบงานยังไม่ LOCKED (เช่น Prapat ที่ปิดงวดแล้วแต่ status ยังไม่ LOCKED)
       */
      const forceRetro =
        tsLocked ||
        retroOnlyPayrollMonth ||
        isRowLockedForWorker(po, monthReview, rw.workerId, cellDate);

      if (forceRetro) {
        const assignment = ts
          ? waveMobs.find((m) => m.id === ts.assignmentId) ?? waveMobs.find((m) => m.workerId === rw.workerId)
          : waveMobs.find((m) => m.workerId === rw.workerId);
        if (!assignment) {
          toast({
            variant: 'destructive',
            title: 'ไม่พบการมอบหมาย',
            description: 'เพิ่ม Mobilization / Assignment ใน Wave ก่อน',
          });
          return;
        }
        const inMobWindow = isYmdEditableForAssignmentTimesheet(assignment, cellDate, {
          hasPersistedTimesheetOnDate: !!ts,
          siblingAssignments: mobAssignments.filter((m) => m.workerId === assignment.workerId),
        });
        if (!inMobWindow && !ts) {
          toast({
            variant: 'destructive',
            title: 'วันนี้ลงเวลาไม่ได้',
            description: 'อยู่นอกช่วง mobilization',
          });
          return;
        }
        const retroTs =
          ts ??
          buildSyntheticTimesheetForRetro({
            workerId: rw.workerId,
            workerName: rw.name,
            assignment,
            wave,
            po,
            cellDate,
          });
        const retroRows: TimesheetRetroAdjustment[] = [];
        const seenRetro = new Set<string>();
        for (const r of retroTs.id ? retroByTimesheetId.get(retroTs.id) ?? [] : []) {
          if (seenRetro.has(r.id)) continue;
          seenRetro.add(r.id);
          retroRows.push(r);
        }
        for (const r of retroByCellKey.get(retroCellKey(assignment.id, cellDate)) ?? []) {
          if (seenRetro.has(r.id)) continue;
          seenRetro.add(r.id);
          retroRows.push(r);
        }
        const baseOt = totalTimesheetOtHours(retroTs);
        const appliedOtHours = sumAdjustmentOtHours(retroRows, 'applied');
        const approvedOtHours = sumAdjustmentOtHours(retroRows, 'approved');
        const displayOtHours = baseOt + sumAdjustmentOtHours(retroRows);
        setWorkDayRetroMode(ts ? 'ot' : 'add');
        setRetroEdit({
          timesheet: retroTs,
          workerName: rw.name,
          po,
          persisted: !!ts,
          displayOtHours,
          appliedOtHours,
          approvedOtHours,
          pendingOtTier: resolveOtTierForRetroForm(retroTs, retroRows),
        });
        return;
      }

      if (ts && canCorrectTimesheetOtDirect(ts)) {
        const assignment =
          waveMobs.find((m) => m.id === ts.assignmentId) ?? waveMobs.find((m) => m.workerId === rw.workerId);
        if (!assignment) {
          toast({
            variant: 'destructive',
            title: 'ไม่พบการมอบหมาย',
            description: 'เพิ่ม Mobilization / Assignment ใน Wave ก่อน',
          });
          return;
        }
        const rateCtx = firestore
          ? await loadCellEditRateContext(firestore, assignment, po)
          : { poLine: null, positionRate: null };
        setCellEdit({
          wave,
          po,
          monthReview,
          workerId: rw.workerId,
          workerName: rw.name,
          assignment,
          cellDate,
          timesheet: ts,
          ...rateCtx,
        });
        return;
      }
      if (isRowLockedForWorker(po, monthReview, rw.workerId, cellDate)) {
        toast({
          variant: 'destructive',
          title: 'งวดนี้แก้ไขไม่ได้',
          description: 'เอกสาร PO+งวดถูกล็อก/ส่งตรวจแล้ว หรืองวดราย wave เดิมล็อกแล้ว',
        });
        return;
      }
      const assignment = ts
        ? waveMobs.find((m) => m.id === ts.assignmentId) ?? waveMobs.find((m) => m.workerId === rw.workerId)
        : waveMobs.find((m) => m.workerId === rw.workerId);
      if (!assignment) {
        toast({
          variant: 'destructive',
          title: 'ไม่พบการมอบหมาย',
          description: 'เพิ่ม Mobilization / Assignment ใน Wave ก่อน',
        });
        return;
      }
      const inMobWindow = isYmdEditableForAssignmentTimesheet(assignment, cellDate, {
        hasPersistedTimesheetOnDate: !!ts,
        siblingAssignments: mobAssignments.filter((m) => m.workerId === assignment.workerId),
      });
      if (!inMobWindow && !ts) {
        toast({
          variant: 'destructive',
          title: 'วันนี้ลงเวลาไม่ได้',
          description:
            'อยู่นอกช่วง mobilization — ถ้าจบงานแล้วแก้ได้เฉพาะวันก่อนวันจบไซต์ หรือกด «ยกเลิกจบงาน» บน Wave Board',
        });
        return;
      }
      setCellEdit({
        wave,
        po,
        monthReview,
        workerId: rw.workerId,
        workerName: rw.name,
        assignment,
        cellDate,
        timesheet: ts,
        ...(firestore ? await loadCellEditRateContext(firestore, assignment, po) : {}),
      });
    },
    [canEditTs, toast, isRowLockedForWorker, retroOnlyPayrollMonth, firestore, retroByTimesheetId, retroByCellKey, mobAssignments],
  );

  const performSaveCellEdit = useCallback(async () => {
    if (!firestore || !currentUser || !cellEdit) return;
    const { wave, po, monthReview, workerId, workerName, assignment, timesheet: openedTs } = cellEdit;
    const service = new TimesheetService(firestore);

    if (editEvent === WAVE_MONTH_EVENT_CLEAR) {
      if (retroOnlyPayrollMonth) {
        toast({
          variant: 'destructive',
          title: 'งวด payroll ปิดแล้ว',
          description: 'ใช้ «แก้ไขย้อนหลัง» แล้วเลือก «ว่าง (ล้างช่อง)» แทน',
        });
        return;
      }
      if (!canEditTs || isRowLockedForWorker(po, monthReview, workerId, editDate)) {
        toast({
          variant: 'destructive',
          title: 'ล้างช่องไม่ได้',
          description: 'ไม่มีสิทธิ์หรืองวดถูกปิดแล้ว',
        });
        return;
      }
      const newId = service.getTimesheetId(workerId, assignment.id, editDate);
      const snapAtNewId = await getDoc(doc(firestore, 'daily_timesheets', newId));
      const baseTs: DailyTimesheet | undefined = snapAtNewId.exists()
        ? ({ id: snapAtNewId.id, ...(snapAtNewId.data() as object) } as DailyTimesheet)
        : openedTs;
      if (!baseTs?.id) {
        toast({ title: 'ล้างช่องแล้ว', description: 'วันนี้ว่างอยู่แล้ว' });
        setCellEdit(null);
        return;
      }
      if (service.isFinalized(baseTs.status as DailyTimesheetStatus) || isTimesheetPayrollLocked(baseTs)) {
        toast({
          variant: 'destructive',
          title: 'ล้างช่องไม่ได้',
          description: 'รายการถูกล็อกในชุดจ่าย — ใช้แก้ไขย้อนหลังหรือลบชุดจ่ายก่อน',
        });
        return;
      }
      setSavingCell(true);
      try {
        await voidApprovedRetroAdjustmentsForTimesheet(
          firestore,
          currentUser as User,
          baseTs.id,
          editRemark.trim() || 'ล้างช่องจาก wave-month',
        );
        await deleteDoc(doc(firestore, 'daily_timesheets', baseTs.id));
        if (openedTs?.id && openedTs.id !== baseTs.id) {
          await deleteDoc(doc(firestore, 'daily_timesheets', openedTs.id));
        }
        toast({ title: 'ล้างช่องแล้ว', description: `${workerName} · ${editDate}` });
        setCellEdit(null);
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'ล้างช่องไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setSavingCell(false);
      }
      return;
    }

    const contractId = (assignment.contractId || po?.contractId || '').trim();
    const poLineId = (assignment.poLineId || wave.poLineId || '').trim();
    const positionId = (assignment.positionId || '').trim();
    if (!contractId || !poLineId || !positionId) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลไม่ครบ',
        description: 'ต้องมี contractId, poLineId และ positionId จากการมอบหมาย/PO',
      });
      return;
    }

    const newId = service.getTimesheetId(workerId, assignment.id, editDate);
    const snapAtNewId = await getDoc(doc(firestore, 'daily_timesheets', newId));
    let baseTs: DailyTimesheet | undefined = openedTs;
    if (snapAtNewId.exists()) {
      const loaded = { id: snapAtNewId.id, ...(snapAtNewId.data() as object) } as DailyTimesheet;
      if (!baseTs || baseTs.id !== loaded.id) {
        baseTs = loaded;
      }
    }

    const closedPeriodCorrection =
      !!baseTs && canCorrectTimesheetOtDirect(baseTs) && service.isFinalized(baseTs.status as DailyTimesheetStatus);

    if (retroOnlyPayrollMonth && !closedPeriodCorrection) {
      toast({
        variant: 'destructive',
        title: 'งวด payroll ปิดแล้ว',
        description: 'ใช้ «แก้ไขย้อนหลัง» แทน — จะจ่ายในงวดถัดไปโดยไม่แก้ใบงานต้นทาง',
      });
      return;
    }
    if (!canEditTs || (isRowLockedForWorker(po, monthReview, workerId, editDate) && !closedPeriodCorrection)) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่ได้',
        description: 'ไม่มีสิทธิ์หรืองวดถูกปิดแล้ว',
      });
      return;
    }

    const inMobWindow = isYmdEditableForAssignmentTimesheet(assignment, editDate, {
      hasPersistedTimesheetOnDate: !!(openedTs || baseTs),
      siblingAssignments: mobAssignments.filter((m) => m.workerId === assignment.workerId),
    });
    if (!inMobWindow && !closedPeriodCorrection) {
      toast({
        variant: 'destructive',
        title: 'วันนี้บันทึกไม่ได้',
        description: 'อยู่นอกช่วง mobilization ที่อนุญาต — ลองยกเลิกจบงานบน Wave Board ถ้าต้องการลงเวลาต่อ',
      });
      return;
    }

    const isWorkDay = editEvent === 'work_day';
    const otHours = isWorkDay ? Math.min(24, Math.max(0, Number(editOtHours) || 0)) : 0;
    const otPayload = timesheetOtHoursPayload(editOtTier, otHours);

    if (closedPeriodCorrection && baseTs) {
      setSavingCell(true);
      try {
        await service.correctClosedPeriodTimesheetHours(baseTs.id, currentUser, {
          ...otPayload,
          normalHours:
            editEvent === 'unpaid_leave' ? 0 : Math.min(24, Math.max(0, Number(editHours) || 0)),
          reason: editRemark.trim() || 'แก้ OT จาก wave-month',
        });
        toast({
          title: 'บันทึกแล้ว',
          description: `อัปเดต ${timesheetOtTierLabel(editOtTier)} เป็น ${otHours} ชม.`,
        });
        setCellEdit(null);
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'บันทึกไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setSavingCell(false);
      }
      return;
    }

    if (baseTs && service.isFinalized(baseTs.status as DailyTimesheetStatus)) {
      toast({ variant: 'destructive', title: 'รายการถูกล็อก', description: 'แก้ไขไม่ได้' });
      return;
    }

    setSavingCell(true);
    try {
      if (openedTs && newId !== openedTs.id) {
        await deleteDoc(doc(firestore, 'daily_timesheets', openedTs.id));
      }

      const worker = allWorkers?.find((w) => w.id === workerId);
      const nameSnap = worker
        ? `${worker.firstName || ''} ${worker.lastName || ''}`.trim() || workerName
        : workerName;
      const isPremob = editEvent === PREMOB_BOARD_EVENT;
      const storedEvent = (
        editEvent === WAVE_MONTH_EVENT_CLEAR ? 'work_day' : storedEventFromBoardSelection(editEvent)
      ) as RateConditionEventType;
      const isUnpaid = storedEvent === 'unpaid_leave';
      const isWorkDay = storedEvent === 'work_day';
      const isMobLike =
        isPremob ||
        storedEvent === 'mobilization_day' ||
        storedEvent === 'demobilization_day' ||
        storedEvent === 'standby_day';
      const pkg = defaultPackageHoursForWorkMode(assignment.workMode);
      const billing = normalizeMobDayChargeSpec(editBillingCharge, pkg);
      const payroll = normalizeMobDayChargeSpec(editPayrollCharge, pkg);
      /** ชม.บนตาราง — ถ้าจ่ายเป็น SB/W ใช้ชม.ฝั่งจ่าย (เช่น จ่าย 8 แต่บิล M1 ตามสัญญา) */
      const nHours = isUnpaid
        ? 0
        : isWorkDay
          ? Math.min(24, Math.max(0, Number(editHours) || 0))
          : isMobLike
            ? Math.min(
                24,
                Math.max(
                  0,
                  Number(
                    payroll.kind === 'STANDBY' || payroll.kind === 'WORKING'
                      ? payroll.hours
                      : billing.kind === 'STANDBY' || billing.kind === 'WORKING'
                        ? billing.hours
                        : payroll.hours ?? billing.hours ?? pkg,
                  ) || pkg,
                ),
              )
            : Math.min(24, Math.max(0, Number(editHours) || 0));
      const otHours = isWorkDay ? Math.min(24, Math.max(0, Number(editOtHours) || 0)) : 0;
      const otPayload = timesheetOtHoursPayload(editOtTier, otHours);

      const priorRemark = String(baseTs?.remark || '').trim();
      const manualRemark = editRemark.trim();
      const chargeRemark =
        isMobLike
          ? `Mob — แก้รายเดือน · วางบิล ${formatMobDayChargeSummary(billing)} · จ่าย ${formatMobDayChargeSummary(payroll)}`
          : '';
      const nextRemark = manualRemark
        ? manualRemark
        : chargeRemark || (priorRemark.startsWith('Auto —') ? '' : priorRemark);

      const payload: Partial<DailyTimesheet> = {
        ...(baseTs ? { ...baseTs, id: undefined } : {}),
        workerId,
        assignmentId: assignment.id,
        date: editDate,
        eventType: storedEvent,
        mobBoardCode: isPremob ? 'PM' : storedEvent === 'standby_day' ? 'SB' : undefined,
        normalHours: nHours,
        ...otPayload,
        remark: nextRemark,
        waveId: wave.id,
        siteId: wave.id,
        purchaseOrderId: assignment.poId || wave.poId,
        poLineId,
        contractId,
        customerId: wave.customerId || '',
        positionId,
        workMode: assignment.workMode ?? 'OFFSHORE',
        shiftType: storedEvent === 'standby_day' || payroll.kind === 'STANDBY' ? 'STANDBY' : 'DAY',
        workerNameSnapshot: nameSnap,
        poActiveAutoDaily: false,
      };

      if (isMobLike) {
        payload.mobBillingChargeKind = billing.kind;
        payload.mobPayrollChargeKind = payroll.kind;
        payload.mobBillingChargeHours = billing.hours ?? pkg;
        payload.mobPayrollChargeHours = payroll.hours ?? pkg;
        if (
          (billing.kind === 'M1' || billing.kind === 'D1') &&
          billing.m1AmountOverride != null &&
          billing.m1AmountOverride > 0
        ) {
          payload.mobBillingM1AmountOverride = billing.m1AmountOverride;
        }
        if (
          (payroll.kind === 'M1' || payroll.kind === 'D1') &&
          payroll.m1AmountOverride != null &&
          payroll.m1AmountOverride > 0
        ) {
          payload.mobPayrollM1AmountOverride = payroll.m1AmountOverride;
        }
        payload.mobUnits = billing.kind === 'M1' || payroll.kind === 'M1' ? 1 : 0;
        payload.standbyUnits =
          billing.kind === 'STANDBY' || payroll.kind === 'STANDBY' ? 1 : 0;
        if (
          editEvent === 'demobilization_day' ||
          billing.kind === 'D1' ||
          payroll.kind === 'D1'
        ) {
          payload.demobUnits = Math.max(1, Number(baseTs?.demobUnits) || 1);
        }
      } else if (isWorkDay) {
        /** ทับ charge ค้างจาก SB — กัน payroll ยังคิด standby ทั้งที่เปลี่ยนเป็น work_day */
        const built = buildTimesheetFieldsFromMobCharges(
          { kind: 'WORKING', hours: nHours || pkg },
          { kind: 'WORKING', hours: nHours || pkg },
          pkg,
        );
        payload.mobBillingChargeKind = built.mobBillingChargeKind;
        payload.mobPayrollChargeKind = built.mobPayrollChargeKind;
        payload.mobBillingChargeHours = built.mobBillingChargeHours;
        payload.mobPayrollChargeHours = built.mobPayrollChargeHours;
        payload.standbyUnits = built.standbyUnits ?? 0;
        payload.mobUnits = built.mobUnits ?? 0;
        payload.demobUnits = built.demobUnits ?? 0;
      }

      if (!baseTs) {
        payload.status = 'DRAFT';
      } else if (baseTs.status && service.canEdit(baseTs.status as DailyTimesheetStatus)) {
        payload.status = baseTs.status;
      } else {
        payload.status = 'DRAFT';
      }

      await service.bulkUpsertTimesheets([payload], currentUser);
      toast({
        title: 'บันทึกแล้ว',
        description: isMobLike
          ? `วางบิล ${formatMobDayChargeSummary(billing)} · จ่าย ${formatMobDayChargeSummary(payroll)}`
          : 'อัปเดตลงเวลารายวันเรียบร้อย',
      });
      setCellEdit(null);
    } catch (e: unknown) {
      setCellSaveAwaitingConfirm(false);
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSavingCell(false);
    }
  }, [
    firestore,
    currentUser,
    cellEdit,
    canEditTs,
    poMonthByPoId,
    toast,
    editDate,
    editEvent,
    editHours,
    editOtHours,
    editOtTier,
    editRemark,
    editBillingCharge,
    editPayrollCharge,
    allWorkers,
    retroOnlyPayrollMonth,
    isRowLockedForWorker,
    mobAssignments,
  ]);

  const performSaveRetroEdit = useCallback(async () => {
    if (!firestore || !currentUser || !retroEdit || !canEditTs) return;
    setRetroSaving(true);
    try {
      const reason = retroReason.trim();
      if (!reason) throw new Error('กรุณาระบุเหตุผลการแก้ไข');

      if (workDayRetroMode === 'add' || workDayRetroMode === 'reverse') {
        const applyYm = retroApplyYm.trim();
        if (!/^\d{4}-\d{2}$/.test(applyYm)) throw new Error('เลือกงวดที่จะจ่ายหรือหักให้ครบ');
        const amount =
          workDayRetroMode === 'reverse'
            ? lockedTimesheetPayBaht(retroEdit.timesheet)
            : await computeWorkDayAddAmountBaht(firestore, retroEdit.timesheet);
        if (amount <= 0) {
          throw new Error(
            workDayRetroMode === 'reverse'
              ? 'ไม่พบยอดที่ล็อกในสลิปของวันนี้ จึงหักคืนไม่ได้'
              : 'คำนวณค่าแรงวันนี้ไม่ได้',
          );
        }
        await createWorkDayPayrollAdjustment(firestore, currentUser as User, {
          sourceTimesheet: retroEdit.timesheet,
          sourceYearMonth: monthYm,
          applyPayrollYearMonth: applyYm,
          direction: workDayRetroMode === 'reverse' ? 'reversal' : 'add',
          amountBaht: amount,
          reason,
        });
        toast({
          title: workDayRetroMode === 'reverse' ? 'บันทึกหักคืนวันทำงานแล้ว' : 'บันทึกเพิ่มวันทำงานแล้ว',
          description:
            workDayRetroMode === 'reverse'
              ? `หัก ฿${amount.toLocaleString()} ในสลิปปกติงวด ${formatPayrollYearMonthThaiBE(applyYm)} — สลิปเดือนนี้ไม่เปลี่ยน ช่องนี้แสดง ${retroEdit.timesheet.eventType === 'standby_day' ? 'SB†−' : 'W†−'}`
              : `ตกเบิก ฿${amount.toLocaleString()} ในงวด ${formatPayrollYearMonthThaiBE(applyYm)} — ไม่ปนกับ OT ช่องนี้แสดง W†`,
        });
        setRetroEdit(null);
        return;
      }

      if (retroEvent === WAVE_MONTH_EVENT_CLEAR) {
        const ts = retroEdit.timesheet;
        const locked = isTimesheetPayrollLocked(ts);
        if (locked && retroEdit.persisted) {
          throw new Error(
            'ใบงานถูกล็อกในชุดจ่าย payroll แล้ว — ลบชุดจ่าย (System Admin) ก่อนล้างช่อง',
          );
        }
        if (!retroEdit.persisted || !ts.id) {
          toast({ title: 'ล้างช่องแล้ว', description: 'วันนี้ว่างอยู่แล้ว' });
          setRetroEdit(null);
          return;
        }
        const service = new TimesheetService(firestore);
        if (service.isFinalized(ts.status as DailyTimesheetStatus)) {
          throw new Error('รายการถูกล็อก — ล้างช่องไม่ได้');
        }
        const voided = await voidApprovedRetroAdjustmentsForTimesheet(
          firestore,
          currentUser as User,
          ts.id,
          reason,
        );
        await deleteDoc(doc(firestore, 'daily_timesheets', ts.id));
        toast({
          title: 'ล้างช่องแล้ว',
          description:
            voided > 0
              ? `ลบใบงาน · ยกเลิกแก้ไขย้อนหลังรอจ่าย ${voided} รายการ`
              : `${retroEdit.workerName} · ${ts.date} — แสดงเป็นว่างบนตาราง`,
        });
        setRetroEdit(null);
        return;
      }

      const originalEv = boardSelectionFromTimesheet(retroEdit.timesheet);
      const ev = storedEventFromBoardSelection(retroEvent) as RateConditionEventType;
      const typeChanged = retroEvent !== originalEv;
      const locked = isTimesheetPayrollLocked(retroEdit.timesheet);
      const service = new TimesheetService(firestore);

      if (typeChanged && locked && retroEdit.persisted) {
        throw new Error(
          'ใบงานถูกล็อกในชุดจ่าย payroll แล้ว — ลบชุดจ่าย (System Admin) ก่อนเปลี่ยนประเภทวัน หรือแก้เฉพาะ OT/ชม.',
        );
      }

      let workingTs: DailyTimesheet = {
        ...retroEdit.timesheet,
        eventType: ev,
        mobBoardCode: retroEvent === PREMOB_BOARD_EVENT ? 'PM' : ev === 'standby_day' ? 'SB' : undefined,
      };
      const pkg = defaultPackageHoursForWorkMode(workingTs.workMode);
      const isUnpaid = ev === 'unpaid_leave';
      const isWorkDay = ev === 'work_day';
      const isMobLike =
        ev === 'mobilization_day' || ev === 'demobilization_day' || ev === 'standby_day';

      /** เปลี่ยน/สร้างประเภทวันบนใบงานต้นทาง (ยังไม่ LOCKED) — ให้ตารางรายเดือนตรงกับหน้าลงรายวัน */
      if (typeChanged || !retroEdit.persisted) {
        const chargePair = defaultChargesForEventType(
          ev,
          workingTs.workMode,
          Math.max(0, Number(workingTs.normalHours) || pkg),
        );
        const chargeFields = chargePair
          ? buildTimesheetFieldsFromMobCharges(chargePair.billing, chargePair.payroll, pkg)
          : {};
        let nextHours = Math.max(0, Number(workingTs.normalHours) || 0);
        let nextOt = isWorkDay ? Math.max(0, Math.min(24, Number(retroAddedOt) || 0)) : 0;
        if (isUnpaid) {
          nextHours = 0;
          nextOt = 0;
        } else if (isMobLike) {
          nextHours = nextHours > 0 ? nextHours : pkg;
          nextOt = 0;
        } else if (!(nextHours > 0)) {
          nextHours = pkg;
        }
        if (!isWorkDay) nextOt = 0;

        const priorRemark = String(workingTs.remark || '').trim();
        const unlockedOt = timesheetOtHoursPayload(retroOtTier, nextOt);
        const payload: Partial<DailyTimesheet> = {
          ...workingTs,
          id: undefined,
          eventType: ev,
          normalHours: nextHours,
          ot15Hours: locked ? Math.max(0, Number(workingTs.ot15Hours) || 0) : unlockedOt.ot15Hours,
          ot20Hours: locked ? Math.max(0, Number(workingTs.ot20Hours) || 0) : unlockedOt.ot20Hours,
          ot30Hours: locked ? Math.max(0, Number(workingTs.ot30Hours) || 0) : unlockedOt.ot30Hours,
          remark: priorRemark
            ? `${priorRemark} · แก้ประเภทวัน: ${reason}`
            : `แก้ประเภทวัน (${originalEv}→${ev}): ${reason}`,
          shiftType: ev === 'standby_day' ? 'STANDBY' : 'DAY',
          poActiveAutoDaily: false,
          ...chargeFields,
        };
        if (!retroEdit.persisted) {
          payload.status = 'DRAFT';
        } else if (workingTs.status && service.canEdit(workingTs.status as DailyTimesheetStatus)) {
          payload.status = workingTs.status;
        } else if (!locked) {
          payload.status = workingTs.status || 'DRAFT';
        }

        await service.bulkUpsertTimesheets([payload], currentUser as User);
        const id = service.getTimesheetId(workingTs.workerId, workingTs.assignmentId, workingTs.date);
        workingTs = {
          ...workingTs,
          ...payload,
          id: id || workingTs.id,
          eventType: ev,
          normalHours: nextHours,
          ot15Hours: (payload.ot15Hours as number) ?? 0,
          ot20Hours: (payload.ot20Hours as number) ?? 0,
          ot30Hours: (payload.ot30Hours as number) ?? 0,
        } as DailyTimesheet;
      }

      if (ev === 'work_day') {
        /**
         * OT = ยอดรวมที่ต้องการบนตาราง — ยกเลิก approved เดิมแล้วสร้างใหม่ตามส่วนต่าง
         * ใบงานยังไม่ LOCKED: ฐานนับ 0 (จะย้าย OT ออกจากใบงาน) เพื่อไม่บวกซ้ำ
         */
        const baseOnSlip = locked ? totalTimesheetOtHours(workingTs) : 0;
        try {
          const result = await setAbsoluteWorkDayRetroOt(firestore, currentUser as User, {
            sourceTimesheet: workingTs,
            sourceYearMonth: monthYm,
            applyPayrollYearMonth: retroApplyYm.trim(),
            targetOtHours: Math.max(0, Math.min(24, Number(retroAddedOt) || 0)),
            baseOtHoursOnSlip: baseOnSlip,
            otTier: retroOtTier,
            reason,
          });

          if (!locked && workingTs.id && canCorrectTimesheetOtDirect(workingTs)) {
            const sourceOt = totalTimesheetOtHours(workingTs);
            if (sourceOt > 0) {
              await service.correctClosedPeriodTimesheetHours(workingTs.id, currentUser as User, {
                ot15Hours: 0,
                ot20Hours: 0,
                ot30Hours: 0,
                reason: `ย้าย OT ${sourceOt} ชม. ไปรายการแก้ไขย้อนหลัง (จ่ายในงวด ${retroApplyYm.trim()})`,
              });
            }
          }

          toast({
            title: 'บันทึกแก้ไขย้อนหลังแล้ว',
            description:
              typeChanged && result.addedOtHours <= 0
                ? `เปลี่ยนประเภทวันเป็นวันทำงานแล้ว`
                : result.addedOtHours > 0 && retroPayPreview != null && retroPayPreview > 0
                  ? `${timesheetOtTierLabel(retroOtTier)} รวม ${Number(retroAddedOt) || 0} ชม. · ยอดจ่ายประมาณ ฿${retroPayPreview.toLocaleString()} · จ่ายในงวด ${formatPayrollYearMonthThaiBE(retroApplyYm)}`
                  : result.voidedCount > 0
                    ? `อัปเดต ${timesheetOtTierLabel(retroOtTier)} รวมเป็น ${Number(retroAddedOt) || 0} ชม. (แทนที่รายการรอจ่ายเดิม)`
                    : `แสดงบนตารางพร้อมเครื่องหมาย † — จ่ายในงวด ${formatPayrollYearMonthThaiBE(retroApplyYm)}`,
          });
        } catch (e: unknown) {
          if (typeChanged && e instanceof Error && /ไม่มีรายการที่ต้องแก้|ไม่มีรายการแก้ไขย้อนหลัง/.test(e.message)) {
            toast({
              title: 'บันทึกแล้ว',
              description: 'เปลี่ยนประเภทวันเป็นวันทำงานแล้ว',
            });
          } else {
            throw e;
          }
        }
        setRetroEdit(null);
        return;
      }

      const sb =
        ev === 'mobilization_day' || ev === 'demobilization_day' || ev === 'standby_day'
          ? Math.max(0, Number(retroAddedStandby) || 0)
          : 0;
      const m1 = ev === 'mobilization_day' ? Math.max(0, Number(retroAddedM1Trips) || 0) : 0;
      const d1 = ev === 'demobilization_day' ? Math.max(0, Number(retroAddedD1Trips) || 0) : 0;

      if (sb + m1 + d1 > 0) {
        await createTimesheetRetroAdjustment(firestore, currentUser as User, {
          sourceTimesheet: workingTs,
          sourceYearMonth: monthYm,
          applyPayrollYearMonth: retroApplyYm.trim(),
          addedStandbyHours: sb > 0 ? sb : undefined,
          addedM1Trips: m1 > 0 ? m1 : undefined,
          addedD1Trips: d1 > 0 ? d1 : undefined,
          reason,
          retroEventType: typeChanged ? ev : undefined,
        });
        toast({
          title: 'บันทึกแก้ไขย้อนหลังแล้ว',
          description:
            retroPayPreview != null && retroPayPreview > 0
              ? `ยอดจ่ายประมาณ ฿${retroPayPreview.toLocaleString()} · จ่ายในงวด ${formatPayrollYearMonthThaiBE(retroApplyYm)} — กดดึงจากแก้ไขย้อนหลังบนสลิป`
              : `แสดงบนตารางพร้อมเครื่องหมาย † — จ่ายในงวด ${formatPayrollYearMonthThaiBE(retroApplyYm)}`,
        });
      } else if (typeChanged || !retroEdit.persisted) {
        toast({
          title: 'บันทึกแล้ว',
          description: `เปลี่ยนประเภทวันเป็น ${EVENT_TYPE_OPTIONS.find((o) => o.value === ev)?.label || ev} แล้ว`,
        });
      } else {
        throw new Error('กรุณาระบุชม. / trip ที่ต้องการ หรือเปลี่ยนประเภทวัน');
      }

      setRetroEdit(null);
    } catch (e: unknown) {
      if (e instanceof RetroRateMatrixMissingError) {
        setRetroPayMissing(e.missingRates);
        setRetroPayContractId(e.contractId);
      }
      toast({
        variant: 'destructive',
        title: 'บันทึกแก้ไขย้อนหลังไม่สำเร็จ',
        description:
          e instanceof RetroRateMatrixMissingError
            ? `${e.message} — ไปที่สัญญา → แท็บต้นทุน (Cost) → ใส่อัตราให้ครบ`
            : e instanceof Error && /permission/i.test(e.message)
              ? `${e.message} — ถ้าเพิ่งอัปเดตระบบ ลอง refresh หน้าแล้วบันทึกใหม่`
              : e instanceof Error
                ? e.message
                : String(e),
      });
    } finally {
      setRetroSaving(false);
    }
  }, [
    firestore,
    currentUser,
    retroEdit,
    canEditTs,
    monthYm,
    retroApplyYm,
    retroEvent,
    workDayRetroMode,
    retroAddedOt,
    retroOtTier,
    retroAddedStandby,
    retroAddedM1Trips,
    retroAddedD1Trips,
    retroReason,
    retroPayPreview,
    toast,
  ]);

  const loading = tsLoadingSoft || mobLoading || posLoading || contractsLoading || wavesLoading;

  useEffect(() => {
    if (typeof window === 'undefined' || loading) return;
    const p = new URLSearchParams(window.location.search);
    const w = p.get('highlightWave');
    if (!w) return;
    const t = window.setTimeout(() => {
      document.getElementById(`wave-month-data-${w}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 450);
    return () => clearTimeout(t);
  }, [monthYm, loading, displayWaves.length]);

  if (userLoading || !currentUser) return null;
  if (!canViewTs) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงเมนูนี้</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto max-w-[100vw] space-y-6 px-2 pb-8 lg:max-w-[1800px] lg:px-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <PayrollScopeTag scope="worker" showHint={false} />
            <Button variant="link" className="h-auto p-0 text-sm text-muted-foreground" asChild>
              <Link href="/timesheets">
                <ChevronLeft className="mr-1 inline h-4 w-4" />
                กลับศูนย์ลงเวลา
              </Link>
            </Button>
            <h1 className="text-2xl font-bold tracking-tight text-primary flex items-center gap-2 lg:text-3xl">
              <CalendarRange className="h-7 w-7 lg:h-8 lg:w-8" />
              เอกสาร timesheet รายเดือน
            </h1>
            <p className="text-muted-foreground mt-1 max-w-3xl text-sm lg:text-base">
              ตารางสรุปแยกตาม<strong className="text-foreground">ชุด PO Active (ลูกค้า + สัญญา)</strong> — ปิดงวด Payroll และแนบไฟล์<strong className="text-foreground">รวมทั้งชุด PO</strong> ในสัญญาเดียวกัน (ไม่รวมข้ามสัญญา)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <PageGuidance
              compact
              title="คีย์การใช้งาน"
              tips={[
                'ปิดงวดสร้าง Payroll (จ่ายค่าจ้าง) / ส่งอนุมัติ Timesheet เพื่อออกใบวางบิล / แนบรูป—PDF: การ์ดรวมต่อชุด PO Active ด้านบนตาราง — สถานะและไฟล์แนบไม่รวมข้ามสัญญา',
                'เลือกลูกค้า/ชุด PO Active และเดือนที่ตัวกรองด้านขวา — แนบรูป/PDF คู่ชุด PO+เดือนนั้น (สูงสุด 4 ไฟล์ต่อ PO · รวมแสดงในการ์ดเดียว)',
                'รหัสประเภทวัน: ดู tooltip; สี/ขอบตามสถานะ (ดูท้ายตาราง)',
                'ตัวอักษรในเซลล์ = ประเภทวัน (W/SB/…) · « - » = ว่างหรือไม่จ่าย · คอลัมน์รวม = ชม.ทำงานสะสมในเดือน',
                'เซลล์จับคู่กับบันทึกรายวัน — รวมข้อมูลจาก Wave Board ที่เก็บ waveId แบบ PO scope (`po_ts_scope_…`) ให้ตรงกับแถว wave จริง',
                'จบงาน (ปิด mobilization / Demob): ใช้ปุ่ม «หยุด» แล้วเลือก «หยุดแบบจบงาน» บน Wave Board — ข้อมูลลงเวลาก่อนวันจบยังอยู่ในเดือนเดิมจนกว่าจะทำบิล · แก้ไขได้จนกว่าจะปิดงวด',
                'คนที่จบงานแล้วรอ Mob รอบใหม่: ยังเห็นในเดือนที่มีลงเวลาจริง — แก้ไขวันก่อนวันจบไซต์ได้ หรือกด «ยกเลิกจบงาน» เพื่อกลับ ACTIVE',
                'ช่วง Standby / เริ่มงาน: สรุปรายเดือนใช้ทั้งวัน Standby และวันเริ่มทำงานจาก Mobilization — คนสถานะ MOBILIZING ที่ความพร้อม READY ขึ้นตารางเมื่อช่วงมอบหมายทับเดือนนั้น (ยังไม่ ACTIVE จะยังไม่มี work_day อัตโนมัติ — ต้องผ่านขั้น Mobilization)',
                'ลงเวลาอัตโนมัติ ACTIVE: สวิตช์ + ปุ่ม Auto gen อยู่บนตารางนี้และบน Wave Board · Scheduler เติมวันนี้ (~00:10 ไทย) · ช่วงรอ remob / คนที่ยังไม่กดเริ่มวันทำงานจะยังไม่มี W',
              ]}
            />
            <Button variant="outline" size="sm" asChild>
              <Link href="/timesheets/wave-board">ไป Wave Board</Link>
            </Button>
          </div>
        </div>

        {!needsBundlePick ? (
          <Suspense fallback={null}>
            <TimesheetPoMonthPanel
              ref={poMonthPanelRef}
              embedded
              linkedMonthYm={monthYm}
              linkedPoActiveBundleId={effectiveBundleId}
              linkedScopedPoIds={scopedPoIdsList}
              onEmbeddedToolbarSnapshot={onEmbeddedToolbarSnapshot}
              onLinkedMonthYmChange={(ym) => {
                replaceWaveMonthQuery((p) => {
                  p.set('month', ym);
                });
              }}
            />
          </Suspense>
        ) : null}

        <div className="print:hidden grid grid-cols-1 gap-4 lg:grid-cols-5 lg:items-stretch">
          <div className="lg:col-span-3 min-w-0 flex flex-col">
            {!needsBundlePick ? (
              <>
                {displayToolbarSnapshots.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4 border border-dashed rounded-lg flex-1">
                    {scopedPoIdsList.length > 0
                      ? 'กำลังโหลด PO สำหรับปิดงวด / แนบไฟล์…'
                      : 'ยังไม่มี PO ในงวดนี้สำหรับปิดงวด / แนบไฟล์'}
                  </p>
                ) : (
                  displayToolbarSnapshots.map((snap) => (
                    <Alert
                      key={snap.poId}
                      className="border-amber-200/80 bg-amber-50/50 dark:border-amber-900/50 dark:bg-amber-950/20 flex-1"
                    >
                      <div className="space-y-3">
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <AlertTitle className="flex flex-wrap items-center gap-2 text-sm">
                              {snap.isBundle ? (
                                <>
                                  <span className="font-semibold">ชุด PO Active</span>
                                  <span className="font-mono">{snap.poCodesLabel ?? snap.poCode}</span>
                                </>
                              ) : (
                                <span className="font-mono">{snap.poCode}</span>
                              )}
                              <span className="text-xs font-normal text-muted-foreground">· งวด {monthYm}</span>
                            </AlertTitle>
                            {snap.projectName ? (
                              <p className="text-sm text-muted-foreground">{snap.projectName}</p>
                            ) : null}
                            <p className="text-xs">
                              สถานะ:{' '}
                              <span className="font-semibold text-foreground">{snap.reviewStatusLabel}</span>
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2 shrink-0 justify-end">
                            <Button
                              size="sm"
                              variant="secondary"
                              className="gap-1"
                              disabled={snap.lockDisabled}
                              onClick={() => poMonthPanelRef.current?.lockPeriod(snap.poId)}
                            >
                              <Lock className="h-3.5 w-3.5" />
                              ปิดงวดสร้าง Payroll
                            </Button>
                            {!snap.sendHidden ? (
                              <Button
                                size="sm"
                                className="gap-1"
                                disabled={snap.sendDisabled}
                                onClick={() => poMonthPanelRef.current?.openSubmitDialog(snap.poId)}
                              >
                                <Send className="h-3.5 w-3.5" />
                                ส่งอนุมัติ Timesheet เพื่อออกใบวางบิล
                              </Button>
                            ) : null}
                            {currentUser && isSystemAdmin(currentUser) && !snap.unlockHidden ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="gap-1 border-destructive/40 text-destructive hover:bg-destructive/10"
                                disabled={snap.unlockDisabled}
                                onClick={() => poMonthPanelRef.current?.openUnlockDialog(snap.poId)}
                              >
                                <Unlock className="h-3.5 w-3.5" />
                                ปลดล็อก (Admin)
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <div className="rounded-lg border-2 border-orange-400/80 bg-orange-50/50 dark:bg-orange-950/25 dark:border-orange-700/70 px-3 py-3 space-y-3">
                          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-xs font-semibold text-orange-950 dark:text-orange-100">
                                แนบไฟล์ timesheet
                                {snap.isBundle ? (
                                  <> — ชุด PO Active ({snap.poCodesLabel ?? snap.poCode})</>
                                ) : (
                                  <> — {snap.poCode}</>
                                )}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                งวด <span className="font-mono text-foreground">{monthYm}</span>
                                {snap.isBundle ? ' · รวมทั้งชุด PO Active' : ' · ต่อ PO'}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="gap-1 bg-background"
                                disabled={snap.attachDisabled}
                                onClick={() => poMonthPanelRef.current?.openAttachPicker(snap.poId)}
                              >
                                {snap.attachUploading ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ImagePlus className="h-3.5 w-3.5" />
                                )}
                                แนบรูป / PDF
                              </Button>
                              <span className="text-xs text-muted-foreground">
                                สูงสุด 4 ไฟล์
                              </span>
                            </div>
                          </div>
                          {snap.attachments.length > 0 ? (
                            <div className="flex flex-wrap gap-2 pt-1 border-t border-orange-300/50 dark:border-orange-800/50">
                              {snap.attachments.map((att) => (
                                <div key={att.id} className="relative">
                                  {isWaveMonthAttachmentPdf(att) ? (
                                    <a
                                      href={att.downloadUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex h-16 w-16 flex-col items-center justify-center rounded border bg-background text-[9px] hover:bg-muted"
                                    >
                                      <FileText className="h-6 w-6 text-primary" />
                                      <span>PDF</span>
                                    </a>
                                  ) : (
                                    <a href={att.downloadUrl} target="_blank" rel="noopener noreferrer" className="block">
                                      <img
                                        src={att.downloadUrl}
                                        alt={att.fileName}
                                        className="h-16 w-16 rounded border object-cover bg-background"
                                      />
                                    </a>
                                  )}
                                  {!snap.attachDisabled ? (
                                    <button
                                      type="button"
                                      className="absolute -right-1 -top-1 rounded-full bg-destructive p-0.5 text-destructive-foreground shadow"
                                      aria-label="ลบ"
                                      disabled={snap.attachUploading}
                                      onClick={() =>
                                        poMonthPanelRef.current?.removePoAttachment(
                                          snap.isBundle ? (att.sourcePoId ?? snap.anchorPoId ?? snap.poId) : snap.poId,
                                          att.id,
                                          att.storagePath,
                                        )
                                      }
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground border-t border-orange-300/40 pt-2 dark:border-orange-800/40">
                              {snap.isBundle ? 'ยังไม่มีไฟล์แนบสำหรับชุด PO Active นี้' : 'ยังไม่มีไฟล์แนบสำหรับ PO นี้'}
                            </p>
                          )}
                        </div>
                      </div>
                    </Alert>
                  ))
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground py-6 px-4 border border-dashed rounded-lg flex-1">
                เลือก<strong className="text-foreground">ลูกค้า / ชุด PO Active</strong> จากตัวกรองด้านขวาเพื่อดูตารางสรุปและปิดงวด payroll
              </p>
            )}
          </div>
          <div className="lg:col-span-2 min-w-0 flex flex-col">
            <div className="rounded-lg border bg-muted/30 px-4 py-3 space-y-3 flex-1 flex flex-col justify-center">
              {bundleOptions.length > 0 ? (
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold uppercase text-muted-foreground">
                    ลูกค้า / ชุด PO Active
                  </Label>
                  <Select
                    value={effectiveBundleId ?? ''}
                    onValueChange={(key) => {
                      replaceWaveMonthQuery((p) => {
                        p.set('poActiveBundleId', key);
                        p.delete('highlightPo');
                      });
                    }}
                  >
                    <SelectTrigger className="h-10 bg-background">
                      <SelectValue placeholder="เลือกลูกค้า / ชุดสัญญา…" />
                    </SelectTrigger>
                    <SelectContent>
                      {bundleOptions.map((b) => {
                        const name = customerNameById.get(b.customerId) ?? b.customerId;
                        const mode =
                          b.workMode === 'ONSHORE' ? 'Onshore' : b.workMode === 'OFFSHORE' ? 'Offshore' : '';
                        return (
                          <SelectItem key={b.key} value={b.key}>
                            {name}
                            {mode ? ` · ${mode}` : ''}
                            {b.poCodes.length ? ` — PO ${b.poCodes.join(', ')}` : ''}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold uppercase text-muted-foreground">เดือน (ปี-เดือน)</Label>
                <Input
                  type="month"
                  value={monthYm}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!/^\d{4}-\d{2}$/.test(v)) return;
                    replaceWaveMonthQuery((p) => {
                      p.set('month', v);
                      if (effectiveBundleId) {
                        p.set('poActiveBundleId', effectiveBundleId);
                      }
                    });
                  }}
                  className="h-10 font-mono bg-background"
                />
              </div>
            </div>
          </div>
        </div>

        {loading ? (
          <p className="text-center text-muted-foreground py-12">กำลังโหลด…</p>
        ) : (
          <div className="space-y-6">
            {!needsBundlePick ? (
            <Card id="wave-month-timesheet-grid">
              <CardHeader className="space-y-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1 space-y-1">
                    <CardTitle className="text-base">สรุปลงเวลารายเดือน</CardTitle>
                    <CardDescription className="space-y-2">
                      {activeBundleLabel ? (
                        <p className="font-medium text-foreground">{activeBundleLabel}</p>
                      ) : null}
                      {canEditTs && bundleAutoDailyDisabled ? (
                        <p className="text-amber-800 dark:text-amber-200">
                          ลงเวลาอัตโนมัติปิดอยู่ — วันนี้จะไม่ขึ้น W จนกว่าจะเปิดสวิตช์ หรือกด Auto gen
                        </p>
                      ) : null}
                      <p>
                        พบ {sortedWaves.length} Wave สถานะเปิด · แสดงในตาราง {displayWaves.length} Wave
                        {pos != null ? ` · ${scopedPoIdSet.size} PO ในชุดนี้` : ''}
                        · ปิดงวด/แนบไฟล์รวมชุด PO Active ด้านบน
                      </p>
                      <p>
                        แถวต่อพนักงาน — เฉพาะคนที่ช่วงมอบหมายทับเดือนนี้ ·{' '}
                        <strong>รวมชม.</strong> = ชม.ทำงาน (W) · Standby (SB/M1/D1 ตามชม.ฝั่งจ่ายในใบงาน) · OT แยกคอลัมน์ — เซลล์ M1/D1 ไม่โชว์ชม. (คลิกดู) · สัมพันธ์สัญญา · หน้า Mob · รายวัน · วางบิล/payroll
                      </p>
                      {canEditTs && dedupedTableRows.length > 0 ? (
                        <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 space-y-2">
                          <p className="text-xs font-medium text-foreground">
                            ปิดงวดบางส่วน (Phase 1):{' '}
                            {workerClosureLoading
                              ? 'กำลังโหลดสถานะรายคน…'
                              : workerMonthClosureSummaryText(workerClosureRows, dedupedTableRows.length)}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="h-8 gap-1"
                              disabled={partialWorkflowBusy || payrollMonthCommitted}
                              onClick={openCloseDialog}
                              title={
                                payrollMonthCommitted
                                  ? 'งวดนี้ส่งจ่ายแล้ว — ปิดซ้ำไม่ได้ การแก้วันหรือ OT ไปงวดถัดไป'
                                  : 'ปิดงวดจ่ายเงินเดือน ก่อนสร้างสลิป'
                              }
                            >
                              <Lock className="h-3.5 w-3.5" />
                              ปิดงวดจ่าย Payroll
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              className="h-8 gap-1"
                              disabled={partialWorkflowBusy}
                              onClick={openBillingDialog}
                              title="เลือกคนที่ปิดงวดแล้ว ส่งไปรอออกใบแจ้งหนี้ทันที — ไม่รอผู้จัดการ"
                            >
                              <Send className="h-3.5 w-3.5" />
                              ส่งรอออกบิล
                            </Button>
                            {hasPayrollBatchForMonth && existingPayrollBatchId ? (
                              <Button type="button" size="sm" variant="outline" className="h-8 gap-1" asChild>
                                <Link href={`/payroll/batches/${existingPayrollBatchId}`}>
                                  มี Payroll Batch แล้ว
                                </Link>
                              </Button>
                            ) : null}
                          </div>
                          <p className="text-[10px] text-muted-foreground">
                            {payrollMonthCommitted ? (
                              <>
                                งวด payroll นี้ส่งจ่ายแล้ว — ปิดงวดจ่ายซ้ำไม่ได้ การเพิ่มวัน ลดวัน หรือแก้ OT ที่ตารางไปงวดถัดไป
                                {' · '}
                              </>
                            ) : (
                              <>
                                กดปุ่มแล้วเลือกใน popup ว่าจะปิดงวดใคร / ส่งบิลใคร — คนที่ยังไม่เลือกมาทำภายหลังได้
                                {' · '}
                              </>
                            )}
                            <strong className="text-foreground">ปิดงวด</strong> = จ่ายค่าจ้าง ·{' '}
                            <strong className="text-foreground">ส่งรอออกบิล</strong> = วางบิลลูกค้า คนละเส้นทาง
                          </p>
                          {overdueDeferredClosures.length > 0 ? (
                            <Alert variant="destructive" className="py-2">
                              <AlertTitle className="text-sm">
                                รอ timesheet เกิน {DEFERRED_SHIP_TIMESHEET_ALERT_DAYS} วัน ({overdueDeferredClosures.length} คน)
                              </AlertTitle>
                              <AlertDescription className="text-xs space-y-1">
                                {overdueDeferredClosures.slice(0, 8).map((c) => {
                                  const po = pos?.find((p) => p.id === c.poId);
                                  const days = deferredClosureAgeDays(c);
                                  return (
                                    <p key={c.id}>
                                      {c.workerName || c.workerId}
                                      {po?.poCode ? ` · ${po.poCode}` : ''} — รอ {days} วัน
                                    </p>
                                  );
                                })}
                                {overdueDeferredClosures.length > 8 ? (
                                  <p className="text-muted-foreground">… และอีก {overdueDeferredClosures.length - 8} คน</p>
                                ) : null}
                              </AlertDescription>
                            </Alert>
                          ) : null}
                        </div>
                      ) : null}
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                    {canEditTs && showAutoMasterSwitch ? (
                      <div className="flex items-center gap-2 rounded-md border border-muted bg-background/90 px-2.5 py-1.5">
                        <Switch
                          id="wave-month-auto-daily-master"
                          checked={!bundleAutoDailyDisabled}
                          disabled={autoMasterSaving}
                          onCheckedChange={(on) => void handleBundleAutoDailyToggle(on)}
                          aria-label="เปิดหรือปิดการลงเวลารายวันอัตโนมัติ"
                        />
                        <Label
                          htmlFor="wave-month-auto-daily-master"
                          className="text-[10px] font-bold leading-tight cursor-pointer select-none max-w-[9.5rem]"
                        >
                          ลงเวลาอัตโนมัติ
                          <span className="block font-normal text-muted-foreground font-mono text-[9px]">
                            PO Active · Scheduler
                          </span>
                        </Label>
                      </div>
                    ) : null}
                    {canEditTs ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-10 gap-1.5 border-dashed border-primary/25"
                        disabled={autoGenBusy || poActiveAutoDailyEligibleIds.length === 0}
                        onClick={() => void handleWaveMonthAutoGen()}
                        title="เติม W/SB ที่ขาดในช่วงทำงานของคน ACTIVE — ไม่ทับแถวแก้มือ และไม่เติมช่วงรอ remob"
                      >
                        {autoGenBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        Auto gen
                      </Button>
                    ) : null}
                    {dedupedTableRows.length > 0 ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-10 shrink-0 gap-2"
                        disabled={gridPrintBusy}
                        onClick={() => void handlePrintGridTable()}
                      >
                        {gridPrintBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Printer className="h-4 w-4" />
                        )}
                        พิมพ์ตาราง
                      </Button>
                    ) : null}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                {displayWaves.length === 0 ? (
                  <p className="text-center text-muted-foreground py-12 px-4 border-t">
                    ไม่มี Wave ที่เกี่ยวข้องในเดือนนี้ — ไม่มี mobilization ที่พร้อมลงเวลาและทับเดือนที่เลือกสำหรับ PO ที่เปิดอยู่
                  </p>
                ) : dedupedTableRows.length === 0 ? (
                  <p className="text-center text-muted-foreground py-10 px-4">
                    ยังไม่มีแถวในงวดนี้ — ไม่พบ mobilization ที่ผ่านเกณฑ์ลงเวลาและครอบคลุมเดือนนี้ (หรือยังไม่มี Wave ที่เกี่ยวข้อง)
                  </p>
                ) : (
                  <>
                    <Table className="min-w-max text-xs [&_th]:h-auto [&_th]:min-h-0 [&_th]:py-1.5 [&_th]:px-1.5 [&_tbody_td]:py-1.5 [&_tbody_td]:align-middle">
                      <TableHeader>
                        <TableRow className="bg-muted/50">
                          <TableHead className="sticky left-0 z-20 w-[11rem] min-w-[9.5rem] max-w-[13rem] bg-muted/95 font-bold shadow-[2px_0_4px_rgba(0,0,0,0.06)] px-2">
                            พนักงาน / ตำแหน่ง
                          </TableHead>
                          {days.map((d) => (
                            <TableHead key={d} className="px-0.5 text-center w-7 min-w-[1.75rem] font-mono text-[10px]" title={d}>
                              {d.slice(8, 10)}
                            </TableHead>
                          ))}
                          <TableHead
                            className="text-center font-bold min-w-[5.75rem] w-[5.75rem] shrink-0 text-[10px] leading-tight px-2"
                            title="ชม.ทำงาน (เฉพาะวันทำงาน) รวมตามเซลล์ W ในแถวนี้ — ไม่รวม standby"
                          >
                            รวมชม.
                            <br />
                            <span className="font-normal text-muted-foreground">(ทำงาน)</span>
                          </TableHead>
                          <TableHead
                            className="text-center font-bold min-w-[5.75rem] w-[5.75rem] shrink-0 text-[10px] leading-tight px-2"
                            title="ชม. standby (SB/M1/D1) ตาม normalHours ที่ลง — รวมตามเซลล์ในแถวนี้"
                          >
                            รวมชม.
                            <br />
                            <span className="font-normal text-muted-foreground">(Standby)</span>
                          </TableHead>
                          <TableHead
                            className="text-center font-bold min-w-[5.75rem] w-[5.75rem] shrink-0 text-[10px] leading-tight px-2"
                            title="ชม. OT รวมตามเซลล์ในแถวนี้"
                          >
                            รวมชม.
                            <br />
                            <span className="font-normal text-muted-foreground">(OT)</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {dedupedTableRows.map((tr, rowIdx) => {
                          const { wave, po, rw, rosterAssignment } = tr;
                          const isFirstInWave =
                            rowIdx === 0 || dedupedTableRows[rowIdx - 1]!.wave.id !== wave.id;
                          const monthReview = reviewByWaveId.get(wave.id);
                          const waveMobs = eligibleMobsByWaveId.get(wave.id) ?? [];
                          const alternateMobIds = mobAssignments
                            .filter(
                              (m) =>
                                m.workerId === rw.workerId &&
                                m.id !== rosterAssignment.id &&
                                (m.poId || '').trim() === (rosterAssignment.poId || '').trim(),
                            )
                            .map((m) => m.id);
                          const rowWorkerMonthWorkTotal =
                            rowWorkHoursMonthTotalByKey.get(`${wave.id}|${rw.workerId}|${rosterAssignment.id}`) ?? 0;
                          const rowWorkerMonthStandbyTotal =
                            rowStandbyHoursMonthTotalByKey.get(`${wave.id}|${rw.workerId}|${rosterAssignment.id}`) ?? 0;
                          const rowWorkerMonthOtTotal =
                            rowOtHoursMonthTotalByKey.get(`${wave.id}|${rw.workerId}|${rosterAssignment.id}`) ?? 0;
                          const rowClosure =
                            po?.id != null ? workerClosureByKey.get(`${po.id}|${rw.workerId}`) : undefined;
                          const editableGrid =
                            canEditTs && !isRowLockedForWorker(po, monthReview, rw.workerId);
                          return (
                            <TableRow
                              key={`${wave.id}-${rw.workerId}-${rosterAssignment.id}`}
                              id={isFirstInWave ? `wave-month-data-${wave.id}` : undefined}
                            >
                              <TableCell
                                className="sticky left-0 z-10 bg-background shadow-[2px_0_4px_rgba(0,0,0,0.06)] max-w-[13rem] px-2 py-1.5"
                                title={`${rw.name} · ${wave.waveCode?.trim() || wave.id}`}
                              >
                                <div className="flex min-w-0 flex-col gap-0.5">
                                  <span className="truncate text-xs font-medium leading-tight">{rw.name}</span>
                                  <span
                                    className="truncate text-[10px] leading-tight text-foreground/80"
                                    title="ตำแหน่ง"
                                  >
                                    {positionLabelById.get((rosterAssignment.positionId || '').trim()) ||
                                      (rosterAssignment.positionId ? rosterAssignment.positionId : '—')}
                                  </span>
                                  {po?.id ? (
                                    <WorkerMonthClosureCell
                                      closure={rowClosure}
                                      canEdit={canEditTs}
                                      busy={partialWorkflowBusy}
                                      onMarkDeferred={() =>
                                        void handleMarkWorkerDeferred(po.id, rw.workerId, rw.name)
                                      }
                                      onClearDeferred={() =>
                                        void handleClearWorkerDeferred(po.id, rw.workerId, rw.name)
                                      }
                                      onReopenClosure={() =>
                                        void handleReopenWorkerClosure(po.id, rw.workerId, rw.name)
                                      }
                                    />
                                  ) : null}
                                </div>
                              </TableCell>
                              {(() => {
                                const siblingAssignments = mobAssignments.filter((m) => m.workerId === rw.workerId);
                                return days.map((d) => {
                                /** จับคู่แบบเดียวกับ resolve ในเซลล์ — คอลัมน์รวมชม.ใช้ logic เดียวกัน */
                                const tsRaw = resolveTimesheetForWaveMonthCell(
                                  wave.id,
                                  rw.workerId,
                                  d,
                                  rosterAssignment.id,
                                  sheetsByWaveWorker,
                                  monthSheetsForOpenPos,
                                  poTimesheetScopeId(rosterAssignment.poId),
                                  rosterAssignment,
                                  alternateMobIds,
                                );
                                const ts = waveMonthCellTimesheetVisible(rosterAssignment, d, tsRaw)
                                  ? tsRaw
                                  : undefined;
                                const inMobWindow = isYmdEditableForAssignmentTimesheet(rosterAssignment, d, {
                                  hasPersistedTimesheetOnDate: !!ts,
                                  siblingAssignments,
                                });
                                const retroForCell = (() => {
                                  const seen = new Set<string>();
                                  const out: TimesheetRetroAdjustment[] = [];
                                  for (const r of ts ? retroByTimesheetId.get(ts.id) ?? [] : []) {
                                    if (seen.has(r.id)) continue;
                                    seen.add(r.id);
                                    out.push(r);
                                  }
                                  for (const r of retroByCellKey.get(retroCellKey(rosterAssignment.id, d)) ?? []) {
                                    if (seen.has(r.id)) continue;
                                    seen.add(r.id);
                                    out.push(r);
                                  }
                                  return out;
                                })();
                                const cellLabel = timesheetWaveMonthCellDisplayWithRetro(ts, retroForCell);
                                const hasRetro = hasActiveRetroAdjustments(retroForCell);
                                const tsLocked = isTimesheetPayrollLocked(ts);
                                const rowClosed = isRowLockedForWorker(po, monthReview, rw.workerId, d);
                                const cellClickable =
                                  canEditTs &&
                                  (tsLocked || retroOnlyPayrollMonth || rowClosed || editableGrid);
                                return (
                                  <TableCell key={d} className="px-0.5 text-center text-[11px] leading-none">
                                    {!ts && !inMobWindow ? (
                                      <span
                                        className="inline-flex min-h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-sm py-0.5 text-[11px] font-medium text-muted-foreground/40"
                                        title="นอกช่วง mobilization ตามฟิลด์บนเอกสาร — ยังไม่มีบันทึกรายวันที่จับคู่ได้"
                                      >
                                        {' - '}
                                      </span>
                                    ) : ts ? (
                                      <button
                                        type="button"
                                        disabled={!cellClickable}
                                        onClick={() =>
                                          openCellEdit(wave, po, monthReview, rw, d, ts, waveMobs)
                                        }
                                        className={cn(
                                          'inline-flex max-w-full justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                          !cellClickable && 'cursor-not-allowed opacity-60',
                                          cellClickable && 'cursor-pointer hover:opacity-90',
                                        )}
                                        title={
                                          (tsLocked || retroOnlyPayrollMonth || rowClosed
                                            ? `คลิกแก้ไขย้อนหลัง · ${d}`
                                            : editableGrid
                                              ? `คลิกแก้ไข · ${d} · ${ts.eventType} · ${ts.status}`
                                              : `${d} · ${ts.eventType} · ${ts.status}`) +
                                          (ts.eventType === 'work_day' && totalTimesheetOtHours(ts) > 0
                                            ? ` · ${formatTimesheetOtHoursHint(ts)}`
                                            : '') +
                                          (hasRetro
                                            ? retroForCell.some((r) => r.adjustmentKind === 'work_day_reversal')
                                              ? ` · หักคืนวันที่จ่ายแล้ว (${ts.eventType === 'standby_day' ? 'SB†−' : 'W†−'}) — สลิปเดือนนี้ไม่เปลี่ยน`
                                              : ` · แก้ไขย้อนหลัง (+OT ${retroAddedOtHours(retroForCell)} ชม.` +
                                                (sumRetroAddedM1Trips(retroForCell) > 0
                                                  ? ` · M1 +${sumRetroAddedM1Trips(retroForCell)} trip`
                                                  : '') +
                                                ')'
                                            : '') +
                                          (!inMobWindow
                                            ? ' · วันนี้อยู่นอกหน้าต่าง mobilization บนเอกสาร — แสดงตามใบงานที่มีจริง'
                                            : '')
                                        }
                                      >
                                        <span
                                          className={cn(
                                            'inline-flex items-center justify-center rounded-sm border px-1 py-0.5 text-[11px] font-medium leading-none min-w-[1.125rem]',
                                            timesheetEventCellBadgeClasses(ts.eventType, ts.status),
                                            timesheetRetroCellRingClasses(hasRetro),
                                            !inMobWindow && 'ring-1 ring-amber-500/45',
                                          )}
                                        >
                                          {cellLabel}
                                        </span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        title={
                                          retroOnlyPayrollMonth || rowClosed
                                            ? hasRetro
                                              ? `เพิ่มวันทำงานหลังปิด payroll · ${d} · ${cellLabel}`
                                              : `คลิกเพื่อเพิ่มวันทำงานหลังปิด payroll · ${d}`
                                            : editableGrid
                                              ? `เพิ่มรายการ · ${d}`
                                              : undefined
                                        }
                                        disabled={
                                          !(retroOnlyPayrollMonth || rowClosed || editableGrid) || !canEditTs
                                        }
                                        onClick={() =>
                                          openCellEdit(wave, po, monthReview, rw, d, undefined, waveMobs)
                                        }
                                        className={cn(
                                          'inline-flex min-h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-sm py-0.5 font-medium text-[11px] leading-none',
                                          (retroOnlyPayrollMonth || rowClosed || editableGrid) &&
                                            canEditTs &&
                                            'cursor-pointer hover:bg-muted/60 text-muted-foreground/80',
                                          !(retroOnlyPayrollMonth || rowClosed || editableGrid) &&
                                            'cursor-default opacity-45 text-muted-foreground/40',
                                          hasRetro && 'text-foreground',
                                          timesheetRetroCellRingClasses(hasRetro),
                                        )}
                                      >
                                        {hasRetro ? cellLabel : ' - '}
                                      </button>
                                    )}
                                  </TableCell>
                                );
                              });
                              })()}
                              <TableCell
                                className="text-center font-bold tabular-nums text-xs min-w-[5.75rem] w-[5.75rem] shrink-0 px-2 py-1.5"
                                title="ชม.ทำงานรวมในแถวนี้ (ไม่รวม standby)"
                              >
                                {rowWorkerMonthWorkTotal}
                              </TableCell>
                              <TableCell
                                className="text-center font-bold tabular-nums text-xs min-w-[5.75rem] w-[5.75rem] shrink-0 px-2 py-1.5 text-sky-800"
                                title="ชม. standby (SB/M1/D1) ตาม normalHours ที่ลง — รวมในแถวนี้"
                              >
                                {rowWorkerMonthStandbyTotal}
                              </TableCell>
                              <TableCell
                                className="text-center font-bold tabular-nums text-xs min-w-[5.75rem] w-[5.75rem] shrink-0 px-2 py-1.5 text-amber-800"
                                title="ชม. OT รวมในแถวนี้"
                              >
                                {rowWorkerMonthOtTotal > 0 ? rowWorkerMonthOtTotal : '—'}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                    <div className="border-t px-4 py-3 text-xs text-muted-foreground space-y-1">
                      <p>
                        <strong>คีย์:</strong> PM Premob · BF Brief · MO Mob · DM Demob · SB Standby · W ทำงาน · <strong>W+5</strong> = ทำงาน + OT 5 ชม. ·{' '}
                        <strong>PM / MO / DM / SB</strong> = ไม่ติดชม.บนเซลล์ (คลิกดูรายละเอียด — บิล/จ่ายอาจคนละชม.) ·{' '}
                        ฐานแพ็กสัญญา OFF 12 / ON 8 ·{' '}
                        <strong>†</strong> = มีแก้ไขย้อนหลัง (วงแหวนแดง) · <strong>W†</strong> = เพิ่มวันทำงานหลังปิด payroll (ชั่วโมงรวมของงวดเดิมไม่เปลี่ยน) ·{' '}
                        <strong>W†− / SB†−</strong> = หักคืนวันทำงานหรือ Standby ที่จ่ายแล้ว ในสลิปปกติงวดถัดไป · เซลล์ «-» = ยังไม่มีบันทึก —{' '}
                        <strong className="text-emerald-700">เขียว</strong>=ทำงาน{' '}
                        <strong className="text-sky-700">ฟ้า</strong>=สแตนด์บาย{' '}
                        <strong className="text-violet-700">ม่วง</strong>=เดินทาง{' '}
                        <strong className="text-orange-700">ส้ม</strong>=Mob/Demob (ดู tooltip)
                        {retroOnlyPayrollMonth ? (
                          <>
                            {' '}
                            · <strong className="text-red-700">งวด payroll ปิดแล้ว</strong> — คลิกช่องว่างเพื่อเพิ่มวันทำงาน หรือคลิกวันที่จ่ายแล้วเพื่อหักคืน / แก้ OT (สลิปเดือนนี้ไม่ถูกคำนวณใหม่)
                          </>
                        ) : null}
                      </p>
                      <p>
                        <strong>ขอบสถานะ:</strong> วงแหวน <span className="text-amber-600">เหลืองทองหนา</span> = DRAFT —
                        วงบางเทา = ส่งอนุมัติ Timesheet แล้ว / อื่นๆ
                      </p>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
            ) : null}
          </div>
        )}
      </div>

      <Dialog
        open={!!cellEdit}
        onOpenChange={(open) => {
          if (!open && !savingCell) {
            setCellSaveAwaitingConfirm(false);
            setCellEdit(null);
          }
        }}
      >
        <DialogContent className="flex max-h-[min(90vh,40rem)] w-[calc(100vw-1.5rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:w-full">
          <DialogHeader className="shrink-0 space-y-1 border-b px-5 py-4 text-left">
            <DialogTitle>แก้ไขลงเวลารายวัน</DialogTitle>
            <DialogDescription>
              {cellEdit
                ? `${cellEdit.workerName} · Wave ${cellEdit.wave.waveCode ?? ''}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {cellEdit ? (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {cellSaveAwaitingConfirm ? (
                <Alert className="border-amber-200/80 bg-amber-50/80 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <AlertTitle className="text-sm">ยืนยันการบันทึก</AlertTitle>
                  <AlertDescription className="text-xs sm:text-sm">
                    ต้องการบันทึกการแก้ไขลงเวลารายวันนี้ใช่หรือไม่? ถ้ามี daily timesheet เดิมสำหรับคน วัน
                    และการมอบหมายนี้แล้ว ระบบจะอัปเดตทับตามค่าที่คุณเลือก
                  </AlertDescription>
                </Alert>
              ) : null}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wm-edit-date">วันที่ (ในเดือนที่เลือก)</Label>
                  <Input
                    id="wm-edit-date"
                    type="date"
                    min={`${monthYm}-01`}
                    max={lastDayOfCalendarMonth(monthYm)}
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    disabled={savingCell || cellSaveAwaitingConfirm}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>ประเภทวัน</Label>
                  <Select
                    value={editEvent}
                    onValueChange={(v) => setEditEvent(v as WaveMonthEventSelectValue)}
                    disabled={savingCell || cellSaveAwaitingConfirm}
                  >
                    <SelectTrigger className="h-10">
                      <SelectValue placeholder="เลือกประเภท" />
                    </SelectTrigger>
                    <SelectContent>
                      {EVENT_TYPE_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                      <SelectItem value={WAVE_MONTH_EVENT_CLEAR}>ว่าง (ล้างช่อง)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {editEvent === WAVE_MONTH_EVENT_CLEAR ? (
                <Alert>
                  <AlertTitle className="text-sm">ล้างช่องวันนี้</AlertTitle>
                  <AlertDescription className="text-xs sm:text-sm">
                    บันทึกแล้วจะลบใบงานของวันนี้ — เซลล์บนตารางรายเดือนจะกลับเป็น « - » (เหมือนหน้าลงรายวัน)
                  </AlertDescription>
                </Alert>
              ) : editEvent === 'mobilization_day' ||
              editEvent === 'demobilization_day' ||
              editEvent === 'standby_day' ||
              editEvent === PREMOB_BOARD_EVENT ? (
                <div className="space-y-2 rounded-md border p-3">
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between">
                    <p className="text-xs font-medium text-foreground">
                      แยกค่าเงิน — วางบิลลูกค้า / จ่ายลูกจ้าง
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      ตัวอย่าง: บิล <strong>M1 ตามสัญญา</strong> · จ่าย <strong>SB 8 ชม.</strong>
                    </p>
                  </div>
                  <MobDayChargeSideEditors
                    billing={editBillingCharge}
                    payroll={editPayrollCharge}
                    onBillingChange={setEditBillingCharge}
                    onPayrollChange={setEditPayrollCharge}
                    packageHours={defaultPackageHoursForWorkMode(cellEdit.assignment?.workMode)}
                    disabled={savingCell || cellSaveAwaitingConfirm}
                    previewRates={monthCellPreviewRates}
                    includeD1
                    layout="grid"
                    compact
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="wm-edit-hours">ชั่วโมงปกติ (0–24)</Label>
                    <Input
                      id="wm-edit-hours"
                      type="number"
                      min={0}
                      max={24}
                      step={0.5}
                      value={editHours}
                      onChange={(e) => setEditHours(Number(e.target.value))}
                      disabled={savingCell || cellSaveAwaitingConfirm || editEvent === 'unpaid_leave'}
                    />
                    {editEvent === 'unpaid_leave' ? (
                      <p className="text-xs text-muted-foreground">ลาไม่รับค่าจ้าง — ชั่วโมงจะถูกตั้งเป็น 0</p>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wm-edit-ot-hours">OT ชม. (0–24)</Label>
                    <OtHoursAndTierFields
                      hoursId="wm-edit-ot-hours"
                      hours={editOtHours}
                      onHoursChange={setEditOtHours}
                      tier={editOtTier}
                      onTierChange={setEditOtTier}
                      disabled={
                        savingCell ||
                        cellSaveAwaitingConfirm ||
                        editEvent === 'unpaid_leave' ||
                        editEvent !== 'work_day'
                      }
                    />
                    {editEvent !== 'work_day' ? (
                      <p className="text-xs text-muted-foreground">OT ใช้ได้เฉพาะวันทำงาน</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        เลือก OT1.5 / OT2 / OT3 ตามสัญญา — ใช้ตอนออกใบแจ้งหนี้ (ขาย) และทำ payroll (ต้นทุน)
                      </p>
                    )}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="wm-edit-remark">หมายเหตุ (ถ้ามี)</Label>
                <Textarea
                  id="wm-edit-remark"
                  rows={2}
                  value={editRemark}
                  onChange={(e) => setEditRemark(e.target.value)}
                  disabled={savingCell || cellSaveAwaitingConfirm}
                  placeholder="เช่น แก้วันผิด / สาเหตุลา"
                  className="min-h-[2.75rem] resize-y"
                />
              </div>
            </div>
          ) : null}
          <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3 sm:gap-2 flex-wrap">
            {savingCell ? (
              <span className="mr-auto flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                กำลังบันทึก…
              </span>
            ) : null}
            {!cellSaveAwaitingConfirm ? (
              <>
                <Button type="button" variant="outline" disabled={savingCell} onClick={() => setCellEdit(null)}>
                  ยกเลิก
                </Button>
                <Button
                  type="button"
                  disabled={savingCell || !cellEdit}
                  onClick={() => setCellSaveAwaitingConfirm(true)}
                >
                  บันทึก
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={savingCell}
                  onClick={() => setCellSaveAwaitingConfirm(false)}
                >
                  กลับไปแก้ไข
                </Button>
                <Button
                  type="button"
                  disabled={savingCell || !cellEdit}
                  onClick={() => void performSaveCellEdit()}
                >
                  ยืนยันบันทึก
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!retroEdit} onOpenChange={(open) => !open && setRetroEdit(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {workDayRetroMode === 'add'
                ? 'เพิ่มวันทำงานหลังปิด payroll'
                : workDayRetroMode === 'reverse'
                  ? retroEdit?.timesheet.eventType === 'standby_day'
                    ? 'หักคืน Standby ที่จ่ายไปแล้ว'
                    : 'หักคืนวันทำงานที่จ่ายไปแล้ว'
                  : 'แก้ไขย้อนหลัง (งวดปิด / ใบงานล็อค)'}
            </DialogTitle>
            <DialogDescription>
              {workDayRetroMode === 'add'
                ? 'ใบงานเดือนนี้ไม่ถูกแก้ สลิปที่จ่ายแล้วไม่ถูกคำนวณใหม่ วันทำงานนี้ไปจ่ายในงวดตกเบิกที่เลือก เป็นบรรทัดคนละรายการกับ OT'
                : workDayRetroMode === 'reverse'
                  ? 'ใบงานและสลิปเดือนนี้คงเดิม ยอดหักเท่ากับที่ล็อกไว้ในสลิปวันนั้น และไปหักในสลิปเงินเดือนปกติของงวดที่เลือก ไม่เข้าก้อนตกเบิก OT'
                  : 'แก้ OT / M1 / D1 / standby แบบเดิม — แสดงบนตารางพร้อม † และจ่ายในงวดตกเบิกที่เลือก'}
            </DialogDescription>
          </DialogHeader>
          {retroEdit ? (
            <div className="space-y-4 text-sm">
              <div className="rounded-md border bg-muted/40 px-3 py-2 space-y-1">
                <p>
                  <span className="text-muted-foreground">พนักงาน:</span>{' '}
                  <strong>{retroEdit.workerName}</strong>
                </p>
                <p>
                  <span className="text-muted-foreground">วันที่:</span>{' '}
                  <strong>{retroEdit.timesheet.date}</strong>
                  {retroEdit.persisted && isTimesheetPayrollLocked(retroEdit.timesheet) ? (
                    <> · <span className="text-amber-800">LOCKED</span></>
                  ) : !retroEdit.persisted ? (
                    <> · <span className="text-red-800">payroll ปิดแล้ว · ยังไม่มีใบงานวันนี้</span></>
                  ) : retroOnlyPayrollMonth ? (
                    <> · <span className="text-red-800">payroll ปิดแล้ว</span></>
                  ) : null}
                </p>
              </div>
              {retroEdit.persisted &&
              (isTimesheetPayrollLocked(retroEdit.timesheet) || retroOnlyPayrollMonth) &&
              (retroEdit.timesheet.eventType === 'work_day' ||
                retroEdit.timesheet.eventType === 'standby_day') ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={workDayRetroMode === 'ot' ? 'default' : 'outline'}
                    onClick={() => setWorkDayRetroMode('ot')}
                    disabled={retroSaving}
                  >
                    {retroEdit.timesheet.eventType === 'standby_day' ? 'แก้ Standby' : 'แก้ OT'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={workDayRetroMode === 'reverse' ? 'default' : 'outline'}
                    onClick={() => setWorkDayRetroMode('reverse')}
                    disabled={retroSaving}
                  >
                    หักคืนวันนี้
                  </Button>
                </div>
              ) : null}
              {workDayRetroMode === 'add' ? (
                <Alert>
                  <AlertTitle className="text-sm">เพิ่มหนึ่งวันทำงาน</AlertTitle>
                  <AlertDescription className="text-xs leading-relaxed">
                    ช่องบนตารางเดือนที่ปิดจะขึ้น W† ชั่วโมงรวมของงวดที่จ่ายแล้วยังเป็นยอดเดิม
                    ยอดนี้ใช้ค่าแรงของวันที่นี้ และไปอยู่ในงวดตกเบิก ไม่ปนบรรทัด OT
                  </AlertDescription>
                </Alert>
              ) : null}
              {workDayRetroMode === 'reverse' ? (
                <Alert>
                  <AlertTitle className="text-sm">หักวันที่จ่ายไปแล้ว</AlertTitle>
                  <AlertDescription className="text-xs leading-relaxed">
                    ช่องนี้ยังเป็น {retroEdit.timesheet.eventType === 'standby_day' ? 'SB' : 'W'} ตามสลิปเดิม และมีเครื่องหมาย †− ยอดหักเท่ากับที่ล็อกไว้ในวันนั้น
                    ไปหักในสลิปเงินเดือนปกติของงวดที่เลือก ถ้าสุทธิของงวดนั้นไม่พอ รายการนี้จะค้างไว้จนกว่าจะมีงวดที่หักได้
                  </AlertDescription>
                </Alert>
              ) : null}
              {workDayRetroMode === 'ot' ? (
              <>
              <div className="space-y-1.5">
                <Label>ประเภทวัน</Label>
                <Select
                  value={retroEvent}
                  onValueChange={(v) => onRetroEventChange(v as WaveMonthEventSelectValue)}
                  disabled={retroSaving || (isTimesheetPayrollLocked(retroEdit.timesheet) && retroEdit.persisted)}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue placeholder="เลือกประเภท" />
                  </SelectTrigger>
                  <SelectContent>
                    {EVENT_TYPE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                    {!(isTimesheetPayrollLocked(retroEdit.timesheet) && retroEdit.persisted) ? (
                      <SelectItem value={WAVE_MONTH_EVENT_CLEAR}>ว่าง (ล้างช่อง)</SelectItem>
                    ) : null}
                  </SelectContent>
                </Select>
                {isTimesheetPayrollLocked(retroEdit.timesheet) && retroEdit.persisted ? (
                  <p className="text-xs text-muted-foreground">
                    ใบงาน LOCKED — เปลี่ยนประเภทวันไม่ได้จนกว่าจะลบชุดจ่าย
                  </p>
                ) : null}
              </div>
              {retroEvent === WAVE_MONTH_EVENT_CLEAR ? (
                <Alert>
                  <AlertTitle className="text-sm">ล้างช่องวันนี้</AlertTitle>
                  <AlertDescription className="text-xs sm:text-sm">
                    บันทึกแล้วจะลบใบงานและยกเลิกรายการแก้ไขย้อนหลังที่ยังรอจ่าย — เซลล์จะกลับเป็น « - »
                  </AlertDescription>
                </Alert>
              ) : retroEvent === 'work_day' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="retro-ot">OT ชม. ที่ต้องการ (0–24)</Label>
                    <OtHoursAndTierFields
                      hoursId="retro-ot"
                      hours={retroAddedOt}
                      onHoursChange={setRetroAddedOt}
                      tier={retroOtTier}
                      onTierChange={setRetroOtTier}
                      disabled={retroSaving}
                    />
                    <p className="text-xs text-muted-foreground">
                      {isTimesheetPayrollLocked(retroEdit.timesheet) ? (
                        <>
                          ของเดิมในสลิป: {formatTimesheetOtHoursHint(retroEdit.timesheet)}
                          {retroEdit.approvedOtHours > 0
                            ? ` · รอจ่าย (แก้ไขย้อนหลัง): ${retroEdit.approvedOtHours} ชม. ${timesheetOtTierLabel(retroEdit.pendingOtTier)}`
                            : ''}
                          {retroEdit.appliedOtHours > 0
                            ? ` · จ่ายแล้วจากแก้ไขย้อนหลัง: ${retroEdit.appliedOtHours} ชม.`
                            : ''}{' '}
                          — ใส่จำนวน <strong>รวม</strong> ที่ต้องการให้แสดง (เช่น 4 = W+4 ไม่ใช่บวกเพิ่ม) แล้วเลือก OT1.5 / OT2 / OT3 ตามสัญญา
                        </>
                      ) : (
                        <>
                          ใบงานยังไม่ LOCKED: OT บนใบงาน {formatTimesheetOtHoursHint(retroEdit.timesheet)}
                          {retroEdit.approvedOtHours > 0
                            ? ` · รอจ่ายอยู่แล้ว ${retroEdit.approvedOtHours} ชม.`
                            : ''}{' '}
                          — ใส่จำนวน <strong>รวม</strong> ที่ต้องการ แล้วเลือกอัตรา — ระบบจะแทนที่รายการรอจ่ายเดิม และย้าย OT ออกจากใบงาน
                        </>
                      )}
                    </p>
                  </div>
              ) : retroEvent === 'mobilization_day' ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="retro-m1">M1 trip ที่เพิ่ม</Label>
                    <Input
                      id="retro-m1"
                      type="number"
                      min={0}
                      max={5}
                      step={1}
                      value={retroAddedM1Trips}
                      onChange={(e) => setRetroAddedM1Trips(Number(e.target.value))}
                      disabled={retroSaving}
                    />
                    <p className="text-xs text-muted-foreground">
                      คิดตามอัตรา <strong>OFF M1 (ต้นทุน/trip)</strong> ในตารางสัญญา — ใช้เมื่อเพิ่ม/แก้ M1 หลังปิด payroll
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="retro-sb-m1">ชม. M1 เพิ่ม (ถ้ามี — 0–24)</Label>
                    <Input
                      id="retro-sb-m1"
                      type="number"
                      min={0}
                      max={24}
                      step={0.5}
                      value={retroAddedStandby}
                      onChange={(e) => setRetroAddedStandby(Number(e.target.value))}
                      disabled={retroSaving}
                    />
                  </div>
                </div>
              ) : retroEvent === 'demobilization_day' ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="retro-d1">D1 trip ที่เพิ่ม</Label>
                    <Input
                      id="retro-d1"
                      type="number"
                      min={0}
                      max={5}
                      step={1}
                      value={retroAddedD1Trips}
                      onChange={(e) => setRetroAddedD1Trips(Number(e.target.value))}
                      disabled={retroSaving}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="retro-sb-d1">ชม. D1 เพิ่ม (ถ้ามี — 0–24)</Label>
                    <Input
                      id="retro-sb-d1"
                      type="number"
                      min={0}
                      max={24}
                      step={0.5}
                      value={retroAddedStandby}
                      onChange={(e) => setRetroAddedStandby(Number(e.target.value))}
                      disabled={retroSaving}
                    />
                  </div>
                </div>
              ) : retroEvent === 'standby_day' || retroEvent === PREMOB_BOARD_EVENT ? (
                <div className="space-y-1.5">
                  <Label htmlFor="retro-sb">Standby ชม. ที่เพิ่ม (0–24)</Label>
                  <Input
                    id="retro-sb"
                    type="number"
                    min={0}
                    max={24}
                    step={0.5}
                    value={retroAddedStandby}
                    onChange={(e) => setRetroAddedStandby(Number(e.target.value))}
                    disabled={retroSaving}
                  />
                </div>
              ) : retroEvent === 'unpaid_leave' || retroEvent === 'travel_day' ? (
                <p className="text-xs text-muted-foreground rounded-md border px-3 py-2">
                  ประเภทนี้ไม่มียอด OT/standby เพิ่ม — บันทึกเพื่อเปลี่ยนประเภทวันบนตาราง
                </p>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="retro-sb">Standby/M1/D1 ชม. ที่เพิ่ม (0–24)</Label>
                  <Input
                    id="retro-sb"
                    type="number"
                    min={0}
                    max={24}
                    step={0.5}
                    value={retroAddedStandby}
                    onChange={(e) => setRetroAddedStandby(Number(e.target.value))}
                    disabled={retroSaving}
                  />
                </div>
              )}
              </>
              ) : null}
              {workDayRetroMode !== 'ot' || retroEvent !== WAVE_MONTH_EVENT_CLEAR ? (
              <div className="space-y-1.5">
                <Label htmlFor="retro-apply-ym">
                  {workDayRetroMode === 'reverse' ? 'หักในสลิปงวด' : 'จ่ายในงวด payroll'}
                </Label>
                <Input
                  id="retro-apply-ym"
                  type="month"
                  min={payrollMonthCommitted ? defaultApplyPayrollYmAfter(monthYm) : undefined}
                  value={retroApplyYm}
                  onChange={(e) => setRetroApplyYm(e.target.value)}
                  disabled={retroSaving}
                />
                <p className="text-[11px] text-muted-foreground leading-snug">
                  {payrollMonthCommitted ? (
                    <>
                      งวด {monthYm} ส่งจ่ายแล้ว — รายการนี้ไปงวด {defaultApplyPayrollYmAfter(monthYm)} ไม่ย้อนเข้าสลิปที่จ่ายแล้ว
                    </>
                  ) : workDayRetroMode === 'reverse' ? (
                    <>
                      หักในสลิปเงินเดือนปกติของงวดที่เลือก ไม่เข้าตกเบิก OT ถ้าสุทธิของงวดนั้นไม่พอทั้งก้อน รายการจะค้างไว้จนกว่าจะสร้างสลิปงวดนั้นแล้วหักได้
                    </>
                  ) : workDayRetroMode === 'add' ? (
                    <>
                      จ่ายเป็นบรรทัด «ค่าแรงตกเบิก 1 วัน» ในงวดตกเบิก ไม่ปนกับ OT
                      {hasPayrollBatchForMonth
                        ? ' ค่าเริ่มต้นคืองวดนี้ — เลื่อนเดือนได้ที่ช่องนี้'
                        : ` ค่าเริ่มต้นคือเดือนถัดไป — ถ้าจะจ่ายในงวด ${monthYm} ให้เลือกที่ช่องนี้`}
                    </>
                  ) : hasPayrollBatchForMonth ? (
                    <>
                      มีงวดจ่ายเดือนนี้แล้ว — ค่าเริ่มต้นคือจ่ายในงวดเดียวกัน (สร้าง{' '}
                      <strong>ตกเบิก</strong> เดือน {monthYm}) ถ้าจะเลื่อนไปเดือนถัดไปให้เปลี่ยนที่ช่องนี้
                    </>
                  ) : (
                    <>
                      ยังไม่มีงวดจ่ายเดือนนี้ — ค่าเริ่มต้นคือเดือนถัดไป ถ้าจะจ่ายในงวดตกเบิกเดือน{' '}
                      {monthYm} ให้เลือก {monthYm} ที่ช่องนี้ก่อนบันทึก
                    </>
                  )}
                </p>
              </div>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="retro-reason">เหตุผล (บังคับ)</Label>
                <Textarea
                  id="retro-reason"
                  rows={2}
                  value={retroReason}
                  onChange={(e) => setRetroReason(e.target.value)}
                  disabled={retroSaving}
                  placeholder={
                    workDayRetroMode === 'add'
                      ? 'เช่น ลืมลงวันทำงานก่อนปิด payroll'
                      : workDayRetroMode === 'reverse'
                        ? 'เช่น วันนี้งานจบแล้ว แต่สลิปจ่ายไปแล้ว'
                        : 'เช่น OT 29–31 พ.ค. ลืมลงก่อนปิด payroll'
                  }
                />
              </div>
              {workDayRetroMode !== 'ot' || retroEvent !== WAVE_MONTH_EVENT_CLEAR ? (
              <div className={`rounded-md border px-3 py-2 text-sm ${workDayRetroMode === 'reverse' ? 'border-amber-200 bg-amber-50/80' : 'border-emerald-200 bg-emerald-50/80'}`}>
                  <span className="text-muted-foreground">
                  {workDayRetroMode === 'reverse' ? 'ยอดหักคืน' : workDayRetroMode === 'add' ? 'ยอดตกเบิกวันทำงาน' : 'ยอดจ่ายเพิ่ม'}
                  {workDayRetroMode === 'ot' && retroEvent === 'work_day' && retroOtPayHours > 0
                    ? ` (${timesheetOtTierLabel(retroOtTier)} ${retroOtPayHours} ชม. ที่รอจ่ายใหม่)`
                    : ''}
                  {workDayRetroMode === 'ot'
                    ? retroPayRateSource === 'worker_custom'
                      ? ' (จากฐานทะเบียนลูกจ้าง): '
                      : ' (จากตารางอัตรา): '
                    : ': '}
                </span>
                {retroPayPreviewLoading ? (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> กำลังคำนวณ…
                  </span>
                ) : workDayRetroMode === 'ot' && retroPayMissing.length > 0 ? (
                  <span className="text-amber-900 font-medium">— ยังใส่อัตราไม่ครบ</span>
                ) : retroPayPreview != null && retroPayPreview > 0 ? (
                  <strong className={workDayRetroMode === 'reverse' ? 'text-amber-950 font-mono tabular-nums' : 'text-emerald-900 font-mono tabular-nums'}>
                    ฿{retroPayPreview.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                ) : (
                  <span className="text-muted-foreground">
                    {workDayRetroMode === 'ot' ? '— กรอกชม. OT/standby เพื่อคำนวณ' : '— คำนวณยอดวันนี้ไม่ได้'}
                  </span>
                )}
                <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                  {workDayRetroMode === 'reverse' ? (
                    <>ยอดนี้คือที่ล็อกไว้ในสลิปวันนั้น ไม่ได้คำนวณเรทใหม่</>
                  ) : workDayRetroMode === 'add' ? (
                    <>ค่าแรงหนึ่งวันทำงานของวันที่นี้ ตามแพ็กและเรทที่ใช้ในวันนั้น</>
                  ) : retroPayRateSource === 'worker_custom' ? (
                    <>
                      ยึดฐานออฟชอร์/ออนชอร์จากหน้าลูกจ้าง · อัตรา OT ตามที่เลือก (OT1.5 / OT2 / OT3)
                    </>
                  ) : (
                    <>
                      ดึงจากตารางอัตราสัญญา ฝั่ง <strong>ต้นทุน (Cost)</strong> ตามอัตราที่เลือก — เช่น OFF OT1.5/OT2/OT3, OFF M1/trip
                    </>
                  )}
                </p>
              </div>
              ) : null}
              {retroEvent !== WAVE_MONTH_EVENT_CLEAR && retroPayMissing.length > 0 ? (
                <Alert variant="destructive" className="border-amber-300 bg-amber-50 text-amber-950">
                  <AlertTitle className="text-sm">ยังไม่ได้ใส่อัตราในตารางสัญญา</AlertTitle>
                  <AlertDescription className="text-xs space-y-2">
                    <ul className="list-disc pl-4">
                      {retroPayMissing.map((m, i) => (
                        <li key={i}>{m.fieldLabel}</li>
                      ))}
                    </ul>
                    <p>
                      เปิดสัญญา → สลับเป็น <strong>ต้นทุน (Cost)</strong> → กรอกช่องที่ขาด (ไม่ใช่แท็บราคาขาย)
                      {retroPayContractId ? (
                        <>
                          {' '}
                          <Link
                            href={retroContractRatesUrl(retroPayContractId)}
                            className="font-medium underline"
                            target="_blank"
                          >
                            ไปตารางอัตราสัญญา
                          </Link>
                        </>
                      ) : null}
                    </p>
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={retroSaving} onClick={() => setRetroEdit(null)}>
              ยกเลิก
            </Button>
            <Button
              type="button"
              disabled={
                retroSaving ||
                !retroEdit ||
                !retroReason.trim() ||
                (workDayRetroMode !== 'ot'
                  ? retroPayPreviewLoading || retroPayPreview == null || retroPayPreview <= 0
                  : false) ||
                (workDayRetroMode === 'ot' &&
                  retroEvent !== WAVE_MONTH_EVENT_CLEAR &&
                  (retroPayMissing.length > 0 ||
                    (() => {
                      if (retroEvent === 'work_day') {
                        const target = Math.max(0, Number(retroAddedOt) || 0);
                        const changing =
                          Math.abs(target - (Number(retroEdit.displayOtHours) || 0)) > 0.001 ||
                          (Number(retroEdit.approvedOtHours) || 0) > 0;
                        if (!changing && target <= 0) return true;
                        if (retroOtPayHours > 0) {
                          return (
                            retroPayPreviewLoading ||
                            retroPayPreview == null ||
                            retroPayPreview <= 0
                          );
                        }
                        /** ลด/เคลียร์ OT รอจ่าย — ไม่ต้องมียอดจ่ายใหม่ */
                        return (
                          (Number(retroEdit.approvedOtHours) || 0) <= 0 &&
                          target === (Number(retroEdit.displayOtHours) || 0)
                        );
                      }
                      const originalEv =
                        (retroEdit.timesheet.eventType as RateConditionEventType) || 'work_day';
                      const typeChanged = retroEvent !== originalEv;
                      if (typeChanged) return false;
                      const hasDelta =
                        retroAddedStandby > 0 ||
                        retroAddedM1Trips > 0 ||
                        retroAddedD1Trips > 0;
                      return (
                        !hasDelta ||
                        (hasDelta &&
                          (retroPayPreviewLoading ||
                            retroPayPreview == null ||
                            retroPayPreview <= 0))
                      );
                    })()))
              }
              onClick={() => void performSaveRetroEdit()}
            >
              {retroSaving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {workDayRetroMode === 'add'
                ? 'บันทึกเพิ่มวันทำงาน'
                : workDayRetroMode === 'reverse'
                  ? 'บันทึกหักคืนวันนี้'
                  : retroEvent === WAVE_MONTH_EVENT_CLEAR
                    ? 'ยืนยันล้างช่อง'
                    : 'บันทึกแก้ไขย้อนหลัง'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closeDialogOpen} onOpenChange={setCloseDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>ปิดงวดจ่าย Payroll</DialogTitle>
            <DialogDescription>
              เลือกคนที่จะปิดงวดส่งคำนวณจ่ายเงินเดือนในรอบนี้ — คนที่ยังไม่เลือกมาปิดภายหลังได้ ระบบเสนอช่วงวันที่จากใบงานที่ยังไม่ปิด
              (แก้เป็นช่วงสั้นกว่าได้ เช่น 1–10 แล้ว 11–12 ไปปิดรอบถัดไป)
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">
                เลือกคนงาน ({closeSelected.size}/{closePicks.length} คน)
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => setCloseSelected(new Set(closePicks.map((p) => p.key)))}
                >
                  เลือกทั้งหมด
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setCloseSelected(new Set())}>
                  ไม่เลือก
                </Button>
              </div>
            </div>
            <div className="max-h-52 overflow-y-auto rounded-md border">
              {closePicks.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">ไม่มีวันทำงานที่ยังไม่ปิดงวดในเดือนนี้</p>
              ) : (
                closePicks.map((p) => (
                  <label key={p.key} className="flex cursor-pointer items-start gap-2 border-b px-3 py-2 last:border-b-0">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={closeSelected.has(p.key)}
                      onChange={(e) => {
                        setCloseSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(p.key);
                          else next.delete(p.key);
                          return next;
                        });
                      }}
                    />
                    <span className="min-w-0 text-sm">
                      <span className="font-medium">{p.name}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        ({p.openDates.length} วัน · {p.poCode})
                      </span>
                    </span>
                  </label>
                ))
              )}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">ช่วงวันที่ปิดงวด</p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7"
                  onClick={() => {
                    const source =
                      closeSelected.size > 0 ? closePicks.filter((p) => closeSelected.has(p.key)) : closePicks;
                    setCloseRanges(suggestContiguousYmdRanges(source.flatMap((p) => p.openDates)));
                  }}
                >
                  ใช้ช่วงที่ระบบเสนอ
                </Button>
              </div>
              {closeRanges.length === 0 ? (
                <p className="text-xs text-muted-foreground">ยังไม่มีช่วง — กดใช้ช่วงที่ระบบเสนอ หรือเพิ่มช่วง</p>
              ) : (
                closeRanges.map((r, i) => (
                  <div key={`${r.startYmd}-${r.endYmd}-${i}`} className="flex items-center gap-2">
                    <Input
                      type="date"
                      value={r.startYmd}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCloseRanges((prev) => prev.map((row, idx) => (idx === i ? { ...row, startYmd: v } : row)));
                      }}
                      className="h-9"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="date"
                      value={r.endYmd}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCloseRanges((prev) => prev.map((row, idx) => (idx === i ? { ...row, endYmd: v } : row)));
                      }}
                      className="h-9"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-9 px-2"
                      onClick={() => setCloseRanges((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      ลบ
                    </Button>
                  </div>
                ))
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                onClick={() => setCloseRanges((prev) => [...prev, { startYmd: '', endYmd: '' }])}
              >
                เพิ่มช่วง
              </Button>
              <p className="text-[11px] text-muted-foreground">
                ถัดไปถ้ามีงานวันที่เว้นว่าง ระบบจะแยกช่วงให้ เช่น 11–12 และ 18–30 ไม่รวมวันที่ไม่มีงาน
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCloseDialogOpen(false)}>
              ยกเลิก
            </Button>
            <Button
              type="button"
              disabled={partialWorkflowBusy || closeSelected.size === 0}
              onClick={() => void handlePartialCloseSelected()}
            >
              {partialWorkflowBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {closeSelected.size === 0 ? 'เลือกคนงานก่อน' : `ปิดงวด ${closeSelected.size} คน`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={billingDialogOpen} onOpenChange={setBillingDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>ส่งรอออกบิล</DialogTitle>
            <DialogDescription>
              คนที่ demob แล้วและยังไม่มีใบแจ้งหนี้ ชื่อชุดนี้ไปโผล่ที่หน้าสร้างใบแจ้งหนี้ของเดือนนี้โดยไม่ต้องกดส่ง
              กดส่งได้ถ้าต้องการทำเครื่องหมายไว้ก่อน สร้างใบจากรายชื่อนี้ได้เลย
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">
                เลือกคนงาน ({billingSelected.size}/{billingPicks.length} คน)
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => setBillingSelected(new Set(billingPicks.map((p) => p.key)))}
                >
                  เลือกทั้งหมด
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7"
                  onClick={() => setBillingSelected(new Set())}
                >
                  ไม่เลือก
                </Button>
              </div>
            </div>
            <div className="max-h-64 overflow-y-auto rounded-md border">
              {billingPicks.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  เดือนนี้ยังไม่มีคนที่ demob แล้วและยังไม่วางบิล — เปิดเดือนที่มีวัน demob
                  หรือเดือนถัดไปถ้ายังไม่ได้ออกใบแจ้งหนี้
                </p>
              ) : (
                billingPicks.map((p) => (
                  <label key={p.key} className="flex cursor-pointer items-start gap-2 border-b px-3 py-2 last:border-b-0">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={billingSelected.has(p.key)}
                      onChange={(e) => {
                        setBillingSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(p.key);
                          else next.delete(p.key);
                          return next;
                        });
                      }}
                    />
                    <span className="min-w-0 text-sm">
                      <span className="font-medium">{p.name}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {p.poCode}
                        {p.note
                          ? ` · ${p.note}`
                          : p.openDates.length > 0
                            ? ` · ${p.openDates.length} วันที่ยังไม่วางบิล`
                            : ''}
                      </span>
                    </span>
                  </label>
                ))
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBillingDialogOpen(false)}>
              ยกเลิก
            </Button>
            <Button
              type="button"
              disabled={partialWorkflowBusy || billingSelected.size === 0}
              onClick={() => void handleSendPartialForReview()}
            >
              {partialWorkflowBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {billingSelected.size === 0 ? 'เลือกคนงานก่อน' : `ส่งรอออกบิล ${billingSelected.size} คน`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
