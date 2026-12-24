
'use client';

import { useMemo, useState, useCallback } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  ArrowUpRight,
  Building2,
  Calendar,
  Clock,
  Info,
  Loader2,
  Trash2,
  Printer,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { AccountsReceivable, ARStatus, User, Customer, TaxInvoice, CommercialInvoice, Purchase, PurchaseVendorBill, Vendor, BankAccount } from '@/lib/types';
import Link from 'next/link';
import { StatusBadge } from '@/components/ui/status-badge';
import { arStatusBadge } from '@/lib/accounts-receivable/ar-status-badge';
import { arAsOfYmd, resolveArEffectiveStatus } from '@/lib/accounts-receivable/ar-effective-status';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { useAppUser } from '@/hooks/use-app-user';
import { canExecuteBankCashbookPayments, canView, isAccountingStaff } from '@/lib/permissions';
import { collection, query, orderBy, where, doc, getDoc } from 'firebase/firestore';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { settlePurchaseCancellationRefund } from '@/lib/purchases/purchase-cancellation';
import { formatStoredDateThaiBE, formatYmdLocalThaiBE } from '@/lib/date-thai';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  describeYearMonthScopeFilter,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';
import { DocumentListFilterBar } from '@/components/documents/document-list-filter-bar';
import { DocumentStatusFilterSelect } from '@/components/documents/document-status-filter-select';
import { isSystemAdmin } from '@/lib/permission-core';
import { deleteAccountsReceivableEntryAsAdmin } from '@/lib/services/accounts-receivable-delete-service';
import { useToast } from '@/hooks/use-toast';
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  buildAccountsReceivableListPrintHtml,
  capAccountsReceivableListPrintRows,
  describeAccountsReceivableListPrintFilters,
  type AccountsReceivableListPrintRow,
} from '@/lib/documents/accounts-receivable-list-print';
import { openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import {
  buildSupersededCommercialInvoiceIds,
  filterSupersededCommercialArEntries,
} from '@/lib/accounts-receivable/ar-list-display';
import {
  filterArForSalesOfficerByTaxInvoice,
  salesOfficerCanAccessDocument,
  shouldRestrictSalesOfficerOwnDocuments,
} from '@/lib/documents/own-created-list';
import { isCommercialInvoiceSuperseded } from '@/lib/commercial/commercial-invoice-revision';

function formatArMoney(amount: number): string {
  return `฿ ${Number(amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function arStatusPrintLabel(status: ARStatus): string {
  if (status === 'PARTIALLY_PAID') return 'PARTIAL';
  return status;
}

export default function AccountsReceivablePage() {
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const canAdminDeleteAr = useMemo(() => !!currentUser && isSystemAdmin(currentUser), [currentUser]);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<(AccountsReceivable & { id: string }) | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  /** ทุกรายการ | จ่ายแล้ว | ยังไม่จ่าย (OPEN / PARTIAL / OVERDUE) */
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [refundTarget, setRefundTarget] = useState<Purchase | null>(null);
  const [refundBankId, setRefundBankId] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  const showPoRefunds = !!currentUser && (isAccountingStaff(currentUser) || isSystemAdmin(currentUser));
  const canRecordRefund = !!currentUser && canExecuteBankCashbookPayments(currentUser);

  const isAuthorized = useMemo(
    () => !!currentUser && canView(currentUser, 'accounts_receivable'),
    [currentUser]
  );

  const arQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized) return null;
    return query(collection(firestore, 'accounts_receivable'), orderBy('issueDate', 'desc'));
  }, [firestore, isAuthorized]);

  const { data: arItems, isLoading } = useCollection<AccountsReceivable>(arQuery as any);

  const taxInvoicesQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'tax_invoices') : null),
    [firestore, isAuthorized],
  );
  const { data: taxInvoices, isLoading: taxInvoicesLoading } = useCollection<TaxInvoice>(taxInvoicesQuery as any);

  const commercialQuery = useMemoFirebase(
    () => (firestore && isAuthorized ? collection(firestore, 'commercial_invoices') : null),
    [firestore, isAuthorized],
  );
  const { data: commercialInvoices, isLoading: commercialInvoicesLoading } =
    useCollection<CommercialInvoice>(commercialQuery as any);

  const refundPurchasesQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized || !showPoRefunds) return null;
    return query(collection(firestore, 'purchases'), where('status', '==', 'PENDING_CANCELLATION'));
  }, [firestore, isAuthorized, showPoRefunds]);
  const { data: refundPurchases } = useCollection<Purchase>(refundPurchasesQuery as any);

  /** ใบวางบิลที่จ่ายแล้ว แล้วปรับยอด/อัตราหัก — รอรับคืนจากคู่ค้า */
  const adjRefundBillsQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized || !showPoRefunds) return null;
    return query(collection(firestore, 'purchase_vendor_bills'), orderBy('updatedAt', 'desc'));
  }, [firestore, isAuthorized, showPoRefunds]);
  const { data: allVendorBillsForRefund } = useCollection<PurchaseVendorBill>(adjRefundBillsQuery as any);

  const refundVendorsQuery = useMemoFirebase(
    () => (firestore && showPoRefunds ? collection(firestore, 'vendors') : null),
    [firestore, showPoRefunds],
  );
  const { data: refundVendors } = useCollection<Vendor>(refundVendorsQuery as any);

  const bankAccountsQuery = useMemoFirebase(
    () => (firestore && canRecordRefund ? collection(firestore, 'bank_accounts') : null),
    [firestore, canRecordRefund],
  );
  const { data: bankAccounts } = useCollection<BankAccount>(bankAccountsQuery as any);

  const customersQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'customers') : null), [firestore, isAuthorized]);
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const customerById = useMemo(() => {
    const m = new Map<string, Customer>();
    for (const c of customers ?? []) m.set(c.id, c);
    return m;
  }, [customers]);

  const issuedTaxInvoices = useMemo(
    () => (taxInvoices ?? []).filter((inv) => inv.status === 'ISSUED'),
    [taxInvoices],
  );

  const supersededCommercialIds = useMemo(
    () =>
      buildSupersededCommercialInvoiceIds({
        taxInvoices: issuedTaxInvoices,
        commercialInvoices: commercialInvoices ?? undefined,
      }),
    [issuedTaxInvoices, commercialInvoices],
  );

  const visibleArItems = useMemo(() => {
    const withoutSuperseded = filterSupersededCommercialArEntries(arItems ?? [], supersededCommercialIds);
    return filterArForSalesOfficerByTaxInvoice(currentUser, withoutSuperseded, taxInvoices);
  }, [arItems, supersededCommercialIds, currentUser, taxInvoices]);

  const listLoading =
    isLoading ||
    commercialInvoicesLoading ||
    (shouldRestrictSalesOfficerOwnDocuments(currentUser) && taxInvoicesLoading);

  /** ใบแจ้งหนี้ที่ยังตรวจภายในหรือรอลูกค้า — ยังไม่ตั้งลูกหนี้จนกว่าจะออกใบกำกับ */
  const pendingReviewInvoices = useMemo(() => {
    const arCommercialIds = new Set(
      (arItems ?? [])
        .filter((item) => item.referenceType === 'COMMERCIAL_INVOICE')
        .map((item) => String(item.referenceId || '').trim())
        .filter(Boolean),
    );
    return (commercialInvoices ?? []).filter((inv) => {
      if (inv.status !== 'DRAFT' && inv.status !== 'PENDING_CUSTOMER') return false;
      if (isCommercialInvoiceSuperseded(inv)) return false;
      if (arCommercialIds.has(inv.id)) return false;
      return salesOfficerCanAccessDocument(currentUser, inv);
    });
  }, [arItems, commercialInvoices, currentUser]);

  const yearOptionsCe = useMemo(() => {
    const set = new Set<string>();
    for (const item of visibleArItems) {
      const ym = String(item.issueDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    }
    for (const inv of pendingReviewInvoices) {
      const ym = String(inv.issueDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    }
    return buildYearCeOptions(set);
  }, [visibleArItems, pendingReviewInvoices]);

  const periodLabel = useMemo(
    () => describeYearMonthScopeFilter(yearFilterCe, monthScope),
    [yearFilterCe, monthScope],
  );

  const asOfYmd = useMemo(() => arAsOfYmd(), []);

  const monthFilteredItems = useMemo(() => {
    return visibleArItems.filter((item) =>
      ymMatchesYearMonthScope(String(item.issueDate || '').slice(0, 7), yearFilterCe, monthScope),
    );
  }, [visibleArItems, yearFilterCe, monthScope]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monthFilteredItems.filter((item) => {
      const effective = resolveArEffectiveStatus(item, asOfYmd);
      if (statusFilter === 'paid' && effective !== 'PAID') return false;
      if (statusFilter === 'unpaid' && effective === 'PAID') return false;
      if (!q) return true;
      const customer = customerById.get(item.customerId);
      const haystack = [
        item.documentNo,
        item.referenceId,
        item.referenceNo,
        item.issueDate,
        item.dueDate,
        effective,
        customer?.name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [monthFilteredItems, searchQuery, statusFilter, customerById, asOfYmd]);

  const monthPendingReviewInvoices = useMemo(
    () =>
      pendingReviewInvoices.filter((inv) =>
        ymMatchesYearMonthScope(inv.issueDate, yearFilterCe, monthScope),
      ),
    [pendingReviewInvoices, yearFilterCe, monthScope],
  );

  const filteredPendingReviewInvoices = useMemo(() => {
    if (statusFilter === 'paid') return [];
    const q = searchQuery.trim().toLowerCase();
    return monthPendingReviewInvoices.filter((inv) => {
      if (!q) return true;
      const customerName = customerById.get(inv.customerId)?.name || '';
      const statusLabel = inv.status === 'DRAFT' ? 'ตรวจภายใน' : 'รอลูกค้า';
      return [inv.invoiceNo, customerName, statusLabel, 'รอตรวจสอบ']
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [monthPendingReviewInvoices, statusFilter, searchQuery, customerById]);

  const vendorNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of refundVendors ?? []) m.set(v.id, v.vendorName);
    return m;
  }, [refundVendors]);

  const refundReceivables = useMemo(() => {
    return (refundPurchases ?? []).filter(
      (p) => p.status === 'PENDING_CANCELLATION' && p.cancellationRefundMode === 'REFUND_REQUIRED',
    );
  }, [refundPurchases]);

  const billAdjustmentRefunds = useMemo(() => {
    return (allVendorBillsForRefund ?? []).filter(
      (b) =>
        b.postPaymentAdjustment?.status === 'PENDING_ACCOUNTING' &&
        b.postPaymentAdjustment.settlementDirection === 'REFUND',
    );
  }, [allVendorBillsForRefund]);

  const monthRefundReceivables = useMemo(() => {
    return refundReceivables.filter((p) =>
      ymMatchesYearMonthScope(String(p.purchaseDate || '').slice(0, 7), yearFilterCe, monthScope),
    );
  }, [refundReceivables, yearFilterCe, monthScope]);

  const visibleRefundReceivables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return monthRefundReceivables;
    return monthRefundReceivables.filter((p) => {
      const haystack = [p.purchaseNo, vendorNameById.get(p.vendorId), p.cancellationReason]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [monthRefundReceivables, searchQuery, vendorNameById]);

  const activeBankAccounts = useMemo(
    () => (bankAccounts ?? []).filter((b) => !b.status || b.status === 'ACTIVE'),
    [bankAccounts],
  );

  const stats = useMemo(() => {
    const refundOutstanding = (rows: Purchase[]) => rows.reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0);
    return {
      globalOutstanding:
        visibleArItems.reduce((sum, item) => sum + item.outstandingAmount, 0) + refundOutstanding(refundReceivables),
      monthOutstanding:
        monthFilteredItems.reduce((sum, item) => sum + item.outstandingAmount, 0) +
        refundOutstanding(monthRefundReceivables),
      overdue: monthFilteredItems
        .filter((item) => resolveArEffectiveStatus(item, asOfYmd) === 'OVERDUE')
        .reduce((sum, item) => sum + item.outstandingAmount, 0),
      collected: monthFilteredItems.reduce((sum, item) => sum + item.creditAmount, 0),
      pendingReview: monthPendingReviewInvoices.reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0),
      pendingReviewCount: monthPendingReviewInvoices.length,
    };
  }, [
    visibleArItems,
    monthFilteredItems,
    refundReceivables,
    monthRefundReceivables,
    asOfYmd,
    monthPendingReviewInvoices,
  ]);

  const printFilterSummary = useMemo(
    () => ({ searchTerm: searchQuery, yearCe: yearFilterCe, monthScope, statusFilter }),
    [searchQuery, yearFilterCe, monthScope, statusFilter],
  );

  const buildPrintRows = useCallback(
    (list: AccountsReceivable[], pending: CommercialInvoice[]): AccountsReceivableListPrintRow[] => [
      ...pending.map((inv) => {
        const amount = Number(inv.totalAmount) || 0;
        return {
          customerName: customerById.get(inv.customerId)?.name || 'N/A',
          documentNo: inv.invoiceNo || '—',
          issueDateLabel: formatStoredDateThaiBE(inv.issueDate),
          dueDate: '—',
          debitLabel: formatArMoney(amount),
          creditLabel: formatArMoney(0),
          outstandingLabel: formatArMoney(amount),
          status: inv.status === 'DRAFT' ? 'ตรวจภายใน' : 'รอลูกค้า',
        };
      }),
      ...list.map((item) => {
        const customer = customerById.get(item.customerId);
        return {
          customerName: customer?.name || 'N/A',
          documentNo: item.documentNo || '—',
          issueDateLabel: formatStoredDateThaiBE(item.issueDate),
          dueDate: item.dueDate || '—',
          debitLabel: formatArMoney(item.debitAmount ?? 0),
          creditLabel: formatArMoney(item.creditAmount ?? 0),
          outstandingLabel: formatArMoney(item.outstandingAmount ?? 0),
          status: arStatusPrintLabel(resolveArEffectiveStatus(item, asOfYmd)),
        };
      }),
    ],
    [customerById, asOfYmd],
  );

  const runAccountsReceivableListPrint = useCallback(
    async (scope: 'filtered' | 'all') => {
      const source = scope === 'filtered' ? filteredItems : visibleArItems;
      const pendingSource =
        scope === 'filtered' ? filteredPendingReviewInvoices : pendingReviewInvoices;
      if (source.length === 0 && pendingSource.length === 0) {
        toast({
          variant: 'destructive',
          title: 'ไม่มีรายการให้พิมพ์',
          description:
            scope === 'filtered'
              ? 'ไม่พบข้อมูลตามตัวกรอง — ปรับตัวกรองหรือเลือกพิมพ์ทั้งหมด'
              : 'ยังไม่มีรายการลูกหนี้ในระบบ',
        });
        return;
      }

      setPrintBusy(true);
      try {
        const { rows, truncated } = capAccountsReceivableListPrintRows(
          buildPrintRows(source, pendingSource),
        );
        const generatedAt = new Date().toLocaleString('th-TH', {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        const filterLines =
          scope === 'filtered' ? describeAccountsReceivableListPrintFilters(printFilterSummary) : [];
        const scopeTitle =
          scope === 'filtered' ? 'พิมพ์ตามตัวกรองปัจจุบัน' : 'พิมพ์ทั้งหมด (ในชุดข้อมูลล่าสุด)';

        const body = buildAccountsReceivableListPrintHtml({
          rows,
          scopeTitle,
          filterLines,
          generatedAt,
          printedBy: currentUser?.displayName,
          truncated,
        });

        const ok = await openStandardPrintWindow({
          windowTitle: 'Accounts-Receivable-List',
          suggestedFileName: `Accounts-Receivable-List-${scope === 'filtered' ? 'Filtered' : 'All'}`,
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
    [
      filteredItems,
      visibleArItems,
      filteredPendingReviewInvoices,
      pendingReviewInvoices,
      buildPrintRows,
      printFilterSummary,
      currentUser?.displayName,
      toast,
    ],
  );

  const handleConfirmDeleteAr = async () => {
    if (!firestore || !currentUser || !deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAccountsReceivableEntryAsAdmin(firestore, deleteTarget.id, currentUser as User);
      toast({
        title: 'ลบรายการลูกหนี้แล้ว',
        description: `เลขที่ ${deleteTarget.documentNo} — หากเป็นเลขล่าสุดของปี ระบบจะคืนลำดับเลข AR`,
      });
      setDeleteDialogOpen(false);
      setDeleteTarget(null);
    } catch (e: unknown) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'ลบไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setDeleting(false);
    }
  };

  const openDeleteArDialog = async (item: AccountsReceivable & { id: string }) => {
    if (!firestore || item.referenceType !== 'TAX_INVOICE') {
      toast({
        variant: 'destructive',
        title: 'ลบจากเมนูนี้ไม่ได้',
        description: 'รองรับเฉพาะรายการที่อ้างใบกำกับภาษี',
      });
      return;
    }
    const taxSnap = await getDoc(doc(firestore, 'tax_invoices', item.referenceId));
    if (!taxSnap.exists()) {
      setDeleteTarget(item);
      setDeleteDialogOpen(true);
      return;
    }
    const tax = { ...taxSnap.data(), id: taxSnap.id } as TaxInvoice;
    if (tax.status !== 'CANCELLED') {
      toast({
        variant: 'destructive',
        title: 'ยังลบไม่ได้',
        description: 'ต้องไปยกเลิกใบกำกับภาษีให้เป็นสถานะ CANCELLED ก่อน',
      });
      return;
    }
    setDeleteTarget(item);
    setDeleteDialogOpen(true);
  };

  const getStatusBadge = (status: ARStatus) => (
    <StatusBadge {...arStatusBadge(status)} className="whitespace-nowrap" />
  );

  if (isUserLoading || userLoading || !currentUser) return null;

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 max-w-[1600px] mx-auto">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-3xl font-bold tracking-tight text-primary flex items-center gap-3">
              <ArrowUpRight className="h-8 w-8" /> ลูกหนี้การค้า (Accounts Receivable)
            </h1>
            <p className="text-muted-foreground text-lg">
              ติดตามยอดค้างชำระจากลูกค้า แยกตามรายใบกำกับภาษีและวันครบกำหนด
            </p>
          </div>
          <Alert className="bg-primary/5 border-primary/20 shadow-sm py-2.5 lg:max-w-xl lg:shrink-0">
            <Info className="h-4 w-4 text-primary" />
            <AlertTitle className="mb-0.5 text-sm font-bold">Aging Report Policy</AlertTitle>
            <AlertDescription className="text-xs leading-snug">
              ระบบจะคำนวณสถานะ OVERDUE อัตโนมัติเมื่อพ้นกำหนดชำระ (Due Date) — บันทึกการรับชำระและปิดลูกหนี้ผ่านบัญชี (Cashbook / ปรับสถานะ AR) ตามนโยบายบริษัท
            </AlertDescription>
          </Alert>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          <Card className="border-l-4 border-l-blue-600">
            <CardHeader className="px-3 py-2 pb-1">
              <CardTitle className="text-[11px] font-bold uppercase text-muted-foreground leading-tight">ยอดลูกหนี้ค้างชำระทั้งหมด</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-2.5 pt-0">
              <div className="text-xl font-black text-primary tabular-nums">{formatArMoney(stats.globalOutstanding)}</div>
              <p className="text-[10px] text-muted-foreground mt-0.5">ทุกรายการในระบบ — ไม่กรองตามเดือน</p>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-indigo-600">
            <CardHeader className="px-3 py-2 pb-1">
              <CardTitle className="text-[11px] font-bold uppercase text-muted-foreground leading-tight">ยอดค้างชำระตามเดือน</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-2.5 pt-0">
              <div className="text-xl font-black text-indigo-700 tabular-nums">{formatArMoney(stats.monthOutstanding)}</div>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                งวด {periodLabel} · จากใบในเดือนที่เลือก
              </p>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-amber-500">
            <CardHeader className="px-3 py-2 pb-1">
              <CardTitle className="text-[11px] font-bold uppercase text-muted-foreground leading-tight">ตรวจสอบภายใน/รอลูกค้า</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-2.5 pt-0">
              <div className="text-xl font-black text-amber-700 tabular-nums">{formatArMoney(stats.pendingReview)}</div>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                งวด {periodLabel} · {stats.pendingReviewCount} รายการที่ยังไม่ตั้งลูกหนี้
              </p>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-red-600">
            <CardHeader className="px-3 py-2 pb-1">
              <CardTitle className="text-[11px] font-bold uppercase text-muted-foreground leading-tight">ลูกหนี้เกินกำหนด (Overdue)</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-2.5 pt-0">
              <div className="text-xl font-black text-red-600 tabular-nums">{formatArMoney(stats.overdue)}</div>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                งวด {periodLabel} · หนี้เกินกำหนดในเดือนที่เลือก
              </p>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-green-600">
            <CardHeader className="px-3 py-2 pb-1">
              <CardTitle className="text-[11px] font-bold uppercase text-muted-foreground leading-tight">ยอดเรียกเก็บได้แล้ว (MTD)</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-2.5 pt-0">
              <div className="text-xl font-black text-green-700 tabular-nums">{formatArMoney(stats.collected)}</div>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                งวด {periodLabel} · ยอดรับแล้วในเดือนที่เลือก
              </p>
            </CardContent>
          </Card>
        </div>

        <AlertDialog
          open={deleteDialogOpen}
          onOpenChange={(open) => {
            setDeleteDialogOpen(open);
            if (!open) setDeleteTarget(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>ลบรายการลูกหนี้นี้?</AlertDialogTitle>
              <AlertDialogDescription className="space-y-2">
                <span>
                  จะลบถาวร <strong className="font-mono">{deleteTarget?.documentNo}</strong> และถอนการอ้างอิงจากใบกำกับภาษี (ถ้ามี)
                </span>
                <span className="block text-xs text-muted-foreground">
                  ใช้ได้เมื่อยังไม่มีการรับชำระจริงในรายการนี้ และใบกำกับถูกยกเลิกแล้ว (ไม่มีใบเสร็จ / ไม่ยืนยันรับเงิน — การแจ้งชำระอย่างเดียวไม่บล็อกการลบ)
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>ยกเลิก</AlertDialogCancel>
              <Button variant="destructive" disabled={deleting} onClick={() => void handleConfirmDeleteAr()}>
                {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'ลบถาวร'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <DocumentListFilterBar
          idPrefix="ar"
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="ค้นหาชื่อลูกค้า หรือ เลขที่เอกสาร..."
          searchAriaLabel="ค้นหาลูกหนี้"
          yearCe={yearFilterCe}
          monthScope={monthScope}
          yearOptionsCe={yearOptionsCe}
          onYearCeChange={setYearFilterCe}
          onMonthScopeChange={setMonthScope}
          extraFilters={
            <DocumentStatusFilterSelect
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as 'all' | 'paid' | 'unpaid')}
              allLabel="ทุกรายการ"
              ariaLabel="กรองตามการจ่าย"
              options={[
                { value: 'paid', label: 'เฉพาะที่จ่ายแล้ว' },
                { value: 'unpaid', label: 'เฉพาะที่ยังไม่จ่าย' },
              ]}
            />
          }
          actions={
            <Button
              type="button"
              variant="outline"
              className="h-11 shrink-0 gap-2"
              onClick={() => setPrintDialogOpen(true)}
            >
              <Printer className="h-4 w-4" /> พิมพ์รายการ
            </Button>
          }
        />

        <Dialog open={printDialogOpen} onOpenChange={setPrintDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>พิมพ์รายการลูกหนี้การค้า</DialogTitle>
              <DialogDescription>
                เลือกพิมพ์ตามตัวกรองเดือน/ค้นหาปัจจุบัน หรือพิมพ์ทุกรายการในชุดข้อมูลล่าสุด (สูงสุด 500 รายการ)
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="rounded-md border bg-muted/30 p-3 space-y-1">
                <p className="font-semibold text-xs uppercase text-muted-foreground">ตัวกรองปัจจุบัน</p>
                <ul className="list-disc list-inside text-xs text-muted-foreground">
                  {describeAccountsReceivableListPrintFilters(printFilterSummary).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <p className="text-xs font-medium pt-1">
                  จะพิมพ์ {filteredItems.length + filteredPendingReviewInvoices.length} รายการ
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                ข้อมูลทั้งหมดในระบบ: {visibleArItems.length + pendingReviewInvoices.length} รายการ
              </p>
            </div>
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                disabled={printBusy || (filteredItems.length === 0 && filteredPendingReviewInvoices.length === 0)}
                onClick={() => void runAccountsReceivableListPrint('filtered')}
              >
                <Printer className="h-4 w-4 mr-2" />
                พิมพ์ตามตัวกรอง ({filteredItems.length + filteredPendingReviewInvoices.length})
              </Button>
              <Button
                type="button"
                className="w-full sm:w-auto"
                disabled={printBusy || (visibleArItems.length === 0 && pendingReviewInvoices.length === 0)}
                onClick={() => void runAccountsReceivableListPrint('all')}
              >
                <Printer className="h-4 w-4 mr-2" />
                พิมพ์ทั้งหมด ({visibleArItems.length + pendingReviewInvoices.length})
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Card className="shadow-lg border-none overflow-hidden">
          <CardContent className="p-0">
            {listLoading ? (
              <div className="py-20 text-center text-muted-foreground italic animate-pulse">กำลังโหลดข้อมูลลูกหนี้...</div>
            ) : (
              <Table className="table-fixed">
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead className="font-bold py-4 pl-6 w-[31%]">ลูกค้า (Customer)</TableHead>
                    <TableHead className="font-bold w-[12%] px-2 whitespace-nowrap">เอกสารอ้างอิง</TableHead>
                    <TableHead className="font-bold w-[10%] px-2">วันที่ออก / ครบกำหนด</TableHead>
                    <TableHead className="font-bold text-right w-[11%] whitespace-nowrap">ยอดขาย (Debit)</TableHead>
                    <TableHead className="font-bold text-right w-[10%] whitespace-nowrap">รับแล้ว (Credit)</TableHead>
                    <TableHead className="font-bold text-right w-[12%] whitespace-nowrap">คงเหลือ</TableHead>
                    <TableHead className="font-bold w-[8%] px-2 whitespace-nowrap">สถานะ</TableHead>
                    <TableHead className="text-right pr-6 font-bold w-[12%] whitespace-nowrap">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {billAdjustmentRefunds.map((bill) => {
                    const amt = Math.abs(bill.postPaymentAdjustment?.settlementDelta ?? 0);
                    return (
                      <TableRow key={`bill-adj-refund-${bill.id}`} className="hover:bg-muted/20 bg-sky-50/50">
                        <TableCell className="py-4 pl-6">
                          <div className="flex items-start gap-2 text-sm font-bold text-primary">
                            <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="leading-snug break-words">{vendorNameById.get(bill.vendorId) || 'คู่ค้า'}</span>
                          </div>
                          <p className="text-[10px] text-muted-foreground mt-1">
                            รับคืนหลังปรับ{bill.postPaymentAdjustment?.kind === 'WHT_RATE' ? 'อัตราหัก ณ ที่จ่าย' : 'ยอดจ่าย'} — ไม่ออกใบเสร็จ
                          </p>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-bold text-primary px-2 whitespace-nowrap">
                          {bill.receiptNo}
                          {bill.purchaseNo ? (
                            <span className="block text-[10px] text-muted-foreground font-medium">{bill.purchaseNo}</span>
                          ) : null}
                        </TableCell>
                        <TableCell className="px-2 whitespace-nowrap">
                          <div className="flex flex-col text-[10px]">
                            <span className="flex items-center gap-1 text-muted-foreground">
                              <Calendar className="h-2.5 w-2.5" /> {formatStoredDateThaiBE(bill.billingReceivedDate)}
                            </span>
                            <span className="font-medium text-sky-800">รอรับคืนจากคู่ค้า</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums">
                          {formatArMoney(amt)}
                        </TableCell>
                        <TableCell className="text-right text-sm text-green-600 tabular-nums">{formatArMoney(0)}</TableCell>
                        <TableCell className="text-right font-black text-primary tabular-nums whitespace-nowrap">
                          {formatArMoney(amt)}
                        </TableCell>
                        <TableCell className="px-2 whitespace-nowrap">
                          <StatusBadge {...arStatusBadge('OPEN')} className="whitespace-nowrap" />
                        </TableCell>
                        <TableCell className="text-right pr-6">
                          <Button type="button" size="sm" className="h-8" asChild>
                            <Link href={`/store/vendor-bills/${bill.id}`}>เปิดใบวางบิล · เคลียร์</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {visibleRefundReceivables.map((purchase) => (
                    <TableRow key={`po-refund-${purchase.id}`} className="hover:bg-muted/20 bg-amber-50/40">
                      <TableCell className="py-4 pl-6">
                        <div className="flex items-start gap-2 text-sm font-bold text-primary">
                          <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="leading-snug break-words">{vendorNameById.get(purchase.vendorId) || 'คู่ค้า'}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-1">รับเงินคืนยกเลิกใบสั่งซื้อ — ไม่ออกใบเสร็จ</p>
                      </TableCell>
                      <TableCell className="font-mono text-xs font-bold text-primary px-2 whitespace-nowrap">{purchase.purchaseNo}</TableCell>
                      <TableCell className="px-2 whitespace-nowrap">
                        <div className="flex flex-col text-[10px]">
                          <span className="flex items-center gap-1 text-muted-foreground">
                            <Calendar className="h-2.5 w-2.5" /> {formatStoredDateThaiBE(purchase.purchaseDate)}
                          </span>
                          <span className="font-medium text-amber-800">รอยกเลิก · รอรับเงินคืน</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-sm tabular-nums">
                        {formatArMoney(purchase.totalAmount)}
                      </TableCell>
                      <TableCell className="text-right text-sm text-green-600 tabular-nums">{formatArMoney(0)}</TableCell>
                      <TableCell className="text-right font-black text-primary tabular-nums whitespace-nowrap">
                        {formatArMoney(purchase.totalAmount)}
                      </TableCell>
                      <TableCell className="px-2 whitespace-nowrap">
                        <StatusBadge {...arStatusBadge('OPEN')} className="whitespace-nowrap" />
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        {canRecordRefund ? (
                          <Button
                            type="button"
                            size="sm"
                            className="h-8"
                            onClick={() => {
                              setRefundTarget(purchase);
                              setRefundBankId('');
                              setRefundAmount(String(purchase.totalAmount ?? ''));
                            }}
                          >
                            รับเงินเข้าบัญชี
                          </Button>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">รอผู้จัดการบัญชีบันทึกรับเงิน</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {filteredPendingReviewInvoices.map((inv) => {
                    const customer = customerById.get(inv.customerId);
                    const amount = Number(inv.totalAmount) || 0;
                    const statusLabel = inv.status === 'DRAFT' ? 'ตรวจภายใน' : 'รอลูกค้า';
                    return (
                      <TableRow key={`pending-review-${inv.id}`} className="hover:bg-muted/20 bg-amber-50/40">
                        <TableCell className="py-4 pl-6">
                          <div className="flex items-start gap-2 text-sm font-bold text-primary">
                            <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="leading-snug break-words">{customer?.name || 'N/A'}</span>
                          </div>
                          <p className="text-[10px] text-muted-foreground mt-1">ใบแจ้งหนี้ · ยังไม่ตั้งลูกหนี้</p>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-bold text-primary px-2 whitespace-nowrap">
                          <Link href={`/draft-invoices/${inv.id}`} className="hover:underline">
                            {inv.invoiceNo || '—'}
                          </Link>
                        </TableCell>
                        <TableCell className="px-2 whitespace-nowrap">
                          <div className="flex flex-col text-[10px]">
                            <span className="flex items-center gap-1 text-muted-foreground">
                              <Calendar className="h-2.5 w-2.5" /> {formatStoredDateThaiBE(inv.issueDate)}
                            </span>
                            <span className="font-medium text-amber-800">{statusLabel}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums">
                          {formatArMoney(amount)}
                        </TableCell>
                        <TableCell className="text-right text-sm text-green-600 tabular-nums">{formatArMoney(0)}</TableCell>
                        <TableCell className="text-right font-black text-primary tabular-nums whitespace-nowrap">
                          {formatArMoney(amount)}
                        </TableCell>
                        <TableCell className="px-2 whitespace-nowrap">
                          <StatusBadge label={statusLabel} tone="warning" className="whitespace-nowrap" />
                        </TableCell>
                        <TableCell className="text-right pr-6">
                          <Button type="button" size="sm" variant="outline" className="h-8" asChild>
                            <Link href={`/draft-invoices/${inv.id}`}>เปิดใบแจ้งหนี้</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {filteredItems.map((item) => {
                    const customer = customerById.get(item.customerId);
                    const row = item as AccountsReceivable & { id: string };
                    const showTrash =
                      canAdminDeleteAr &&
                      row.referenceType === 'TAX_INVOICE' &&
                      row.creditAmount <= 0.005;
                    return (
                      <TableRow key={item.id} className="hover:bg-muted/20">
                        <TableCell className="py-4 pl-6">
                          <div className="flex items-start gap-2 text-sm font-bold text-primary">
                            <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="leading-snug break-words">{customer?.name || 'N/A'}</span>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-bold text-primary px-2 whitespace-nowrap">{item.documentNo}</TableCell>
                        <TableCell className="px-2 whitespace-nowrap">
                          <div className="flex flex-col text-[10px]">
                            <span className="flex items-center gap-1 text-muted-foreground"><Calendar className="h-2.5 w-2.5" /> {formatStoredDateThaiBE(item.issueDate)}</span>
                            <span className="flex items-center gap-1 font-bold text-red-600"><Clock className="h-2.5 w-2.5" /> Due: {formatYmdLocalThaiBE(item.dueDate)}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{formatArMoney(item.debitAmount)}</TableCell>
                        <TableCell className="text-right text-sm text-green-600 tabular-nums">{formatArMoney(item.creditAmount)}</TableCell>
                        <TableCell className="text-right font-black text-primary tabular-nums whitespace-nowrap">{formatArMoney(item.outstandingAmount)}</TableCell>
                        <TableCell className="px-2 whitespace-nowrap">{getStatusBadge(resolveArEffectiveStatus(item, asOfYmd))}</TableCell>
                        <TableCell className="text-right pr-6">
                          {showTrash ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              type="button"
                              className="text-destructive hover:text-destructive hover:bg-destructive/10"
                              title="ลบรายการลูกหนี้ (ผู้ดูแลระบบ)"
                              onClick={() => void openDeleteArDialog(row)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {(!visibleArItems.length && !visibleRefundReceivables.length && !pendingReviewInvoices.length) && !listLoading && (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-20 text-muted-foreground italic">
                        ไม่มีรายการลูกหนี้ในระบบ
                      </TableCell>
                    </TableRow>
                  )}
                  {(visibleArItems.length > 0 || refundReceivables.length > 0 || pendingReviewInvoices.length > 0) &&
                    filteredItems.length === 0 &&
                    filteredPendingReviewInvoices.length === 0 &&
                    visibleRefundReceivables.length === 0 &&
                    !listLoading && (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-20 text-muted-foreground italic">
                        {searchQuery.trim()
                          ? `ไม่พบรายการที่ตรงกับ "${searchQuery.trim()}" ในงวด ${periodLabel}`
                          : `ไม่มีรายการลูกหนี้ในงวด ${periodLabel}`}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Dialog open={!!refundTarget} onOpenChange={(open) => !open && !refundBusy && setRefundTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>รับเงินคืนจากคู่ค้า</DialogTitle>
              <DialogDescription>
                {refundTarget?.purchaseNo} — บันทึกเข้า cashbook ตามบัญชีและยอดที่รับจริง ไม่ได้ออกใบเสร็จ
                จากนั้นสถานะใบสั่งซื้อเปลี่ยนจากรอยกเลิกเป็นยกเลิก
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-2">
                <Label>บัญชีที่รับเงิน</Label>
                <Select value={refundBankId} onValueChange={setRefundBankId}>
                  <SelectTrigger>
                    <SelectValue placeholder="เลือกบัญชี" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeBankAccounts.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.bankName} · {b.accountNumber}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="po-refund-amount">ยอดเงินที่รับ</Label>
                <Input
                  id="po-refund-amount"
                  inputMode="decimal"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={refundBusy} onClick={() => setRefundTarget(null)}>
                ปิด
              </Button>
              <Button
                type="button"
                disabled={refundBusy || !refundBankId || !(Number(refundAmount) > 0) || !firestore || !currentUser || !refundTarget}
                onClick={() => {
                  if (!firestore || !currentUser || !refundTarget) return;
                  setRefundBusy(true);
                  void settlePurchaseCancellationRefund(firestore, currentUser, refundTarget, {
                    bankAccountId: refundBankId,
                    amount: Number(refundAmount),
                  })
                    .then((r) => {
                      toast({
                        title: 'บันทึกรับเงินแล้ว',
                        description: `สมุด ${r.entryNo} — ใบสั่งซื้อ ${refundTarget.purchaseNo} เป็นยกเลิก โดยไม่ออกใบเสร็จ`,
                      });
                      setRefundTarget(null);
                    })
                    .catch((e: unknown) => {
                      toast({
                        variant: 'destructive',
                        title: 'บันทึกไม่สำเร็จ',
                        description: e instanceof Error ? e.message : 'เกิดข้อผิดพลาด',
                      });
                    })
                    .finally(() => setRefundBusy(false));
                }}
              >
                {refundBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'บันทึกเข้าบัญชี'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
