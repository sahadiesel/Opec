'use client';

import { Fragment, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Plus, FileText, Building2, Loader2, ChevronRight, ExternalLink, RefreshCw, Ban, Trash2, Printer } from 'lucide-react';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { Input } from '@/components/ui/input';
import { formatStoredDateThaiBE } from '@/lib/date-thai';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';
import { YearMonthScopeSelects } from '@/components/accounting/year-month-scope-selects';
import {
  buildCommercialInvoiceListPrintHtml,
  capCommercialInvoiceListPrintRows,
  describeCommercialInvoiceListPrintFilters,
  type CommercialInvoiceListPrintRow,
} from '@/lib/documents/commercial-invoice-list-print';
import { openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import {
  CommercialInvoice,
  Customer,
  MainContract,
  PoMonthTimesheetReview,
  PurchaseOrder,
  Quotation,
  Wave,
  WaveMonthTimesheetReview,
  Worker,
} from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { useAppUser } from '@/hooks/use-app-user';
import { canView, canCreate, isSystemAdmin } from '@/lib/permissions';
import {
  documentCreatorDisplayName,
  filterToOwnCreatedDocuments,
} from '@/lib/documents/own-created-list';
import { canManageDocumentShare, documentIsShared } from '@/lib/documents/document-share';
import { DocumentShareButton } from '@/components/documents/document-share-controls';
import { isSimpleAdmin } from '@/lib/simple-tier-model';
import { collection, query, orderBy, where } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from '@/components/ui/dialog';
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
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getPreviewPattern } from '@/lib/services/numbering-service';
import {
  createCommercialInvoiceForQuotationPos,
  createCommercialInvoiceForReadyWorkers,
  listWorkersReadyForInvoice,
  nextTripMobLocationPrompt,
  type InvoiceReadyWorker,
  ensureCommercialDraftInvoiceAfterMonthApproval,
  ensureCommercialDraftInvoiceAfterPoMonthApproval,
  filterWaveMonthReviewsMissingCommercialDraft,
  filterPoMonthReviewsMissingCommercialDraft,
  voidCommercialInvoice,
  deleteCommercialInvoice,
  ensureCommercialDraftInvoiceForWorkerSet,
  QUOTATION_PO_WAVE_PLACEHOLDER,
  PO_MONTH_WAVE_PLACEHOLDER,
  TRIP_BILLING_WAVE_PLACEHOLDER,
} from '@/lib/services/commercial-invoice-service';
import { EQUIPMENT_RENTAL_WAVE_PLACEHOLDER } from '@/lib/services/equipment-rental-contract-service';
import {
  isPartialPoMonthCommercialInvoice,
  listPartialBillingCandidates,
  type PartialBillingCandidate,
} from '@/lib/commercial/partial-po-month-billing';
import { fetchWorkerClosuresForPoMonth } from '@/lib/timesheet/worker-month-closure';
import type { WorkerMonthTimesheetClosure } from '@/lib/types';
import { resolvePoMonthPeriodBounds } from '@/lib/timesheet/po-month-timesheet-bridge';
import { lastDayOfCalendarMonth } from '@/lib/timesheet/wave-month-utils';
import {
  emptyBillingRetroChoices,
  listBillingRetroPrompts,
  type BillingRetroChoices,
  type BillingRetroPromptSet,
} from '@/lib/commercial/billing-reversal-days';
import { BillingReversalConfirmDialog } from '@/components/commercial/billing-reversal-confirm-dialog';
import { htmlDateValueToTimestampMs, timestampToHtmlDateValue } from '@/lib/date-thai';
import { TripBillingPeriodEditor } from '@/components/commercial/trip-billing-period-editor';
import {
  evaluateTripInvoicePeriod,
  previewTripInvoicePeriodForReadyWorkers,
} from '@/lib/services/trip-invoice-period';
import {
  expandTripWorkerSelection,
  plausibleBillingYmd,
  unionSelectedTripPeriod,
} from '@/lib/commercial/trip-invoice-period';
import Link from 'next/link';
import { resolvePoActiveBundleKeyForPo } from '@/lib/ops/po-active-bundle';
import {
  groupRowsByPoActiveBundle,
  poActiveBundleWorkModeShortLabel,
} from '@/lib/ops/po-active-bundle-grouping';
import { resolveBillingModeFromMaps } from '@/lib/commercial/resolve-billing-mode';
import {
  commercialInvoiceRevisionNoOf,
  isCommercialInvoiceSuperseded,
  parseCommercialInvoiceBaseNo,
} from '@/lib/commercial/commercial-invoice-revision';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

function invoiceShowsRevised(
  inv: CommercialInvoice,
  list: readonly CommercialInvoice[] = [],
): boolean {
  if (inv.status === 'REVISED' || isCommercialInvoiceSuperseded(inv)) return true;
  const base = parseCommercialInvoiceBaseNo(inv.invoiceNo);
  if (!base) return false;
  const rev = commercialInvoiceRevisionNoOf(inv);
  return list.some(
    (other) =>
      other.id !== inv.id &&
      other.status !== 'VOID' &&
      parseCommercialInvoiceBaseNo(other.invoiceNo) === base &&
      commercialInvoiceRevisionNoOf(other) > rev,
  );
}

function statusBadge(inv: CommercialInvoice, revised = false) {
  const status = inv.status;
  if (revised || status === 'REVISED' || isCommercialInvoiceSuperseded(inv)) {
    return <Badge className="h-5 bg-slate-600 px-1.5 text-[11px] leading-none">Revised</Badge>;
  }
  if (status === 'PENDING_CUSTOMER' && inv.customerRevisionRequestedAt) {
    return <Badge className="h-5 bg-orange-700 px-1.5 text-[11px] leading-none">ร้องขอแก้ไข</Badge>;
  }
  switch (status) {
    case 'DRAFT':
      return <Badge variant="secondary" className="h-5 px-1.5 text-[11px] leading-none">ตรวจภายใน</Badge>;
    case 'PENDING_CUSTOMER':
      return <Badge className="h-5 bg-amber-600 px-1.5 text-[11px] leading-none">รอลูกค้า</Badge>;
    case 'ISSUED':
      return <Badge className="h-5 bg-green-600 px-1.5 text-[11px] leading-none">ยืนยันแล้ว</Badge>;
    case 'VOID':
      return <Badge variant="outline" className="h-5 px-1.5 text-[11px] leading-none">ยกเลิก</Badge>;
    default:
      return <Badge variant="outline" className="h-5 px-1.5 text-[11px] leading-none">{status}</Badge>;
  }
}

function commercialStatusPrintLabel(inv: CommercialInvoice, revised = false): string {
  if (revised || inv.status === 'REVISED' || isCommercialInvoiceSuperseded(inv)) return 'Revised';
  if (inv.status === 'PENDING_CUSTOMER' && inv.customerRevisionRequestedAt) return 'ร้องขอแก้ไข';
  switch (inv.status) {
    case 'DRAFT':
      return 'ตรวจภายใน';
    case 'PENDING_CUSTOMER':
      return 'รอลูกค้า';
    case 'ISSUED':
      return 'ยืนยันแล้ว';
    case 'VOID':
      return 'ยกเลิก';
    default:
      return inv.status;
  }
}

type InvoiceListStatusFilter =
  | 'all'
  | 'draft'
  | 'revised'
  | 'pending_customer'
  | 'revision_requested'
  | 'issued'
  | 'void';

const INVOICE_STATUS_FILTER_OPTIONS: { value: InvoiceListStatusFilter; label: string }[] = [
  { value: 'all', label: 'ทุกสถานะ' },
  { value: 'draft', label: 'ตรวจภายใน' },
  { value: 'revised', label: 'Revised' },
  { value: 'pending_customer', label: 'รอลูกค้า' },
  { value: 'revision_requested', label: 'ร้องขอแก้ไข' },
  { value: 'issued', label: 'ยืนยันแล้ว' },
  { value: 'void', label: 'ยกเลิก' },
];

function invoiceListStatusKey(
  inv: CommercialInvoice,
  revised = false,
): Exclude<InvoiceListStatusFilter, 'all'> {
  if (revised || inv.status === 'REVISED' || isCommercialInvoiceSuperseded(inv)) return 'revised';
  if (inv.status === 'PENDING_CUSTOMER' && inv.customerRevisionRequestedAt) return 'revision_requested';
  if (inv.status === 'PENDING_CUSTOMER') return 'pending_customer';
  if (inv.status === 'ISSUED') return 'issued';
  if (inv.status === 'VOID') return 'void';
  return 'draft';
}

function commercialBillingKindLabel(inv: CommercialInvoice): string {
  if (inv.waveId === QUOTATION_PO_WAVE_PLACEHOLDER) return 'ใบเสนอราคา';
  const trip =
    inv.billingMode === 'TRIP' ||
    inv.waveId === TRIP_BILLING_WAVE_PLACEHOLDER ||
    Boolean(inv.sourceTripBillingBatchId) ||
    (inv.memberMobCycleIds?.length ?? 0) > 0;
  if (trip) return 'Trip';
  return 'Monthly';
}

function quotationNosForInvoice(
  inv: CommercialInvoice,
  pos: PurchaseOrder[] | null | undefined,
  quotationNoById: ReadonlyMap<string, string>,
): string {
  const poIds = [...new Set([inv.poId, ...(inv.sourcePoIds ?? [])].map((id) => (id || '').trim()).filter(Boolean))];
  const nos: string[] = [];
  const seen = new Set<string>();
  for (const poId of poIds) {
    const qid = (pos?.find((p) => p.id === poId)?.quotationId || '').trim();
    const no = qid ? (quotationNoById.get(qid) || '').trim() : '';
    if (!no || seen.has(no)) continue;
    seen.add(no);
    nos.push(no);
  }
  return nos.join(', ');
}

function commercialWavePeriodLabel(inv: CommercialInvoice, quotationNo?: string): string {
  if (inv.waveId === EQUIPMENT_RENTAL_WAVE_PLACEHOLDER || inv.equipmentRentalContractId) {
    return inv.equipmentRentalPeriodMonth
      ? `สัญญาเช่าอุปกรณ์ · ${inv.equipmentRentalPeriodMonth}`
      : 'สัญญาเช่าอุปกรณ์';
  }
  if (inv.waveId === QUOTATION_PO_WAVE_PLACEHOLDER) {
    const no = (quotationNo || '').trim();
    return no ? `ใบเสนอราคา (${no})` : 'ใบเสนอราคา';
  }
  if (inv.waveId === PO_MONTH_WAVE_PLACEHOLDER) return inv.waveCode || 'PO+งวด (รวม wave)';
  return inv.waveCode || `${inv.waveId.slice(0, 8)}…`;
}

export default function DraftInvoicesPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const isAuthorized = useMemo(
    () => !!currentUser && canView(currentUser, 'draft_invoices'),
    [currentUser]
  );
  const canCreateDoc = useMemo(
    () => !!currentUser && canCreate(currentUser, 'draft_invoices'),
    [currentUser]
  );
  /** ยกเลิกเป็น VOID — เฉพาะผู้ดูแลระบบ (ไม่ให้ผู้จัดการปฏิบัติการยกเลิกแทน admin) */
  const canAdminVoidInvoice = useMemo(
    () => !!currentUser && (isSystemAdmin(currentUser) || isSimpleAdmin(currentUser)),
    [currentUser],
  );
  const canHardDeleteInvoice = useMemo(() => !!currentUser && isSystemAdmin(currentUser), [currentUser]);
  const showShareColumn = useMemo(() => canManageDocumentShare(currentUser), [currentUser]);

  const listQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized) return null;
    return query(collection(firestore, 'commercial_invoices'), orderBy('issueDate', 'desc'));
  }, [firestore, isAuthorized]);

  const { data: invoices, isLoading } = useCollection<CommercialInvoice>(listQuery as any);

  const visibleInvoices = useMemo(
    () => filterToOwnCreatedDocuments(currentUser, invoices),
    [currentUser, invoices],
  );

  const customersQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'customers') : null),
    [firestore, isAuthorized]
  );
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [tripMobPrompt, setTripMobPrompt] = useState<{
    batchId: string;
    label: string;
    options: Array<{ key: string; label: string }>;
    selectedKey: string;
    workers: InvoiceReadyWorker[];
    keys: Record<string, string>;
    decided: string[];
    customerId: string;
    billingRetroChoices?: BillingRetroChoices;
    tripPeriod?: {
      startYmd: string;
      endYmd: string;
      suggestedStart?: string;
      suggestedEnd?: string;
      lastD1?: string;
      acknowledgeWarnings?: boolean;
    };
  } | null>(null);
  const [customerId, setCustomerId] = useState<string>('');
  const [poId, setPoId] = useState<string>('');
  const [waveId, setWaveId] = useState<string>('');
  const [periodStartMs, setPeriodStartMs] = useState(() => Date.now());
  const [periodEndMs, setPeriodEndMs] = useState(() => Date.now());
  const [issueDateMs, setIssueDateMs] = useState(() => Date.now());
  const [createSource, setCreateSource] = useState<'timesheet' | 'quotation'>('timesheet');
  const [createYm, setCreateYm] = useState(() => `${currentYearCe()}-${currentMonthMm()}`);
  const [invoiceWorkers, setInvoiceWorkers] = useState<InvoiceReadyWorker[]>([]);
  const [invoiceWorkersLoading, setInvoiceWorkersLoading] = useState(false);
  const [selectedWorkerKeys, setSelectedWorkerKeys] = useState<Set<string>>(() => new Set());
  const [selectedQuotationPoIds, setSelectedQuotationPoIds] = useState<Set<string>>(() => new Set());
  const [tripBillStartMs, setTripBillStartMs] = useState<number | null>(null);
  const [tripBillEndMs, setTripBillEndMs] = useState<number | null>(null);
  const [tripBillMeta, setTripBillMeta] = useState<{
    suggestedStart: string;
    suggestedEnd: string;
    lastD1: string;
    poIds: string[];
    workerIds: string[];
  } | null>(null);
  const [tripBillPreviewLoading, setTripBillPreviewLoading] = useState(false);
  const [tripPeriodTouched, setTripPeriodTouched] = useState(false);
  const [tripPeriodConfirm, setTripPeriodConfirm] = useState<{
    messages: string[];
    run: () => Promise<void>;
  } | null>(null);
  const [syncRowId, setSyncRowId] = useState<string | null>(null);
  const [partialSyncId, setPartialSyncId] = useState<string | null>(null);
  const [syncingBulk, setSyncingBulk] = useState(false);
  const [voidTarget, setVoidTarget] = useState<CommercialInvoice | null>(null);
  const [voidBusy, setVoidBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CommercialInvoice | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [statusFilter, setStatusFilter] = useState<InvoiceListStatusFilter>('all');
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [reversalGate, setReversalGate] = useState<{
    reversals: BillingRetroPromptSet['reversals'];
    addedDays: BillingRetroPromptSet['addedDays'];
    confirmLabel: string;
    run: (choices: BillingRetroChoices) => Promise<void>;
  } | null>(null);
  /** กัน Radix ปิดไดอะล็อกสร้างใบเมื่อชั้น Mob/Demob ปิด — ถ้าปิดก่อนสร้าง ใบจะไม่ถูกบันทึก */
  const invoiceCreateLockRef = useRef(false);

  const approvedReviewsQuery = useMemoFirebase(
    () =>
      firestore && isAuthorized
        ? query(collection(firestore, 'wave_month_timesheet_reviews'), where('status', '==', 'approved'))
        : null,
    [firestore, isAuthorized]
  );
  const { data: approvedReviews } = useCollection<WaveMonthTimesheetReview>(approvedReviewsQuery as any);

  const approvedPoMonthQuery = useMemoFirebase(
    () =>
      firestore && isAuthorized
        ? query(
            collection(firestore, 'po_month_timesheet_reviews'),
            where('status', 'in', ['approved', 'partially_approved']),
          )
        : null,
    [firestore, isAuthorized],
  );
  const { data: approvedPoMonthReviews } = useCollection<PoMonthTimesheetReview>(approvedPoMonthQuery as any);

  const [workerClosuresByReviewId, setWorkerClosuresByReviewId] = useState<
    Map<string, WorkerMonthTimesheetClosure[]>
  >(() => new Map());

  useEffect(() => {
    if (!firestore || !approvedPoMonthReviews?.length) {
      setWorkerClosuresByReviewId(new Map());
      return;
    }
    let cancelled = false;
    void (async () => {
      const map = new Map<string, WorkerMonthTimesheetClosure[]>();
      for (const r of approvedPoMonthReviews) {
        const closures = await fetchWorkerClosuresForPoMonth(firestore, r.poId, r.yearMonth);
        if (closures.length > 0) map.set(r.id, closures);
      }
      if (!cancelled) setWorkerClosuresByReviewId(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [firestore, approvedPoMonthReviews]);

  const wavesLookupQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'waves') : null),
    [firestore, isAuthorized]
  );
  const { data: allWaves } = useCollection<Wave>(wavesLookupQuery as any);

  const posLookupQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'purchase_orders') : null),
    [firestore, isAuthorized]
  );
  const { data: allPos } = useCollection<PurchaseOrder>(posLookupQuery as any);

  const quotationsLookupQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'quotations') : null),
    [firestore, isAuthorized],
  );
  const { data: allQuotations } = useCollection<Quotation>(quotationsLookupQuery as any);
  const quotationNoById = useMemo(() => {
    const m = new Map<string, string>();
    for (const q of allQuotations ?? []) {
      const no = (q.quotationNo || '').trim();
      if (no) m.set(q.id, no);
    }
    return m;
  }, [allQuotations]);

  const workersLookupQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'workers') : null),
    [firestore, isAuthorized],
  );
  const { data: allWorkers } = useCollection<Worker>(workersLookupQuery as any);

  const workerLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of allWorkers ?? []) {
      const en = `${w.firstName || ''} ${w.lastName || ''}`.replace(/\s+/g, ' ').trim();
      const th = `${w.firstNameTh || ''} ${w.lastNameTh || ''}`.replace(/\s+/g, ' ').trim();
      const name = en || th || (w.workerCode || '').trim();
      if (name) m.set(w.id, name);
    }
    return m;
  }, [allWorkers]);

  const resolveInvoiceWorkerName = (workerId: string, storedName: string) => {
    const fromRegistry = workerLabelById.get(workerId);
    if (fromRegistry) return fromRegistry;
    const stored = storedName.trim();
    return stored || workerId;
  };

  const contractsLookupQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'main_contracts') : null),
    [firestore, isAuthorized],
  );
  const { data: allContracts } = useCollection<MainContract>(contractsLookupQuery as any);

  const contractsById = useMemo(() => {
    const m = new Map<string, MainContract>();
    for (const c of allContracts ?? []) m.set(c.id, c);
    return m;
  }, [allContracts]);

  const poById = useMemo(() => {
    const m = new Map<string, PurchaseOrder>();
    for (const p of allPos ?? []) m.set(p.id, p);
    return m;
  }, [allPos]);

  const isMonthlyBillingPo = useCallback(
    (poId: string) => resolveBillingModeFromMaps(poById.get(poId), contractsById) !== 'TRIP',
    [poById, contractsById],
  );

  const missingReviews = useMemo(
    () =>
      filterWaveMonthReviewsMissingCommercialDraft(approvedReviews ?? [], invoices ?? []).filter((r) =>
        isMonthlyBillingPo(r.poId),
      ),
    [approvedReviews, invoices, isMonthlyBillingPo],
  );

  const missingPoMonthReviews = useMemo(
    () =>
      filterPoMonthReviewsMissingCommercialDraft(
        approvedPoMonthReviews ?? [],
        invoices ?? [],
        workerClosuresByReviewId,
      ).filter((r) => isMonthlyBillingPo(r.poId)),
    [approvedPoMonthReviews, invoices, workerClosuresByReviewId, isMonthlyBillingPo],
  );

  const partialBillingCandidates = useMemo(() => {
    const inv = invoices ?? [];
    const out: PartialBillingCandidate[] = [];
    for (const r of approvedPoMonthReviews ?? []) {
      if (!isMonthlyBillingPo(r.poId)) continue;
      const closures = workerClosuresByReviewId.get(r.id) ?? [];
      if (closures.length === 0) continue;
      const { start, end } = resolvePoMonthPeriodBounds(r);
      out.push(
        ...listPartialBillingCandidates(r.poId, r.yearMonth, r.id, closures, inv, {
          start,
          end,
        }).map((c) => ({
          ...c,
          workerNames: c.workerIds.map((id, i) => {
            const fromRegistry = workerLabelById.get(id);
            if (fromRegistry) return fromRegistry;
            const stored = (c.workerNames[i] || '').trim();
            return stored && stored !== id ? stored : id;
          }),
        })),
      );
    }
    out.sort((a, b) => {
      const ym = b.yearMonth.localeCompare(a.yearMonth);
      if (ym !== 0) return ym;
      return a.id.localeCompare(b.id);
    });
    return out;
  }, [approvedPoMonthReviews, workerClosuresByReviewId, invoices, isMonthlyBillingPo, workerLabelById]);

  const customerLabel = useMemo(() => {
    const nameById = new Map<string, string>();
    for (const c of customers ?? []) nameById.set(c.id, c.name);
    return (customerId: string) => nameById.get(customerId) || customerId;
  }, [customers]);

  const yearOptionsCe = useMemo(() => {
    const set = new Set<string>();
    for (const inv of visibleInvoices) {
      const ym = (inv.issueDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    }
    return buildYearCeOptions(set);
  }, [visibleInvoices]);

  const revisedInvoiceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const inv of visibleInvoices) {
      if (invoiceShowsRevised(inv, visibleInvoices)) ids.add(inv.id);
    }
    return ids;
  }, [visibleInvoices]);

  const statusFilterLabel =
    INVOICE_STATUS_FILTER_OPTIONS.find((o) => o.value === statusFilter)?.label ?? 'ทุกสถานะ';

  const printFilterSummary = useMemo(
    () => ({
      yearCe: yearFilterCe,
      monthScope,
      statusLabel: statusFilter === 'all' ? 'ทุกสถานะ' : statusFilterLabel,
    }),
    [yearFilterCe, monthScope, statusFilter, statusFilterLabel],
  );

  const filteredInvoices = useMemo(() => {
    return visibleInvoices.filter((inv) => {
      if (!ymMatchesYearMonthScope((inv.issueDate || '').slice(0, 7), yearFilterCe, monthScope)) {
        return false;
      }
      if (statusFilter === 'all') return true;
      return invoiceListStatusKey(inv, revisedInvoiceIds.has(inv.id)) === statusFilter;
    });
  }, [visibleInvoices, yearFilterCe, monthScope, statusFilter, revisedInvoiceIds]);

  const buildPrintRows = useCallback(
    (list: CommercialInvoice[]): CommercialInvoiceListPrintRow[] =>
      list.map((inv) => ({
        invoiceNo: inv.invoiceNo || '—',
        customerName: customerLabel(inv.customerId),
        billingKindLabel: commercialBillingKindLabel(inv),
        issueDateLabel: formatStoredDateThaiBE(inv.issueDate),
        wavePeriodLabel: commercialWavePeriodLabel(inv, quotationNosForInvoice(inv, allPos, quotationNoById)),
        totalLabel: `฿${(inv.totalAmount ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        statusLabel: commercialStatusPrintLabel(inv, revisedInvoiceIds.has(inv.id)),
      })),
    [customerLabel, revisedInvoiceIds, allPos, quotationNoById],
  );

  const runCommercialInvoiceListPrint = useCallback(
    async (scope: 'filtered' | 'all') => {
      const source = scope === 'filtered' ? filteredInvoices : visibleInvoices;
      if (source.length === 0) {
        toast({
          variant: 'destructive',
          title: 'ไม่มีรายการให้พิมพ์',
          description:
            scope === 'filtered'
              ? 'ไม่พบข้อมูลตามเดือนหรือสถานะที่เลือก — ปรับตัวกรองหรือเลือกพิมพ์ทั้งหมด'
              : 'ยังไม่มีใบแจ้งหนี้ในระบบ',
        });
        return;
      }

      setPrintBusy(true);
      try {
        const { rows, truncated } = capCommercialInvoiceListPrintRows(buildPrintRows(source));
        const generatedAt = new Date().toLocaleString('th-TH', {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        const filterLines =
          scope === 'filtered'
            ? describeCommercialInvoiceListPrintFilters(printFilterSummary)
            : [];
        const scopeTitle =
          scope === 'filtered' ? 'พิมพ์ตามตัวกรองที่เลือก' : 'พิมพ์ทั้งหมด (ในชุดข้อมูลล่าสุด)';

        const body = buildCommercialInvoiceListPrintHtml({
          rows,
          scopeTitle,
          filterLines,
          generatedAt,
          printedBy: currentUser?.displayName,
          truncated,
        });

        const ok = await openStandardPrintWindow({
          windowTitle: 'Commercial-Invoice-List',
          suggestedFileName: `Commercial-Invoice-List-${scope === 'filtered' ? 'Filtered' : 'All'}`,
          bodyInnerHtml: body,
          htmlLang: 'th',
        });

        if (!ok) {
          toast({
            variant: 'destructive',
            title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
            description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
          });
          return;
        }
        setPrintDialogOpen(false);
      } finally {
        setPrintBusy(false);
      }
    },
    [filteredInvoices, visibleInvoices, buildPrintRows, printFilterSummary, currentUser?.displayName, toast],
  );

  const waveById = useMemo(() => {
    const m = new Map<string, Wave>();
    for (const w of allWaves ?? []) m.set(w.id, w);
    return m;
  }, [allWaves]);

  const poQuery = useMemoFirebase(
    () =>
      firestore && customerId
        ? query(collection(firestore, 'purchase_orders'), where('customerId', '==', customerId))
        : null,
    [firestore, customerId]
  );
  const { data: pos } = useCollection<PurchaseOrder>(poQuery as any);

  const wavesQuery = useMemoFirebase(
    () =>
      firestore && poId ? query(collection(firestore, 'waves'), where('poId', '==', poId)) : null,
    [firestore, poId]
  );
  const { data: waves } = useCollection<Wave>(wavesQuery as any);

  const selectedPo = useMemo(() => {
    if (!poId) return undefined;
    return (pos ?? []).find((p) => p.id === poId) ?? poById.get(poId);
  }, [pos, poById, poId]);

  const monthlyPosForCreate = useMemo(
    () =>
      (pos ?? []).filter(
        (p) => p.status === 'active' && resolveBillingModeFromMaps(p, contractsById) !== 'TRIP',
      ),
    [pos, contractsById],
  );

  const quotationPosForCreate = useMemo(
    () => (pos ?? []).filter((p) => p.status === 'active' && (p.poType || 'contract') === 'quotation'),
    [pos],
  );

  const quotationCustomerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of allPos ?? []) {
      if (p.status === 'active' && (p.poType || 'contract') === 'quotation' && p.customerId) {
        ids.add(p.customerId);
      }
    }
    return ids;
  }, [allPos]);

  const timesheetCustomerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of allPos ?? []) {
      if ((p.poType || 'contract') === 'quotation') continue;
      const cid = String(p.customerId || '').trim();
      if (cid) ids.add(cid);
    }
    return ids;
  }, [allPos]);

  const createDialogCustomers = useMemo(() => {
    const all = [...(customers ?? [])].sort((a, b) =>
      (a.name || a.id).localeCompare(b.name || b.id, 'th', { sensitivity: 'base' }),
    );
    if (createSource === 'quotation') {
      return all.filter((c) => quotationCustomerIds.has(c.id));
    }
    if (allPos == null) return all;
    return all.filter((c) => timesheetCustomerIds.has(c.id));
  }, [customers, createSource, quotationCustomerIds, timesheetCustomerIds, allPos]);

  useEffect(() => {
    if (!dialogOpen) return;
    if (!customerId) return;
    const allowed = new Set(createDialogCustomers.map((c) => c.id));
    if (createDialogCustomers.length === 0) return;
    if (!allowed.has(customerId)) {
      setCustomerId('');
      setSelectedWorkerKeys(new Set());
      setSelectedQuotationPoIds(new Set());
    }
  }, [dialogOpen, customerId, createDialogCustomers]);

  useEffect(() => {
    if (!dialogOpen || createSource !== 'timesheet' || !firestore || !customerId || !/^\d{4}-\d{2}$/.test(createYm)) {
      setInvoiceWorkers([]);
      return;
    }
    let cancelled = false;
    setInvoiceWorkersLoading(true);
    void listWorkersReadyForInvoice(firestore, customerId, createYm)
      .then((rows) => {
        if (!cancelled) {
          setInvoiceWorkers(
            rows.map((row) => ({
              ...row,
              workerName: resolveInvoiceWorkerName(row.workerId, row.workerName),
            })),
          );
        }
      })
      .catch(() => {
        if (!cancelled) setInvoiceWorkers([]);
      })
      .finally(() => {
        if (!cancelled) setInvoiceWorkersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dialogOpen, createSource, firestore, customerId, createYm, workerLabelById]);

  const selectedInvoiceWorkers = useMemo(
    () => expandTripWorkerSelection(invoiceWorkers, selectedWorkerKeys),
    [invoiceWorkers, selectedWorkerKeys],
  );
  const selectedTripWorkers = useMemo(
    () => selectedInvoiceWorkers.filter((w) => w.kind === 'trip'),
    [selectedInvoiceWorkers],
  );
  const selectedTripSpanKey = useMemo(
    () =>
      selectedTripWorkers
        .map((w) => `${w.key}:${w.tripStartYmd || ''}:${w.tripEndYmd || ''}`)
        .sort()
        .join('|'),
    [selectedTripWorkers],
  );
  const selectedTripSpan = useMemo(
    () =>
      unionSelectedTripPeriod(
        selectedTripWorkers.map((w) => ({ startYmd: w.tripStartYmd, endYmd: w.tripEndYmd })),
      ),
    [selectedTripWorkers],
  );
  const [manualSpanKey, setManualSpanKey] = useState('');
  const tripPeriodManual = tripPeriodTouched && manualSpanKey === selectedTripSpanKey;
  const shownTripStartMs = tripPeriodManual
    ? tripBillStartMs
    : htmlDateValueToTimestampMs(selectedTripSpan?.startYmd ?? '') ?? tripBillStartMs;
  const shownTripEndMs = tripPeriodManual
    ? tripBillEndMs
    : htmlDateValueToTimestampMs(selectedTripSpan?.endYmd ?? '') ?? tripBillEndMs;
  const shownTripMeta = selectedTripSpan
    ? {
        suggestedStart: selectedTripSpan.startYmd,
        suggestedEnd: selectedTripSpan.endYmd,
        lastD1: selectedTripSpan.endYmd,
        poIds: tripBillMeta?.poIds?.length
          ? tripBillMeta.poIds
          : [...new Set(selectedTripWorkers.map((w) => w.poId))],
        workerIds: tripBillMeta?.workerIds?.length
          ? tripBillMeta.workerIds
          : [...new Set(selectedTripWorkers.map((w) => w.workerId))],
      }
    : tripBillMeta;

  useEffect(() => {
    if (!tripMobPrompt) return;
    const id = window.requestAnimationFrame(() => {
      document.body.style.pointerEvents = '';
    });
    return () => window.cancelAnimationFrame(id);
  }, [tripMobPrompt]);

  useEffect(() => {
    if (!dialogOpen || createSource !== 'timesheet' || !firestore || selectedTripWorkers.length === 0) {
      return;
    }
    let cancelled = false;
    if (!selectedTripSpan) setTripBillPreviewLoading(true);
    void previewTripInvoicePeriodForReadyWorkers(firestore, selectedTripWorkers)
      .then((preview) => {
        if (cancelled || !preview) return;
        if (selectedTripSpan) {
          setTripBillMeta({
            suggestedStart: selectedTripSpan.startYmd,
            suggestedEnd: selectedTripSpan.endYmd,
            lastD1: selectedTripSpan.endYmd,
            poIds: [...new Set([...selectedTripWorkers.map((w) => w.poId), ...preview.poIds])],
            workerIds: [...new Set([...selectedTripWorkers.map((w) => w.workerId), ...preview.workerIds])],
          });
          return;
        }
        setTripBillMeta({
          suggestedStart: preview.range.startYmd,
          suggestedEnd: preview.range.endYmd,
          lastD1: preview.lastD1 || preview.range.endYmd,
          poIds: preview.poIds,
          workerIds: preview.workerIds,
        });
        setTripBillStartMs(htmlDateValueToTimestampMs(preview.range.startYmd) ?? null);
        setTripBillEndMs(htmlDateValueToTimestampMs(preview.range.endYmd) ?? null);
      })
      .catch(() => {
        if (!cancelled && !selectedTripSpan) setTripBillMeta(null);
      })
      .finally(() => {
        if (!cancelled) setTripBillPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dialogOpen, createSource, firestore, selectedTripSpan, selectedTripWorkers]);

  const resetForm = () => {
    setCustomerId('');
    setPoId('');
    setWaveId('');
    const n = Date.now();
    setPeriodStartMs(n);
    setPeriodEndMs(n);
    setIssueDateMs(n);
    setTripBillStartMs(null);
    setTripBillEndMs(null);
    setTripBillMeta(null);
    setSelectedWorkerKeys(new Set());
  };

  const createTimesheetInvoice = async (
    picked: InvoiceReadyWorker[],
    keys: Record<string, string>,
    decided: string[],
    billingRetroChoices: BillingRetroChoices | undefined,
    lockedCustomerId: string,
    tripPeriod?: {
      startYmd: string;
      endYmd: string;
      suggestedStart?: string;
      suggestedEnd?: string;
      lastD1?: string;
      acknowledgeWarnings?: boolean;
    },
  ) => {
    if (!firestore || !currentUser) return;
    if (!lockedCustomerId) throw new Error('เลือกลูกค้า');
    const namedPicked = picked.map((row) => ({
      ...row,
      workerName: resolveInvoiceWorkerName(row.workerId, row.workerName),
    }));
    invoiceCreateLockRef.current = true;
    try {
      const step = await nextTripMobLocationPrompt(firestore, namedPicked, decided, keys);
      if (!step.done) {
        setTripMobPrompt({
          batchId: step.batchId,
          label: step.label,
          options: step.options,
          selectedKey: step.options[0]?.key ?? '',
          workers: namedPicked,
          keys: step.keys,
          decided,
          customerId: lockedCustomerId,
          billingRetroChoices,
          tripPeriod,
        });
        setDialogOpen(true);
        return;
      }
      const { id, invoiceNo } = await createCommercialInvoiceForReadyWorkers(firestore, {
        customerId: lockedCustomerId,
        workers: namedPicked,
        issueDate: timestampToHtmlDateValue(issueDateMs),
        actor: currentUser,
        tripMobDemobByBatch: step.keys,
        billingReversalIncludeByWorkerId: billingRetroChoices?.reversalIncludeByWorkerId,
        billingAddedDayIncludeByWorkerId: billingRetroChoices?.addedDayIncludeByWorkerId,
        ...(tripPeriod ? { tripPeriod } : {}),
      });
      toast({
        title: 'สร้างใบแจ้งหนี้แล้ว',
        description: `เลขที่ ${invoiceNo} — รวม ${namedPicked.length} คนในใบเดียว`,
      });
      invoiceCreateLockRef.current = false;
      setTripMobPrompt(null);
      setDialogOpen(false);
      resetForm();
      router.push(`/draft-invoices/${id}`);
    } catch (err) {
      invoiceCreateLockRef.current = false;
      throw err;
    }
  };

  const confirmTripMobAndCreate = async () => {
    const prompt = tripMobPrompt;
    if (!prompt?.selectedKey || !firestore) return;
    document.body.style.pointerEvents = '';
    setCreating(true);
    try {
      let keys = { ...prompt.keys, [prompt.batchId]: prompt.selectedKey };
      let decided = [...prompt.decided, prompt.batchId];
      while (true) {
        const step = await nextTripMobLocationPrompt(firestore, prompt.workers, decided, keys);
        if (step.done) {
          await createTimesheetInvoice(
            prompt.workers,
            step.keys,
            decided,
            prompt.billingRetroChoices,
            prompt.customerId,
            prompt.tripPeriod,
          );
          return;
        }
        if (decided.includes(step.batchId)) {
          throw new Error('ไม่สามารถเลือกจุด Mob/Demob ของชุดนี้ได้');
        }
        if (!step.options.some((opt) => opt.key === prompt.selectedKey)) {
          setTripMobPrompt({
            batchId: step.batchId,
            label: step.label,
            options: step.options,
            selectedKey: step.options[0]?.key ?? '',
            workers: prompt.workers,
            keys: step.keys,
            decided,
            customerId: prompt.customerId,
            billingRetroChoices: prompt.billingRetroChoices,
            tripPeriod: prompt.tripPeriod,
          });
          return;
        }
        keys = { ...step.keys, [step.batchId]: prompt.selectedKey };
        decided = [...decided, step.batchId];
      }
    } catch (err: unknown) {
      toast({
        variant: 'destructive',
        title: 'ไม่สามารถสร้างได้',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCreating(false);
    }
  };

  const promptsForMonthlyWorkers = async (picked: InvoiceReadyWorker[]): Promise<BillingRetroPromptSet> => {
    const out: BillingRetroPromptSet = { reversals: [], addedDays: [] };
    if (!firestore) return out;
    const groups = new Map<string, InvoiceReadyWorker[]>();
    for (const w of picked) {
      if (w.kind !== 'monthly' || !w.poId || !w.yearMonth) continue;
      const key = `${w.poId}|${w.yearMonth}`;
      const list = groups.get(key) ?? [];
      list.push(w);
      groups.set(key, list);
    }
    for (const [key, group] of groups) {
      const [poKey, ym] = key.split('|');
      if (!poKey || !ym) continue;
      const set = await listBillingRetroPrompts(
        firestore,
        poKey,
        `${ym}-01`,
        lastDayOfCalendarMonth(ym),
        group.map((g) => g.workerId),
      );
      out.reversals.push(...set.reversals);
      out.addedDays.push(...set.addedDays);
    }
    return out;
  };

  const askReversalThen = async (
    load: () => Promise<BillingRetroPromptSet>,
    confirmLabel: string,
    run: (choices: BillingRetroChoices) => Promise<void>,
  ) => {
    const set = await load();
    if (set.reversals.length === 0 && set.addedDays.length === 0) {
      await run(emptyBillingRetroChoices());
      return;
    }
    setReversalGate({
      reversals: set.reversals,
      addedDays: set.addedDays,
      confirmLabel,
      run,
    });
  };

  const handleCreate = async () => {
    if (!firestore || !currentUser) return;
    if (!customerId) {
      toast({ variant: 'destructive', title: 'ข้อมูลไม่ครบ', description: 'เลือกลูกค้า' });
      return;
    }
    setCreating(true);
    try {
      if (createSource === 'quotation') {
        if (selectedQuotationPoIds.size === 0) {
          throw new Error('เลือก PO จากใบเสนอราคาอย่างน้อย 1 ใบ');
        }
        const { id, invoiceNo } = await createCommercialInvoiceForQuotationPos(firestore, {
          customerId,
          poIds: [...selectedQuotationPoIds],
          periodStart: timestampToHtmlDateValue(periodStartMs),
          periodEnd: timestampToHtmlDateValue(periodEndMs),
          issueDate: timestampToHtmlDateValue(issueDateMs),
          actor: currentUser,
        });
        toast({ title: 'สร้างใบแจ้งหนี้แล้ว', description: `เลขที่ ${invoiceNo}` });
        setDialogOpen(false);
        resetForm();
        router.push(`/draft-invoices/${id}`);
        return;
      }
      const picked = expandTripWorkerSelection(invoiceWorkers, selectedWorkerKeys);
      if (picked.length === 0) throw new Error('เลือกคนงานที่ส่งรอออกบิลแล้ว');
      const tripPicked = picked.filter((w) => w.kind === 'trip');
      let tripPeriod:
        | {
            startYmd: string;
            endYmd: string;
            suggestedStart?: string;
            suggestedEnd?: string;
            lastD1?: string;
            acknowledgeWarnings?: boolean;
          }
        | undefined;
      if (tripPicked.length > 0) {
        const selectedSpan = unionSelectedTripPeriod(
          tripPicked.map((w) => ({ startYmd: w.tripStartYmd, endYmd: w.tripEndYmd })),
        );
        const pickerStart = plausibleBillingYmd(timestampToHtmlDateValue(shownTripStartMs));
        const pickerEnd = plausibleBillingYmd(timestampToHtmlDateValue(shownTripEndMs));
        const startYmd = tripPeriodManual
          ? pickerStart || selectedSpan?.startYmd || plausibleBillingYmd(shownTripMeta?.suggestedStart)
          : selectedSpan?.startYmd || pickerStart || plausibleBillingYmd(shownTripMeta?.suggestedStart);
        const endYmd = tripPeriodManual
          ? pickerEnd || selectedSpan?.endYmd || plausibleBillingYmd(shownTripMeta?.suggestedEnd)
          : selectedSpan?.endYmd || pickerEnd || plausibleBillingYmd(shownTripMeta?.suggestedEnd);
        if (!startYmd || !endYmd) {
          throw new Error('กำหนดวันเริ่มต้นและวันสิ้นสุดของงวด Trip');
        }
        const evaluation = await evaluateTripInvoicePeriod(firestore, {
          startYmd,
          endYmd,
          poIds: shownTripMeta?.poIds?.length ? shownTripMeta.poIds : [...new Set(tripPicked.map((w) => w.poId))],
          workerIds: shownTripMeta?.workerIds?.length
            ? shownTripMeta.workerIds
            : tripPicked.map((w) => w.workerId),
          suggestedStart: selectedSpan?.startYmd || shownTripMeta?.suggestedStart || startYmd,
          suggestedEnd: selectedSpan?.endYmd || shownTripMeta?.suggestedEnd || endYmd,
          lastD1: selectedSpan?.endYmd || shownTripMeta?.lastD1 || endYmd,
        });
        if (evaluation.blockMessage) throw new Error(evaluation.blockMessage);
        tripPeriod = {
          startYmd,
          endYmd,
          suggestedStart: evaluation.suggestedStart,
          suggestedEnd: evaluation.suggestedEnd,
          lastD1: evaluation.lastD1,
        };
        if (evaluation.confirmMessages.length > 0) {
          setCreating(false);
          const lockedCustomerId = customerId;
          const pendingPeriod = { ...tripPeriod, acknowledgeWarnings: true };
          setTripPeriodConfirm({
            messages: evaluation.confirmMessages,
            run: async () => {
              await askReversalThen(
                () => promptsForMonthlyWorkers(picked),
                'สร้างใบแจ้งหนี้',
                async (decisions) => {
                  setCreating(true);
                  try {
                    await createTimesheetInvoice(
                      picked,
                      {},
                      [],
                      decisions,
                      lockedCustomerId,
                      pendingPeriod,
                    );
                  } catch (e: unknown) {
                    const msg = e instanceof Error ? e.message : 'สร้างไม่สำเร็จ';
                    toast({ variant: 'destructive', title: 'ไม่สามารถสร้างได้', description: msg });
                  } finally {
                    setCreating(false);
                  }
                },
              );
            },
          });
          return;
        }
      }
      setCreating(false);
      const lockedCustomerId = customerId;
      await askReversalThen(
        () => promptsForMonthlyWorkers(picked),
        'สร้างใบแจ้งหนี้',
        async (decisions) => {
          setCreating(true);
          try {
            await createTimesheetInvoice(picked, {}, [], decisions, lockedCustomerId, tripPeriod);
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : 'สร้างไม่สำเร็จ';
            toast({ variant: 'destructive', title: 'ไม่สามารถสร้างได้', description: msg });
          } finally {
            setCreating(false);
          }
        },
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'สร้างไม่สำเร็จ';
      toast({ variant: 'destructive', title: 'ไม่สามารถสร้างได้', description: msg });
    } finally {
      setCreating(false);
    }
  };

  const sortedMissingReviews = useMemo(() => {
    const list = [...missingReviews];
    list.sort((a, b) => (a.yearMonth < b.yearMonth ? 1 : a.yearMonth > b.yearMonth ? -1 : 0));
    return list;
  }, [missingReviews]);

  const sortedMissingPoMonth = useMemo(() => {
    const list = [...missingPoMonthReviews];
    list.sort((a, b) => (a.yearMonth < b.yearMonth ? 1 : a.yearMonth > b.yearMonth ? -1 : 0));
    return list;
  }, [missingPoMonthReviews]);

  const ymDesc = (a: { yearMonth: string }, b: { yearMonth: string }) =>
    a.yearMonth < b.yearMonth ? 1 : a.yearMonth > b.yearMonth ? -1 : 0;

  const groupedMissingPoMonth = useMemo(
    () => groupRowsByPoActiveBundle(sortedMissingPoMonth, poById, customerLabel, ymDesc),
    [sortedMissingPoMonth, poById, customerLabel],
  );

  const groupedMissingWave = useMemo(
    () => groupRowsByPoActiveBundle(sortedMissingReviews, poById, customerLabel, ymDesc),
    [sortedMissingReviews, poById, customerLabel],
  );

  const totalMissingInvoiceCount = sortedMissingReviews.length + sortedMissingPoMonth.length;

  const handleEnsureFromReview = async (review: WaveMonthTimesheetReview) => {
    if (!firestore || !currentUser || !canCreateDoc) return;
    setSyncRowId(review.id);
    try {
      const start = `${review.yearMonth}-01`;
      const end = lastDayOfCalendarMonth(review.yearMonth);
      setSyncRowId(null);
      await askReversalThen(
        () => listBillingRetroPrompts(firestore, review.poId, start, end),
        'สร้างใบแจ้งหนี้',
        async (decisions) => {
          setSyncRowId(review.id);
          try {
            const res = await ensureCommercialDraftInvoiceAfterMonthApproval(firestore, review, currentUser, {
              billingReversalIncludeByWorkerId: decisions.reversalIncludeByWorkerId, billingAddedDayIncludeByWorkerId: decisions.addedDayIncludeByWorkerId,
            });
            if (res.ok === true) {
              toast({
                title: 'สร้างใบแจ้งหนี้แล้ว',
                description: `เลขที่ ${res.invoiceNo} — ตรวจยอด สั่งพิมพ์ และส่งลูกค้าได้จากหน้ารายละเอียด`,
              });
              router.push(`/draft-invoices/${res.id}`);
            } else {
              toast({
                variant: 'destructive',
                title: 'ยังสร้างใบไม่ได้',
                description: res.reason,
              });
            }
          } finally {
            setSyncRowId(null);
          }
        },
      );
    } finally {
      setSyncRowId(null);
    }
  };

  const handleEnsureFromPoMonthReview = async (review: PoMonthTimesheetReview) => {
    if (!firestore || !currentUser || !canCreateDoc) return;
    setSyncRowId(review.id);
    try {
      const { start, end } = resolvePoMonthPeriodBounds(review);
      setSyncRowId(null);
      await askReversalThen(
        () => listBillingRetroPrompts(firestore, review.poId, start, end),
        'สร้างใบแจ้งหนี้',
        async (decisions) => {
          setSyncRowId(review.id);
          try {
            const res = await ensureCommercialDraftInvoiceAfterPoMonthApproval(
              firestore,
              review,
              currentUser,
              { billingReversalIncludeByWorkerId: decisions.reversalIncludeByWorkerId, billingAddedDayIncludeByWorkerId: decisions.addedDayIncludeByWorkerId },
            );
            if (res.ok === true) {
              toast({
                title: 'สร้างใบแจ้งหนี้แล้ว',
                description: `เลขที่ ${res.invoiceNo} — ตรวจยอด สั่งพิมพ์ และส่งลูกค้าได้จากหน้ารายละเอียด`,
              });
              router.push(`/draft-invoices/${res.id}`);
            } else {
              toast({
                variant: 'destructive',
                title: 'ยังสร้างใบไม่ได้',
                description: res.reason,
              });
            }
          } finally {
            setSyncRowId(null);
          }
        },
      );
    } finally {
      setSyncRowId(null);
    }
  };

  const handleEnsureAllMissing = async () => {
    if (!firestore || !currentUser || !canCreateDoc || totalMissingInvoiceCount === 0) return;
    setSyncingBulk(true);
    try {
      const prompts: BillingRetroPromptSet = { reversals: [], addedDays: [] };
      for (const r of sortedMissingReviews) {
        const set = await listBillingRetroPrompts(
          firestore,
          r.poId,
          `${r.yearMonth}-01`,
          lastDayOfCalendarMonth(r.yearMonth),
        );
        prompts.reversals.push(...set.reversals);
        prompts.addedDays.push(...set.addedDays);
      }
      for (const r of sortedMissingPoMonth) {
        const { start, end } = resolvePoMonthPeriodBounds(r);
        const set = await listBillingRetroPrompts(firestore, r.poId, start, end);
        prompts.reversals.push(...set.reversals);
        prompts.addedDays.push(...set.addedDays);
      }
      setSyncingBulk(false);
      await askReversalThen(
        async () => prompts,
        'สร้างใบแจ้งหนี้',
        async (decisions) => {
          setSyncingBulk(true);
          let ok = 0;
          const errors: string[] = [];
          try {
            for (const r of sortedMissingReviews) {
              const res = await ensureCommercialDraftInvoiceAfterMonthApproval(firestore, r, currentUser, {
                billingReversalIncludeByWorkerId: decisions.reversalIncludeByWorkerId, billingAddedDayIncludeByWorkerId: decisions.addedDayIncludeByWorkerId,
              });
              if (res.ok === true) ok++;
              else errors.push(`wave ${r.yearMonth}: ${res.reason}`);
            }
            for (const r of sortedMissingPoMonth) {
              const res = await ensureCommercialDraftInvoiceAfterPoMonthApproval(
                firestore,
                r,
                currentUser,
                { billingReversalIncludeByWorkerId: decisions.reversalIncludeByWorkerId, billingAddedDayIncludeByWorkerId: decisions.addedDayIncludeByWorkerId },
              );
              if (res.ok === true) ok++;
              else errors.push(`PO+เดือน ${r.yearMonth}: ${res.reason}`);
            }
            toast({
              title: 'สร้างจากงวดที่อนุมัติแล้ว',
              description:
                errors.length === 0
                  ? `สำเร็จ ${ok} รายการ — ดูในรายการด้านล่าง`
                  : `สำเร็จ ${ok} — มีข้อผิดพลาด ${errors.length} รายการ: ${errors.slice(0, 3).join(' · ')}`,
              variant: ok === 0 && errors.length > 0 ? 'destructive' : 'default',
            });
          } finally {
            setSyncingBulk(false);
          }
        },
      );
    } finally {
      setSyncingBulk(false);
    }
  };

  const handleCreatePartialInvoice = async (candidate: PartialBillingCandidate) => {
    if (!firestore || !currentUser || !canCreateDoc) return;
    setPartialSyncId(candidate.id);
    try {
      const start = `${candidate.yearMonth}-01`;
      const end = lastDayOfCalendarMonth(candidate.yearMonth);
      setPartialSyncId(null);
      await askReversalThen(
        () => listBillingRetroPrompts(firestore, candidate.poId, start, end, candidate.workerIds),
        'สร้าง invoice partial',
        async (decisions) => {
          setPartialSyncId(candidate.id);
          try {
            const res = await ensureCommercialDraftInvoiceForWorkerSet(firestore, {
              poId: candidate.poId,
              yearMonth: candidate.yearMonth,
              workerIds: candidate.workerIds,
              actor: currentUser,
              partialPoMonthBatchNo: candidate.batchNo,
              billingReversalIncludeByWorkerId: decisions.reversalIncludeByWorkerId, billingAddedDayIncludeByWorkerId: decisions.addedDayIncludeByWorkerId,
            });
            if (res.ok) {
              toast({
                title: 'สร้างใบแจ้งหนี้ partial แล้ว',
                description: `เลขที่ ${res.invoiceNo} — ${candidate.workerNames.join(', ')}`,
              });
              router.push(`/draft-invoices/${res.id}`);
            } else {
              toast({
                variant: 'destructive',
                title: 'ยังสร้าง partial ไม่ได้',
                description: res.reason,
              });
            }
          } finally {
            setPartialSyncId(null);
          }
        },
      );
    } finally {
      setPartialSyncId(null);
    }
  };

  const handleConfirmVoid = async () => {
    if (!firestore || !currentUser || !voidTarget || !canAdminVoidInvoice) return;
    setVoidBusy(true);
    try {
      await voidCommercialInvoice(firestore, voidTarget.id, currentUser);
      toast({
        title: 'ยกเลิกแล้ว',
        description: `${voidTarget.invoiceNo} — สถานะ VOID`,
      });
      setVoidTarget(null);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ยกเลิกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setVoidBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!firestore || !currentUser || !deleteTarget || !canHardDeleteInvoice) return;
    if (deleteTarget.status === 'ISSUED') {
      toast({
        variant: 'destructive',
        title: 'ลบไม่ได้',
        description: 'ใบที่ยืนยันเรียกเก็บแล้ว (ยืนยันแล้ว) ห้ามลบ — ใช้ขั้นตอนทางบัญชี/ลูกหนี้แทน',
      });
      setDeleteTarget(null);
      return;
    }
    setDeleteBusy(true);
    try {
      await deleteCommercialInvoice(firestore, deleteTarget.id, currentUser);
      toast({
        title: 'ลบแล้ว',
        description: `${deleteTarget.invoiceNo} — ถูกลบถาวรจากระบบ`,
      });
      setDeleteTarget(null);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ลบไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  if (isUserLoading || userLoading || !currentUser) return null;

  if (!isAuthorized) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-6 text-muted-foreground">ไม่มีสิทธิ์เข้าถึงเมนูนี้</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <BillingReversalConfirmDialog
        reversalPrompts={reversalGate?.reversals ?? null}
        addedDayPrompts={reversalGate?.addedDays ?? null}
        confirmLabel={reversalGate?.confirmLabel ?? 'ยืนยัน'}
        busy={creating || syncingBulk || partialSyncId != null || syncRowId != null}
        onCancel={() => setReversalGate(null)}
        onConfirm={(decisions) => {
          const run = reversalGate?.run;
          setReversalGate(null);
          if (run) void run(decisions);
        }}
      />
      <AlertDialog open={tripPeriodConfirm != null} onOpenChange={(open) => !open && setTripPeriodConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ยืนยันช่วงงวด Trip?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                {tripPeriodConfirm?.messages.map((m) => (
                  <p key={m}>{m}</p>
                ))}
                <p>กดยืนยันเพื่อวางบิลเฉพาะวันที่ยังไม่อยู่ในใบเหล่านี้</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const run = tripPeriodConfirm?.run;
                setTripPeriodConfirm(null);
                if (run) void run();
              }}
            >
              ยืนยันช่วงวันที่
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="mx-auto w-full min-w-0 max-w-[1600px] space-y-6 p-4 md:p-6">
        <div className="flex items-center gap-3 overflow-x-auto">
          <h1 className="flex min-w-0 shrink items-center gap-2 text-xl font-bold tracking-tight text-primary whitespace-nowrap">
            <FileText className="h-6 w-6 shrink-0" />
            การออกใบแจ้งหนี้ (Invoice)
          </h1>
          <YearMonthScopeSelects
            idPrefix="draft-inv"
            yearCe={yearFilterCe}
            monthScope={monthScope}
            yearOptionsCe={yearOptionsCe}
            onYearCeChange={setYearFilterCe}
            onMonthScopeChange={setMonthScope}
            yearTriggerClassName="w-[7.5rem]"
            monthTriggerClassName="w-[9.5rem]"
          />
          <div className="ml-auto flex flex-nowrap items-center gap-2 whitespace-nowrap shrink-0">
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as InvoiceListStatusFilter)}
            >
              <SelectTrigger
                id="draft-inv-status"
                className="h-10 w-[9.5rem] shrink-0 bg-background"
                aria-label="กรองสถานะ"
              >
                <SelectValue placeholder="สถานะ" />
              </SelectTrigger>
              <SelectContent>
                {INVOICE_STATUS_FILTER_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" className="h-10 shrink-0 gap-2 px-3" onClick={() => setPrintDialogOpen(true)}>
              <Printer className="h-4 w-4" /> พิมพ์รายการ
            </Button>
          <Dialog
            open={dialogOpen}
            onOpenChange={(open) => {
              if (!open && (creating || tripMobPrompt != null || invoiceCreateLockRef.current)) return;
              setDialogOpen(open);
              if (!open) setTripMobPrompt(null);
            }}
          >
            <DialogTrigger asChild>
              <Button className="h-10 shrink-0 gap-2" disabled={!canCreateDoc}>
                <Plus className="h-4 w-4" />
                สร้างใบแจ้งหนี้
              </Button>
            </DialogTrigger>
            <DialogContent
              className="flex max-h-[90vh] w-[min(96vw,52rem)] max-w-[52rem] flex-col gap-3 overflow-hidden"
              onInteractOutside={(e) => {
                if (creating || tripMobPrompt != null || invoiceCreateLockRef.current) e.preventDefault();
              }}
              onEscapeKeyDown={(e) => {
                if (creating || tripMobPrompt != null || invoiceCreateLockRef.current) e.preventDefault();
              }}
            >
              <DialogHeader className="shrink-0 pr-6">
                <DialogTitle>
                  {tripMobPrompt ? 'เลือกจุด Mob/Demob สำหรับค่า MOB' : 'สร้างใบแจ้งหนี้'}
                </DialogTitle>
                <DialogDescription>
                  {tripMobPrompt
                    ? `สัญญา Trip กำหนดให้คิดค่า Mob/Demob ไป-กลับต่อคน — เลือกจุดที่ตรงกับการเดินทาง${tripMobPrompt.label ? ` (${tripMobPrompt.label})` : ''}`
                    : 'เลือกที่มาของบิล แล้วเลือกคนงานหรือ PO ของลูกค้ารายเดียวกัน — รวมในใบแจ้งหนี้เดียว ไม่แยกตาม PO line'}
                </DialogDescription>
              </DialogHeader>
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {tripMobPrompt ? (
                <div className="space-y-2 py-2">
                  <Label htmlFor="invoice-trip-mob-location">จุด Mob/Demob</Label>
                  <Select
                    value={tripMobPrompt.selectedKey}
                    onValueChange={(key) =>
                      setTripMobPrompt((prev) => (prev ? { ...prev, selectedKey: key } : null))
                    }
                    onOpenChange={(open) => {
                      if (!open) {
                        requestAnimationFrame(() => {
                          document.body.style.pointerEvents = '';
                        });
                      }
                    }}
                  >
                    <SelectTrigger id="invoice-trip-mob-location">
                      <SelectValue placeholder="เลือกจุด" />
                    </SelectTrigger>
                    <SelectContent>
                      {tripMobPrompt.options.map((opt) => (
                        <SelectItem key={opt.key} value={opt.key}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
              <div className="space-y-4 py-2">
                <div className="rounded-md bg-muted/50 px-3 py-2 text-xs font-mono text-muted-foreground">
                  เลขที่คาดการณ์: {getPreviewPattern('commercial_invoice')}
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={createSource === 'timesheet' ? 'default' : 'outline'}
                    onClick={() => setCreateSource('timesheet')}
                  >
                    จาก Timesheet
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={createSource === 'quotation' ? 'default' : 'outline'}
                    onClick={() => setCreateSource('quotation')}
                  >
                    จาก PO ใบเสนอราคา
                  </Button>
                </div>
                <div className="space-y-2">
                  <Label>ลูกค้า</Label>
                  <Select
                    value={customerId || '__none__'}
                    onValueChange={(v) => {
                      setCustomerId(v === '__none__' ? '' : v);
                      setSelectedWorkerKeys(new Set());
                      setSelectedQuotationPoIds(new Set());
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="เลือกลูกค้า" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">— เลือก —</SelectItem>
                      {createDialogCustomers.length === 0 ? (
                        <SelectItem value="__empty__" disabled>
                          {createSource === 'quotation'
                            ? 'ไม่มีลูกค้าที่มี PO ใบเสนอราคาที่ Active'
                            : 'ไม่มีลูกค้าที่มี PO ในระบบ'}
                        </SelectItem>
                      ) : (
                        createDialogCustomers.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name || c.id}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>
                {createSource === 'timesheet' ? (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label>เดือน</Label>
                        <Input
                          type="month"
                          value={createYm}
                          onChange={(e) => {
                            setCreateYm(e.target.value);
                            setSelectedWorkerKeys(new Set());
                          }}
                          className="h-10"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>วันที่เอกสาร</Label>
                        <DatePickerThaiBE value={issueDateMs} onChange={setIssueDateMs} />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>คนที่ส่งรอออกบิล ({selectedWorkerKeys.size}/{invoiceWorkers.length})</Label>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7"
                          onClick={() => setSelectedWorkerKeys(new Set(invoiceWorkers.map((w) => w.key)))}
                        >
                          เลือกทั้งหมด
                        </Button>
                      </div>
                      <div className="max-h-52 overflow-auto rounded-md border">
                        {invoiceWorkersLoading ? (
                          <p className="p-3 text-sm text-muted-foreground">กำลังตรวจคนพร้อมวางบิล…</p>
                        ) : !customerId ? (
                          <p className="p-3 text-sm text-muted-foreground">
                            เลือกลูกค้าก่อน แล้วระบบจะตรวจว่ามีคนพร้อมวางบิลในเดือนนี้หรือไม่
                          </p>
                        ) : invoiceWorkers.length === 0 ? (
                          <p className="p-3 text-sm text-muted-foreground">
                            ยังไม่มีคนที่ demob แล้วและยังไม่วางบิลในเดือนนี้ — รายชื่อนี้ตรงกับปุ่มส่งออกบิลบนตารางเวลา ไม่ต้องกดส่งก่อน
                          </p>
                        ) : (
                          invoiceWorkers.map((w) => (
                            <label key={w.key} className="flex cursor-pointer items-center gap-2 whitespace-nowrap border-b px-3 py-2 last:border-b-0">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                checked={selectedWorkerKeys.has(w.key)}
                                onChange={(e) => {
                                  setSelectedWorkerKeys((prev) => {
                                    const next = new Set(prev);
                                    const siblingKeys =
                                      w.kind === 'trip'
                                        ? invoiceWorkers
                                            .filter((row) => row.kind === 'trip' && row.workerId === w.workerId)
                                            .map((row) => row.key)
                                        : [w.key];
                                    if (e.target.checked) siblingKeys.forEach((key) => next.add(key));
                                    else siblingKeys.forEach((key) => next.delete(key));
                                    return next;
                                  });
                                }}
                              />
                              <span className="flex items-baseline gap-x-1.5 text-sm">
                                <span className="font-medium">{resolveInvoiceWorkerName(w.workerId, w.workerName)}</span>
                                <span className="text-muted-foreground">· {w.poCode}</span>
                                <span className="text-muted-foreground">
                                  · {w.kind === 'trip' && w.tripStartYmd && w.tripEndYmd
                                    ? `Trip ${formatStoredDateThaiBE(w.tripStartYmd)}–${formatStoredDateThaiBE(w.tripEndYmd)}`
                                    : w.detail.replace(/\d{4}-\d{2}-\d{2}/g, (ymd) => formatStoredDateThaiBE(ymd, ymd))}
                                </span>
                              </span>
                            </label>
                          ))
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        เลือกกี่คนก็รวมในใบเดียว แม้คนละ PO — ต้องเป็นลูกค้าคนเดียวกัน
                        {' · '}คนเดียวที่ลงหลายสัญญา Trip จะรวมทุกรอบที่ demob แล้วยังไม่วางบิล และคิดค่า Mob/Premob ต่อรอบ
                      </p>
                    </div>
                      {selectedTripWorkers.length > 0 ? (
                      tripBillPreviewLoading && !shownTripMeta ? (
                        <p className="text-xs text-muted-foreground">กำลังคำนวณช่วงวันที่จากคนที่เลือก…</p>
                      ) : (
                        <TripBillingPeriodEditor
                          editing
                          startMs={shownTripStartMs}
                          endMs={shownTripEndMs}
                          onStart={(ms) => {
                            setTripPeriodTouched(true);
                            setManualSpanKey(selectedTripSpanKey);
                            setTripBillStartMs(ms);
                            setTripBillEndMs(shownTripEndMs);
                          }}
                          onEnd={(ms) => {
                            setTripPeriodTouched(true);
                            setManualSpanKey(selectedTripSpanKey);
                            setTripBillStartMs(shownTripStartMs);
                            setTripBillEndMs(ms);
                          }}
                          displayStartYmd={shownTripMeta?.suggestedStart}
                          displayEndYmd={shownTripMeta?.suggestedEnd}
                          suggestedStart={shownTripMeta?.suggestedStart}
                          suggestedEnd={shownTripMeta?.suggestedEnd}
                          lastD1={shownTripMeta?.lastD1}
                          disabled={creating}
                          onResetSuggested={
                            shownTripMeta
                              ? () => {
                                  setTripPeriodTouched(false);
                                  setTripBillStartMs(htmlDateValueToTimestampMs(shownTripMeta.suggestedStart) ?? null);
                                  setTripBillEndMs(htmlDateValueToTimestampMs(shownTripMeta.suggestedEnd) ?? null);
                                }
                              : undefined
                          }
                        />
                      )
                    ) : null}
                  </>
                ) : (
                  <div className="space-y-2">
                    <Label>PO จากใบเสนอราคา ({selectedQuotationPoIds.size})</Label>
                    <div className="max-h-52 overflow-y-auto rounded-md border">
                      {quotationPosForCreate.length === 0 ? (
                        <p className="p-3 text-sm text-muted-foreground">ไม่มี PO ใบเสนอราคาที่ Active ของลูกค้านี้</p>
                      ) : (
                        quotationPosForCreate.map((p) => (
                          <label key={p.id} className="flex cursor-pointer items-center gap-2 border-b px-3 py-2 last:border-b-0">
                            <input
                              type="checkbox"
                              checked={selectedQuotationPoIds.has(p.id)}
                              onChange={(e) => {
                                setSelectedQuotationPoIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(p.id);
                                  else next.delete(p.id);
                                  return next;
                                });
                              }}
                            />
                            <span className="text-sm font-medium">{p.poCode || p.id}</span>
                          </label>
                        ))
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label>ตั้งแต่วันที่</Label>
                        <DatePickerThaiBE value={periodStartMs} onChange={setPeriodStartMs} />
                      </div>
                      <div>
                        <Label>ถึงวันที่</Label>
                        <DatePickerThaiBE value={periodEndMs} onChange={setPeriodEndMs} />
                      </div>
                    </div>
                  </div>
                )}
                {createSource !== 'timesheet' ? (
                  <div>
                    <Label>วันที่เอกสาร</Label>
                    <DatePickerThaiBE value={issueDateMs} onChange={setIssueDateMs} />
                  </div>
                ) : null}
              </div>
              )}
              </div>
              <DialogFooter className="shrink-0 border-t bg-background pt-3">
                {tripMobPrompt ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={creating}
                      onClick={() => {
                        invoiceCreateLockRef.current = false;
                        setTripMobPrompt(null);
                      }}
                    >
                      ยกเลิก
                    </Button>
                    <Button
                      type="button"
                      disabled={!tripMobPrompt.selectedKey || creating}
                      onClick={() => void confirmTripMobAndCreate()}
                    >
                      {creating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                      สร้างใบแจ้งหนี้
                    </Button>
                  </>
                ) : (
                  <>
                <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={creating}>
                  ยกเลิก
                </Button>
                <Button onClick={() => void handleCreate()} disabled={creating}>
                  {creating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  สร้างใบแจ้งหนี้
                </Button>
                  </>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
          </div>
        </div>

        <Dialog open={printDialogOpen} onOpenChange={setPrintDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>พิมพ์รายการใบแจ้งหนี้</DialogTitle>
              <DialogDescription>
                เลือกพิมพ์ตามเดือนที่ตั้งไว้ หรือพิมพ์ทุกรายการในชุดข้อมูลล่าสุด (สูงสุด 500 รายการ)
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="rounded-md border bg-muted/30 p-3 space-y-1">
                <p className="font-semibold text-xs uppercase text-muted-foreground">ตัวกรองปัจจุบัน</p>
                <ul className="list-disc list-inside text-xs text-muted-foreground">
                  {describeCommercialInvoiceListPrintFilters(printFilterSummary).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <p className="text-xs font-medium pt-1">จะพิมพ์ {filteredInvoices.length} รายการ</p>
              </div>
              <p className="text-xs text-muted-foreground">ข้อมูลทั้งหมดในระบบ: {visibleInvoices.length} รายการ</p>
            </div>
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                disabled={printBusy || filteredInvoices.length === 0}
                onClick={() => void runCommercialInvoiceListPrint('filtered')}
              >
                <Printer className="h-4 w-4 mr-2" />
                พิมพ์ตามตัวกรอง ({filteredInvoices.length})
              </Button>
              <Button
                type="button"
                className="w-full sm:w-auto"
                disabled={printBusy || visibleInvoices.length === 0}
                onClick={() => void runCommercialInvoiceListPrint('all')}
              >
                <Printer className="h-4 w-4 mr-2" />
                พิมพ์ทั้งหมด ({visibleInvoices.length})
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {totalMissingInvoiceCount > 0 && (
          <Card className="border-primary/30 bg-primary/5">
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="text-base text-primary">งวด timesheet อนุมัติแล้ว — ยังไม่มีใบแจ้งหนี้</CardTitle>
                <CardDescription>
                  อ้างอิงงวด <strong>PO+เดือน</strong> (รวมทุก wave) หรืองวด <strong>ต่อ wave</strong> ตามที่อนุมัติ —{' '}
                  <strong>จัดกลุ่มตามชุด PO Active</strong> (ลูกค้า + Onshore/Offshore) — กดสร้างใบเพื่อนำไปตรวจยอด / พิมพ์ / ส่งลูกค้า
                </CardDescription>
              </div>
              {canCreateDoc && (
                <Button
                  className="gap-2 shrink-0"
                  variant="secondary"
                  disabled={syncingBulk}
                  onClick={() => void handleEnsureAllMissing()}
                >
                  {syncingBulk ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  สร้างใบที่ขาดทั้งหมด ({totalMissingInvoiceCount})
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-0 space-y-6">
              {sortedMissingPoMonth.length > 0 ? (
                <div>
                  <p className="text-sm font-semibold text-primary px-6 py-2 bg-primary/5 border-b">งวด timesheet ราย PO+เดือน (แนะนำ — รวมทุก wave)</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">เดือน (งวด)</TableHead>
                        <TableHead>PO</TableHead>
                        <TableHead>ขอบเขต</TableHead>
                        <TableHead className="text-right pr-6">การทำงาน</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {groupedMissingPoMonth.map((g) => (
                        <Fragment key={g.bundleKey}>
                          <TableRow className="bg-primary/5 hover:bg-primary/5 border-t-2 border-primary/15">
                            <TableCell colSpan={4} className="py-3 pl-6">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <Badge variant="outline" className="font-semibold">
                                  {poActiveBundleWorkModeShortLabel(g.workMode)}
                                </Badge>
                                <span className="font-bold text-foreground">{customerLabel(g.customerId)}</span>
                                <span
                                  className="text-muted-foreground text-xs font-mono truncate max-w-[240px]"
                                  title={g.bundleKey}
                                >
                                  {g.bundleKey.startsWith('orphan:') ? 'ไม่มีชุด PO Active (PO เดี่ยว)' : g.bundleKey}
                                </span>
                                {!g.bundleKey.startsWith('orphan:') ? (
                                  <Link
                                    href={`/po-active/${encodeURIComponent(g.bundleKey)}`}
                                    className="text-xs font-semibold text-primary underline"
                                  >
                                    เปิด PO Active
                                  </Link>
                                ) : null}
                                <Badge variant="secondary" className="text-[10px]">
                                  {g.rows.length} งวดในกลุ่ม
                                </Badge>
                              </div>
                            </TableCell>
                          </TableRow>
                          {g.rows.map((r) => {
                            const po = poById.get(r.poId);
                            const bundleKey = po ? resolvePoActiveBundleKeyForPo(po) : `orphan:${r.poId}`;
                            return (
                              <TableRow key={r.id}>
                                <TableCell className="pl-6 font-mono text-sm">{r.yearMonth}</TableCell>
                                <TableCell className="text-sm">{po?.poCode ?? r.poId}</TableCell>
                                <TableCell className="text-sm text-muted-foreground">PO+เดือน (รวม wave)</TableCell>
                                <TableCell className="text-right pr-6">
                                  <div className="flex flex-wrap justify-end gap-2">
                                    <Button variant="outline" size="sm" className="h-8 gap-1" asChild>
                                      <Link
                                        href={`/timesheets/wave-month?month=${encodeURIComponent(r.yearMonth)}&highlightPo=${encodeURIComponent(r.poId)}&poActiveBundleId=${encodeURIComponent(bundleKey)}`}
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                        เอกสารรอบ PO
                                      </Link>
                                    </Button>
                                    {canCreateDoc && (
                                      <Button
                                        size="sm"
                                        className="h-8 gap-1"
                                        disabled={syncRowId === r.id || syncingBulk}
                                        onClick={() => void handleEnsureFromPoMonthReview(r)}
                                      >
                                        {syncRowId === r.id ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Plus className="h-3.5 w-3.5" />
                                        )}
                                        สร้างใบแจ้งหนี้
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </Fragment>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
              {sortedMissingReviews.length > 0 ? (
                <div>
                  <p className="text-sm font-semibold text-muted-foreground px-6 py-2 bg-muted/20 border-b">งวด timesheet ต่อ Wave (ราย wave)</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">เดือน (งวด)</TableHead>
                        <TableHead>PO</TableHead>
                        <TableHead>Wave</TableHead>
                        <TableHead className="text-right pr-6">การทำงาน</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {groupedMissingWave.map((g) => (
                        <Fragment key={`wv-${g.bundleKey}`}>
                          <TableRow className="bg-muted/40 hover:bg-muted/40 border-t border-muted">
                            <TableCell colSpan={4} className="py-3 pl-6">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <Badge variant="outline" className="font-semibold">
                                  {poActiveBundleWorkModeShortLabel(g.workMode)}
                                </Badge>
                                <span className="font-bold text-foreground">{customerLabel(g.customerId)}</span>
                                <span
                                  className="text-muted-foreground text-xs font-mono truncate max-w-[240px]"
                                  title={g.bundleKey}
                                >
                                  {g.bundleKey.startsWith('orphan:') ? 'ไม่มีชุด PO Active (PO เดี่ยว)' : g.bundleKey}
                                </span>
                                {!g.bundleKey.startsWith('orphan:') ? (
                                  <Link
                                    href={`/po-active/${encodeURIComponent(g.bundleKey)}`}
                                    className="text-xs font-semibold text-primary underline"
                                  >
                                    เปิด PO Active
                                  </Link>
                                ) : null}
                                <Badge variant="secondary" className="text-[10px]">
                                  {g.rows.length} wave ในกลุ่ม
                                </Badge>
                              </div>
                            </TableCell>
                          </TableRow>
                          {g.rows.map((r) => {
                            const po = poById.get(r.poId);
                            const wv = waveById.get(r.waveId);
                            const bundleKey = po ? resolvePoActiveBundleKeyForPo(po) : `orphan:${r.poId}`;
                            const waveMonthHref =
                              `/timesheets/wave-month?month=${encodeURIComponent(r.yearMonth)}&highlightWave=${encodeURIComponent(r.waveId)}` +
                              (bundleKey.startsWith('orphan:')
                                ? ''
                                : `&poActiveBundleId=${encodeURIComponent(bundleKey)}`);
                            return (
                              <TableRow key={r.id}>
                                <TableCell className="pl-6 font-mono text-sm">{r.yearMonth}</TableCell>
                                <TableCell className="text-sm">{po?.poCode ?? r.poId}</TableCell>
                                <TableCell className="text-sm font-mono">{wv?.waveCode ?? r.waveId.slice(0, 10)}</TableCell>
                                <TableCell className="text-right pr-6">
                                  <div className="flex flex-wrap justify-end gap-2">
                                    <Button variant="outline" size="sm" className="h-8 gap-1" asChild>
                                      <Link href={waveMonthHref}>
                                        <ExternalLink className="h-3.5 w-3.5" />
                                        ดูสรุปรายเดือน
                                      </Link>
                                    </Button>
                                    {canCreateDoc && (
                                      <Button
                                        size="sm"
                                        className="h-8 gap-1"
                                        disabled={syncRowId === r.id || syncingBulk}
                                        onClick={() => void handleEnsureFromReview(r)}
                                      >
                                        {syncRowId === r.id ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Plus className="h-3.5 w-3.5" />
                                        )}
                                        สร้างใบแจ้งหนี้
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </Fragment>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}

        {partialBillingCandidates.length > 0 && (
          <Card className="border-amber-500/30 bg-amber-500/5">
            <CardHeader>
              <CardTitle className="text-base text-amber-950 dark:text-amber-100">
                วางบิล partial — คนงานอนุมัติแล้วยังไม่มีใบ
              </CardTitle>
              <CardDescription>
                สร้างใบแจ้งหนี้เฉพาะชุดคนงานที่ manager อนุมัติแล้ว (แยกจากใบเต็ม PO+เดือน) — ใช้เมื่อระบบไม่สร้างอัตโนมัติ
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="h-9 whitespace-nowrap py-1.5 pl-6">เดือน</TableHead>
                    <TableHead className="h-9 whitespace-nowrap py-1.5">PO</TableHead>
                    <TableHead className="h-9 whitespace-nowrap py-1.5">คนงาน</TableHead>
                    <TableHead className="h-9 whitespace-nowrap py-1.5">รอบ</TableHead>
                    <TableHead className="h-9 whitespace-nowrap py-1.5 pr-6 text-right">การทำงาน</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {partialBillingCandidates.map((c) => {
                    const po = poById.get(c.poId);
                    const workerLabel = c.workerNames.join(', ');
                    return (
                      <TableRow key={c.id} className="h-10">
                        <TableCell className="py-1 pl-6 font-mono text-sm">{c.yearMonth}</TableCell>
                        <TableCell className="py-1 text-sm">{po?.poCode ?? c.poId}</TableCell>
                        <TableCell className="max-w-[280px] py-1 text-sm">
                          <span className="block truncate" title={workerLabel}>
                            {workerLabel}
                          </span>
                        </TableCell>
                        <TableCell className="py-1 text-sm text-muted-foreground">
                          {c.batchNo != null && c.batchNo > 0 ? `รอบ ${c.batchNo}` : '—'}
                        </TableCell>
                        <TableCell className="py-1 pr-6 text-right">
                          {canCreateDoc ? (
                            <Button
                              size="sm"
                              className="h-7 gap-1 px-2.5 text-xs"
                              variant="secondary"
                              disabled={partialSyncId === c.id || syncingBulk}
                              onClick={() => void handleCreatePartialInvoice(c)}
                            >
                              {partialSyncId === c.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Plus className="h-3.5 w-3.5" />
                              )}
                              สร้าง invoice partial
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>รายการใบแจ้งหนี้</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <TooltipProvider delayDuration={300}>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5 pl-3">เลขที่</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5">ลูกค้า</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5">ลักษณะบิล</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5">Wave / งวด</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5 text-right">ยอดรวม</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5">ผู้สร้าง</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5">การแชร์</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5">สถานะ</TableHead>
                  <TableHead className="h-9 whitespace-nowrap px-2 py-1.5 pr-3 text-right">จัดการ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(filteredInvoices ?? []).map((inv) => {
                  const cust = customers?.find((c) => c.id === inv.customerId);
                  return (
                    <TableRow key={inv.id} className="h-10">
                      <TableCell className="whitespace-nowrap px-2 py-1.5 pl-3 font-mono text-sm font-semibold">{inv.invoiceNo}</TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5">
                        <div className="flex items-center gap-2 text-sm">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="max-w-[22rem] truncate">{cust?.name ?? inv.customerId}</span>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5 text-xs">
                        <Badge variant="outline" className="font-normal">
                          {commercialBillingKindLabel(inv)}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5 text-xs font-mono">
                        <div className="flex flex-nowrap items-center gap-1.5">
                          {commercialWavePeriodLabel(inv, quotationNosForInvoice(inv, allPos, quotationNoById))}
                          {isPartialPoMonthCommercialInvoice(inv) ? (
                            <Badge variant="outline" className="text-[10px] font-normal">
                              Partial
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5 text-right text-sm tabular-nums">
                        ฿{(inv.totalAmount ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5 text-sm">
                        {documentCreatorDisplayName(inv)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5" onClick={(e) => e.stopPropagation()}>
                        {showShareColumn ? (
                          <DocumentShareButton
                            collectionName="commercial_invoices"
                            documentId={inv.id}
                            currentUser={currentUser}
                            sharedWith={inv.sharedWith}
                            sharedWithUids={inv.sharedWithUids}
                            size="sm"
                            className="h-7 px-2"
                          />
                        ) : documentIsShared(inv) ? (
                          <span className="text-xs text-sky-800">แชร์แล้ว</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5">{statusBadge(inv, revisedInvoiceIds.has(inv.id))}</TableCell>
                      <TableCell className="whitespace-nowrap px-2 py-1.5 pr-3 text-right">
                        <div className="flex flex-nowrap items-center justify-end gap-0.5">
                          {canAdminVoidInvoice &&
                            (inv.status === 'DRAFT' ||
                              inv.status === 'PENDING_CUSTOMER' ||
                              inv.status === 'ISSUED') &&
                            !revisedInvoiceIds.has(inv.id) && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    className="h-8 w-8 shrink-0 text-destructive border-destructive/30 hover:bg-destructive/10"
                                    onClick={() => setVoidTarget(inv)}
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                    <span className="sr-only">ยกเลิก</span>
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="top">
                                  <p>
                                    {inv.status === 'ISSUED'
                                      ? 'ยกเลิก (VOID) — ถ้ายืนยันแล้วต้องยังไม่มีใบกำกับภาษีที่ใช้งาน หรือยกเลิกใบกำกับก่อน'
                                      : 'ยกเลิกเอกสาร (VOID) — เฉพาะผู้ดูแลระบบ'}
                                  </p>
                                </TooltipContent>
                              </Tooltip>
                            )}
                          {canHardDeleteInvoice && inv.status !== 'ISSUED' && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  className="h-8 w-8 shrink-0 text-destructive border-destructive/40 hover:bg-destructive/15"
                                  onClick={() => setDeleteTarget(inv)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span className="sr-only">ลบ</span>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="top">
                                <p>ลบถาวร — เฉพาะผู้ดูแลระบบ (ห้ามลบใบที่ยืนยันแล้ว)</p>
                              </TooltipContent>
                            </Tooltip>
                          )}
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" asChild>
                                <Link href={`/draft-invoices/${inv.id}`} aria-label="เปิดรายละเอียด">
                                  <ChevronRight className="h-4 w-4" />
                                </Link>
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top">
                              <p>เปิดรายละเอียด</p>
                            </TooltipContent>
                          </Tooltip>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {visibleInvoices.length === 0 && !isLoading && (
                  <TableRow>
                    <TableCell colSpan={showShareColumn ? 8 : 7} className="text-center py-12 text-muted-foreground">
                      ยังไม่มีรายการ — ใช้ปุ่มสร้างด้านบน หรือสร้างจากงวดที่อนุมัติแล้ว
                    </TableCell>
                  </TableRow>
                )}
                {visibleInvoices.length > 0 && filteredInvoices.length === 0 && !isLoading && (
                  <TableRow>
                    <TableCell colSpan={showShareColumn ? 8 : 7} className="text-center py-12 text-muted-foreground">
                      ไม่พบรายการตามเดือนหรือสถานะที่เลือก
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            </TooltipProvider>
          </CardContent>
        </Card>

        <AlertDialog open={voidTarget !== null} onOpenChange={(open) => !open && !voidBusy && setVoidTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>ยกเลิกใบ {voidTarget?.invoiceNo ?? ''}?</AlertDialogTitle>
              <AlertDialogDescription>
                สถานะจะเป็น VOID — สร้างใบใหม่จากงวดหรือ Wave / Timesheet ได้อีกครั้ง (ไม่ลบประวัติเอกสาร)
                {voidTarget?.status === 'ISSUED' ? (
                  <span className="mt-2 block">
                    ใบนี้ยืนยันแล้ว — ยกเลิกได้เมื่อยังไม่ได้ผูกใบกำกับภาษีที่ใช้งาน
                    หรือยกเลิกใบกำกับภาษีก่อนแล้วค่อยยกเลิกใบแจ้งหนี้
                  </span>
                ) : null}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={voidBusy}>ไม่</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={voidBusy}
                onClick={(e) => {
                  e.preventDefault();
                  void handleConfirmVoid();
                }}
              >
                {voidBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'ยืนยันยกเลิก'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => !open && !deleteBusy && setDeleteTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>ลบถาวร {deleteTarget?.invoiceNo ?? ''}?</AlertDialogTitle>
              <AlertDialogDescription>
                ลบเอกสารออกจากฐานข้อมูล — ไม่สามารถกู้คืนได้ ใช้เมื่อต้องการเคลียร์รายการทดสอบหรือเอกสารผิดพลาดร้ายแรง
                {deleteTarget?.status === 'ISSUED' || deleteTarget?.status === 'PENDING_CUSTOMER' ? (
                  <span className="block mt-2 font-medium text-destructive">
                    ใบนี้เคยส่งลูกค้าหรือยืนยันแล้ว — ตรวจสอบให้แน่ใจก่อนลบ
                  </span>
                ) : null}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteBusy}>ไม่</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={deleteBusy}
                onClick={(e) => {
                  e.preventDefault();
                  void handleConfirmDelete();
                }}
              >
                {deleteBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'ยืนยันลบถาวร'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </AppShell>
  );
}
