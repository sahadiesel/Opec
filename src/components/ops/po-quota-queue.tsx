'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, query, where } from 'firebase/firestore';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { usePoLinesFanout } from '@/lib/ops/use-po-lines-fanout';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Loader2,
  ShoppingCart,
  ChevronRight,
  ChevronDown,
  ClipboardList,
  Layers,
  UserPlus,
} from 'lucide-react';
import type { Assignment, Customer, JobMode, MainContract, PoActiveBundle, PurchaseOrder, POLine, Wave, Position } from '@/lib/types';
import {
  aggregateActiveLineTotals,
  buildPoFulfillmentByLine,
  bundleQuotaTotalsWithContractRoster,
  type PoLineFulfillmentRow,
} from '@/lib/ops/po-fulfillment-read-model';
import { resolvePoActiveBundleKeyForPo } from '@/lib/ops/po-active-bundle';
import {
  buildEligibleMainContractIdSet,
  isContractPurchaseOrderEligibleForPoActiveBundle,
  isPoLineActiveForQuota,
  PO_ACTIVE_MAIN_CONTRACT_STATUS_IN,
  PO_ACTIVE_PURCHASE_ORDER_STATUS_IN,
} from '@/lib/ops/po-active-eligibility';
import { countMobTimesheetSlotsForPoScope } from '@/lib/ops/assignment-mob-eligibility';
import { positionListPrimaryName, type PositionDoc } from '@/lib/position-display';

function workModeBadgeLabel(mode: JobMode | undefined): string {
  if (mode === 'ONSHORE') return 'Onshore';
  if (mode === 'OFFSHORE') return 'Offshore';
  return 'Offshore';
}

/** กรอบรวมคอลัมน์สัดส่วน (On-site / Standby / โควต้าว่าง) */
const Q_STATUS_HEAD_L =
  'text-center font-bold border-l-2 border-t border-b border-primary/35 bg-muted/45 text-foreground/90 rounded-tl-md';
const Q_STATUS_HEAD_M = 'text-center font-bold border-l border-t border-b border-primary/20 bg-muted/45 text-foreground/90';
const Q_STATUS_HEAD_R =
  'text-center font-bold border-l border-r-2 border-t border-b border-primary/35 bg-muted/45 text-foreground/90 rounded-tr-md';

const Q_STATUS_CELL_L = 'text-center border-l-2 border-b border-primary/30 bg-muted/20';
const Q_STATUS_CELL_M = 'text-center border-l border-b border-primary/15 bg-muted/20';
const Q_STATUS_CELL_R = 'text-center border-l border-r-2 border-b border-primary/30 bg-muted/20';

const Q_STATUS_SUB_HEAD_L =
  'text-center border-l-2 border-t border-b border-primary/30 bg-muted/40 text-[11px] font-semibold h-9 rounded-tl-sm';
const Q_STATUS_SUB_HEAD_M =
  'text-center border-l border-t border-b border-primary/20 bg-muted/40 text-[11px] font-semibold h-9';
const Q_STATUS_SUB_HEAD_R =
  'text-center border-l border-r-2 border-t border-b border-primary/30 bg-muted/40 text-[11px] font-semibold h-9 rounded-tr-sm';
const Q_STATUS_SUB_CELL_L = 'text-center border-l-2 border-b border-primary/20 bg-muted/15';
const Q_STATUS_SUB_CELL_M = 'text-center border-l border-b border-primary/12 bg-muted/15';
const Q_STATUS_SUB_CELL_R = 'text-center border-l border-r-2 border-b border-primary/20 bg-muted/15';

/** บรรทัดโควต้าในคิว — มี po เจ้าของบรรทัดสำหรับแสดงผลรวมหลาย PO ในชุดเดียว */
export type PoQuotaBundleLineRow = PoLineFulfillmentRow & {
  poId: string;
  poCode: string;
};

/** หนึ่งแถวคิว = ชุด PO Active (`customerId__ONSHORE|OFFSHORE`) — PO ไม่มี customer ใช้คีย์ `orphan:poId` */
export type PoQuotaQueueRow = {
  bundleKey: string;
  customerId: string;
  workMode: JobMode | undefined;
  pos: PurchaseOrder[];
  totals: ReturnType<typeof aggregateActiveLineTotals>;
  lineRows: PoQuotaBundleLineRow[];
};

/**
 * รวม PO สายสัญญา active เป็นชุด PO Active — ใช้ทั้งคิวโควต้าและหน้า Assignments (หลีกเลี่ยงดึงข้อมูลซ้ำ)
 */
export function buildPoActiveBundleRows(
  activePOs: PurchaseOrder[] | undefined,
  allPOLines: POLine[] | undefined,
  allMobs: Assignment[] | undefined,
  allWaves: Wave[] | undefined,
  activeMainContractIdSet: Set<string>,
  contractsLoaded: boolean,
  variant: 'quota-queue' | 'assignment-landing' | 'timesheet-hub',
  poActiveBundles?: PoActiveBundle[] | undefined,
): PoQuotaQueueRow[] {
  if (!activePOs?.length || allPOLines === undefined || !contractsLoaded) return [];

  if (activeMainContractIdSet.size === 0) return [];

  const contractPOs = activePOs.filter((po) =>
    isContractPurchaseOrderEligibleForPoActiveBundle(po, activeMainContractIdSet),
  );

  const groups = new Map<string, PurchaseOrder[]>();
  for (const po of contractPOs) {
    const key = resolvePoActiveBundleKeyForPo(po);
    const arr = groups.get(key) ?? [];
    arr.push(po);
    groups.set(key, arr);
  }

  const rows: PoQuotaQueueRow[] = [];
  for (const [bundleKey, pos] of groups) {
    const lineRows: PoQuotaBundleLineRow[] = [];
    for (const po of pos) {
      const lines = allPOLines.filter((l) => l.poId === po.id);
      if (!lines.length) continue;
      const fulfillment = buildPoFulfillmentByLine(lines, allMobs ?? [], allWaves ?? [], po.id);
      for (const r of fulfillment) {
        lineRows.push({ ...r, poId: po.id, poCode: po.poCode });
      }
    }
    const totals = aggregateActiveLineTotals(lineRows);
    if (variant !== 'timesheet-hub' && totals.required <= 0) continue;
    /** คิว PO Active: แสดงทุกชุดที่มีโควต้า (แม้เต็มแล้ว) — ให้เข้าไปมอบหมาย/ดูสถานะได้ตาม flow สัญญา→PO→ชุดลูกค้า×โหมด */

    const head = pos[0];
    const modeFromKey =
      bundleKey.endsWith('__ONSHORE') ? 'ONSHORE' : bundleKey.endsWith('__OFFSHORE') ? 'OFFSHORE' : undefined;
    rows.push({
      bundleKey,
      customerId: head.customerId,
      workMode: modeFromKey ?? head.poWorkMode,
      pos,
      totals,
      lineRows,
    });
  }

  if (variant === 'quota-queue') {
    rows.sort((a, b) => {
      const ca = (a.customerId || '').localeCompare(b.customerId || '');
      if (ca !== 0) return ca;
      if (b.totals.openSlots !== a.totals.openSlots) return b.totals.openSlots - a.totals.openSlots;
      return a.bundleKey.localeCompare(b.bundleKey);
    });
  } else {
    rows.sort((a, b) => {
      const ca = (a.customerId || '').localeCompare(b.customerId || '');
      if (ca !== 0) return ca;
      return a.bundleKey.localeCompare(b.bundleKey);
    });
  }
  return rows;
}

export function usePoQuotaQueueRows(enabled: boolean): {
  queueRows: PoQuotaQueueRow[];
  assignmentLandingRows: PoQuotaQueueRow[];
  customers: Customer[] | undefined;
  allPositions: Position[] | undefined;
  loading: boolean;
  loadError: string | null;
} {
  const firestore = useFirestore();
  const { user: firebaseUser, isUserLoading } = useUser();

  const activePoQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return query(
      collection(firestore, 'purchase_orders'),
      where('status', 'in', [...PO_ACTIVE_PURCHASE_ORDER_STATUS_IN]),
    );
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: activePOs, isLoading: loadingPOs, error: poLoadError } = useCollection<PurchaseOrder>(
    activePoQuery as any,
  );

  const activeContractsQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return query(
      collection(firestore, 'main_contracts'),
      where('status', 'in', [...PO_ACTIVE_MAIN_CONTRACT_STATUS_IN]),
    );
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: activeContracts, isLoading: loadingContracts, error: contractsLoadError } =
    useCollection<MainContract>(activeContractsQuery as any);

  const bundlesQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return collection(firestore, 'po_active_bundles');
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: poActiveBundles, error: bundlesLoadError } = useCollection<PoActiveBundle>(bundlesQuery as any);

  /**
   * fan-out อ่าน `purchase_orders/{poId}/po_lines` รายใบ — ไม่ใช้ collectionGroup
   * (rules production ปัจจุบันยังไม่เปิด wildcard `{path=**}/po_lines/{lineId}` ให้ list)
   * รายการ poIds มาจาก activePOs ที่ load สำเร็จแล้ว — กัน subscribe เปล่าเมื่อยังไม่พร้อม
   */
  const activePoIds = useMemo(
    () => (enabled && activePOs ? activePOs.map((p) => p.id).filter(Boolean) : null),
    [enabled, activePOs],
  );
  const { data: allPOLines, isLoading: loadingLines, error: poLinesLoadError } = usePoLinesFanout(activePoIds);

  const wavesQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return collection(firestore, 'waves');
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: allWaves, isLoading: loadingWaves } = useCollection<Wave>(wavesQuery as any);

  const mobQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return collection(firestore, 'mobilizations');
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: allMobs, isLoading: loadingMobs } = useCollection<Assignment>(mobQuery as any);

  const positionsQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return collection(firestore, 'positions');
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: allPositions } = useCollection<Position>(positionsQuery as any);

  const customersQuery = useMemoFirebase(() => {
    if (!enabled || !firestore || isUserLoading || !firebaseUser) return null;
    return collection(firestore, 'customers');
  }, [enabled, firestore, firebaseUser, isUserLoading]);

  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const activeMainContractIdSet = useMemo(
    () => buildEligibleMainContractIdSet(activeContracts),
    [activeContracts],
  );

  const contractsLoaded = activeContracts !== undefined;
  const queueRows = useMemo(
    () =>
      buildPoActiveBundleRows(
        activePOs ?? undefined,
        allPOLines ?? undefined,
        allMobs ?? undefined,
        allWaves ?? undefined,
        activeMainContractIdSet,
        contractsLoaded,
        'quota-queue',
        poActiveBundles ?? undefined,
      ),
    [activePOs, allPOLines, allMobs, allWaves, activeMainContractIdSet, contractsLoaded, poActiveBundles],
  );
  const assignmentLandingRows = useMemo(
    () =>
      buildPoActiveBundleRows(
        activePOs ?? undefined,
        allPOLines ?? undefined,
        allMobs ?? undefined,
        allWaves ?? undefined,
        activeMainContractIdSet,
        contractsLoaded,
        'assignment-landing',
        poActiveBundles ?? undefined,
      ),
    [activePOs, allPOLines, allMobs, allWaves, activeMainContractIdSet, contractsLoaded, poActiveBundles],
  );

  const loading =
    loadingPOs || loadingLines || loadingWaves || loadingMobs || loadingContracts;

  const loadError = useMemo(() => {
    const err = poLoadError ?? contractsLoadError ?? poLinesLoadError ?? bundlesLoadError;
    if (!err) return null;
    return err instanceof Error ? err.message : String(err);
  }, [poLoadError, contractsLoadError, poLinesLoadError, bundlesLoadError]);

  return {
    queueRows,
    assignmentLandingRows,
    customers: customers ?? undefined,
    allPositions: allPositions ?? undefined,
    loading,
    loadError,
  };
}

export function PoQuotaQueueTable({
  queueRows,
  customers,
  allPositions,
  loading,
  emptyMessage,
}: {
  queueRows: PoQuotaQueueRow[];
  customers: Customer[] | undefined;
  allPositions: Position[] | null | undefined;
  loading: boolean;
  emptyMessage?: string;
}) {
  const [expandedBundleKeys, setExpandedBundleKeys] = useState<Set<string>>(() => new Set());

  const toggleBundleLineDetails = (bundleKey: string) => {
    setExpandedBundleKeys((prev) => {
      const next = new Set(prev);
      if (next.has(bundleKey)) next.delete(bundleKey);
      else next.add(bundleKey);
      return next;
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground text-sm">
        <Loader2 className="h-5 w-5 animate-spin" />
        กำลังโหลดคิว PO Active…
      </div>
    );
  }

  if (queueRows.length === 0) {
    return (
      <div className="py-14 px-6 text-center text-muted-foreground text-sm">
        <ShoppingCart className="h-10 w-10 mx-auto mb-3 opacity-30" />
        <p>{emptyMessage ?? 'ไม่มีชุด PO Active จากสัญญาที่ active ในขณะนี้'}</p>
        <p className="text-xs mt-2">
          ต้องมี Customer PO สายสัญญา status active + สัญญาหลัก active + มีบรรทัดโควต้า — แสดงทุกชุดลูกค้า×Onshore/Offshore แม้โควต้าเต็มแล้ว
        </p>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0">
      <Table className="w-full min-w-[920px] table-fixed">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="pl-4 sm:pl-6 font-bold w-[27%] min-w-[11rem]">
              PO Active / ลูกค้า
            </TableHead>
            <TableHead className="font-bold hidden md:table-cell w-[15%] min-w-[5.5rem]">
              ลูกค้า
            </TableHead>
            <TableHead
              className="text-center font-bold w-[6%] min-w-[2.25rem] px-0.5 tabular-nums text-[11px] sm:text-xs"
              title="โควต้าตามบรรทัด PO"
            >
              โควต้า
            </TableHead>
            <TableHead
              className="text-center font-bold w-[6%] min-w-[2.25rem] px-0.5 tabular-nums text-[11px] sm:text-xs"
              title="จองโควต้าแล้ว (ยังไม่ถอน / ไม่ปิดรายการ)"
            >
              มอบหมาย
            </TableHead>
            <TableHead
              className={`${Q_STATUS_HEAD_L} w-[7%] min-w-[2.5rem] px-0.5 text-[10px] leading-tight sm:text-[11px] tabular-nums`}
              title="ขึ้นไซต์และเริ่มงานแล้ว (บันทึกวันเริ่มงาน / เริ่มงานแล้ว / ACTIVE)"
            >
              On-site
            </TableHead>
            <TableHead
              className={`${Q_STATUS_HEAD_M} w-[7%] min-w-[2.5rem] px-0.5 text-[10px] leading-tight sm:text-[11px] tabular-nums`}
              title="จองโควต้าแล้วแต่ยังรอ mobilization หรือยังไม่เริ่มงานบนไซต์"
            >
              Standby
            </TableHead>
            <TableHead
              className={`${Q_STATUS_HEAD_R} w-[7%] min-w-[2.5rem] px-0.5 tabular-nums text-[11px] sm:text-xs`}
              title="โควต้าที่ยังว่างจากโควต้ารวม"
            >
              โควต้าว่าง
            </TableHead>
            <TableHead className="text-right pr-4 sm:pr-6 font-bold w-[25%] min-w-[11.5rem]">
              ดำเนินการ
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
        {queueRows.map(({ bundleKey, customerId, workMode, pos, totals, lineRows }) => {
          const cust = customers?.find((c) => c.id === customerId);
          const activeLines = lineRows.filter((r) => isPoLineActiveForQuota(r.lineStatus));
          const isOrphan = bundleKey.startsWith('orphan:');
          const orphanPoId = isOrphan ? bundleKey.slice('orphan:'.length) : '';
          /** เปิดหน้ารายการมอบหมายในชุดเท่านั้น — ผู้ใช้กด «สร้างการมอบหมายใหม่» เมื่อต้องการฟอร์ม (ไม่เปิด dialog ทันที) */
          const assignHref = isOrphan
            ? `/assignments?poId=${encodeURIComponent(orphanPoId)}`
            : `/assignments?poActiveBundleId=${encodeURIComponent(bundleKey)}`;
          const secondaryHref = isOrphan
            ? `/purchase-orders/${encodeURIComponent(orphanPoId)}`
            : `/po-active/${encodeURIComponent(bundleKey)}`;
          const secondaryLabel = isOrphan ? 'เปิด PO' : 'เปิด PO Active';
          const poCodesLine = pos.map((p) => p.poCode).join(', ');
          const linesExpanded = expandedBundleKeys.has(bundleKey);
          return (
            <Fragment key={bundleKey}>
              <TableRow className="align-top">
                <TableCell className="pl-4 sm:pl-6 py-4">
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Layers className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                      <Badge variant="outline" className="text-[10px] font-semibold shrink-0">
                        {workModeBadgeLabel(workMode)}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground font-mono truncate max-w-[220px]" title={bundleKey}>
                        {!isOrphan ? bundleKey : pos[0]?.poCode}
                      </span>
                    </div>
                    <span className="font-semibold text-sm leading-snug">{cust?.name ?? '—'}</span>
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">PO ในชุด:</span> {poCodesLine}
                    </p>
                    {activeLines.length > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-1.5 -ml-1.5 mt-0.5 w-fit text-[11px] font-semibold text-primary hover:bg-primary/10"
                        onClick={() => toggleBundleLineDetails(bundleKey)}
                      >
                        {linesExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 mr-1 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 mr-1 shrink-0" />
                        )}
                        {linesExpanded
                          ? 'ซ่อนรายละเอียดบรรทัดโควต้า'
                          : `ขยายรายละเอียด (${activeLines.length} บรรทัด)`}
                      </Button>
                    ) : (
                      <p className="text-[10px] text-muted-foreground pt-0.5">ไม่มีบรรทัดโควต้า active</p>
                    )}
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell text-sm text-muted-foreground max-w-[180px]">
                  {cust?.name ?? '—'}
                </TableCell>
                <TableCell className="text-center font-semibold tabular-nums px-0.5 text-sm">
                  {totals.required}
                </TableCell>
                <TableCell className="text-center tabular-nums px-0.5 text-sm">{totals.assigned}</TableCell>
                <TableCell className={`${Q_STATUS_CELL_L} tabular-nums px-0.5 py-3 align-middle text-sm`}>
                  <span className="font-semibold text-emerald-800">{totals.onSite}</span>
                </TableCell>
                <TableCell className={`${Q_STATUS_CELL_M} tabular-nums px-0.5 py-3 align-middle text-sm`}>
                  <span className="font-semibold text-sky-800">{totals.onStandby}</span>
                </TableCell>
                <TableCell className={`${Q_STATUS_CELL_R} px-0.5 py-3 align-middle`}>
                  <Badge className="bg-amber-100 text-amber-900 border-amber-200 font-bold tabular-nums text-xs px-1.5 py-0">
                    {totals.openSlots}
                  </Badge>
                </TableCell>
                <TableCell className="text-right pr-4 sm:pr-6 py-4 align-middle">
                  <div className="flex flex-col items-stretch gap-1 min-w-0">
                    <Button
                      size="sm"
                      className="h-8 text-xs font-semibold whitespace-nowrap justify-center"
                      asChild
                    >
                      <Link href={assignHref}>
                        มอบหมาย (Assign) <ChevronRight className="h-3 w-3 ml-0.5 shrink-0" />
                      </Link>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs whitespace-nowrap justify-center"
                      asChild
                    >
                      <Link href={secondaryHref}>
                        {secondaryLabel} <ChevronRight className="h-3 w-3 ml-0.5 shrink-0" />
                      </Link>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
              {linesExpanded && activeLines.length > 0 ? (
              <TableRow key={`${bundleKey}-lines`} className="border-b-2">
                <TableCell colSpan={8} className="p-0 bg-muted/15">
                  <div className="px-3 py-3 sm:px-4 md:pl-8 w-full min-w-0 overflow-x-auto">
                    <Table className="w-full min-w-[680px] table-fixed">
                      <TableHeader className="bg-transparent">
                        <TableRow className="hover:bg-transparent border-0">
                          <TableHead className="text-[11px] h-9 w-[16%]">PO</TableHead>
                          <TableHead className="text-[11px] h-9 w-[32%]">ตำแหน่ง</TableHead>
                          <TableHead className="text-[11px] h-9 hidden sm:table-cell w-[14%]">
                            สถานที่
                          </TableHead>
                          <TableHead className="text-[11px] h-9 text-center w-[7%] px-0.5">
                            โควต้า
                          </TableHead>
                          <TableHead className="text-[11px] h-9 text-center w-[7%] px-0.5">
                            มอบหมาย
                          </TableHead>
                          <TableHead
                            className={`${Q_STATUS_SUB_HEAD_L} w-[8%] px-0.5 leading-tight text-[10px]`}
                            title="ขึ้นไซต์และเริ่มงานแล้ว"
                          >
                            On-site
                          </TableHead>
                          <TableHead
                            className={`${Q_STATUS_SUB_HEAD_M} w-[8%] px-0.5 leading-tight text-[10px]`}
                            title="รอ mobilization / ยังไม่เริ่มงานบนไซต์"
                          >
                            Standby
                          </TableHead>
                          <TableHead
                            className={`${Q_STATUS_SUB_HEAD_R} w-[8%] px-0.5 text-[10px]`}
                            title="โควต้าที่ยังว่าง"
                          >
                            โควต้าว่าง
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {activeLines.map((row) => {
                          const pDoc = allPositions?.find((p) => p.id === row.positionId);
                          const label = pDoc ? positionListPrimaryName(pDoc as PositionDoc) : row.positionId;
                          return (
                            <TableRow key={`${row.poId}-${row.lineId}`} className="border-muted/40">
                              <TableCell className="py-2 text-xs font-mono font-semibold text-primary whitespace-nowrap">
                                {row.poCode}
                              </TableCell>
                              <TableCell className="py-2 text-sm font-medium">{label}</TableCell>
                              <TableCell className="py-2 text-xs text-muted-foreground max-w-[140px] hidden sm:table-cell">
                                {(row.workLocation || '').trim() || '—'}
                              </TableCell>
                              <TableCell className="py-2 text-center text-sm tabular-nums px-0.5">
                                {row.requiredQty}
                              </TableCell>
                              <TableCell className="py-2 text-center text-sm tabular-nums px-0.5">
                                {row.assignedCount}
                              </TableCell>
                              <TableCell className={`${Q_STATUS_SUB_CELL_L} py-2 text-sm tabular-nums text-emerald-800 font-medium`}>
                                {row.onSiteCount}
                              </TableCell>
                              <TableCell className={`${Q_STATUS_SUB_CELL_M} py-2 text-sm tabular-nums text-sky-800 font-medium`}>
                                {row.standbyCount}
                              </TableCell>
                              <TableCell className={`${Q_STATUS_SUB_CELL_R} py-2 px-1`}>
                                {row.remainingSlots > 0 ? (
                                  <Badge variant="outline" className="text-[10px] bg-amber-50 border-amber-200">
                                    {row.remainingSlots}
                                  </Badge>
                                ) : (
                                  <span className="text-xs text-muted-foreground">0</span>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </TableCell>
              </TableRow>
              ) : null}
            </Fragment>
          );
        })}
        </TableBody>
      </Table>
    </div>
  );
}

export function PoQuotaQueueCardShell({
  queueRows,
  customers,
  allPositions,
  loading,
  className,
}: {
  queueRows: PoQuotaQueueRow[];
  customers: Customer[] | undefined;
  allPositions: Position[] | null | undefined;
  loading: boolean;
  className?: string;
}) {
  return (
    <Card className={`border-primary/20 shadow-md overflow-hidden ${className ?? ''}`}>
      <CardHeader className="border-b bg-muted/30 pb-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="text-lg flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-primary shrink-0" />
              คิวเติมโควต้า (PO Active)
            </CardTitle>
            <CardDescription className="text-xs max-w-3xl leading-relaxed">
              แต่ละแถวคือ <strong className="font-semibold text-foreground">หนึ่งชุด PO Active</strong> (ลูกค้า + Onshore/Offshore)
              — รวมโควต้าจากทุก Customer PO ในชุดเดียวกัน มีปุ่ม{' '}
              <strong className="font-semibold text-foreground">มอบหมาย (Assign)</strong> เดียวต่อชุด ตารางย่อยแสดงบรรทัดแยกตาม PO — คอลัมน์{' '}
              <strong className="font-semibold text-foreground">On-site</strong> = เริ่มงานบนไซต์แล้ว ·{' '}
              <strong className="font-semibold text-foreground">Standby</strong> = จองโควต้าแล้วแต่ยังรอ mobilization / ยังไม่เริ่มงาน
              (สายสัญญาที่สัญญาหลัก active — แสดงครบทุกชุด ไม่ซ่อนเมื่อโควต้าเต็ม)
            </CardDescription>
          </div>
          <Badge variant="secondary" className="shrink-0 w-fit">
            {queueRows.length} ชุด
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0 w-full min-w-0">
        <div className="w-full overflow-x-auto">
          <PoQuotaQueueTable
            queueRows={queueRows}
            customers={customers}
            allPositions={allPositions}
            loading={loading}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * เลือกชุด PO Active ก่อน drill-down — ใช้หน้า Assignments และ Mobilization
 */
export function PoAssignmentBundleLandingPanel({
  rows,
  customers,
  assignments,
  loading,
  /** ค่าเริ่มต้น `/assignments` — หน้า Mob ส่ง `/mobilization` */
  listBasePath = '/assignments',
  mode = 'assignment',
}: {
  rows: PoQuotaQueueRow[];
  customers: Customer[] | undefined;
  assignments: Assignment[] | undefined;
  loading: boolean;
  listBasePath?: string;
  mode?: 'assignment' | 'mobilization';
}) {
  const isMob = mode === 'mobilization';
  const allListHref = `${listBasePath}?all=1`;

  if (loading) {
    return (
      <Card className="border-primary/20 shadow-md">
        <CardContent className="flex items-center justify-center gap-2 py-16 text-muted-foreground text-sm">
          <Loader2 className="h-5 w-5 animate-spin" />
          กำลังโหลดชุด PO Active…
        </CardContent>
      </Card>
    );
  }

  if (rows.length === 0) {
    return (
      <Card className="border-dashed border-muted-foreground/30 bg-muted/10">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Layers className="h-5 w-5 text-primary" />
            {isMob ? 'ไม่พบชุด PO Active สำหรับ Mobilization' : 'ไม่พบชุด PO Active สำหรับมอบหมาย'}
          </CardTitle>
          <CardDescription>
            ต้องมี Customer PO สายสัญญาที่ Active และสัญญาหลัก Active พร้อมบรรทัดโควต้า — ตรวจที่เมนู Customer PO หรือ{' '}
            <Link href="/po-active-quota-queue" className="text-primary font-semibold underline">
              คิวเติมโควต้า
            </Link>
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card className="border-primary/25 shadow-md overflow-hidden">
      <CardHeader className="border-b bg-muted/30 pb-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="text-lg flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-primary shrink-0" />
              เลือกชุด PO Active (ขั้นที่ 1)
            </CardTitle>
            <CardDescription className="text-xs max-w-3xl leading-relaxed">
              แต่ละแถวคือ <strong className="font-semibold text-foreground">หนึ่งชุด</strong> ต่อลูกค้าและ Onshore/Offshore — กด{' '}
              <strong className="font-semibold text-foreground">เข้าชุดนี้</strong>{' '}
              {isMob
                ? 'เพื่อดูรายชื่อคนทั้งหมดในชุดและเปิดหน้าเตรียมความพร้อม / Final clearance'
                : 'เพื่อดูรายการมอบหมายและสร้างการมอบหมายภายในชุดเดียวกัน'}
              <span className="block mt-1.5 text-muted-foreground">
                <strong>มอบหมายแล้ว</strong> = คนในสัญญาชุดนี้ที่ยังถือสล็อต (รวมรอ mob / รอ remob) · คอลัมน์{' '}
                <strong>สถานะ MOB</strong> แยก <strong>ผ่าน</strong> กับ <strong>รอตรวจสอบ</strong> ตาม Wave Board
              </span>
            </CardDescription>
          </div>
          <Badge variant="secondary" className="shrink-0 w-fit">
            {rows.length} ชุด
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="pl-6 font-bold">ลูกค้า · โหมดงาน</TableHead>
              <TableHead className="font-bold hidden md:table-cell">รหัส PO ในชุด</TableHead>
              <TableHead className="text-center font-bold">โควต้า</TableHead>
              <TableHead className="text-center font-bold">มอบหมายแล้ว</TableHead>
              <TableHead className="text-center font-bold min-w-[9rem]" title="ผ่าน = พร้อมลงเวลา · รอ = มอบหมายแล้วแต่ยังไม่ผ่าน mobilization ตามเกณฑ์ Wave Board">
                สถานะ MOB
              </TableHead>
              <TableHead className="text-center font-bold">โควต้าว่าง</TableHead>
              <TableHead className="text-right pr-6 font-bold">ดำเนินการ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ bundleKey, customerId, workMode, pos, totals }) => {
              const cust = customers?.find((c) => c.id === customerId);
              const poCodesLine = pos.map((p) => p.poCode).join(', ');
              const poIdSet = new Set(pos.map((p) => p.id));
              const displayTotals = bundleQuotaTotalsWithContractRoster(totals, assignments, poIdSet);
              const { mobPassed, mobWaiting } = countMobTimesheetSlotsForPoScope(assignments, poIdSet);
              const manageHref = `${listBasePath}?poActiveBundleId=${encodeURIComponent(bundleKey)}`;
              const assignHref = `/assignments?poActiveBundleId=${encodeURIComponent(bundleKey)}&openDialog=1`;
              return (
                <TableRow key={bundleKey} className="align-top">
                  <TableCell className="pl-6 py-4">
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="text-[10px] font-semibold shrink-0">
                          {workModeBadgeLabel(workMode)}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground font-mono truncate max-w-[200px]" title={bundleKey}>
                          {bundleKey.startsWith('orphan:') ? pos[0]?.poCode ?? bundleKey : bundleKey}
                        </span>
                      </div>
                      <span className="font-semibold text-sm">{(cust?.name ?? customerId) || '—'}</span>
                      <p className="text-[11px] text-muted-foreground md:hidden">
                        <span className="font-medium text-foreground">PO:</span> {poCodesLine}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-xs font-mono text-muted-foreground max-w-[240px]">
                    {poCodesLine}
                  </TableCell>
                  <TableCell className="text-center font-semibold">{displayTotals.required}</TableCell>
                  <TableCell className="text-center">{displayTotals.assigned}</TableCell>
                  <TableCell className="text-center text-xs align-middle">
                    <div className="flex flex-col items-center gap-1 py-0.5">
                      <Badge className="bg-emerald-700 hover:bg-emerald-700 text-white border-transparent shadow-none font-semibold tabular-nums">
                        ผ่าน {mobPassed}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-amber-600/50 text-amber-900 bg-amber-50/80 font-semibold tabular-nums"
                      >
                        รอตรวจ {mobWaiting}
                      </Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge
                      variant={displayTotals.openSlots > 0 ? 'default' : 'secondary'}
                      className={displayTotals.openSlots > 0 ? 'bg-amber-100 text-amber-900 border-amber-200 font-bold' : ''}
                    >
                      {displayTotals.openSlots}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right pr-6 py-4">
                    <div className="flex flex-col items-end gap-1">
                      <Button size="sm" className="h-8 text-xs font-semibold" asChild>
                        <Link href={manageHref}>
                          เข้าชุดนี้ <ChevronRight className="h-3 w-3 ml-0.5" />
                        </Link>
                      </Button>
                      {!isMob ? (
                        <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
                          <Link href={assignHref}>
                            มอบหมายใหม่… <ChevronRight className="h-3 w-3 ml-0.5" />
                          </Link>
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="border-t bg-muted/20 px-4 py-3 text-[11px] text-muted-foreground flex flex-wrap gap-x-4 gap-y-2 justify-between">
          <span>
            {isMob
              ? 'ต้องการดูคิวเตรียมความพร้อมทั้งระบบโดยไม่แยกชุด? '
              : 'ต้องการดูรายการมอบหมายทั้งระบบโดยไม่แยกชุด? '}
            <Link href={allListHref} className="font-semibold text-primary underline">
              โหมดแสดงทั้งหมด
            </Link>
          </span>
          <Link href="/po-active-quota-queue" className="font-semibold text-primary underline shrink-0">
            ไปคิวเติมโควต้า →
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
