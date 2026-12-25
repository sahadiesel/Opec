'use client';

import { useState, use, useMemo, useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { COMPANY_NAV_BAR_HEIGHT } from '@/components/company-site/nav-bar-style';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  defaultRatePolicyFieldModes,
  resolveContractFieldApplyMode,
  resolveRatePolicyApplyMode,
  type RatePolicyApplyMode,
  type RatePolicyFieldKey,
  type RatePolicyFieldModes,
} from '@/lib/commercial/rate-policy-apply';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { 
  Trash2, 
  Save, 
  FileText, 
  ShoppingCart, 
  ArrowLeft,
  CircleDollarSign,
  Building2,
  Loader2,
  ShieldAlert,
  History,
  Pencil,
} from 'lucide-react';
import { useFirestore, useDoc, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { doc, collection, query, where, addDoc, orderBy, getDocs, deleteField } from 'firebase/firestore';
import { updateDocumentNonBlocking, addDocumentNonBlocking, deleteDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { MainContract, PositionRate, PurchaseOrder, Customer, Position, User, ContractMobDemobLocation, ContractBillingMode } from '@/lib/types';
import Link from 'next/link';
import { billingModeLabel } from '@/lib/commercial/resolve-billing-mode';
import { useToast } from '@/hooks/use-toast';
import { canView, canEdit, canCreate } from '@/lib/permissions';
import { isSystemAdmin, isHrManager, isOperationManager, isSalesManager, canEditMasterContractCostBaseline } from '@/lib/permission-core';
import { userMatchesBusinessRoleKey } from '@/lib/role-key-normalizer';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { useAppUser } from '@/hooks/use-app-user';
import { sortPositionRatesByDisplayName } from '@/lib/position-display';

import { ContractPoTab } from './_components/contract-po-tab';
import { ContractLogsTab } from './_components/contract-logs-tab';
import { ContractAddRateDialog } from './_components/contract-add-rate-dialog';
import { ContractEditRateDialog } from './_components/contract-edit-rate-dialog';
import {
  buildSpecialDaysStrings,
  OVERTIME_RULE_OPTIONS,
  resolveContractHolidaySchedule,
} from '@/lib/contract-position-rate-extras';
import type { CalendarHolidayEntry, OvertimeRuleKey, WeeklyRestPattern } from '@/lib/contract-position-rate-extras';
import { ContractHolidayScheduleSection } from './_components/contract-holiday-schedule-section';
import { resolveSafeInternalReturnPath } from '@/lib/navigation/safe-return-path';
import {
  effectiveNormalWorkHoursOffshore,
  effectiveNormalWorkHoursOnshore,
  effectiveSellOnshore,
  effectiveSellOffshore,
  legacySellRateMirror,
  normalizeNormalWorkHoursFields,
} from '@/lib/commercial/position-rate-sell';
import {
  createEmptyPositionRateMatrix,
  getEffectiveMobDemobLocations,
  patchRateSheetCell,
  preparePositionRateMatrixPayload,
  recalculatePositionRateMatrixFromContractPolicy,
  sanitizeMobDemobLocations,
  sanitizePositionRateMatrix,
} from '@/lib/commercial/position-rate-matrix';
import type { RateSheetColumnDef, RateSheetSide } from '@/lib/commercial/position-rate-matrix';
import { ContractMobDemobLocationsSection } from './_components/contract-mob-demob-locations-section';
import { ContractRateSheetSpreadsheet } from './_components/contract-rate-sheet-spreadsheet';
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

/** ต้นทุนที่ใช้จริงต่อวัน */
function effectiveLaborOnshore(pos: Position, contract: MainContract, positionId: string): number {
  const raw = contract.laborCostBaselinesByPositionId?.[positionId]?.onshore;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  return 0;
}

function effectiveLaborOffshore(pos: Position, contract: MainContract, positionId: string): number {
  const raw = contract.laborCostBaselinesByPositionId?.[positionId]?.offshore;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  return 0;
}

const DEFAULT_OT_KEY: OvertimeRuleKey = 'MULT_1_5';
const DEFAULT_OT_LABEL = OVERTIME_RULE_OPTIONS.find((o) => o.key === DEFAULT_OT_KEY)!;

function createInitialNewRateForm(): Partial<PositionRate> {
  return {
    billingUnit: 'daily',
    active: true,
    sellRate: 0,
    overtimeRuleKey: DEFAULT_OT_KEY,
    overtimeRule: `${DEFAULT_OT_LABEL.label} — ${DEFAULT_OT_LABEL.description}`,
    normalWorkHoursOnshore: 8,
    normalWorkHoursOffshore: 12,
    normalWorkHours: 12,
    sellOtRules: { afterShift: 1.5, holiday: 1.0, publicHoliday: 1.0, sunday: 1.0, sundayOt: 1.5 },
    costOtRules: { afterShift: 1.5, holiday: 1.0, publicHoliday: 1.0, sunday: 1.0, sundayOt: 1.5 },
    sellSpecialDays: [],
    costSpecialDays: [],
    rateMatrix: createEmptyPositionRateMatrix(),
  };
}

type ContractChangeLog = {
  id: string;
  actionType: string;
  changedFields?: string[];
  beforeSummary?: string;
  afterSummary?: string;
  actorUserId?: string;
  actorName?: string;
  actorRoleKey?: string;
  rateId?: string;
  positionId?: string;
  eventAt: number;
};

type MainContractTab = 'info' | 'rates' | 'pos' | 'logs';
type RatesViewMode = 'summary' | 'sheet';

function parseMainContractTab(raw: string | null): MainContractTab | null {
  if (raw === 'info' || raw === 'rates' || raw === 'pos' || raw === 'logs') return raw;
  return null;
}

const DEFAULT_COST_LUMP_SUM = {
  otAfterShift: 1.5,
  holiday: 1,
  publicHoliday: 1,
  sunday: 1,
  sundayOt: 1.5,
  standby: 0.5,
  brief: 1,
  preMob: 1,
  mobilization: 1,
  demobilization: 1,
  travel: 1,
};

const DEFAULT_RATE_POLICY: NonNullable<MainContract['rateMultiplierPolicy']> = {
  sell: {
    otAfterShift: 1.5,
    holiday: 1,
    publicHoliday: 1,
    sunday: 1,
    sundayOt: 1.5,
    standby: 0.5,
    brief: 1,
    preMob: 1,
    mobilization: 1,
    demobilization: 1,
    travel: 1,
  },
  cost: {
    otAfterShift: 1.5,
    holiday: 1,
    publicHoliday: 1,
    sunday: 1,
    sundayOt: 1.5,
    standby: 0.5,
    brief: 1,
    preMob: 1,
    mobilization: 1,
    demobilization: 1,
    travel: 1,
  },
  costLumpSum: { ...DEFAULT_COST_LUMP_SUM },
  sellFieldModes: defaultRatePolicyFieldModes('multiply'),
  costFieldModes: defaultRatePolicyFieldModes('multiply'),
  costLumpSumFieldModes: defaultRatePolicyFieldModes('multiply'),
  lumpSumWithholdingRatePercent: 3,
  sellApplyMode: 'multiply',
  costApplyMode: 'multiply',
  costLumpSumApplyMode: 'multiply',
};

function normalizePolicyFieldModes(
  modes: RatePolicyFieldModes | undefined,
  legacy?: RatePolicyApplyMode | null,
): RatePolicyFieldModes {
  return {
    ...defaultRatePolicyFieldModes(resolveRatePolicyApplyMode(legacy)),
    ...(modes || {}),
  };
}

function mergeRatePolicy(
  source: MainContract['rateMultiplierPolicy'] | undefined | null,
): NonNullable<MainContract['rateMultiplierPolicy']> {
  const whtRaw = source?.lumpSumWithholdingRatePercent;
  const lumpSumWithholdingRatePercent =
    typeof whtRaw === 'number' && Number.isFinite(whtRaw) && whtRaw >= 0
      ? Math.min(100, whtRaw)
      : DEFAULT_RATE_POLICY.lumpSumWithholdingRatePercent!;
  const costMerged = { ...DEFAULT_RATE_POLICY.cost, ...(source?.cost || {}) };
  const costModesMerged = normalizePolicyFieldModes(source?.costFieldModes, source?.costApplyMode);
  /**
   * ตารางเหมา = ตารางเงินเดือนเป็นฐาน แล้วทับเฉพาะช่องที่ตั้งในเหมา
   * (ให้ตรงกับ applyContractPayrollLaborOverlay — กัน Sunday/Publ โชว์บน UI แต่หายตอนคิดเงิน)
   */
  const costLumpMerged = {
    ...DEFAULT_COST_LUMP_SUM,
    ...costMerged,
    ...(source?.costLumpSum || {}),
  };
  return {
    sell: { ...DEFAULT_RATE_POLICY.sell, ...(source?.sell || {}) },
    cost: costMerged,
    costLumpSum: costLumpMerged,
    sellFieldModes: normalizePolicyFieldModes(source?.sellFieldModes, source?.sellApplyMode),
    costFieldModes: costModesMerged,
    costLumpSumFieldModes: normalizePolicyFieldModes(
      {
        ...(source?.costFieldModes || {}),
        ...(source?.costLumpSumFieldModes || {}),
      },
      source?.costLumpSumApplyMode ?? source?.costApplyMode,
    ),
    lumpSumWithholdingRatePercent,
    sellApplyMode: resolveRatePolicyApplyMode(source?.sellApplyMode),
    costApplyMode: resolveRatePolicyApplyMode(source?.costApplyMode),
    costLumpSumApplyMode: resolveRatePolicyApplyMode(
      source?.costLumpSumApplyMode ?? source?.costApplyMode,
    ),
  };
}

type ContractSellMultiplierKey = keyof NonNullable<MainContract['rateMultiplierPolicy']>['sell'];
type ContractCostMultiplierKey = keyof NonNullable<MainContract['rateMultiplierPolicy']>['cost'];
type ContractRateMultiplierPolicy = NonNullable<MainContract['rateMultiplierPolicy']>;

export default function MainContractDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const isAuthorized = useMemo(() => !!currentUser && canView(currentUser, 'main_contracts'), [currentUser]);
  const canModify = useMemo(() => !!currentUser && canEdit(currentUser, 'main_contracts'), [currentUser]);
  /** สร้าง PO จากโควต้าสัญญา — ใช้สิทธิ์ customer_pos ไม่ใช่ main_contracts.edit */
  const canCreatePoFromContract = useMemo(
    () => !!currentUser && canCreate(currentUser, 'customer_pos'),
    [currentUser],
  );
  const isSalesRole = useMemo(() => {
    if (!currentUser) return false;
    return (
      currentUser.department === 'sales' ||
      userMatchesBusinessRoleKey(
        currentUser.assignedRoleKey,
        'sales_manager',
        'sales_officer'
      )
    );
  }, [currentUser]);
  const isHRRole = useMemo(() => {
    if (!currentUser) return false;
    return (
      currentUser.department === 'hr'
      || currentUser.assignedRoleKey === 'hr_manager'
      || currentUser.assignedRoleKey === 'hr_officer'
    );
  }, [currentUser]);
  const canEditSellSide = useMemo(() => canModify && !isHRRole, [canModify, isHRRole]);
  /** ต้นทุนในสัญญา: Admin / HR Manager / Operations Manager (+ manager ในกลุ่ม operations ตามเอกสาร; ไม่ให้ทีมขาย) */
  const canEditCostSide = useMemo(
    () => canModify && canEditMasterContractCostBaseline(currentUser),
    [canModify, currentUser],
  );
  const canViewCostFields = useMemo(() => !isSalesRole, [isSalesRole]);
  const canApproveContract = useMemo(() => {
    if (!currentUser) return false;
    const level = (currentUser.accessLevel || currentUser.level || '').toLowerCase();
    return isSystemAdmin(currentUser) || level === 'manager' || level === 'admin';
  }, [currentUser]);
  /** กฎตัวคูณหลัง Active: Admin / HR Manager / Operations Manager */
  const canEditActiveContractMultipliers = useMemo(
    () =>
      canModify &&
      (isSystemAdmin(currentUser) || isHrManager(currentUser) || isOperationManager(currentUser)),
    [canModify, currentUser],
  );
  /** วันหยุดสัญญา: ชุดเดียวกับผู้แก้ตัวคูณ Active + ผู้จัดการทั่วไป */
  const canEditContractHolidaySchedule = useMemo(() => {
    if (!currentUser || !canModify) return false;
    if (canEditActiveContractMultipliers || canApproveContract) return true;
    if (isHrManager(currentUser) || isOperationManager(currentUser)) return true;
    const rk = `${currentUser.assignedRoleKey || ''} ${currentUser.roleId || ''}`.toLowerCase();
    return rk.includes('manager');
  }, [currentUser, canModify, canApproveContract, canEditActiveContractMultipliers]);

  const canEditActivePositionRates = useMemo(() => {
    if (!currentUser) return false;
    return (
      isSystemAdmin(currentUser) ||
      isSalesManager(currentUser) ||
      isOperationManager(currentUser)
    );
  }, [currentUser]);

  const mcRef = useMemoFirebase(() => (firestore && isAuthorized ? doc(firestore, 'main_contracts', id) : null), [firestore, id, isAuthorized]);
  const { data: contract, isLoading: isMCLoading } = useDoc<MainContract>(mcRef as any);

  const ratesQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'main_contracts', id, 'position_rates') : null), [firestore, id, isAuthorized]);
  const { data: rates } = useCollection<PositionRate>(ratesQuery as any);

  const [isEditing, setIsEditing] = useState(false);
  const [editedMC, setEditedMC] = useState<Partial<MainContract>>({});
  const [billingModeDraft, setBillingModeDraft] = useState<ContractBillingMode>('MONTHLY');
  const [tripBillMobDemobFeeDraft, setTripBillMobDemobFeeDraft] = useState(false);

  const [isAddRateOpen, setIsAddRateOpen] = useState(false);
  const [editingRateId, setEditingRateId] = useState<string | null>(null);
  const [addRatePositionDuplicate, setAddRatePositionDuplicate] = useState<PositionRate | null>(null);
  const [newRate, setNewRate] = useState<Partial<PositionRate>>(() => createInitialNewRateForm());
  const [activeHolidayDraft, setActiveHolidayDraft] = useState<{
    sellWeekly: WeeklyRestPattern;
    sellCal: CalendarHolidayEntry[];
    costWeekly: WeeklyRestPattern;
    costCal: CalendarHolidayEntry[];
  } | null>(null);
  /** ตัวคูณขาย + จ่าย — แก้บนสัญญา Active ได้ */
  const [activeMultDraft, setActiveMultDraft] = useState<ContractRateMultiplierPolicy | null>(null);
  const [activeMobDraft, setActiveMobDraft] = useState<ContractMobDemobLocation[] | null>(null);
  const [activeTab, setActiveTab] = useState<MainContractTab>('info');
  const [ratesViewMode, setRatesViewMode] = useState<RatesViewMode>('sheet');
  const [importHrHolidayBusySide, setImportHrHolidayBusySide] = useState<'sell' | 'cost' | null>(null);

  useEffect(() => {
    const tab = parseMainContractTab(new URLSearchParams(window.location.search).get('tab'));
    if (tab) setActiveTab(tab);
  }, []);

  const applyAddPositionId = useCallback((positionId: string) => {
    setNewRate((prev) => ({ ...prev, positionId }));
    const existing = rates?.find((r) => r.positionId === positionId);
    if (existing) setAddRatePositionDuplicate(existing);
    else setAddRatePositionDuplicate(null);
  }, [rates]);

  const logsQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized) return null;
    return query(collection(firestore, 'main_contracts', id, 'change_logs'), orderBy('eventAt', 'desc'));
  }, [firestore, id, isAuthorized]);
  const { data: changeLogs } = useCollection<ContractChangeLog>(logsQuery as any);

  const poQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized) return null;
    return query(collection(firestore, 'purchase_orders'), where('contractId', '==', id));
  }, [firestore, id, isAuthorized]);
  const { data: customerPOs } = useCollection<PurchaseOrder>(poQuery as any);

  const customersQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'customers') : null), [firestore, isAuthorized]);
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const positionsQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'positions') : null), [firestore, isAuthorized]);
  const { data: allPositions } = useCollection<Position>(positionsQuery as any);
  const inheritedPolicyContractRef = useMemoFirebase(() => {
    if (!firestore || !isAuthorized || !contract) return null;
    const inheritId = contract.inheritTermsFromContractId || contract.parentContractId;
    if ((contract.contractType || 'master') !== 'supplemental' || !inheritId) return null;
    return doc(firestore, 'main_contracts', inheritId);
  }, [firestore, isAuthorized, contract]);
  const { data: inheritedPolicyContract } = useDoc<MainContract>(inheritedPolicyContractRef as any);

  const ratesSortedByPosition = useMemo(() => {
    if (!rates) return rates;
    return sortPositionRatesByDisplayName(rates, allPositions ?? null);
  }, [rates, allPositions]);

  const duplicateAlertPositionLabel = useMemo(() => {
    if (!addRatePositionDuplicate) return '';
    const p = allPositions?.find((x) => x.id === addRatePositionDuplicate.positionId);
    return (p?.positionName || p?.positionNameTh) || addRatePositionDuplicate.positionId;
  }, [addRatePositionDuplicate, allPositions]);

  useEffect(() => {
    if (!isAddRateOpen) setAddRatePositionDuplicate(null);
  }, [isAddRateOpen]);

  useEffect(() => {
    // Sync form only when contract snapshot changes.
    // Edit mode now toggles explicit setEditedMC on edit/cancel actions.
    if (contract) {
      setEditedMC(contract);
      setBillingModeDraft(contract.billingMode ?? 'MONTHLY');
      setTripBillMobDemobFeeDraft(contract.tripBillMobDemobFee === true);
    }
  }, [contract]);

  useEffect(() => {
    if (!contract || !mcRef) return;
    const isExpiredByDate = Number(contract.endDate || 0) > 0 && Number(contract.endDate) < Date.now();
    if (isExpiredByDate && contract.status !== 'closed') {
      updateDocumentNonBlocking(mcRef, {
        status: 'closed',
        updatedAt: Date.now(),
      });
      addContractChangeLog({
        actionType: 'AUTO_CLOSE_EXPIRED_CONTRACT',
        changedFields: ['status'],
        beforeSummary: `status=${contract.status}`,
        afterSummary: 'status=closed',
      });
    }
  }, [contract, mcRef]);

  const addContractChangeLog = async (payload: Record<string, any>) => {
    if (!firestore || !currentUser) return;
    await addDoc(collection(firestore, 'main_contracts', id, 'change_logs'), {
      ...payload,
      actorUserId: currentUser.id,
      actorName: currentUser.displayName,
      actorRoleKey: currentUser.assignedRoleKey || currentUser.roleId || '',
      eventAt: Date.now(),
    });
  };

  const positionLabel = useCallback(
    (positionId: string) => {
      const pos = allPositions?.find((p) => p.id === positionId);
      const name = (pos?.positionName || pos?.positionNameTh || pos?.positionNameEn || '').trim();
      return name || 'ยังไม่พบชื่อตำแหน่ง';
    },
    [allPositions],
  );

  const contractAllowsPositionRateMutation = useCallback(
    (c: MainContract) => {
      const historical =
        c.status === 'revised' || c.status === 'closed' || c.status === 'expired';
      if (!canModify || historical) return false;
      if (c.status === 'pending') return true;
      if (c.status === 'active') return canModify || canEditActivePositionRates;
      return false;
    },
    [canModify, canEditActivePositionRates],
  );

  const showActiveRatesLockedToast = () => {
    toast({
      variant: 'destructive',
      title: 'ไม่มีสิทธิ์แก้ไขอัตราราคา',
      description: 'ต้องมีสิทธิ์แก้ไขสัญญาหลัก (main_contracts)',
    });
  };

  const beginHeaderEdit = useCallback(() => {
    if (!contract) return;
    const r = resolveContractHolidaySchedule(contract);
    const pol = contract.rateMultiplierPolicy || DEFAULT_RATE_POLICY;
    setEditedMC({
      ...contract,
      contractSellWeeklyRestPattern: contract.contractSellWeeklyRestPattern ?? r.sellWeekly,
      contractCostWeeklyRestPattern: contract.contractCostWeeklyRestPattern ?? r.costWeekly,
      contractSellCalendarHolidays: contract.contractSellCalendarHolidays?.length
        ? contract.contractSellCalendarHolidays
        : [...r.sellHolidays],
      contractCostCalendarHolidays: contract.contractCostCalendarHolidays?.length
        ? contract.contractCostCalendarHolidays
        : [...r.costHolidays],
      rateMultiplierPolicy: mergeRatePolicy(pol),
      mobDemobLocations: getEffectiveMobDemobLocations(contract).map((loc) => ({ ...loc })),
    });
    setBillingModeDraft((contract.billingMode as ContractBillingMode) || 'MONTHLY');
    setTripBillMobDemobFeeDraft(contract.tripBillMobDemobFee === true);
    setIsEditing(true);
  }, [contract]);

  useEffect(() => {
    if (!contract) {
      setActiveHolidayDraft(null);
      setActiveMultDraft(null);
      setActiveMobDraft(null);
      return;
    }
    const active = contract.status === 'active';
    const supp = (contract.contractType || 'master') === 'supplemental';
    if (!active || supp) {
      setActiveHolidayDraft(null);
      setActiveMultDraft(null);
      setActiveMobDraft(null);
      return;
    }
    const r = resolveContractHolidaySchedule(contract);
    setActiveHolidayDraft({
      sellWeekly: r.sellWeekly,
      sellCal: [...r.sellHolidays],
      costWeekly: r.costWeekly,
      costCal: [...r.costHolidays],
    });
    setActiveMultDraft(mergeRatePolicy(contract.rateMultiplierPolicy));
    setActiveMobDraft(getEffectiveMobDemobLocations(contract).map((loc) => ({ ...loc })));
  }, [contract]);

  const handleSaveMaster = async () => {
    if (!mcRef || !canModify || !contract) return;
    if (contract.status !== 'pending' && contract.status !== 'active') {
      toast({
        variant: 'destructive',
        title: 'ไม่สามารถแก้ฉบับนี้ได้',
        description: 'เอกสารประวัติ (revised / closed / expired) ถูกล็อกแล้ว',
      });
      return;
    }
    const changedFields: string[] = [];
    if ((editedMC.title ?? '') !== (contract.title ?? '')) changedFields.push('title');
    if ((editedMC.customerId ?? '') !== (contract.customerId ?? '')) changedFields.push('customerId');
    if ((editedMC.currency ?? '') !== (contract.currency ?? '')) changedFields.push('currency');
    if ((editedMC.startDate ?? 0) !== (contract.startDate ?? 0)) changedFields.push('startDate');
    if ((editedMC.endDate ?? 0) !== (contract.endDate ?? 0)) changedFields.push('endDate');
    if ((editedMC.billingTerms ?? '') !== (contract.billingTerms ?? '')) changedFields.push('billingTerms');
    if ((editedMC.billingMode ?? 'MONTHLY') !== (contract.billingMode ?? 'MONTHLY')) changedFields.push('billingMode');
    if ((editedMC.tripBillMobDemobFee === true) !== (contract.tripBillMobDemobFee === true)) {
      changedFields.push('tripBillMobDemobFee');
    }
    if ((editedMC.paymentTerms ?? '') !== (contract.paymentTerms ?? '')) changedFields.push('paymentTerms');
    if ((editedMC.vatPercent ?? 7) !== (contract.vatPercent ?? 7)) changedFields.push('vatPercent');
    if ((editedMC.notes ?? '') !== (contract.notes ?? '')) changedFields.push('notes');
    if ((editedMC.serviceAgreementNo ?? '').trim() !== (contract.serviceAgreementNo ?? '').trim()) {
      changedFields.push('serviceAgreementNo');
    }
    const sellPolicyBefore = contract.rateMultiplierPolicy?.sell ?? DEFAULT_RATE_POLICY.sell;
    const sellPolicyAfter = {
      ...DEFAULT_RATE_POLICY.sell,
      ...(editedMC.rateMultiplierPolicy?.sell ?? sellPolicyBefore),
    };
    const costPolicyBefore = contract.rateMultiplierPolicy?.cost ?? DEFAULT_RATE_POLICY.cost;
    const costPolicyAfter = {
      ...DEFAULT_RATE_POLICY.cost,
      ...(editedMC.rateMultiplierPolicy?.cost ?? costPolicyBefore),
    };
    const costLumpBefore =
      contract.rateMultiplierPolicy?.costLumpSum ?? DEFAULT_COST_LUMP_SUM;
    /** บันทึกเหมา = ฐานเงินเดือน + ค่าที่แก้ในตารางเหมา (Sunday/Publ ไม่หาย) */
    const costLumpAfter = {
      ...DEFAULT_COST_LUMP_SUM,
      ...costPolicyAfter,
      ...(editedMC.rateMultiplierPolicy?.costLumpSum ?? costLumpBefore),
    };
    const mergedBefore = mergeRatePolicy(contract.rateMultiplierPolicy);
    const sellFieldModesAfter = normalizePolicyFieldModes(
      editedMC.rateMultiplierPolicy?.sellFieldModes ?? mergedBefore.sellFieldModes,
      editedMC.rateMultiplierPolicy?.sellApplyMode ?? mergedBefore.sellApplyMode,
    );
    const costFieldModesAfter = normalizePolicyFieldModes(
      editedMC.rateMultiplierPolicy?.costFieldModes ?? mergedBefore.costFieldModes,
      editedMC.rateMultiplierPolicy?.costApplyMode ?? mergedBefore.costApplyMode,
    );
    const costLumpFieldModesAfter = normalizePolicyFieldModes(
      {
        ...(editedMC.rateMultiplierPolicy?.costFieldModes ?? mergedBefore.costFieldModes),
        ...(editedMC.rateMultiplierPolicy?.costLumpSumFieldModes ??
          mergedBefore.costLumpSumFieldModes),
      },
      editedMC.rateMultiplierPolicy?.costLumpSumApplyMode ?? mergedBefore.costLumpSumApplyMode,
    );
    const lumpWhtAfter = (() => {
      const v = editedMC.rateMultiplierPolicy?.lumpSumWithholdingRatePercent;
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.min(100, v);
      return mergedBefore.lumpSumWithholdingRatePercent ?? 3;
    })();
    if (JSON.stringify(sellPolicyAfter) !== JSON.stringify({ ...DEFAULT_RATE_POLICY.sell, ...sellPolicyBefore })) {
      changedFields.push('rateMultiplierPolicySell');
    }
    if (JSON.stringify(costPolicyAfter) !== JSON.stringify({ ...DEFAULT_RATE_POLICY.cost, ...costPolicyBefore })) {
      changedFields.push('rateMultiplierPolicyCost');
    }
    if (JSON.stringify(costLumpAfter) !== JSON.stringify({ ...DEFAULT_COST_LUMP_SUM, ...costLumpBefore })) {
      changedFields.push('rateMultiplierPolicyCostLumpSum');
    }
    if (JSON.stringify(sellFieldModesAfter) !== JSON.stringify(mergedBefore.sellFieldModes)) {
      changedFields.push('rateMultiplierPolicySellFieldModes');
    }
    if (JSON.stringify(costFieldModesAfter) !== JSON.stringify(mergedBefore.costFieldModes)) {
      changedFields.push('rateMultiplierPolicyCostFieldModes');
    }
    if (JSON.stringify(costLumpFieldModesAfter) !== JSON.stringify(mergedBefore.costLumpSumFieldModes)) {
      changedFields.push('rateMultiplierPolicyCostLumpSumFieldModes');
    }
    if (lumpWhtAfter !== (mergedBefore.lumpSumWithholdingRatePercent ?? 3)) {
      changedFields.push('rateMultiplierPolicyLumpSumWht');
    }
    const mergedH = { ...contract, ...editedMC } as MainContract;
    const hSched = resolveContractHolidaySchedule(mergedH);
    const sellW = mergedH.contractSellWeeklyRestPattern ?? hSched.sellWeekly;
    const sellCal = mergedH.contractSellCalendarHolidays ?? hSched.sellHolidays;
    const costW = mergedH.contractCostWeeklyRestPattern ?? hSched.costWeekly;
    const costCal = mergedH.contractCostCalendarHolidays ?? hSched.costHolidays;
    const contractSellSpecialDays = buildSpecialDaysStrings(sellW, sellCal);
    const contractCostSpecialDays = buildSpecialDaysStrings(costW, costCal);
    const beforeH = resolveContractHolidaySchedule(contract);
    if (
      JSON.stringify({
        w: sellW,
        sc: sellCal,
        cw: costW,
        cc: costCal,
      }) !==
      JSON.stringify({
        w: contract.contractSellWeeklyRestPattern ?? beforeH.sellWeekly,
        sc: contract.contractSellCalendarHolidays ?? beforeH.sellHolidays,
        cw: contract.contractCostWeeklyRestPattern ?? beforeH.costWeekly,
        cc: contract.contractCostCalendarHolidays ?? beforeH.costHolidays,
      })
    ) {
      changedFields.push('contractHolidaySchedule');
    }

    const mobLocsBefore = sanitizeMobDemobLocations(contract.mobDemobLocations);
    const mobLocsAfter = sanitizeMobDemobLocations(editedMC.mobDemobLocations);
    if (JSON.stringify(mobLocsAfter) !== JSON.stringify(mobLocsBefore)) {
      changedFields.push('mobDemobLocations');
    }

    /** Active แก้ตรงฉบับ — ไม่บังคับสร้าง Pending revision */
    const nextStatus = contract.status === 'active' ? 'active' : 'pending';
    const mergedRatePolicy = {
      sell: sellPolicyAfter,
      cost: costPolicyAfter,
      costLumpSum: costLumpAfter,
      sellFieldModes: sellFieldModesAfter,
      costFieldModes: costFieldModesAfter,
      costLumpSumFieldModes: costLumpFieldModesAfter,
      lumpSumWithholdingRatePercent: lumpWhtAfter,
      sellApplyMode: 'multiply' as const,
      costApplyMode: 'multiply' as const,
      costLumpSumApplyMode: 'multiply' as const,
    };
    updateDocumentNonBlocking(mcRef, {
      ...editedMC,
      contractSellWeeklyRestPattern: sellW,
      contractSellCalendarHolidays: sellCal,
      contractSellSpecialDays,
      contractCostWeeklyRestPattern: costW,
      contractCostCalendarHolidays: costCal,
      contractCostSpecialDays,
      ...(mobLocsAfter ? { mobDemobLocations: mobLocsAfter } : { mobDemobLocations: deleteField() }),
      rateMultiplierPolicy: mergedRatePolicy,
      status: nextStatus,
      lastSubmittedAt: Date.now(),
      lastSubmittedBy: currentUser?.displayName || 'System',
      updatedAt: Date.now(),
    });
    if (changedFields.length > 0) {
      await addContractChangeLog({
        actionType: nextStatus === 'active' ? 'UPDATE_ACTIVE_CONTRACT' : 'UPDATE_CONTRACT_HEADER',
        changedFields,
        beforeSummary: JSON.stringify({
          title: contract.title,
          customerId: contract.customerId,
          currency: contract.currency,
          startDate: contract.startDate,
          endDate: contract.endDate,
          billingTerms: contract.billingTerms,
          paymentTerms: contract.paymentTerms,
          billingMode: contract.billingMode ?? 'MONTHLY',
          vatPercent: contract.vatPercent ?? 7,
          notes: contract.notes || '',
          serviceAgreementNo: contract.serviceAgreementNo || '',
          rateMultiplierPolicy: contract.rateMultiplierPolicy || null,
          holidays: {
            sellW: contract.contractSellWeeklyRestPattern,
            costW: contract.contractCostWeeklyRestPattern,
          },
        }),
        afterSummary: JSON.stringify({
          title: editedMC.title,
          customerId: editedMC.customerId,
          currency: editedMC.currency,
          startDate: editedMC.startDate,
          endDate: editedMC.endDate,
          billingTerms: editedMC.billingTerms,
          paymentTerms: editedMC.paymentTerms,
          billingMode: editedMC.billingMode ?? 'MONTHLY',
          vatPercent: editedMC.vatPercent ?? 7,
          notes: editedMC.notes || '',
          serviceAgreementNo: editedMC.serviceAgreementNo || '',
          rateMultiplierPolicy: mergedRatePolicy,
          holidays: { sellW, costW },
          editedBy: currentUser?.displayName || 'System',
        }),
      });
    }
    setIsEditing(false);
    toast({
      title: 'บันทึกสำเร็จ',
      description:
        nextStatus === 'active'
          ? `อัปเดตสัญญา Active แล้ว${changedFields.length ? ` · บันทึกประวัติ ${changedFields.length} รายการ` : ''}`
          : 'บันทึกเป็นร่าง Pending แล้ว รออนุมัติอีกครั้ง',
    });
  };

  const handleImportHolidaysFromHrSettings = useCallback(
    async (side: 'sell' | 'cost') => {
      if (!firestore || !contract) return;
      const status = contract.status;
      const canImport =
        isEditing && (status === 'pending' || status === 'active') && canEditContractHolidaySchedule;
      if (!canImport) {
        toast({
          variant: 'destructive',
          title: 'ยังแก้วันหยุดไม่ได้',
          description: 'กด「แก้ไขข้อมูล」ก่อน แล้วจึงดึงวันหยุดจาก HR',
        });
        return;
      }
      setImportHrHolidayBusySide(side);
      try {
        const { fetchOfficeOnshoreLaborContextFromFirestore } = await import(
          '@/lib/payroll/office-onshore-labor-policy'
        );
        /** Billing + Payroll ดึงชุดเดียวกันจากปฏิทินออฟฟิศ+Onshore ใน HR */
        const ctx = await fetchOfficeOnshoreLaborContextFromFirestore(firestore);
        const weekly = ctx.weeklyRestPattern;
        const holidays = [...(ctx.calendarHolidays || [])].sort(
          (a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label, 'th'),
        );
        setEditedMC((prev) =>
          side === 'sell'
            ? {
                ...prev,
                contractSellWeeklyRestPattern: weekly,
                contractSellCalendarHolidays: holidays,
              }
            : {
                ...prev,
                contractCostWeeklyRestPattern: weekly,
                contractCostCalendarHolidays: holidays,
              },
        );
        toast({
          title: 'ดึงวันหยุดจาก HR Settings แล้ว',
          description: `ฝั่ง ${side === 'sell' ? 'Billing' : 'Payroll'} — จากปฏิทินออฟฟิศ+Onshore (${holidays.length} วัน)`,
        });
      } catch (e) {
        toast({
          variant: 'destructive',
          title: 'ดึงวันหยุดจาก HR ไม่สำเร็จ',
          description: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setImportHrHolidayBusySide(null);
      }
    },
    [firestore, contract, isEditing, canEditContractHolidaySchedule, toast],
  );

  const handleSaveActiveContractHolidays = () => {
    if (!mcRef || !contract || !activeHolidayDraft || !canEditContractHolidaySchedule) return;
    if (contract.status !== 'active' || (contract.contractType || 'master') === 'supplemental') return;
    const contractSellSpecialDays = buildSpecialDaysStrings(activeHolidayDraft.sellWeekly, activeHolidayDraft.sellCal);
    const contractCostSpecialDays = buildSpecialDaysStrings(activeHolidayDraft.costWeekly, activeHolidayDraft.costCal);
    updateDocumentNonBlocking(mcRef, {
      contractSellWeeklyRestPattern: activeHolidayDraft.sellWeekly,
      contractSellCalendarHolidays: activeHolidayDraft.sellCal,
      contractSellSpecialDays,
      contractCostWeeklyRestPattern: activeHolidayDraft.costWeekly,
      contractCostCalendarHolidays: activeHolidayDraft.costCal,
      contractCostSpecialDays,
      updatedAt: Date.now(),
    });
    addContractChangeLog({
      actionType: 'UPDATE_CONTRACT_HOLIDAYS',
      changedFields: ['contractHolidaySchedule'],
      beforeSummary: 'active_contract',
      afterSummary: `sell:${contractSellSpecialDays.join(';')}|cost:${contractCostSpecialDays.join(';')}`,
    });
    toast({ title: 'บันทึกวันหยุดสัญญาแล้ว' });
  };

  const handleSaveActiveContractMultipliers = () => {
    if (!mcRef || !contract || !activeMultDraft || !canEditActiveContractMultipliers) return;
    if (contract.status !== 'active' || (contract.contractType || 'master') === 'supplemental') return;
    const merged = mergeRatePolicy(activeMultDraft);
    updateDocumentNonBlocking(mcRef, {
      rateMultiplierPolicy: merged,
      updatedAt: Date.now(),
    });
    addContractChangeLog({
      actionType: 'UPDATE_CONTRACT_MULTIPLIERS',
      changedFields: ['rateMultiplierPolicy'],
      beforeSummary: 'active_contract',
      afterSummary: JSON.stringify({
        sellFieldModes: merged.sellFieldModes,
        costFieldModes: merged.costFieldModes,
      }),
    });
    toast({ title: 'บันทึกกฎตัวคูณสัญญาแล้ว' });
  };

  const handleSaveActiveMobDemobLocations = () => {
    if (!mcRef || !contract || !activeMobDraft || !canEditActiveContractMultipliers) return;
    if (contract.status !== 'active' || (contract.contractType || 'master') === 'supplemental') return;
    const sanitized = sanitizeMobDemobLocations(activeMobDraft);
    updateDocumentNonBlocking(mcRef, {
      ...(sanitized ? { mobDemobLocations: sanitized } : { mobDemobLocations: deleteField() }),
      updatedAt: Date.now(),
    });
    addContractChangeLog({
      actionType: 'UPDATE_MOB_DEMOB_LOCATIONS',
      changedFields: ['mobDemobLocations'],
      beforeSummary: JSON.stringify(getEffectiveMobDemobLocations(contract)),
      afterSummary: JSON.stringify(sanitized ?? []),
    });
    toast({ title: 'บันทึกจุด Mob/Demob แล้ว' });
  };

  const handleSaveBillingMode = () => {
    if (!mcRef || !contract || !canModify) return;
    if (contract.status !== 'active') return;
    updateDocumentNonBlocking(mcRef, {
      billingMode: billingModeDraft,
      tripBillMobDemobFee: tripBillMobDemobFeeDraft,
      updatedAt: Date.now(),
    });
    addContractChangeLog({
      actionType: 'UPDATE_CONTRACT_HEADER',
      changedFields: ['billingMode', 'tripBillMobDemobFee'],
      beforeSummary: `${contract.billingMode ?? 'MONTHLY'} · mobFee=${contract.tripBillMobDemobFee === true}`,
      afterSummary: `${billingModeDraft} · mobFee=${tripBillMobDemobFeeDraft}`,
    });
    toast({
      title: 'บันทึกโหมดวางบิลแล้ว',
      description:
        billingModeDraft === 'TRIP'
          ? 'ออก invoice จากเมนู «ทำใบแจ้งหนี้แบบ Trip»'
          : 'ออก invoice จากเมนู «ทำใบแจ้งหนี้แบบ Monthly» (ปิด PO+เดือน)',
    });
  };

  const handleApproveContract = async () => {
    if (!mcRef || !canApproveContract || !contract) return;
    updateDocumentNonBlocking(mcRef, {
      status: 'active',
      approvedAt: Date.now(),
      approvedBy: currentUser?.displayName || 'System',
      updatedAt: Date.now(),
    });
    await addContractChangeLog({
      actionType: 'APPROVE_CONTRACT',
      changedFields: ['status'],
      beforeSummary: `status=${contract.status}`,
      afterSummary: 'status=active',
    });
    if (contract.parentContractId) {
      const parentRef = doc(firestore!, 'main_contracts', contract.parentContractId);
      updateDocumentNonBlocking(parentRef, {
        status: 'revised',
        supersededByContractId: contract.id,
        updatedAt: Date.now(),
      });
      // Master revision approved: keep supplemental document numbers,
      // but align inherited term fields to latest approved master.
      if ((contract.contractType || 'master') === 'master') {
        const supplementsSnap = await getDocs(
          query(collection(firestore!, 'main_contracts'), where('parentContractId', '==', contract.parentContractId))
        );
        supplementsSnap.forEach((s) => {
          const d = s.data() as Partial<MainContract>;
          if ((d.contractType || 'master') === 'supplemental') {
            updateDocumentNonBlocking(doc(firestore!, 'main_contracts', s.id), {
              startDate: contract.startDate,
              endDate: contract.endDate,
              currency: contract.currency,
              billingTerms: contract.billingTerms,
              paymentTerms: contract.paymentTerms,
              rateMultiplierPolicy: contract.rateMultiplierPolicy || DEFAULT_RATE_POLICY,
              contractSellWeeklyRestPattern: contract.contractSellWeeklyRestPattern,
              contractCostWeeklyRestPattern: contract.contractCostWeeklyRestPattern,
              contractSellCalendarHolidays: contract.contractSellCalendarHolidays,
              contractCostCalendarHolidays: contract.contractCostCalendarHolidays,
              contractSellSpecialDays: contract.contractSellSpecialDays,
              contractCostSpecialDays: contract.contractCostSpecialDays,
              inheritTermsFromContractId: contract.id,
              updatedAt: Date.now(),
            });
          }
        });
      }
    }
    toast({ title: 'อนุมัติสัญญาแล้ว', description: 'สัญญาถูกเปิดใช้งานเป็น Active แล้ว' });
  };

  const handleAddRate = () => {
    if (!ratesQuery || !contract) return;
    if (!contractAllowsPositionRateMutation(contract)) {
      showActiveRatesLockedToast();
      return;
    }
    const dupForPosition = rates?.find((r) => r.positionId === newRate.positionId);
    if (dupForPosition) {
      setAddRatePositionDuplicate(dupForPosition);
      return;
    }
    const otKey = (newRate.overtimeRuleKey || DEFAULT_OT_KEY) as OvertimeRuleKey;

    const onSell =
      canEditSellSide && Number.isFinite(Number(newRate.sellRateOnshore)) && Number(newRate.sellRateOnshore) > 0
        ? Number(newRate.sellRateOnshore)
        : undefined;
    const offSell =
      canEditSellSide && Number.isFinite(Number(newRate.sellRateOffshore)) && Number(newRate.sellRateOffshore) > 0
        ? Number(newRate.sellRateOffshore)
        : undefined;
    const sanitizedMatrix = sanitizePositionRateMatrix(newRate.rateMatrix);
    const matrixSync = preparePositionRateMatrixPayload(
      { ...newRate, sellRateOnshore: onSell, sellRateOffshore: offSell, rateMatrix: sanitizedMatrix },
      { syncLegacySell: canEditSellSide },
    );
    const normalizedSellRate = canEditSellSide
      ? (matrixSync.sellRate ?? legacySellRateMirror({ ...newRate, sellRateOnshore: onSell, sellRateOffshore: offSell }))
      : 0;
    const finalOnSell = matrixSync.sellRateOnshore ?? onSell;
    const finalOffSell = matrixSync.sellRateOffshore ?? offSell;

    const onshoreCostStr = String(sanitizedMatrix?.cost?.onshore?.workingDay ?? '').trim();
    const offshoreCostStr = String(sanitizedMatrix?.cost?.offshore?.workingDay ?? '').trim();
    if (canEditCostSide && (onshoreCostStr || offshoreCostStr)) {
      commitLaborBaselines(newRate.positionId || '', onshoreCostStr, offshoreCostStr, { onshore: 0, offshore: 0 });
    }

    const { costBaseline: _dropCost, ...newRateFields } = newRate;
    const policySell = effectiveRatePolicy.sell || {};
    const policyCost = effectiveRatePolicy.cost || {};
    const otOpt = OVERTIME_RULE_OPTIONS.find((o) => o.key === otKey);

    addDocumentNonBlocking(ratesQuery, {
      ...newRateFields,
      positionId: newRate.positionId || '',
      sellRate: normalizedSellRate,
      ...(finalOnSell != null ? { sellRateOnshore: finalOnSell } : {}),
      ...(finalOffSell != null ? { sellRateOffshore: finalOffSell } : {}),
      ...(sanitizedMatrix ? { rateMatrix: sanitizedMatrix } : {}),
      billingUnit: newRate.billingUnit || 'daily',
      ...normalizeNormalWorkHoursFields(newRate),
      overtimeRuleKey: otKey,
      overtimeRule: newRate.overtimeRule?.trim() || (otOpt ? `${otOpt.label} — ${otOpt.description}` : otKey),
      sellOtRules: {
        afterShift: Number(policySell.otAfterShift ?? 1.5),
        holiday: Number(policySell.holiday ?? 1),
        publicHoliday: Number(policySell.publicHoliday ?? 1),
        sunday: Number(policySell.sunday ?? 1),
        sundayOt: Number(policySell.sundayOt ?? 1.5),
      },
      costOtRules: {
        afterShift: Number(policyCost.otAfterShift ?? 1.5),
        holiday: Number(policyCost.holiday ?? 1),
        publicHoliday: Number(policyCost.publicHoliday ?? 1),
        sunday: Number(policyCost.sunday ?? 1),
        sundayOt: Number(policyCost.sundayOt ?? 1.5),
      },
      active: true,
      notes: newRate.notes || ''
    });
    addContractChangeLog({
      actionType: 'ADD_POSITION_RATE',
      changedFields: ['position_rates'],
      beforeSummary: 'new_rate',
      afterSummary: JSON.stringify({
        position: positionLabel(newRate.positionId || ''),
        sellRate: normalizedSellRate,
        ...normalizeNormalWorkHoursFields(newRate),
      }),
    });
    setIsAddRateOpen(false);
    setNewRate(createInitialNewRateForm());
    toast({ title: "เพิ่มอัตราราคาสำเร็จ" });
  };

  const handleUpdatePositionRate = (rateId: string, payload: Record<string, unknown>) => {
    if (!firestore || !contract) return;
    if (!contractAllowsPositionRateMutation(contract)) {
      showActiveRatesLockedToast();
      return;
    }
    const existing = rates?.find((r) => r.id === rateId);
    updateDocumentNonBlocking(doc(firestore, 'main_contracts', id, 'position_rates', rateId), payload);
    const rateLogUnchanged =
      !!existing &&
      JSON.stringify({
        sellRate: existing.sellRate ?? null,
        sellRateOnshore: existing.sellRateOnshore ?? null,
        sellRateOffshore: existing.sellRateOffshore ?? null,
        billingUnit: existing.billingUnit ?? null,
        normalWorkHoursOnshore: effectiveNormalWorkHoursOnshore(existing),
        normalWorkHoursOffshore: effectiveNormalWorkHoursOffshore(existing),
        overtimeRuleKey: existing.overtimeRuleKey ?? null,
        notes: existing.notes || '',
        rateMatrix: existing.rateMatrix ?? null,
      }) ===
        JSON.stringify({
          sellRate: payload.sellRate ?? existing.sellRate ?? null,
          sellRateOnshore:
            payload.sellRateOnshore && typeof payload.sellRateOnshore === 'object'
              ? null
              : (payload.sellRateOnshore ?? existing.sellRateOnshore ?? null),
          sellRateOffshore:
            payload.sellRateOffshore && typeof payload.sellRateOffshore === 'object'
              ? null
              : (payload.sellRateOffshore ?? existing.sellRateOffshore ?? null),
          billingUnit: payload.billingUnit ?? existing.billingUnit ?? null,
          normalWorkHoursOnshore: payload.normalWorkHoursOnshore ?? effectiveNormalWorkHoursOnshore(existing),
          normalWorkHoursOffshore: payload.normalWorkHoursOffshore ?? effectiveNormalWorkHoursOffshore(existing),
          overtimeRuleKey: payload.overtimeRuleKey ?? existing.overtimeRuleKey ?? null,
          notes: payload.notes ?? existing.notes ?? '',
          rateMatrix:
            payload.rateMatrix && typeof payload.rateMatrix === 'object' && 'rateMatrix' in (payload.rateMatrix as object)
              ? null
              : (payload.rateMatrix ?? existing.rateMatrix ?? null),
        });
    if (rateLogUnchanged) {
      toast({ title: 'บันทึกอัตราราคาแล้ว' });
      return;
    }
    addContractChangeLog({
      actionType: 'UPDATE_POSITION_RATE',
      changedFields: Object.keys(payload).filter((k) => k !== 'updatedAt'),
      rateId,
      positionId: existing?.positionId,
      beforeSummary: existing
        ? JSON.stringify({
            position: positionLabel(existing.positionId),
            sellRate: existing.sellRate,
            sellRateOnshore: existing.sellRateOnshore,
            sellRateOffshore: existing.sellRateOffshore,
            billingUnit: existing.billingUnit,
            normalWorkHoursOnshore: effectiveNormalWorkHoursOnshore(existing),
            normalWorkHoursOffshore: effectiveNormalWorkHoursOffshore(existing),
            overtimeRuleKey: existing.overtimeRuleKey,
            notes: existing.notes || '',
          })
        : `rate_id=${rateId}`,
      afterSummary: JSON.stringify({
        position: existing ? positionLabel(existing.positionId) : rateId,
        ...payload,
      }),
    });
    toast({ title: 'บันทึกอัตราราคาแล้ว' });
  };

  const commitRateSheetCell = useCallback(
    (
      rate: PositionRate,
      side: RateSheetSide,
      col: RateSheetColumnDef,
      value: number | undefined,
    ) => {
      if (!firestore || !contract) return;
      if (!contractAllowsPositionRateMutation(contract)) {
        showActiveRatesLockedToast();
        return;
      }
      if (side === 'sell' && !canEditSellSide) return;
      if (side === 'cost' && !canEditCostSide) return;

      const matrix = patchRateSheetCell(rate.rateMatrix, side, col, value);
      const payload: Record<string, unknown> = { updatedAt: Date.now() };
      if (matrix) payload.rateMatrix = matrix;
      else payload.rateMatrix = deleteField();

      if (side === 'sell') {
        const sync = preparePositionRateMatrixPayload({ ...rate, rateMatrix: matrix }, { syncLegacySell: true });
        if (sync.sellRate != null) payload.sellRate = sync.sellRate;
        if (sync.sellRateOnshore != null) payload.sellRateOnshore = sync.sellRateOnshore;
        else if (col.category === 'onshore_working_day' && value == null) payload.sellRateOnshore = deleteField();
        if (sync.sellRateOffshore != null) payload.sellRateOffshore = sync.sellRateOffshore;
        else if (col.category === 'offshore_working_day' && value == null) payload.sellRateOffshore = deleteField();
      }

      updateDocumentNonBlocking(doc(firestore, 'main_contracts', id, 'position_rates', rate.id), payload);
      addContractChangeLog({
        actionType: 'UPDATE_RATE_SHEET_CELL',
        changedFields: ['rateMatrix', ...(side === 'sell' ? ['sellRate', 'sellRateOnshore', 'sellRateOffshore'] : [])],
        rateId: rate.id,
        positionId: rate.positionId,
        beforeSummary: JSON.stringify({ side, col: col.excelKey, matrix: rate.rateMatrix ?? null }),
        afterSummary: JSON.stringify({ side, col: col.excelKey, value: value ?? null, matrix: matrix ?? null }),
      });
    },
    [
      firestore,
      contract,
      contractAllowsPositionRateMutation,
      canEditSellSide,
      canEditCostSide,
      id,
      showActiveRatesLockedToast,
    ],
  );

  const handleRateSheetBulkImport = useCallback(
    async (updates: { rateId: string; payload: Record<string, unknown>; positionLabel: string }[]) => {
      if (!firestore || !contract) return { applied: 0, skipped: updates.length, warnings: ['ไม่มีสิทธิ์'] };
      if (!contractAllowsPositionRateMutation(contract)) {
        showActiveRatesLockedToast();
        return { applied: 0, skipped: updates.length, warnings: [] };
      }

      let applied = 0;
      for (const u of updates) {
        updateDocumentNonBlocking(
          doc(firestore, 'main_contracts', id, 'position_rates', u.rateId),
          u.payload,
        );
        addContractChangeLog({
          actionType: 'IMPORT_RATE_SHEET_ROW',
          changedFields: Object.keys(u.payload).filter((k) => k !== 'updatedAt'),
          rateId: u.rateId,
          beforeSummary: 'excel_import',
          afterSummary: JSON.stringify({ position: u.positionLabel, ...u.payload }),
        });
        applied++;
      }
      return { applied, skipped: 0, warnings: [] };
    },
    [firestore, contract, contractAllowsPositionRateMutation, id, showActiveRatesLockedToast],
  );

  const deleteRate = (rateId: string) => {
    if (!firestore || !contract) return;
    if (!contractAllowsPositionRateMutation(contract)) {
      showActiveRatesLockedToast();
      return;
    }
    if (confirm('ยืนยันการลบอัตราราคานี้?')) {
      const existing = rates?.find(r => r.id === rateId);
      deleteDocumentNonBlocking(doc(firestore, 'main_contracts', id, 'position_rates', rateId));
      addContractChangeLog({
        actionType: 'DELETE_POSITION_RATE',
        changedFields: ['position_rates'],
        positionId: existing?.positionId,
        rateId,
        beforeSummary: existing
          ? JSON.stringify({
              position: positionLabel(existing.positionId),
              sellRate: existing.sellRate,
            })
          : 'unknown_rate',
        afterSummary: 'deleted',
      });
      toast({ title: "ลบข้อมูลสำเร็จ" });
    }
  };

  const baselineOverride = (raw: string, positionDefault: number): number | undefined => {
    const v = parseFloat(raw.trim());
    if (!Number.isFinite(v) || v <= 0) return undefined;
    if (positionDefault > 0 && Math.abs(v - positionDefault) < 1e-9) return undefined;
    return v;
  };

  const sameBaseline = (a?: number, b?: number) => {
    const an = Number(a);
    const bn = Number(b);
    const aOk = Number.isFinite(an) && an > 0;
    const bOk = Number.isFinite(bn) && bn > 0;
    if (!aOk && !bOk) return true;
    return aOk && bOk && Math.abs(an - bn) < 1e-9;
  };

  /** บันทึกต้นทุนสัญญาครั้งเดียวทั้ง Onshore และ Offshore — ว่างหรือเท่าฐานตำแหน่ง = ใช้ค่า Position */
  const commitLaborBaselines = (
    positionId: string,
    onshoreRaw: string,
    offshoreRaw: string,
    defaults: { onshore: number; offshore: number },
  ) => {
    if (!firestore || !canEditCostSide || !contract || !positionId) return;
    if (contract.status === 'active' && !canEditActivePositionRates) return;
    const prev = contract.laborCostBaselinesByPositionId || {};
    const prevRow = prev[positionId] || {};
    const nextOnshore = baselineOverride(onshoreRaw, defaults.onshore);
    const nextOffshore = baselineOverride(offshoreRaw, defaults.offshore);
    const onshoreChanged = !sameBaseline(prevRow.onshore, nextOnshore);
    const offshoreChanged = !sameBaseline(prevRow.offshore, nextOffshore);
    if (!onshoreChanged && !offshoreChanged) return;

    const row: { onshore?: number; offshore?: number } = {};
    if (nextOnshore != null) row.onshore = nextOnshore;
    if (nextOffshore != null) row.offshore = nextOffshore;
    const next: Record<string, { onshore?: number; offshore?: number }> = { ...prev };
    if (Object.keys(row).length === 0) delete next[positionId];
    else next[positionId] = row;

    updateDocumentNonBlocking(doc(firestore, 'main_contracts', id), {
      laborCostBaselinesByPositionId: next,
      updatedAt: Date.now(),
    });
    const changedFields: string[] = [];
    if (onshoreChanged) changedFields.push('onshore');
    if (offshoreChanged) changedFields.push('offshore');
    addContractChangeLog({
      actionType: 'UPDATE_LABOR_BASELINE',
      changedFields,
      positionId,
      beforeSummary: JSON.stringify({
        position: positionLabel(positionId),
        onshore: prevRow.onshore,
        offshore: prevRow.offshore,
      }),
      afterSummary: JSON.stringify({
        position: positionLabel(positionId),
        onshore: row.onshore,
        offshore: row.offshore,
      }),
    });
  };

  const handleDeleteDraftContract = async () => {
    if (!firestore || !currentUser || !contract) return;
    if (!isSystemAdmin(currentUser) || contract.status !== 'pending') return;
    if (!confirm('ยืนยันการลบสัญญาฉบับร่างนี้?')) return;

    try {
      (rates || []).forEach((rate) => {
        deleteDocumentNonBlocking(doc(firestore, 'main_contracts', id, 'position_rates', rate.id));
      });
      deleteDocumentNonBlocking(doc(firestore, 'main_contracts', id));
      toast({ title: 'ลบเอกสารฉบับร่างแล้ว' });
      router.push('/main-contracts');
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'ลบเอกสารไม่สำเร็จ',
        description: error?.message || 'กรุณาลองใหม่',
      });
    }
  };

  if (isUserLoading || userLoading || !currentUser) return null;

  if (!isAuthorized) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
          <ShieldAlert className="h-12 w-12 text-destructive opacity-50" />
          <h2 className="text-xl font-bold">Access Denied (จำกัดสิทธิ์เฉพาะผู้จัดการ)</h2>
          <p className="text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงรายละเอียดสัญญาหลัก กรุณาติดต่อหัวหน้าแผนก</p>
        </div>
      </AppShell>
    );
  }

  if (isMCLoading || !contract) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-12 w-12 animate-spin text-primary" />
      </div>
    );
  }

  const customer = customers?.find(c => c.id === contract.customerId);
  const isPendingContract = contract.status === 'pending';
  const isActiveContract = contract.status === 'active';
  const isHistoricalLockedContract = contract.status === 'revised' || contract.status === 'closed' || contract.status === 'expired';
  const isSupplementalContract = (contract.contractType || 'master') === 'supplemental';
  const effectiveRatePolicy: NonNullable<MainContract['rateMultiplierPolicy']> = (() => {
    const source = isSupplementalContract
      ? inheritedPolicyContract?.rateMultiplierPolicy || contract.rateMultiplierPolicy
      : (isEditing ? editedMC.rateMultiplierPolicy : contract.rateMultiplierPolicy);
    return mergeRatePolicy(source);
  })();

  const editingRateRow =
    editingRateId && rates ? (rates.find((r) => r.id === editingRateId) ?? null) : null;

  /** โหมดแก้ไขชุดเดียว — Active/Pending กด「แก้ไขข้อมูล」แล้วแก้ได้ (ไม่บังคับสร้างฉบับ Pending) */
  const headerEditUnlocked = isEditing && (isPendingContract || isActiveContract);
  const multSellDisabled =
    isSupplementalContract ||
    !headerEditUnlocked ||
    (isActiveContract && !canEditActiveContractMultipliers && !canEditSellSide);
  const multCostDisabled =
    isSupplementalContract ||
    !canViewCostFields ||
    !headerEditUnlocked ||
    (isActiveContract ? !canEditActiveContractMultipliers : false);
  const policySellLive = effectiveRatePolicy.sell;
  const policyCostLive = effectiveRatePolicy.cost;
  const policyCostLumpLive = effectiveRatePolicy.costLumpSum ?? DEFAULT_COST_LUMP_SUM;

  const mobLocationsLive: ContractMobDemobLocation[] = (() => {
    if (isSupplementalContract) return getEffectiveMobDemobLocations(inheritedPolicyContract || contract);
    if (headerEditUnlocked) {
      return getEffectiveMobDemobLocations({ mobDemobLocations: editedMC.mobDemobLocations });
    }
    return getEffectiveMobDemobLocations(contract);
  })();
  const mobLocationsDisabled =
    isSupplementalContract ||
    !headerEditUnlocked ||
    (isActiveContract && !canEditActiveContractMultipliers);

  const canMutatePositionRates =
    contractAllowsPositionRateMutation(contract);

  const handleRecalculateRatesFromPolicy = async () => {
    if (!firestore || !contract) throw new Error('ไม่พบสัญญา');
    if (!contractAllowsPositionRateMutation(contract)) {
      showActiveRatesLockedToast();
      throw new Error('ไม่มีสิทธิ์แก้ไขอัตราราคา');
    }
    const list = ratesSortedByPosition ?? [];
    if (list.length === 0) return { updated: 0 };

    let updated = 0;
    for (const rate of list) {
      const computed = recalculatePositionRateMatrixFromContractPolicy(
        rate.rateMatrix,
        effectiveRatePolicy,
        {
          normalOnshoreHours: effectiveNormalWorkHoursOnshore(rate),
          normalOffshoreHours: effectiveNormalWorkHoursOffshore(rate),
        },
      );
      const prev = sanitizePositionRateMatrix(rate.rateMatrix) ?? createEmptyPositionRateMatrix();
      const nextMatrix = sanitizePositionRateMatrix({
        sell: canEditSellSide ? computed.sell : prev.sell,
        cost: canEditCostSide ? computed.cost : prev.cost,
      }) ?? createEmptyPositionRateMatrix();
      const sync = preparePositionRateMatrixPayload(
        { ...rate, rateMatrix: nextMatrix },
        { syncLegacySell: canEditSellSide },
      );
      const payload: Record<string, unknown> = {
        rateMatrix: sync.rateMatrix ?? nextMatrix,
        updatedAt: Date.now(),
      };
      if (canEditSellSide) {
        if (sync.sellRate != null) payload.sellRate = sync.sellRate;
        if (sync.sellRateOnshore != null) payload.sellRateOnshore = sync.sellRateOnshore;
        if (sync.sellRateOffshore != null) payload.sellRateOffshore = sync.sellRateOffshore;
      }
      updateDocumentNonBlocking(
        doc(firestore, 'main_contracts', id, 'position_rates', rate.id),
        payload,
      );
      updated++;
    }

    await addContractChangeLog({
      actionType: 'RECALCULATE_RATES_FROM_POLICY',
      changedFields: ['rateMatrix', 'sellRate', 'sellRateOnshore', 'sellRateOffshore'],
      beforeSummary: 'manual_recalculate',
      afterSummary: JSON.stringify({
        updated,
        sellFieldModes: effectiveRatePolicy.sellFieldModes,
        costFieldModes: effectiveRatePolicy.costFieldModes,
      }),
    });
    return { updated };
  };

  const holidayScheduleSource = ((): MainContract => {
    if (isSupplementalContract) return (inheritedPolicyContract || contract) as MainContract;
    if (headerEditUnlocked) return { ...contract, ...editedMC } as MainContract;
    return contract;
  })();
  const holidayResolved = resolveContractHolidaySchedule(holidayScheduleSource);

  const headerActions = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {(isActiveContract || isPendingContract) && canModify && !isSupplementalContract ? (
        <>
          <Button
            variant="outline"
            onClick={() => {
              if (isEditing) {
                setEditedMC(contract);
                setIsEditing(false);
              } else {
                beginHeaderEdit();
              }
            }}
          >
            {isEditing ? 'ยกเลิก' : 'แก้ไขข้อมูล'}
          </Button>
          {isPendingContract && isSystemAdmin(currentUser) && (
            <Button variant="destructive" onClick={handleDeleteDraftContract}>
              ลบฉบับร่าง
            </Button>
          )}
        </>
      ) : isPendingContract && canModify && isSupplementalContract ? (
        <Button
          variant="outline"
          onClick={() => {
            if (isEditing) {
              setEditedMC(contract);
              setIsEditing(false);
            } else {
              beginHeaderEdit();
            }
          }}
        >
          {isEditing ? 'ยกเลิก' : 'แก้ไขข้อมูล'}
        </Button>
      ) : isHistoricalLockedContract ? (
        <Button variant="outline" disabled>
          เอกสารประวัติ (ล็อก)
        </Button>
      ) : null}
      {isPendingContract && canApproveContract && (
        <Button className="gap-2 bg-green-600 hover:bg-green-700" onClick={handleApproveContract}>
          อนุมัติสัญญา (Approve)
        </Button>
      )}
      {isEditing && canModify && (isActiveContract || isPendingContract) && (
        <Button className="gap-2" onClick={() => void handleSaveMaster()}>
          <Save className="h-4 w-4" /> บันทึก
        </Button>
      )}
    </div>
  );

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6">
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as MainContractTab)} className="w-full">
          <div
            className="sticky z-20 -mx-6 space-y-4 border-b bg-background/95 px-6 pb-3 pt-1 backdrop-blur supports-[backdrop-filter]:bg-background/85"
            style={{ top: COMPANY_NAV_BAR_HEIGHT }}
          >
            <div className="flex items-center gap-4">
              <Button variant="ghost" size="icon" asChild>
                <Link href="/main-contracts"><ArrowLeft className="h-5 w-5" /></Link>
              </Button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-3xl font-bold tracking-tight">{contract.title}</h1>
                  <Badge variant="outline" className="font-mono text-primary border-primary/20">{contract.contractNumber}</Badge>
                  <Badge variant={contract.status === 'active' ? 'default' : 'secondary'}>{contract.status.toUpperCase()}</Badge>
                </div>
                <p className="text-muted-foreground flex items-center gap-2 mt-1">
                  <Building2 className="h-4 w-4 shrink-0" /> {customer?.name || 'Loading customer...'}
                </p>
                {contract.serviceAgreementNo?.trim() ? (
                  <p className="text-sm text-muted-foreground mt-1">
                    เลขที่สัญญาลูกค้า (Service Agreement No.):{' '}
                    <span className="font-mono font-medium text-foreground">{contract.serviceAgreementNo}</span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <TabsList className="grid h-auto w-full grid-cols-4 bg-muted/50 p-1 md:w-fit">
                <TabsTrigger value="info" className="gap-2 py-2 px-6"><FileText className="h-4 w-4" /> ข้อมูลสัญญาหลัก</TabsTrigger>
                <TabsTrigger value="rates" className="gap-2 py-2 px-6"><CircleDollarSign className="h-4 w-4" /> อัตราราคาตามตำแหน่ง</TabsTrigger>
                <TabsTrigger value="pos" className="gap-2 py-2 px-6"><ShoppingCart className="h-4 w-4" /> Customer PO</TabsTrigger>
                <TabsTrigger value="logs" className="gap-2 py-2 px-6"><History className="h-4 w-4" /> ประวัติแก้ไข</TabsTrigger>
              </TabsList>
              {headerActions}
            </div>
          </div>

          <TabsContent value="info" className="mt-6">
            <Card>
              <CardHeader><CardTitle>รายละเอียดสัญญาหลัก (Master Agreement Header)</CardTitle></CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-2 min-w-0">
                    <Label className="whitespace-nowrap">รหัสสัญญา (Contract Code)</Label>
                    <Input disabled value={contract.contractNumber} className="font-mono text-sm" />
                  </div>
                  <div className="space-y-2">
                    <Label>ลูกค้า (Customer)</Label>
                    <Select disabled={!headerEditUnlocked} onValueChange={v => setEditedMC({...editedMC, customerId: v})} value={isEditing ? editedMC.customerId : contract.customerId}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {customers?.map(c => (
                          <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>ชื่อสัญญา (Contract Title)</Label>
                    <Input disabled={!headerEditUnlocked} value={isEditing ? editedMC.title : contract.title} onChange={e => setEditedMC({...editedMC, title: e.target.value})} />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label>เลขที่สัญญา (Service Agreement No.)</Label>
                    <Input
                      disabled={!headerEditUnlocked}
                      value={
                        headerEditUnlocked
                          ? (editedMC.serviceAgreementNo ?? '')
                          : (contract.serviceAgreementNo ?? '')
                      }
                      onChange={(e) => setEditedMC({ ...editedMC, serviceAgreementNo: e.target.value })}
                      placeholder="เลขที่เอกสารอ้างอิงฝั่งลูกค้า"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-2">
                    <Label>วันที่เริ่มสัญญา</Label>
                    <DatePickerThaiBE
                      disabled={!headerEditUnlocked || isSupplementalContract}
                      value={isEditing ? editedMC.startDate ?? contract.startDate : contract.startDate}
                      onChange={(ts) => setEditedMC({ ...editedMC, startDate: ts })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>วันที่สิ้นสุดสัญญา</Label>
                    <DatePickerThaiBE
                      disabled={!headerEditUnlocked || isSupplementalContract}
                      value={isEditing ? editedMC.endDate ?? contract.endDate : contract.endDate}
                      onChange={(ts) => setEditedMC({ ...editedMC, endDate: ts })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>สกุลเงิน (Currency)</Label>
                    <Select disabled={!headerEditUnlocked || isSupplementalContract} onValueChange={v => setEditedMC({...editedMC, currency: v})} value={isEditing ? editedMC.currency : contract.currency}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="THB">THB</SelectItem>
                        <SelectItem value="USD">USD</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>สถานะสัญญา</Label>
                    <Input disabled value={`${contract.status.toUpperCase()} (ระบบกำหนดอัตโนมัติ)`} />
                  </div>
                  <div className="space-y-2">
                    <Label>อัตรา VAT (%)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      disabled={!headerEditUnlocked || isSupplementalContract}
                      value={isEditing ? (editedMC.vatPercent ?? contract.vatPercent ?? 7) : (contract.vatPercent ?? 7)}
                      onChange={(e) => setEditedMC({ ...editedMC, vatPercent: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>เงื่อนไขการวางบิล (Billing Terms)</Label>
                    <Input disabled={!headerEditUnlocked || isSupplementalContract} value={isEditing ? editedMC.billingTerms : contract.billingTerms} onChange={e => setEditedMC({...editedMC, billingTerms: e.target.value})} />
                  </div>
                  <div className="space-y-2">
                    <Label>เงื่อนไขการชำระเงิน (Payment Terms)</Label>
                    <Input disabled={!headerEditUnlocked || isSupplementalContract} value={isEditing ? editedMC.paymentTerms : contract.paymentTerms} onChange={e => setEditedMC({...editedMC, paymentTerms: e.target.value})} />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label>โหมดวางบิล (Billing Mode)</Label>
                    <Select
                      disabled={!canModify || isSupplementalContract || !headerEditUnlocked}
                      value={
                        headerEditUnlocked
                          ? (editedMC.billingMode ?? contract.billingMode ?? 'MONTHLY')
                          : (contract.billingMode ?? 'MONTHLY')
                      }
                      onValueChange={(v) => {
                        const mode = v as ContractBillingMode;
                        setEditedMC({ ...editedMC, billingMode: mode });
                        setBillingModeDraft(mode);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MONTHLY">MONTHLY — ปิด PO+เดือน แล้วออก invoice รวม</SelectItem>
                        <SelectItem value="TRIP">TRIP — วางบิลตามรอบ M1→D1 (หลายคนต่อ invoice ได้)</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      ปัจจุบัน: {billingModeLabel(
                        headerEditUnlocked
                          ? (editedMC.billingMode ?? contract.billingMode)
                          : contract.billingMode,
                      )}
                      {' · '}
                      Payroll ปิดรายเดือนเหมือนเดิมทั้งสองโหมด
                    </p>
                  </div>
                </div>
                <div className="space-y-2 min-w-0">
                    <Label>คำแนะนำ</Label>
                    {(contract.billingMode === 'TRIP' ||
                      billingModeDraft === 'TRIP' ||
                      editedMC.billingMode === 'TRIP') ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30 grid grid-cols-1 gap-3 lg:grid-cols-[2fr_3fr] lg:items-start">
                        <div className="space-y-2 min-w-0">
                          <p className="font-medium text-amber-900 dark:text-amber-100">ทำใบแจ้งหนี้แบบ Trip</p>
                          <p className="text-muted-foreground text-xs leading-relaxed">
                            หลังปิด Payroll รายเดือน → ไปที่{' '}
                            <Link href="/accounting/trip-billing" className="font-medium text-primary underline">
                              ทำใบแจ้งหนี้แบบ Trip
                            </Link>
                            {' '}→ เลือก PO → ซิงก์ → อนุมัติชุด → สร้าง Invoice
                          </p>
                        </div>
                        <div className="space-y-2 min-w-0 lg:border-l lg:border-amber-200/80 lg:pl-3 dark:lg:border-amber-800">
                          <Label>คิดค่า Mob/Demob ไป-กลับ (MOB fee) ใน invoice Trip</Label>
                          <Select
                            disabled={!canModify || isSupplementalContract || !headerEditUnlocked}
                            value={
                              headerEditUnlocked
                                ? editedMC.tripBillMobDemobFee === true
                                  ? 'yes'
                                  : 'no'
                                : contract.tripBillMobDemobFee === true
                                  ? 'yes'
                                  : 'no'
                            }
                            onValueChange={(v) => {
                              const enabled = v === 'yes';
                              setEditedMC({ ...editedMC, tripBillMobDemobFee: enabled });
                              setTripBillMobDemobFeeDraft(enabled);
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="no">ไม่มี — ไม่เพิ่มบรรทัดค่า MOB</SelectItem>
                              <SelectItem value="yes">มี — 1 คน / 1 trip = 1 ค่า MOB (จากตารางราคา)</SelectItem>
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">
                            อัตราดึงจากคอลัมน์ Mob/Demob ในตารางราคา offshore — ถ้ามีหลายจุด (เช่น Songkhla / Sattahip)
                            ระบบจะถามตอนสร้าง invoice
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-slate-200 bg-muted/40 p-3 text-sm h-10 flex items-center">
                        <p className="text-muted-foreground text-xs leading-snug truncate">
                          <span className="font-medium text-foreground">Monthly</span>
                          {' · '}
                          <Link href="/draft-invoices" className="font-medium text-primary underline">
                            ทำใบแจ้งหนี้
                          </Link>
                        </p>
                      </div>
                    )}
                </div>
                </div>

                <div className="space-y-3 rounded-lg border p-4">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-start md:gap-4">
                    <div className="min-w-0">
                      <Label className="text-base font-semibold">กฎตัวคูณประจำสัญญา</Label>
                      {isSupplementalContract && (
                        <p className="text-xs text-muted-foreground mt-1">
                          สัญญาเพิ่มเติมจะ inherit กฎตัวคูณจากสัญญาหลักอัตโนมัติ
                        </p>
                      )}
                      {isActiveContract && !isSupplementalContract && (
                        <p className="text-xs text-amber-800 mt-1">
                          สัญญา Active: กด「แก้ไขข้อมูล」ด้านบน แล้วแก้ตัวคูณ/ปฏิทิน/เงื่อนไขในชุดเดียวกัน — ระบบบันทึกประวัติและผู้แก้ไข
                        </p>
                      )}
                    </div>
                    <div className="rounded-md border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground space-y-1 md:justify-self-stretch">
                      <p className="font-medium text-foreground">ความหมายปุ่มโหมดแต่ละช่อง</p>
                      <p>
                        <span className="font-semibold text-foreground">(×)</span> ใช้ค่าในช่องเป็นตัวคูณ — เช่น 2,000 × 1.5
                      </p>
                      <p>
                        <span className="font-semibold text-foreground">(+)</span> ใช้ค่าในช่องเป็นตัวบวก (บาท) — เช่น 2,000 + 200 = 2,200
                      </p>
                      <p>
                        <span className="font-semibold text-foreground">(F)</span> ใช้ค่าในช่องเป็นค่าคงที่ — ไม่คูณ/บวกกับฐาน ใช้ตัวเลขในช่องตรง ๆ
                      </p>
                    </div>
                  </div>
                  {(() => {
                    type MultSide = 'sell' | 'cost' | 'costLumpSum';
                    const patchSide = (
                      side: MultSide,
                      key: ContractSellMultiplierKey | ContractCostMultiplierKey,
                      raw: string,
                    ) => {
                      const v = Number(raw) || 0;
                      const prevSide =
                        side === 'costLumpSum'
                          ? effectiveRatePolicy.costLumpSum ?? DEFAULT_COST_LUMP_SUM
                          : effectiveRatePolicy[side];
                      setEditedMC({
                        ...editedMC,
                        rateMultiplierPolicy: {
                          ...effectiveRatePolicy,
                          [side]: { ...prevSide, [key]: v },
                        },
                      });
                    };
                    const patchFieldMode = (
                      side: MultSide,
                      key: RatePolicyFieldKey,
                      mode: RatePolicyApplyMode,
                    ) => {
                      const modesKey =
                        side === 'sell'
                          ? 'sellFieldModes'
                          : side === 'costLumpSum'
                            ? 'costLumpSumFieldModes'
                            : 'costFieldModes';
                      const prev = effectiveRatePolicy[modesKey] || {};
                      setEditedMC({
                        ...editedMC,
                        rateMultiplierPolicy: {
                          ...effectiveRatePolicy,
                          [modesKey]: { ...prev, [key]: mode },
                        },
                      });
                    };
                    const fieldModeToggle = (
                      side: MultSide,
                      key: RatePolicyFieldKey,
                      disabled: boolean,
                      live: RatePolicyApplyMode,
                    ) => {
                      const opts: { mode: RatePolicyApplyMode; mark: string; title: string }[] = [
                        { mode: 'multiply', mark: '×', title: 'ตัวคูณ' },
                        { mode: 'add', mark: '+', title: 'บวกเพิ่ม' },
                        { mode: 'fixed', mark: 'F', title: 'ค่าคงที่' },
                      ];
                      return (
                        <div className="inline-flex rounded border bg-background p-0.5 gap-0.5">
                          {opts.map((o) => (
                            <button
                              key={o.mode}
                              type="button"
                              title={o.title}
                              disabled={disabled}
                              onClick={() => patchFieldMode(side, key, o.mode)}
                              className={cn(
                                'h-5 min-w-[1.35rem] rounded px-1 text-[10px] font-bold leading-none',
                                live === o.mode
                                  ? 'bg-primary text-primary-foreground'
                                  : 'text-muted-foreground hover:bg-muted',
                                disabled && 'opacity-50 cursor-not-allowed',
                              )}
                            >
                              {o.mark}
                            </button>
                          ))}
                        </div>
                      );
                    };
                    const multField = (
                      side: MultSide,
                      key: ContractSellMultiplierKey,
                      label: string,
                      disabled: boolean,
                      live:
                        | ContractRateMultiplierPolicy['sell']
                        | ContractRateMultiplierPolicy['cost']
                        | NonNullable<ContractRateMultiplierPolicy['costLumpSum']>,
                    ) => {
                      const fieldKey = key as RatePolicyFieldKey;
                      const mode = resolveContractFieldApplyMode(effectiveRatePolicy, side, fieldKey);
                      const step = mode === 'multiply' ? '0.1' : '1';
                      return (
                        <div key={`${side}-${key}`} className="space-y-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Label
                                  htmlFor={`${side}-mult-${key}`}
                                  className="min-w-0 cursor-default truncate text-[11px] font-medium text-muted-foreground"
                                >
                                  {label}
                                </Label>
                              </TooltipTrigger>
                              <TooltipContent side="top" className="text-xs font-medium">
                                {label}
                              </TooltipContent>
                            </Tooltip>
                            {fieldModeToggle(side, fieldKey, disabled, mode)}
                          </div>
                          <Input
                            id={`${side}-mult-${key}`}
                            type="number"
                            step={step}
                            disabled={disabled}
                            value={live[key]}
                            onChange={(e) => patchSide(side, key, e.target.value)}
                          />
                        </div>
                      );
                    };
                    const otKeys: { key: ContractSellMultiplierKey; label: string }[] = [
                      { key: 'otAfterShift', label: 'OT' },
                      { key: 'holiday', label: 'Holiday' },
                      { key: 'publicHoliday', label: 'Public Holiday' },
                      { key: 'sunday', label: 'Sunday' },
                      { key: 'sundayOt', label: 'Sunday OT' },
                    ];
                    const eventKeys: { key: ContractSellMultiplierKey; label: string }[] = [
                      { key: 'standby', label: 'Standby' },
                      { key: 'brief', label: 'Brief' },
                      { key: 'preMob', label: 'Pre-Mob' },
                      { key: 'mobilization', label: 'Mob' },
                      { key: 'demobilization', label: 'Demob' },
                    ];
                    return (
                      <TooltipProvider delayDuration={200}>
                        <div
                          className={`grid gap-4 ${canViewCostFields ? 'grid-cols-1 lg:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1'}`}
                        >
                          <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
                            <h4 className="text-sm font-bold text-primary">ฝั่งลูกค้า (Billing)</h4>
                            <div className="grid grid-cols-4 gap-2">
                              {[...otKeys, ...eventKeys].map((f) =>
                                multField('sell', f.key, f.label, multSellDisabled, policySellLive),
                              )}
                            </div>
                          </div>
                          {canViewCostFields ? (
                            <div className="space-y-3 rounded-lg border border-amber-200/80 bg-amber-50/40 p-3">
                              <h4 className="text-sm font-bold text-amber-900">
                                ฝั่งลูกจ้าง (Payroll) เงินเดือน
                              </h4>
                              <div className="grid grid-cols-4 gap-2">
                                {[...otKeys, ...eventKeys].map((f) =>
                                  multField('cost', f.key, f.label, multCostDisabled, policyCostLive),
                                )}
                              </div>
                            </div>
                          ) : null}
                          {canViewCostFields ? (
                            <div className="space-y-3 rounded-lg border border-orange-300/80 bg-orange-50/50 p-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <h4 className="text-sm font-bold text-orange-950">
                                  ฝั่งลูกจ้าง (payroll) แบบเหมาค่าแรง
                                </h4>
                                <div className="flex items-center gap-2 shrink-0">
                                  <Label
                                    htmlFor="contract-lump-wht"
                                    className="text-[10px] text-muted-foreground whitespace-nowrap"
                                  >
                                    หัก ณ ที่จ่าย (%)
                                  </Label>
                                  <Input
                                    id="contract-lump-wht"
                                    type="number"
                                    step="0.1"
                                    min={0}
                                    max={100}
                                    disabled={multCostDisabled}
                                    className="h-7 w-16 text-xs"
                                    value={effectiveRatePolicy.lumpSumWithholdingRatePercent ?? 3}
                                    onChange={(e) => {
                                      const n = Number(e.target.value);
                                      setEditedMC({
                                        ...editedMC,
                                        rateMultiplierPolicy: {
                                          ...effectiveRatePolicy,
                                          lumpSumWithholdingRatePercent: Number.isFinite(n)
                                            ? Math.max(0, Math.min(100, n))
                                            : 3,
                                        },
                                      });
                                    }}
                                  />
                                </div>
                              </div>
                              <div className="grid grid-cols-4 gap-2">
                                {[...otKeys, ...eventKeys].map((f) =>
                                  multField(
                                    'costLumpSum',
                                    f.key,
                                    f.label,
                                    multCostDisabled,
                                    policyCostLumpLive,
                                  ),
                                )}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </TooltipProvider>
                    );
                  })()}
                </div>

                {isSupplementalContract ? (
                  <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                    <Label className="text-base font-semibold">วันหยุด / วันพิเศษ (จากสัญญาหลัก)</Label>
                    <p className="text-xs text-muted-foreground">
                      สัญญาเพิ่มเติมใช้ชุดวันหยุดเดียวกับสัญญาที่ inherit — แก้ไขที่สัญญาหลัก Active
                    </p>
                    <ContractHolidayScheduleSection
                      disabled
                      canViewCostFields={canViewCostFields}
                      showPayrollSide
                      sellWeeklyPattern={holidayResolved.sellWeekly}
                      setSellWeeklyPattern={() => {}}
                      costWeeklyPattern={holidayResolved.costWeekly}
                      setCostWeeklyPattern={() => {}}
                      sellCalendarHolidays={holidayResolved.sellHolidays}
                      setSellCalendarHolidays={(_fn) => {}}
                      costCalendarHolidays={holidayResolved.costHolidays}
                      setCostCalendarHolidays={(_fn) => {}}
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <ContractHolidayScheduleSection
                      disabled={!headerEditUnlocked || !canEditContractHolidaySchedule}
                      canViewCostFields={canViewCostFields}
                      showPayrollSide
                      sellWeeklyPattern={holidayResolved.sellWeekly}
                      setSellWeeklyPattern={(v) => setEditedMC({ ...editedMC, contractSellWeeklyRestPattern: v })}
                      costWeeklyPattern={holidayResolved.costWeekly}
                      setCostWeeklyPattern={(v) => setEditedMC({ ...editedMC, contractCostWeeklyRestPattern: v })}
                      sellCalendarHolidays={holidayResolved.sellHolidays}
                      setSellCalendarHolidays={(fn) => {
                        const base = holidayResolved.sellHolidays;
                        const next = typeof fn === 'function' ? fn(base) : base;
                        setEditedMC({ ...editedMC, contractSellCalendarHolidays: next });
                      }}
                      costCalendarHolidays={holidayResolved.costHolidays}
                      setCostCalendarHolidays={(fn) => {
                        const base = holidayResolved.costHolidays;
                        const next = typeof fn === 'function' ? fn(base) : base;
                        setEditedMC({ ...editedMC, contractCostCalendarHolidays: next });
                      }}
                      onImportFromHrSettings={handleImportHolidaysFromHrSettings}
                      importFromHrBusySide={importHrHolidayBusySide}
                    />
                    {!isEditing && (
                      <p className="text-xs text-muted-foreground">
                        กด &quot;แก้ไขข้อมูล&quot; เพื่อแก้วันหยุด / ตัวคูณ (บันทึกรวมกับปุ่มบันทึก — มีประวัติผู้แก้ไข)
                      </p>
                    )}
                  </div>
                )}

                {currentUser && (
                  <ContractMobDemobLocationsSection
                    locations={mobLocationsLive}
                    disabled={mobLocationsDisabled}
                    showSaveButton={false}
                    onSave={handleSaveActiveMobDemobLocations}
                    onChange={(next) => {
                      setEditedMC({ ...editedMC, mobDemobLocations: next });
                    }}
                  />
                )}

                <div className="space-y-2">
                  <Label>หมายเหตุสัญญา</Label>
                  <Textarea disabled={!headerEditUnlocked} value={isEditing ? editedMC.notes : contract.notes} onChange={e => setEditedMC({...editedMC, notes: e.target.value})} />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="rates" className="mt-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>อัตราราคาตามตำแหน่ง (Position Rates Management)</CardTitle>
                  <CardDescription>
                    ราคา<strong>ขาย</strong>ต่อตำแหน่งเป็นของสัญญา — <strong>ต้นทุนค่าแรง</strong> แสดงเป็นตัวเลข Onshore / Offshore ต่อวัน (ทับในสัญญาได้;
                    ถ้าไม่ทับใช้ฐานจาก{' '}
                    <Link href="/positions" className="font-medium text-primary underline">
                      ตำแหน่งงาน
                    </Link>
                    ) — Operations / HR / Admin แก้ต้นทุนตามสิทธิ์
                    {isActiveContract && !canMutatePositionRates && canModify && (
                      <span className="block mt-1 text-amber-800 font-medium">
                        สัญญา Active: แก้ไขอัตราราคาได้เฉพาะ Sales Manager / Operation Manager / Admin
                      </span>
                    )}
                    {isActiveContract && canMutatePositionRates && (
                      <span className="block mt-1 text-emerald-800 font-medium">
                        สัญญา Active: แก้ไขอัตราได้ผ่านปุ่มแก้ไข (ดินสอ) โดยไม่ต้องสร้างฉบับ Pending — ระบบบันทึก log ว่าใครแก้ไขเมื่อไหร่ (แท็บประวัติแก้ไข)
                      </span>
                    )}
                    {contract.commercialTermsOwner === 'sales' && (
                      <span className="block mt-1 text-amber-700 font-medium">
                        สัญญานี้เริ่มจากฝ่ายขาย: ลงราคาขายต่อตำแหน่งได้ที่นี่ — ต้นทุนค่าแรงฝั่ง Operations/HR แก้ในคอลัมน์ต้นทุน (หรือฐานที่ตำแหน่ง)
                      </span>
                    )}
                  </CardDescription>
                  {(contract.contractType || 'master') === 'supplemental' && (
                    <div className="mt-2">
                      <Badge variant="outline">
                        สัญญาเพิ่มเติม (inherit วันหยุด/OT จากสัญญาแม่: {contract.inheritTermsFromContractId || contract.parentContractId})
                      </Badge>
                    </div>
                  )}
                </div>
                {canModify && (
                  <div className="flex flex-wrap items-center gap-2">
                    {canMutatePositionRates && (
                      <>
                        <ContractAddRateDialog
                          open={isAddRateOpen}
                          onOpenChange={setIsAddRateOpen}
                          newRate={newRate}
                          setNewRate={setNewRate}
                          onAddPositionIdChange={applyAddPositionId}
                          allPositions={allPositions ?? null}
                          mobDemobLocations={mobLocationsLive}
                          canEditSellSide={canEditSellSide}
                          canEditCostSide={canEditCostSide}
                          canViewCostFields={canViewCostFields}
                          isSupplementalContract={isSupplementalContract}
                          canAddRates={canMutatePositionRates}
                          onAddRate={handleAddRate}
                        />
                        <ContractEditRateDialog
                          open={editingRateId !== null}
                          onOpenChange={(open) => {
                            if (!open) setEditingRateId(null);
                          }}
                          rate={editingRateRow}
                          allPositions={allPositions ?? null}
                          mobDemobLocations={mobLocationsLive}
                          effectiveRatePolicy={effectiveRatePolicy}
                          canEditSellSide={canEditSellSide}
                          canEditCostSide={canEditCostSide}
                          canViewCostFields={canViewCostFields}
                          isSupplementalContract={isSupplementalContract}
                          laborCostOnshore={
                            editingRateRow && allPositions?.find((p) => p.id === editingRateRow.positionId)
                              ? effectiveLaborOnshore(
                                  allPositions.find((p) => p.id === editingRateRow.positionId)!,
                                  contract,
                                  editingRateRow.positionId,
                                )
                              : 0
                          }
                          laborCostOffshore={
                            editingRateRow && allPositions?.find((p) => p.id === editingRateRow.positionId)
                              ? effectiveLaborOffshore(
                                  allPositions.find((p) => p.id === editingRateRow.positionId)!,
                                  contract,
                                  editingRateRow.positionId,
                                )
                              : 0
                          }
                          positionDefaultLaborOnshore={
                            editingRateRow
                              ? Number(allPositions?.find((p) => p.id === editingRateRow.positionId)?.defaultLaborCostOnshore) || 0
                              : 0
                          }
                          positionDefaultLaborOffshore={
                            editingRateRow
                              ? Number(allPositions?.find((p) => p.id === editingRateRow.positionId)?.defaultLaborCostOffshore) || 0
                              : 0
                          }
                          onSave={handleUpdatePositionRate}
                          onSaveLaborBaseline={(positionId, onshoreRaw, offshoreRaw, defaults) => {
                            commitLaborBaselines(positionId, onshoreRaw, offshoreRaw, defaults);
                          }}
                        />
                      </>
                    )}
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <Tabs value={ratesViewMode} onValueChange={(v) => setRatesViewMode(v as RatesViewMode)}>
                  <TabsList>
                    <TabsTrigger value="sheet">Rate Sheet (Spreadsheet)</TabsTrigger>
                    <TabsTrigger value="summary">สรุป / ชม.ปกติ</TabsTrigger>
                  </TabsList>

                  <TabsContent value="sheet" className="mt-4">
                    <ContractRateSheetSpreadsheet
                      contract={contract}
                      rates={ratesSortedByPosition ?? []}
                      positions={allPositions ?? null}
                      mobDemobLocations={mobLocationsLive}
                      canEditSell={canEditSellSide}
                      canEditCost={canEditCostSide}
                      canViewCost={canViewCostFields}
                      canMutate={canMutatePositionRates}
                      onCommitCell={commitRateSheetCell}
                      onBulkImport={handleRateSheetBulkImport}
                      onEditRate={canMutatePositionRates ? setEditingRateId : undefined}
                      onRecalculateFromPolicy={
                        canMutatePositionRates ? handleRecalculateRatesFromPolicy : undefined
                      }
                    />
                  </TabsContent>

                  <TabsContent value="summary" className="mt-4">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ตำแหน่งงาน</TableHead>
                      <TableHead className="min-w-[10rem]">
                        <span className="flex flex-col gap-0.5">
                          <span>ราคาขาย (Sell)</span>
                          <span className="text-[10px] font-normal text-muted-foreground">Onshore · Offshore</span>
                        </span>
                      </TableHead>
                      {canViewCostFields && (
                        <TableHead className="min-w-[10rem]">
                          <span className="flex flex-col gap-0.5">
                            <span>ต้นทุนค่าแรง</span>
                            <span className="text-[10px] font-normal text-muted-foreground">Onshore · Offshore</span>
                          </span>
                        </TableHead>
                      )}
                      <TableHead className="min-w-[5rem]">
                        <span className="flex flex-col gap-0.5">
                          <span>ชม.ปกติ</span>
                          <span className="text-[10px] font-normal text-muted-foreground">Onshore · Offshore</span>
                        </span>
                      </TableHead>
                      <TableHead>หน่วย</TableHead>
                      <TableHead>สถานะ</TableHead>
                      {canModify && canMutatePositionRates && <TableHead className="text-right">จัดการ</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ratesSortedByPosition?.map(r => {
                      const pos = allPositions?.find(p => p.id === r.positionId);
                      return (
                        <TableRow key={r.id}>
                          <TableCell className="font-semibold text-primary">
                            <div className="flex flex-col gap-1">
                              <span>{(pos?.positionName || pos?.positionNameTh) || r.positionId}</span>
                            </div>
                          </TableCell>
                          <TableCell className="align-top text-green-600 font-bold">
                            <div className="flex flex-col gap-1.5">
                              <span className="flex items-center gap-1">
                                <span className="text-[10px] font-semibold text-muted-foreground min-w-[3.75rem] shrink-0">
                                  Onshore
                                </span>
                                {effectiveSellOnshore(r) > 0 ? (
                                  <>
                                    <span className="text-xs text-muted-foreground font-normal">{contract.currency} </span>
                                    {effectiveSellOnshore(r).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </span>
                              <span className="flex items-center gap-1">
                                <span className="text-[10px] font-semibold text-muted-foreground min-w-[3.75rem] shrink-0">
                                  Offshore
                                </span>
                                {effectiveSellOffshore(r) > 0 ? (
                                  <>
                                    <span className="text-xs text-muted-foreground font-normal">{contract.currency} </span>
                                    {effectiveSellOffshore(r).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </span>
                            </div>
                          </TableCell>
                          {canViewCostFields && (
                            <TableCell className="align-top">
                              {pos ? (
                                <div className="flex flex-col gap-1.5">
                                  {(() => {
                                    const onEff = effectiveLaborOnshore(pos, contract, r.positionId);
                                    const offEff = effectiveLaborOffshore(pos, contract, r.positionId);
                                    return (
                                      <>
                                        <div className="flex items-center gap-1 text-amber-700 font-bold">
                                          <span className="text-[10px] font-semibold text-muted-foreground min-w-[3.75rem] shrink-0">
                                            Onshore
                                          </span>
                                          <span className="text-xs text-muted-foreground font-normal">{contract.currency}</span>
                                          <span>
                                            {onEff > 0 ? onEff.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1 text-amber-700 font-bold">
                                          <span className="text-[10px] font-semibold text-muted-foreground min-w-[3.75rem] shrink-0">
                                            Offshore
                                          </span>
                                          <span className="text-xs text-muted-foreground font-normal">{contract.currency}</span>
                                          <span>
                                            {offEff > 0 ? offEff.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                                          </span>
                                        </div>
                                      </>
                                    );
                                  })()}
                                </div>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                          )}
                          <TableCell className="align-top">
                            <div className="flex flex-col gap-1.5 text-sm tabular-nums">
                              <span className="flex items-center gap-1">
                                <span className="text-[10px] font-semibold text-muted-foreground min-w-[3.75rem] shrink-0">
                                  Onshore
                                </span>
                                {effectiveNormalWorkHoursOnshore(r)} ชม.
                              </span>
                              <span className="flex items-center gap-1">
                                <span className="text-[10px] font-semibold text-muted-foreground min-w-[3.75rem] shrink-0">
                                  Offshore
                                </span>
                                {effectiveNormalWorkHoursOffshore(r)} ชม.
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="capitalize">{r.billingUnit}</TableCell>
                          <TableCell>
                            <Badge variant={r.active ? 'outline' : 'secondary'} className={r.active ? 'text-green-600 border-green-200' : ''}>
                              {r.active ? 'Active' : 'Inactive'}
                            </Badge>
                          </TableCell>
                          {canModify && canMutatePositionRates && (
                            <TableCell className="text-right">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-primary"
                                title="แก้ไขรายละเอียด / วันหยุด"
                                onClick={() => setEditingRateId(r.id)}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button variant="ghost" size="icon" className="text-destructive" onClick={() => deleteRate(r.id)}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                    {!ratesSortedByPosition?.length && (
                      <TableRow>
                        <TableCell
                          colSpan={5 + (canViewCostFields ? 1 : 0) + (canModify && canMutatePositionRates ? 1 : 0)}
                          className="text-center py-10 text-muted-foreground italic"
                        >
                          ยังไม่มีการกำหนดอัตราราคาในสัญญานี้
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="pos" className="mt-6">
            <ContractPoTab
              contract={contract}
              contractId={id}
              customerPOs={customerPOs ?? null}
              canCreatePo={canCreatePoFromContract}
              onNavigatePO={(poId) =>
                router.push(
                  `/purchase-orders/${poId}?returnTo=${encodeURIComponent(`/main-contracts/${id}?tab=pos`)}`,
                )
              }
            />
          </TabsContent>

          <TabsContent value="logs" className="mt-6">
            <ContractLogsTab changeLogs={changeLogs ?? null} positions={allPositions ?? null} />
          </TabsContent>
        </Tabs>
      </div>

      <AlertDialog
        open={!!addRatePositionDuplicate}
        onOpenChange={(open) => {
          if (!open) {
            if (addRatePositionDuplicate) {
              setNewRate(createInitialNewRateForm());
            }
            setAddRatePositionDuplicate(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ตำแหน่งงานซ้ำกับรายการในสัญญา</AlertDialogTitle>
            <AlertDialogDescription className="text-left space-y-2">
              <span className="block">
                ตำแหน่ง <strong>{duplicateAlertPositionLabel || 'ที่เลือก'}</strong> มีอัตราราคาในสัญญานี้แล้ว
                ไม่สามารถเพิ่มซ้ำได้
              </span>
              <span className="block text-sm">
                ต้องการเปิดแก้ไขรายการเดิม หรือล้างฟอร์มเพื่อเลือกตำแหน่งอื่น?
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel
              className="mt-0"
              onClick={() => {
                setNewRate(createInitialNewRateForm());
                setAddRatePositionDuplicate(null);
              }}
            >
              ล้างฟอร์ม / เลือกใหม่
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const row = addRatePositionDuplicate;
                setAddRatePositionDuplicate(null);
                setIsAddRateOpen(false);
                setNewRate(createInitialNewRateForm());
                if (row) setEditingRateId(row.id);
              }}
            >
              แก้ไขรายการเดิม
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
