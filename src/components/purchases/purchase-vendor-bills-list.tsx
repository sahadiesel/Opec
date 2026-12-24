'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Plus, ChevronLeft, ChevronRight, FileText, Loader2, PackageSearch, Trash2 } from 'lucide-react';
import { DocumentListFilterBar } from '@/components/documents/document-list-filter-bar';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  documentId,
  query,
  orderBy,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { useAppUser } from '@/hooks/use-app-user';
import { canMarkPurchaseVendorBillPaid, canView, isAccountingStaff, isSystemAdmin } from '@/lib/permissions';
import {
  confirmPurchaseCancellationWithoutRefund,
  repairPlaceholderCancellationBills,
} from '@/lib/purchases/purchase-cancellation';
import { isSimpleAdmin } from '@/lib/simple-tier-model';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Purchase,
  PurchaseVendorBill,
  PurchaseVendorBillStatus,
  User,
  Vendor,
} from '@/lib/types';
import { effectiveVendorBillStatus } from '@/lib/ops/vendor-bill-status';
import { vendorBillListMoneyColumns } from '@/lib/ops/purchase-payment-milestones';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { addDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { generateNextDocumentCode, getPreviewPattern } from '@/lib/services/numbering-service';
import Link from 'next/link';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { RentalPayablesPayoutSection } from '@/components/accounting/rental-payables-payout-section';
import { VendorBillPostPaymentAdjustMenu } from '@/components/purchases/vendor-bill-post-payment-adjust-controls';
import { formatYmdLocalThaiBE } from '@/lib/date-thai';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  describeYearMonthScopeFilter,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';

const VENDOR_BILLS_PAGE_SIZE = 20;

function vendorBillCreatedYm(bill: PurchaseVendorBill): string | null {
  const d = new Date(bill.createdAt);
  if (!Number.isFinite(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function unlinkVendorBillFromPurchaseMilestones(firestore: Firestore, bill: PurchaseVendorBill) {
  const milestonesSnap = await getDocs(
    query(
      collection(firestore, 'purchases', bill.purchaseId, 'payment_milestones'),
      where('vendorBillId', '==', bill.id),
    ),
  );
  const now = Date.now();
  for (const d of milestonesSnap.docs) {
    await updateDoc(d.ref, { vendorBillId: deleteField(), updatedAt: now });
  }
}

async function deleteVendorBillDraft(firestore: Firestore, bill: PurchaseVendorBill) {
  await unlinkVendorBillFromPurchaseMilestones(firestore, bill);
  await deleteDoc(doc(firestore, 'purchase_vendor_bills', bill.id));
}

function statusBadge(bill: Pick<PurchaseVendorBill, 'status' | 'vendorBillDocumentationClosed' | 'cancellationSettlement'>) {
  const status = effectiveVendorBillStatus(bill);
  switch (status) {
    case 'DRAFT':
      return <Badge variant="outline">ฉบับร่าง</Badge>;
    case 'SUBMITTED':
      return <Badge className="bg-amber-600">รอจ่ายเงิน</Badge>;
    case 'PENDING_CANCELLATION':
      return <Badge className="bg-amber-700">รอยกเลิก</Badge>;
    case 'CANCELLED':
      return <Badge variant="secondary">ยกเลิก</Badge>;
    case 'PARTIALLY_PAID':
      return <Badge className="bg-orange-600">จ่ายบางส่วน</Badge>;
    case 'CLOSED':
      return <Badge className="bg-slate-800 hover:bg-slate-800">Close</Badge>;
    case 'PAID':
      return <Badge className="bg-green-600">จ่ายแล้ว</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

export type PurchaseVendorBillsListMode = 'store' | 'accounting' | 'accounting-payout';

export function PurchaseVendorBillsList({ mode }: { mode: PurchaseVendorBillsListMode }) {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selectedPurchaseId, setSelectedPurchaseId] = useState('');

  const detailBasePath = mode === 'store' ? '/store/vendor-bills' : '/ap-bills/vendor-bills';

  const okStore = useMemo(
    () => !!currentUser && canView(currentUser, 'store_inventory'),
    [currentUser],
  );
  const okAccounting = useMemo(
    () =>
      !!currentUser &&
      (canView(currentUser, 'ap_bills') ||
        canView(currentUser, 'accounts_payable') ||
        canMarkPurchaseVendorBillPaid(currentUser)),
    [currentUser],
  );

  const ok = mode === 'store' ? okStore : okAccounting;

  const showAdminDelete = useMemo(
    () => !!currentUser && (isSystemAdmin(currentUser) || isSimpleAdmin(currentUser)),
    [currentUser],
  );
  const showBillDeleteColumn = showAdminDelete || (mode === 'store' && okStore);

  const [deleteTarget, setDeleteTarget] = useState<PurchaseVendorBill | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [tab, setTab] = useState<'all' | 'DRAFT' | 'SUBMITTED' | 'PAID'>(() =>
    mode === 'store' ? 'DRAFT' : 'SUBMITTED',
  );
  const [billSearch, setBillSearch] = useState('');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [billVendorId, setBillVendorId] = useState<string>('all');
  const [listPage, setListPage] = useState(1);
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);

  const canConfirmCancellation = useMemo(
    () => mode !== 'store' && !!currentUser && (isAccountingStaff(currentUser) || isSystemAdmin(currentUser)),
    [mode, currentUser],
  );

  const billsQuery = useMemoFirebase(() => {
    if (!firestore || !ok) return null;
    return query(collection(firestore, 'purchase_vendor_bills'), orderBy('createdAt', 'desc'));
  }, [firestore, ok]);

  const { data: bills, isLoading: billsLoading } = useCollection<PurchaseVendorBill>(billsQuery as any);
  const repairedPurchaseIds = useRef(new Set<string>());

  useEffect(() => {
    if (!firestore || !bills?.length) return;
    const purchaseIds = [
      ...new Set(
        bills
          .filter((b) => b.cancellationSettlement && !repairedPurchaseIds.current.has(b.purchaseId))
          .map((b) => b.purchaseId),
      ),
    ];
    if (!purchaseIds.length) return;
    for (const id of purchaseIds) repairedPurchaseIds.current.add(id);
    void Promise.all(purchaseIds.map((id) => repairPlaceholderCancellationBills(firestore, id))).catch((e) => {
      console.error(e);
    });
  }, [firestore, bills]);

  const purchasesQuery = useMemoFirebase(() => {
    if (!firestore || !okStore || mode !== 'store') return null;
    return query(collection(firestore, 'purchases'), where('status', 'in', ['APPROVED', 'ISSUED', 'COMPLETED']));
  }, [firestore, okStore, mode]);

  const { data: approvedPurchases } = useCollection<Purchase>(purchasesQuery as any);

  const vendorsQuery = useMemoFirebase(() => (firestore && ok ? collection(firestore, 'vendors') : null), [
    firestore,
    ok,
  ]);
  const { data: vendors } = useCollection<Vendor>(vendorsQuery as any);

  const billPurchaseIds = useMemo(() => new Set((bills || []).map((b) => b.purchaseId)), [bills]);
  const [purchaseById, setPurchaseById] = useState<Record<string, Purchase>>({});

  const yearOptionsCe = useMemo(() => {
    const set = new Set<string>();
    (bills || []).forEach((b) => {
      const ym = vendorBillCreatedYm(b);
      if (ym) set.add(ym);
    });
    return buildYearCeOptions(set);
  }, [bills]);

  const billsFiltered = useMemo(() => {
    if (!bills) return [];
    const qq = billSearch.trim().toLowerCase();
    let list =
      tab === 'all'
        ? bills
        : tab === 'SUBMITTED'
          ? bills.filter(
              (b) =>
                b.status === 'SUBMITTED' ||
                b.status === 'PARTIALLY_PAID' ||
                b.status === 'PENDING_CANCELLATION',
            )
          : tab === 'PAID'
            ? bills.filter(
                (b) =>
                  b.status === 'PAID' ||
                  b.status === 'CLOSED' ||
                  b.status === 'CANCELLED' ||
                  effectiveVendorBillStatus(b) === 'CLOSED',
              )
            : bills.filter((b) => b.status === tab);
    list = list.filter((b) => !b.cancellationSettlement);
    list = list.filter((b) => {
      if (billVendorId !== 'all' && b.vendorId !== billVendorId) return false;
      if (!ymMatchesYearMonthScope(vendorBillCreatedYm(b), yearFilterCe, monthScope)) return false;
      if (!qq) return true;
      const v = vendors?.find((x) => x.id === b.vendorId);
      return (
        (b.receiptNo || '').toLowerCase().includes(qq) ||
        (b.purchaseNo || '').toLowerCase().includes(qq) ||
        (v?.vendorName || '').toLowerCase().includes(qq)
      );
    });
    return list;
  }, [bills, tab, billSearch, yearFilterCe, monthScope, billVendorId, vendors]);

  const purchaseIdsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const bill of billsFiltered) {
      if (bill.purchaseId) ids.add(bill.purchaseId);
    }
    return [...ids].sort().join('|');
  }, [billsFiltered]);

  useEffect(() => {
    if (!firestore || !purchaseIdsKey) {
      setPurchaseById({});
      return;
    }
    const ids = purchaseIdsKey.split('|');
    let cancelled = false;
    void (async () => {
      const found: Record<string, Purchase> = {};
      for (let i = 0; i < ids.length; i += 10) {
        const chunk = ids.slice(i, i + 10);
        const snap = await getDocs(
          query(collection(firestore, 'purchases'), where(documentId(), 'in', chunk)),
        );
        snap.forEach((row) => {
          found[row.id] = { id: row.id, ...(row.data() as Purchase) };
        });
      }
      if (!cancelled) setPurchaseById(found);
    })().catch((error) => {
      console.error(error);
    });
    return () => {
      cancelled = true;
    };
  }, [firestore, purchaseIdsKey]);

  useEffect(() => {
    setListPage(1);
  }, [tab, billSearch, yearFilterCe, monthScope, billVendorId]);

  const billsTotalPages = Math.max(1, Math.ceil(billsFiltered.length / VENDOR_BILLS_PAGE_SIZE));

  useEffect(() => {
    if (listPage > billsTotalPages) setListPage(billsTotalPages);
  }, [listPage, billsTotalPages]);

  const billsPageRows = useMemo(() => {
    const start = (listPage - 1) * VENDOR_BILLS_PAGE_SIZE;
    return billsFiltered.slice(start, start + VENDOR_BILLS_PAGE_SIZE);
  }, [billsFiltered, listPage]);

  const billsFilteredPaidSum = useMemo(() => {
    return billsFiltered.reduce((sum, b) => {
      if (b.status === 'PENDING_CANCELLATION' || b.status === 'CANCELLED') return sum;
      const money = vendorBillListMoneyColumns(b, purchaseById[b.purchaseId]);
      return sum + ((money?.paid ?? Number(b.billAmount)) || 0);
    }, 0);
  }, [billsFiltered, purchaseById]);

  const billsFilteredTaxSums = useMemo(() => {
    let vat = 0;
    let wht = 0;
    for (const bill of billsFiltered) {
      const money = vendorBillListMoneyColumns(bill, purchaseById[bill.purchaseId]);
      if (!money) continue;
      vat += money.vat;
      wht += money.wht;
    }
    return { vat, wht };
  }, [billsFiltered, purchaseById]);

  const selectablePurchases = useMemo(() => {
    return (approvedPurchases || []).filter((p) => {
      if (billPurchaseIds.has(p.id)) return false;
      return !!p.purchaseRequestId;
    });
  }, [approvedPurchases, billPurchaseIds]);

  const handleCreate = async () => {
    if (!firestore || !currentUser || !selectedPurchaseId) {
      toast({ variant: 'destructive', title: 'เลือกใบสั่งซื้อ', description: 'ต้องเป็นใบที่อนุมัติแล้วและยังไม่มีใบรับวางบิล' });
      return;
    }
    const p = approvedPurchases?.find((x) => x.id === selectedPurchaseId);
    if (!p) return;
    if (!p.purchaseRequestId) {
      toast({
        variant: 'destructive',
        title: 'PO นี้ไม่อ้าง PR',
        description: 'รับวางบิลได้เฉพาะใบสั่งซื้อที่อ้างอิง PR ที่อนุมัติแล้ว',
      });
      return;
    }
    setCreating(true);
    try {
      let purchaseRequestNo: string | undefined;
      if (p.purchaseRequestId) {
        const prSnap = await getDoc(doc(firestore, 'purchase_requests', p.purchaseRequestId));
        if (prSnap.exists()) {
          const rn = (prSnap.data() as { requestNo?: string }).requestNo?.trim();
          if (rn) purchaseRequestNo = rn;
        }
      }
      const { code } = await generateNextDocumentCode(firestore, 'purchase_vendor_bill', {
        actor: currentUser.displayName,
      });
      const now = Date.now();
      const ref = await addDocumentNonBlocking(collection(firestore, 'purchase_vendor_bills'), {
        receiptNo: code,
        purchaseId: p.id,
        purchaseNo: p.purchaseNo,
        ...(purchaseRequestNo ? { purchaseRequestNo } : {}),
        purchaseType: p.purchaseType,
        vendorId: p.vendorId,
        billAmount: p.totalAmount,
        billingReceivedDate: p.purchaseDate,
        plannedPaymentDate: p.purchaseDate,
        status: 'DRAFT' as PurchaseVendorBillStatus,
        notes: '',
        createdAt: now,
        updatedAt: now,
      });
      setOpen(false);
      setSelectedPurchaseId('');
      toast({ title: 'สร้างฉบับร่างแล้ว', description: code });
      if (ref?.id) router.push(`/store/vendor-bills/${ref.id}`);
    } catch (e: unknown) {
      console.error(e);
      toast({ variant: 'destructive', title: 'สร้างไม่สำเร็จ' });
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDeleteBill = async () => {
    if (!firestore || !deleteTarget) return;
    if (deleteTarget.status !== 'DRAFT') {
      toast({
        variant: 'destructive',
        title: 'ลบไม่ได้',
        description: 'ลบได้เฉพาะใบรับวางบิลฉบับร่าง',
      });
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    try {
      await deleteVendorBillDraft(firestore, deleteTarget);
      toast({
        title: 'ลบใบรับวางบิลแล้ว',
        description: deleteTarget.receiptNo,
      });
      setDeleteTarget(null);
    } catch (e) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'ลบไม่สำเร็จ',
        description: 'ตรวจสิทธิ์หรือสถานะเอกสาร',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  if (isUserLoading || userLoading || !currentUser) return null;

  if (!ok) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="max-w-3xl mx-auto py-16 text-center text-muted-foreground">
          คุณไม่มีสิทธิ์ดูรายการใบรับวางบิลจากใบสั่งซื้อ
        </div>
      </AppShell>
    );
  }

  const isStoreMode = mode === 'store';
  const isPayoutMode = mode === 'accounting-payout';

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 max-w-[1600px] mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-primary flex items-center gap-2">
              <FileText className="h-8 w-8" />
              {isStoreMode
                ? 'รับวางบิล (Vendor billing)'
                : isPayoutMode
                  ? 'รายการรอจ่ายเจ้าหนี้'
                  : 'รับวางบิลเจ้าหนี้ (ใบสั่งซื้อ)'}
            </h1>
            <p className="text-muted-foreground mt-1">
              {isStoreMode ? (
                <>
                  บันทึกฉบับร่างได้ — เมื่อกดส่งบัญชี (มียืนยัน) ถึงจะไปคิว «รอจ่ายเงิน» / ฝ่ายบัญชี — ร่างคนละคิวกับรอจ่าย
                </>
              ) : isPayoutMode ? (
                <>
                  รวมสองแหล่ง: (1) ใบรับวางบิล PO ที่ส่งบัญชีแล้ว — ชุดเดียวกับ{' '}
                  <Link href="/ap-bills" className="font-medium text-foreground underline underline-offset-2">
                    รับวางบิลเจ้าหนี้ (AP Bills)
                  </Link>
                  {' '}(2) รอบค่าเช่าตามสัญญาที่ครบกำหนดแล้ว — ทำจ่ายที่หน้ารายละเอียดสัญญา
                </>
              ) : (
                <>
                  รายการเดียวกับเมนูคลัง <span className="font-medium text-foreground">การจัดการคลังสินค้า/เอกสาร → รับวางบิล</span>{' '}
                  — ใช้ชุดข้อมูล <span className="font-mono text-xs">purchase_vendor_bills</span> เพื่อให้บัญชีเปิดจากเมนูตัวเองและบันทึกจ่ายได้
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isStoreMode ? (
              <>
                <Button variant="outline" asChild>
                  <Link href="/purchases">
                    <PackageSearch className="h-4 w-4 mr-2" />
                    ใบสั่งซื้อ
                  </Link>
                </Button>
                <Dialog open={open} onOpenChange={setOpen}>
                  <DialogTrigger asChild>
                    <Button className="font-bold gap-2">
                      <Plus className="h-4 w-4" /> สร้างใบรับวางบิล
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>เลือกใบสั่งซื้อ (อนุมัติแล้ว)</DialogTitle>
                      <DialogDescription className="space-y-2">
                        <span className="block">
                          แบบเต็มใบ: แต่ละใบสั่งซื้อสร้างได้หนึ่งใบ (เมื่อ PO ยังไม่มีแผนงวดชำระ) — ถ้า PO มีงวดแล้ว
                          ให้สร้างใบทีละงวดจากหน้ารายละเอียดใบสั่งซื้อ
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          การจ่ายเงินยังเป็นทีละใบวางบิลตาม PO/งวด — ถ้าคู่ค้าเดียวกันหลาย PO ให้สร้างหลายใบ แล้วกรองคู่ค้าในรายการเพื่อดูยอดรวม
                          · ใบหัก ณ ที่จ่ายออกตาม PO ที่มีการหัก (เมื่อบันทึกจ่าย)
                        </span>
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2 py-2">
                      <Label>ใบสั่งซื้อ</Label>
                      <Select value={selectedPurchaseId} onValueChange={setSelectedPurchaseId}>
                        <SelectTrigger>
                          <SelectValue placeholder="เลือก PUR-..." />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          {selectablePurchases.length === 0 ? (
                            <div className="p-3 text-sm text-muted-foreground">ไม่มีใบที่พร้อมสร้าง</div>
                          ) : (
                            selectablePurchases.map((p) => {
                              const v = vendors?.find((x) => x.id === p.vendorId);
                              return (
                                <SelectItem key={p.id} value={p.id}>
                                  {p.purchaseNo} — {v?.vendorName || p.vendorId}
                                </SelectItem>
                              );
                            })
                          )}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">
                        เลขที่อ้างอิง: {getPreviewPattern('purchase_vendor_bill')}
                      </p>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setOpen(false)} disabled={creating}>
                        ยกเลิก
                      </Button>
                      <Button onClick={handleCreate} disabled={creating || !selectedPurchaseId}>
                        {creating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                        สร้างฉบับร่าง
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </>
            ) : okStore ? (
              <Button variant="outline" size="sm" asChild>
                <Link href="/store/vendor-bills">เปิดมุมมองคลัง (สร้างใบร่าง)</Link>
              </Button>
            ) : null}
          </div>
        </div>

        {isPayoutMode ? <RentalPayablesPayoutSection enabled={ok} /> : null}

        <div className="space-y-3">
          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList>
              <TabsTrigger value="all">ทั้งหมด</TabsTrigger>
              <TabsTrigger value="DRAFT">ฉบับร่าง</TabsTrigger>
              <TabsTrigger value="SUBMITTED">รอจ่าย (ส่งบัญชีแล้ว)</TabsTrigger>
              <TabsTrigger value="PAID">จ่ายแล้ว</TabsTrigger>
            </TabsList>
          </Tabs>
          <DocumentListFilterBar
            idPrefix="vendor-bills"
            searchValue={billSearch}
            onSearchChange={setBillSearch}
            searchPlaceholder="ค้นหาเลขที่ใบรับวางบิล / PO / คู่ค้า…"
            yearCe={yearFilterCe}
            monthScope={monthScope}
            yearOptionsCe={yearOptionsCe}
            onYearCeChange={setYearFilterCe}
            onMonthScopeChange={setMonthScope}
            extraFilters={
              <Select value={billVendorId} onValueChange={setBillVendorId}>
                <SelectTrigger className="h-11 w-full sm:w-[220px]">
                  <SelectValue placeholder="คู่ค้า" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value="all">คู่ค้าทั้งหมด</SelectItem>
                  {vendors?.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.vendorName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
            actions={
              <>
                <div className="flex h-11 min-w-[12.5rem] items-center justify-between gap-3 rounded-md border bg-background px-3">
                  <span className="text-xs text-muted-foreground whitespace-nowrap">รวมภาษีมูลค่าเพิ่ม</span>
                  <span className="font-mono text-sm font-semibold tabular-nums">
                    ฿
                    {billsFilteredTaxSums.vat.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
                <div className="flex h-11 min-w-[13.5rem] items-center justify-between gap-3 rounded-md border bg-background px-3">
                  <span className="text-xs text-muted-foreground whitespace-nowrap">รวมหัก ณ ที่จ่าย</span>
                  <span className="font-mono text-sm font-semibold tabular-nums">
                    ฿
                    {billsFilteredTaxSums.wht.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </>
            }
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">
              {isPayoutMode ? 'รายการใบรับวางบิล (PO / คลัง)' : 'รายการใบรับวางบิล'}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {billsLoading ? (
              <div className="py-16 text-center text-muted-foreground">กำลังโหลด…</div>
            ) : (
              <>
                <Table className="text-[13px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="h-9 py-2 pl-4 text-xs">เลขที่ใบรับวางบิล</TableHead>
                      <TableHead className="h-9 py-2 text-xs">คู่ค้า</TableHead>
                      <TableHead className="h-9 py-2 text-right text-xs whitespace-nowrap">ยอดก่อนภาษี</TableHead>
                      <TableHead className="h-9 py-2 text-right text-xs whitespace-nowrap">ภาษี</TableHead>
                      <TableHead className="h-9 py-2 text-right text-xs whitespace-nowrap">ยอดหัก ณ ที่จ่าย</TableHead>
                      <TableHead className="h-9 py-2 text-right text-xs whitespace-nowrap">ยอดที่จ่าย</TableHead>
                      <TableHead className="h-9 py-2 text-xs whitespace-nowrap">วันจ่าย (แผน)</TableHead>
                      <TableHead className="h-9 py-2 text-right text-xs">สถานะ</TableHead>
                      {showBillDeleteColumn && (
                        <TableHead className="h-9 w-14 px-2 py-2 text-center text-xs text-muted-foreground">ลบ</TableHead>
                      )}
                      <TableHead className="h-9 py-2 pr-4 text-right text-xs">จัดการ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {billsPageRows.map((b) => {
                      const v = vendors?.find((x) => x.id === b.vendorId);
                      const billTrashVisible = showBillDeleteColumn && b.status === 'DRAFT';
                      const detailHref = `${detailBasePath}/${b.id}`;
                      return (
                        <TableRow
                          key={b.id}
                          className="cursor-pointer hover:bg-muted/40"
                          onClick={() => router.push(detailHref)}
                        >
                          <TableCell className="py-2.5 pl-4 font-mono text-xs font-bold text-primary">{b.receiptNo}</TableCell>
                          <TableCell className="py-2.5 text-sm">{v?.vendorName || '—'}</TableCell>
                          {(() => {
                            const money = vendorBillListMoneyColumns(b, purchaseById[b.purchaseId]);
                            const fmt = (n: number) =>
                              `฿${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                            return (
                              <>
                                <TableCell className="py-2.5 text-right font-mono text-sm tabular-nums">
                                  {money ? fmt(money.beforeTax) : '—'}
                                </TableCell>
                                <TableCell className="py-2.5 text-right font-mono text-sm tabular-nums">
                                  {money ? fmt(money.vat) : '—'}
                                </TableCell>
                                <TableCell className="py-2.5 text-right font-mono text-sm tabular-nums">
                                  {money ? fmt(money.wht) : '—'}
                                </TableCell>
                                <TableCell className="py-2.5 text-right font-mono text-sm font-semibold tabular-nums">
                                  {money ? fmt(money.paid) : '—'}
                                </TableCell>
                              </>
                            );
                          })()}
                          <TableCell className="py-2.5 text-sm whitespace-nowrap">{formatYmdLocalThaiBE(b.plannedPaymentDate)}</TableCell>
                          <TableCell className="py-2.5 text-right">
                            <div className="flex flex-col items-end gap-1">
                              {statusBadge(b)}
                              {b.status === 'PENDING_CANCELLATION' || b.status === 'CANCELLED' ? (
                                <p className="max-w-[220px] text-[10px] leading-snug text-muted-foreground">
                                  {[b.cancellationReason, b.cancellationApproverNote].filter(Boolean).join(' · ') ||
                                    'เก็บบันทึกเหตุผลการยกเลิกไว้ที่ใบสั่งซื้อเดิม'}
                                </p>
                              ) : null}
                            </div>
                          </TableCell>
                          {showBillDeleteColumn && (
                            <TableCell className="w-14 px-2 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                              {billTrashVisible ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                                  title={showAdminDelete ? 'ลบใบรับวางบิลฉบับร่าง (ผู้ดูแลระบบ)' : 'ลบใบรับวางบิลฉบับร่าง'}
                                  onClick={() => setDeleteTarget(b)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              ) : null}
                            </TableCell>
                          )}
                          <TableCell className="py-2.5 pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              {canConfirmCancellation &&
                              b.status === 'PENDING_CANCELLATION' &&
                              b.cancellationRefundMode !== 'REFUND_REQUIRED' ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 text-xs"
                                  disabled={confirmingCancelId === b.id}
                                  onClick={() => {
                                    if (!firestore || !currentUser) return;
                                    setConfirmingCancelId(b.id);
                                    void confirmPurchaseCancellationWithoutRefund(
                                      firestore,
                                      currentUser,
                                      b.purchaseId,
                                    )
                                      .then(() => {
                                        toast({
                                          title: 'ยืนยันยกเลิกแล้ว',
                                          description: `${b.purchaseNo || 'ใบสั่งซื้อ'} เปลี่ยนจากรอยกเลิกเป็นยกเลิก`,
                                        });
                                      })
                                      .catch((e: unknown) => {
                                        toast({
                                          variant: 'destructive',
                                          title: 'ยืนยันไม่สำเร็จ',
                                          description: e instanceof Error ? e.message : 'เกิดข้อผิดพลาด',
                                        });
                                      })
                                      .finally(() => setConfirmingCancelId(null));
                                  }}
                                >
                                  {confirmingCancelId === b.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    'ยืนยันยกเลิก'
                                  )}
                                </Button>
                              ) : null}
                              {currentUser &&
                              (b.status === 'PAID' || b.status === 'CLOSED') &&
                              b.postPaymentAdjustment?.status !== 'PENDING_ACCOUNTING' ? (
                                <VendorBillPostPaymentAdjustMenu bill={b} currentUser={currentUser as User} />
                              ) : null}
                              {b.postPaymentAdjustment?.status === 'PENDING_ACCOUNTING' ? (
                                <Badge variant="outline" className="h-7 text-[10px] font-semibold border-amber-400 text-amber-800">
                                  รอเคลียร์ส่วนต่าง
                                </Badge>
                              ) : null}
                              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" asChild>
                                <Link href={detailHref}>
                                  <ChevronRight className="h-4 w-4" />
                                </Link>
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {billsFiltered.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={showBillDeleteColumn ? 10 : 9}
                          className="text-center py-12 text-muted-foreground"
                        >
                          ยังไม่มีรายการในชุดนี้
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                {billsFiltered.length > 0 ? (
                  <div className="border-t px-4 py-2.5 bg-muted/25 text-sm flex flex-col gap-2">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <span className="text-muted-foreground leading-snug">
                        ยอดรวม «ยอดที่จ่าย» ตามตัวกรอง ({billsFiltered.length} ใบ)
                        {` · เดือนสร้าง ${describeYearMonthScopeFilter(yearFilterCe, monthScope)}`}
                        {billVendorId !== 'all'
                          ? ` · คู่ค้า: ${vendors?.find((v) => v.id === billVendorId)?.vendorName ?? ''}`
                          : ''}
                      </span>
                      <span className="font-mono font-bold text-base tabular-nums">
                        ฿{billsFilteredPaidSum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    {billsFiltered.length > VENDOR_BILLS_PAGE_SIZE ? (
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-t pt-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2 justify-self-start">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs font-semibold"
                            disabled={listPage <= 1}
                            onClick={() => setListPage(1)}
                          >
                            หน้าแรก
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            disabled={listPage <= 1}
                            onClick={() => setListPage((p) => Math.max(1, p - 1))}
                            aria-label="หน้าก่อน"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </Button>
                        </div>
                        <span className="text-xs text-muted-foreground tabular-nums text-center whitespace-nowrap px-1">
                          หน้า {listPage} / {billsTotalPages} · แสดง {billsPageRows.length} จาก {billsFiltered.length}
                        </span>
                        <div className="flex min-w-0 flex-wrap items-center gap-2 justify-self-end">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            disabled={listPage >= billsTotalPages}
                            onClick={() => setListPage((p) => Math.min(billsTotalPages, p + 1))}
                            aria-label="หน้าถัดไป"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs font-semibold"
                            disabled={listPage >= billsTotalPages}
                            onClick={() => setListPage(billsTotalPages)}
                          >
                            หน้าสุดท้าย
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>

        <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && !isDeleting && setDeleteTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>ลบใบรับวางบิลนี้?</AlertDialogTitle>
              <AlertDialogDescription>
                {deleteTarget && (
                  <>
                    จะลบถาวรเลขที่ <span className="font-mono font-semibold">{deleteTarget.receiptNo}</span>{' '}
                    และถอนการผูกจากงวดชำระ PO (ถ้ามี) — ใช้กับฉบับร่างเท่านั้น
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isDeleting} type="button">
                ยกเลิก
              </AlertDialogCancel>
              <Button type="button" variant="destructive" disabled={isDeleting} onClick={() => void handleConfirmDeleteBill()}>
                {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'ลบ'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </AppShell>
  );
}
