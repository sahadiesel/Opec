'use client';

import { useState, useEffect, useMemo, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Plus, ShoppingCart, ChevronRight, Building2, FileText, Calendar, Info, ArrowRight, Loader2, Pencil, CheckCircle2, Trash2, Printer, RotateCcw } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { PurchaseOrder, Customer, MainContract, Quotation, JobMode } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger 
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { collection, query, where, doc, updateDoc, getDocs, writeBatch } from 'firebase/firestore';
import { addDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { rebuildAllPoActiveBundlesForCustomer } from '@/lib/ops/po-active-bundle';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { formatDateRangeThaiBE, formatDateThaiBE } from '@/lib/date-thai';
import { useToast } from '@/hooks/use-toast';
import { generateNextDocumentCode, getPreviewPattern } from '@/lib/services/numbering-service';
import { useAppUser } from '@/hooks/use-app-user';
import { canView, canCreate, isSystemAdmin, canApprovePurchaseAsManager } from '@/lib/permissions';
import {
  documentCreatorDisplayName,
  filterToOwnCreatedDocuments,
} from '@/lib/documents/own-created-list';
import { canManageDocumentShare } from '@/lib/documents/document-share';
import { DocumentShareListMarker } from '@/components/documents/document-share-controls';
import { DocumentListFilterBar } from '@/components/documents/document-list-filter-bar';
import { DocumentStatusFilterSelect } from '@/components/documents/document-status-filter-select';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  describeYearMonthScopeFilter,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';
import {
  buildCustomerPoListPrintHtml,
  capCustomerPoListPrintRows,
  describeCustomerPoListPrintFilters,
  type CustomerPoListPrintRow,
} from '@/lib/documents/customer-po-list-print';
import { openStandardPrintWindow } from '@/lib/documents/standard-document-print';

function computePoOperationalWindow(
  poType: 'contract' | 'quotation' | undefined,
  contractId: string,
  quotationId: string,
  activeContracts: MainContract[] | null | undefined,
  eligibleQuotations: Quotation[] | null | undefined,
  customerPoIssueMs: number
): { startDate: number; endDate: number } {
  const issue = Number.isFinite(customerPoIssueMs) ? customerPoIssueMs : Date.now();
  if (poType === 'contract' && contractId) {
    const c = activeContracts?.find((x) => x.id === contractId);
    if (c) return { startDate: c.startDate, endDate: c.endDate };
  }
  if (poType === 'quotation' && quotationId) {
    const q = eligibleQuotations?.find((x) => x.id === quotationId);
    const s = q?.issueDate ? new Date(q.issueDate).getTime() : issue;
    const e = q?.validUntilDate ? new Date(q.validUntilDate).getTime() : s + 2592000000;
    return {
      startDate: Number.isFinite(s) ? s : issue,
      endDate: Number.isFinite(e) ? e : issue + 2592000000,
    };
  }
  return { startDate: issue, endDate: issue + 365 * 86400000 };
}

function isQuotationSourcedPo(po: PurchaseOrder): boolean {
  if (po.poType === 'quotation') return true;
  if (po.poType === 'contract') return false;
  return !!(po.quotationId || '').trim() && !(po.contractId || '').trim();
}

function poListYm(po: PurchaseOrder): string {
  const pick = (ms: number | undefined) => {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  return pick(po.customerPoIssueDate) || pick(po.createdAt) || pick(po.startDate);
}

function CustomerPOsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const isAuthorized = useMemo(
    () => !!currentUser && canView(currentUser, 'customer_pos'),
    [currentUser]
  );

  const isStaff = isAuthorized;
  const canCreatePO = useMemo(
    () => !!currentUser && canCreate(currentUser, 'customer_pos'),
    [currentUser]
  );
  const canApprovePO = useMemo(() => canApprovePurchaseAsManager(currentUser), [currentUser]);
  const isAdminUser = useMemo(() => isSystemAdmin(currentUser), [currentUser]);
  const showShareColumn = useMemo(() => canManageDocumentShare(currentUser), [currentUser]);

  const [listActionId, setListActionId] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newPO, setNewPO] = useState<Partial<PurchaseOrder>>({
    poType: 'contract',
    title: '',
    poCode: getPreviewPattern('customer_po'),
    customerId: '',
    contractId: '',
    serviceAgreementNo: '',
    quotationId: '',
    customerPONumber: '',
    customerPoIssueDate: Date.now(),
    projectName: '',
    description: '',
    status: 'pending',
    poWorkMode: 'OFFSHORE' as JobMode,
    notes: ''
  });

  useEffect(() => {
    const contractId = searchParams.get('contractId');
    const customerId = searchParams.get('customerId');
    if (!contractId && !customerId) return;
    setNewPO((prev) => ({
      ...prev,
      poType: contractId ? 'contract' : (prev.poType || 'contract'),
      contractId: contractId || prev.contractId || '',
      customerId: customerId || prev.customerId || '',
    }));
    if (contractId) setIsCreateOpen(true);
  }, [searchParams]);

  const poQuery = useMemoFirebase(() => {
    if (!firestore || isUserLoading || !firebaseUser || !currentUser || !isAuthorized) return null;
    return collection(firestore, 'purchase_orders');
  }, [firestore, firebaseUser, isUserLoading, currentUser, isAuthorized]);

  const { data: pos, isLoading: isPOLoading } = useCollection<PurchaseOrder>(poQuery as any);

  const visiblePos = useMemo(
    () => filterToOwnCreatedDocuments(currentUser, pos),
    [currentUser, pos],
  );

  const customersQuery = useMemoFirebase(() => {
    if (!firestore || isUserLoading || !firebaseUser || !isAuthorized) return null;
    return collection(firestore, 'customers');
  }, [firestore, firebaseUser, isUserLoading, isAuthorized]);
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseOrder['status']>('all');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);

  const yearOptionsCe = useMemo(() => {
    const set = new Set<string>();
    for (const po of visiblePos) {
      const ym = poListYm(po);
      if (ym) set.add(ym);
    }
    return buildYearCeOptions(set);
  }, [visiblePos]);

  const filteredPos = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return visiblePos.filter((po) => {
      if (!ymMatchesYearMonthScope(poListYm(po), yearFilterCe, monthScope)) return false;
      if (statusFilter !== 'all' && po.status !== statusFilter) return false;
      if (!term) return true;
      const customer = customers?.find((c) => c.id === po.customerId);
      const hay = [
        po.poCode,
        po.title,
        po.projectName,
        po.customerPONumber,
        customer?.name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
  }, [visiblePos, searchTerm, statusFilter, yearFilterCe, monthScope, customers]);

  const contractPos = useMemo(
    () => filteredPos.filter((po) => !isQuotationSourcedPo(po)),
    [filteredPos],
  );
  const quotationPos = useMemo(
    () => filteredPos.filter((po) => isQuotationSourcedPo(po)),
    [filteredPos],
  );

  const toPrintRow = useCallback(
    (po: PurchaseOrder): CustomerPoListPrintRow => {
      const customer = customers?.find((c) => c.id === po.customerId);
      return {
        poCode: po.poCode || po.id,
        customerName: customer?.name || 'N/A',
        projectLabel: [po.title, po.projectName].filter(Boolean).join(' / ') || '—',
        customerPoLabel: po.customerPONumber ? `Customer PO: ${po.customerPONumber}` : '',
        periodLabel: formatDateRangeThaiBE(po.startDate, po.endDate),
        creatorLabel: documentCreatorDisplayName(po),
        statusLabel: (po.status || '').toUpperCase(),
      };
    },
    [customers],
  );

  const runPoListPrint = useCallback(
    async (scope: 'filtered' | 'all') => {
      const source = scope === 'filtered' ? filteredPos : visiblePos;
      if (source.length === 0) {
        toast({
          variant: 'destructive',
          title: 'ไม่มีรายการให้พิมพ์',
          description:
            scope === 'filtered'
              ? 'ไม่พบข้อมูลตามตัวกรอง — ปรับเดือน/ค้นหา หรือเลือกพิมพ์ทั้งหมด'
              : 'ยังไม่มีใบสั่งซื้อในระบบ',
        });
        return;
      }
      const contractSource = source.filter((po) => !isQuotationSourcedPo(po));
      const quotationSource = source.filter((po) => isQuotationSourcedPo(po));
      setPrintBusy(true);
      try {
        const cappedContract = capCustomerPoListPrintRows(contractSource.map(toPrintRow));
        const cappedQuotation = capCustomerPoListPrintRows(quotationSource.map(toPrintRow));
        const generatedAt = new Date().toLocaleString('th-TH', {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        const filterLines =
          scope === 'filtered'
            ? describeCustomerPoListPrintFilters({
                searchTerm,
                yearCe: yearFilterCe,
                monthScope,
              })
            : [];
        const ok = await openStandardPrintWindow({
          windowTitle: 'Customer-PO-List',
          suggestedFileName: `Customer-PO-List-${scope === 'filtered' ? 'Filtered' : 'All'}`,
          bodyInnerHtml: buildCustomerPoListPrintHtml({
            contractRows: cappedContract.rows,
            quotationRows: cappedQuotation.rows,
            scopeTitle:
              scope === 'filtered' ? 'พิมพ์ตามตัวกรองปัจจุบัน' : 'พิมพ์ทั้งหมด (ในชุดข้อมูลล่าสุด)',
            filterLines,
            generatedAt,
            printedBy: currentUser?.displayName,
            truncated: cappedContract.truncated || cappedQuotation.truncated,
          }),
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
      filteredPos,
      visiblePos,
      toPrintRow,
      searchTerm,
      yearFilterCe,
      monthScope,
      currentUser?.displayName,
      toast,
    ],
  );

  const contractsQuery = useMemoFirebase(() => {
    if (!firestore || isUserLoading || !firebaseUser || !isAuthorized) return null;
    return query(collection(firestore, 'main_contracts'), where('status', '==', 'active'));
  }, [firestore, firebaseUser, isUserLoading, isAuthorized]);
  const { data: activeContracts } = useCollection<MainContract>(contractsQuery as any);
  /** เปิด PO จาก QT หลังลูกค้า/ผู้จัดการอนุมัติแล้ว (accepted) — ไม่ใช่แค่สถานะ sent */
  const quotationsQuery = useMemoFirebase(() => {
    if (!firestore || isUserLoading || !firebaseUser || !isAuthorized) return null;
    return query(collection(firestore, 'quotations'), where('status', '==', 'accepted'));
  }, [firestore, firebaseUser, isUserLoading, isAuthorized]);
  const { data: eligibleQuotations } = useCollection<Quotation>(quotationsQuery as any);

  useEffect(() => {
    if (newPO.poType !== 'contract') return;
    const selectedContract = activeContracts?.find((c) => c.id === newPO.contractId);
    if (!selectedContract) {
      setNewPO((prev) => (prev.serviceAgreementNo ? { ...prev, serviceAgreementNo: '' } : prev));
      return;
    }
    const nextSa = selectedContract.serviceAgreementNo ?? '';
    const nextCust = selectedContract.customerId;
    setNewPO((prev) => {
      if (prev.customerId === nextCust && (prev.serviceAgreementNo ?? '') === nextSa) return prev;
      return { ...prev, customerId: nextCust, serviceAgreementNo: nextSa };
    });
  }, [newPO.poType, newPO.contractId, activeContracts]);

  useEffect(() => {
    if (newPO.poType !== 'quotation') return;
    const selectedQuotation = eligibleQuotations?.find((q) => q.id === newPO.quotationId);
    if (!selectedQuotation) return;
    setNewPO((prev) => ({
      ...prev,
      customerId: selectedQuotation.customerId,
      title: prev.title || selectedQuotation.projectTitle || '',
      projectName: prev.projectName || selectedQuotation.projectTitle || '',
    }));
  }, [newPO.poType, newPO.quotationId, eligibleQuotations]);

  const handleCreate = async () => {
    if (!firestore || !currentUser) return;
    
    if (!newPO.title || !newPO.customerId) {
      toast({ variant: "destructive", title: "ข้อมูลไม่ครบ", description: "กรุณาระบุชื่อโครงการ และลูกค้า" });
      return;
    }
    if (newPO.poType === 'contract' && !newPO.contractId) {
      toast({ variant: "destructive", title: "ข้อมูลไม่ครบ", description: "PO แบบตามสัญญาต้องเลือกสัญญาหลักที่ active" });
      return;
    }
    if (newPO.poType === 'quotation' && !newPO.quotationId) {
      toast({ variant: "destructive", title: "ข้อมูลไม่ครบ", description: "PO แบบอ้างอิงใบเสนอราคาต้องเลือกใบเสนอราคาก่อน" });
      return;
    }
    if (newPO.poType === 'quotation' && newPO.customerId) {
      const hasActiveContract = (activeContracts || []).some((c) => c.customerId === newPO.customerId);
      if (hasActiveContract) {
        if (!confirm('ลูกค้านี้มีสัญญาหลัก (Active) อยู่แล้ว\n\nต้องการสร้าง PO จากใบเสนอราคาแยกต่างหาก (งานรับจ้าง/ขายของ) ใช่หรือไม่?')) {
          return;
        }
      }
    }

    setIsCreating(true);
    try {
      // 1. Atomic Number Generation
      const { code: finalNo } = await generateNextDocumentCode(firestore, 'customer_po', { 
        actor: currentUser.displayName 
      });

      const { startDate, endDate } = computePoOperationalWindow(
        newPO.poType,
        newPO.contractId || '',
        newPO.quotationId || '',
        activeContracts,
        eligibleQuotations,
        newPO.customerPoIssueDate ?? Date.now()
      );

      // 2. Create the document
      const colRef = collection(firestore, 'purchase_orders');
      const docRef = await addDocumentNonBlocking(colRef, {
        ...newPO,
        contractId: newPO.poType === 'contract' ? (newPO.contractId || '') : '',
        quotationId: newPO.poType === 'quotation' ? (newPO.quotationId || '') : '',
        poCode: finalNo, // Apply final unique code
        startDate,
        endDate,
        customerPoIssueDate: newPO.customerPoIssueDate,
        poWorkMode: newPO.poWorkMode ?? 'OFFSHORE',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdByUid: currentUser.id,
        createdByName: currentUser.displayName || currentUser.email || '',
      });
      
      setIsCreateOpen(false);
      toast({ title: "สร้างใบสั่งซื้อสำเร็จ", description: `Internal Code: ${finalNo}` });
      
      if (docRef) {
        router.push(`/purchase-orders/${docRef.id}`);
      }
    } catch (error) {
      console.error(error);
      toast({ variant: "destructive", title: "Error", description: "ไม่สามารถสร้างใบสั่งซื้อได้" });
    } finally {
      setIsCreating(false);
    }
  };

  const reopenClosedPoFromList = async (po: PurchaseOrder) => {
    if (!firestore || !currentUser || !canApprovePO || po.status !== 'closed') return;
    if (
      !confirm(
        `เปิด ${po.poCode} กลับเป็น Active?\n\nสำหรับปิด payroll / ดู timesheet หลังวางบิล — ไม่ควรมอบหมายคนใหม่ถ้างานจบแล้ว`,
      )
    ) {
      return;
    }
    setListActionId(po.id);
    try {
      await updateDoc(doc(firestore, 'purchase_orders', po.id), { status: 'active', updatedAt: Date.now() });
      try {
        await rebuildAllPoActiveBundlesForCustomer(firestore, po.customerId);
      } catch (e) {
        console.warn(e);
      }
      toast({
        title: 'เปิด PO กลับเป็น Active แล้ว',
        description: `${po.poCode} — กลับเข้าชุด PO Active / timesheet รายเดือน`,
      });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'เปิด PO กลับไม่สำเร็จ' });
    } finally {
      setListActionId(null);
    }
  };

  const approvePoFromList = async (po: PurchaseOrder) => {
    if (!firestore || !currentUser || !canApprovePO) return;
    setListActionId(po.id);
    try {
      await updateDoc(doc(firestore, 'purchase_orders', po.id), { status: 'active', updatedAt: Date.now() });
      try {
        await rebuildAllPoActiveBundlesForCustomer(firestore, po.customerId);
      } catch (e) {
        console.warn(e);
      }
      toast({
        title: 'อนุมัติ PO แล้ว',
        description:
          po.poType === 'quotation'
            ? 'สถานะ Active — ออกใบวางบิล / ใบกำกับภาษีได้ (ไม่มี Wave / Timesheet)'
            : 'สถานะ Active — มอบหมายจาก PO / PO Active ได้',
      });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'อนุมัติไม่สำเร็จ' });
    } finally {
      setListActionId(null);
    }
  };

  const deletePendingPoFromList = async (po: PurchaseOrder) => {
    if (!firestore || !currentUser || !isAdminUser || po.status !== 'pending') return;
    if (
      !confirm(
        `ลบ ${po.poCode} ถาวร?\n\nรวมบรรทัดโควต้า — ใช้เมื่อลงทะเบียนผิด (Pending เท่านั้น)`,
      )
    ) {
      return;
    }
    setListActionId(po.id);
    try {
      const linesCol = collection(firestore, 'purchase_orders', po.id, 'po_lines');
      const snap = await getDocs(linesCol);
      const batch = writeBatch(firestore);
      snap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(firestore, 'purchase_orders', po.id));
      await batch.commit();
      toast({ title: 'ลบ PO แล้ว', description: po.poCode });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'ลบไม่สำเร็จ' });
    } finally {
      setListActionId(null);
    }
  };

  if (isUserLoading || userLoading || !currentUser) return null;

  const renderPoTable = (rows: PurchaseOrder[], emptyText: string) => (
              <TooltipProvider delayDuration={400}>
              <Table className="table-fixed w-full">
                <colgroup>
                  <col className={showShareColumn ? 'w-[11%]' : 'w-[12%]'} />
                  <col className={showShareColumn ? 'w-[26.6%]' : 'w-[28%]'} />
                  <col className={showShareColumn ? 'w-[17.4%]' : 'w-[19%]'} />
                  <col className="w-[14%]" />
                  <col className={showShareColumn ? 'w-[11%]' : 'w-[12%]'} />
                  {showShareColumn ? <col className="w-[5%]" /> : null}
                  <col className="w-[8%]" />
                  <col className="w-[7%]" />
                </colgroup>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead className="font-bold py-4 pl-6">รหัส PO (Code)</TableHead>
                    <TableHead className="font-bold">ลูกค้า (Client Name)</TableHead>
                    <TableHead className="font-bold">โครงการ (Project Context)</TableHead>
                    <TableHead className="font-bold">ระยะเวลาปฏิบัติงาน (Period)</TableHead>
                    <TableHead className="font-bold">ผู้สร้าง</TableHead>
                    {showShareColumn && (
                      <TableHead className="font-bold text-center whitespace-nowrap">แชร์</TableHead>
                    )}
                    <TableHead className="font-bold whitespace-nowrap">สถานะ</TableHead>
                    <TableHead className="text-right pr-4 whitespace-nowrap">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((po) => {
                    const customer = customers?.find(c => c.id === po.customerId);
                    return (
                      <TableRow 
                        key={po.id} 
                        className="cursor-pointer hover:bg-muted/50 group transition-all"
                        onClick={() => router.push(`/purchase-orders/${po.id}`)}
                      >
                        <TableCell className="py-4 pl-6 font-mono text-xs font-bold text-primary">{po.poCode}</TableCell>
                        <TableCell>
                          <div className="flex items-start gap-2 text-sm text-primary font-bold">
                            <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="min-w-0 break-words">{customer?.name || 'N/A'}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex min-w-0 flex-col">
                            <span className="font-medium text-sm text-primary break-words">{po.title}</span>
                            <span className="text-[10px] text-muted-foreground uppercase">{po.projectName || 'General Project'}</span>
                            {po.customerPONumber && (
                              <span className="text-[10px] text-slate-500">Customer PO: {po.customerPONumber}</span>
                            )}
                            {po.customerPoIssueDate != null && Number(po.customerPoIssueDate) > 0 && (
                              <span className="text-[10px] text-slate-500">
                                วันที่ออก PO ลูกค้า: {formatDateThaiBE(po.customerPoIssueDate)}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs font-medium text-muted-foreground">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3" />
                            {formatDateRangeThaiBE(po.startDate, po.endDate)}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm whitespace-nowrap">
                          {documentCreatorDisplayName(po)}
                        </TableCell>
                        {showShareColumn && (
                          <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                            <DocumentShareListMarker
                              collectionName="purchase_orders"
                              documentId={po.id}
                              currentUser={currentUser}
                              sharedWith={po.sharedWith}
                              sharedWithUids={po.sharedWithUids}
                            />
                          </TableCell>
                        )}
                        <TableCell className="whitespace-nowrap">
                          <Badge variant={po.status === 'active' ? 'default' : 'secondary'} className={po.status === 'active' ? 'bg-green-600' : ''}>
                            {po.status.toUpperCase()}
                          </Badge>
                        </TableCell>
                        <TableCell
                          className="text-right pr-4"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex flex-nowrap items-center justify-end gap-0.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" asChild>
                                  <Link href={`/purchase-orders/${po.id}`}>
                                    <Pencil className="h-4 w-4" />
                                    <span className="sr-only">แก้ไข Customer PO</span>
                                  </Link>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="top">
                                <p>แก้ไข Customer PO</p>
                              </TooltipContent>
                            </Tooltip>
                            {po.status === 'pending' && canApprovePO && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex shrink-0">
                                    <Button
                                      size="icon"
                                      className="h-8 w-8 shrink-0 bg-emerald-600 hover:bg-emerald-700"
                                      disabled={listActionId === po.id}
                                      onClick={() => void approvePoFromList(po)}
                                    >
                                      {listActionId === po.id ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <CheckCircle2 className="h-4 w-4" />
                                      )}
                                      <span className="sr-only">อนุมัติ PO (Active)</span>
                                    </Button>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="top">
                                  <p>
                                    {po.poType === 'quotation'
                                      ? 'อนุมัติ PO — Active (ออกใบวางบิล/ใบกำกับ — ไม่มี Wave)'
                                      : 'อนุมัติ PO — Active (เข้าชุด PO Active / คิวเติมโควต้า → มอบหมาย)'}
                                  </p>
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {po.status === 'closed' && canApprovePO && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex shrink-0">
                                    <Button
                                      size="icon"
                                      className="h-8 w-8 shrink-0 bg-emerald-600 hover:bg-emerald-700"
                                      disabled={listActionId === po.id}
                                      onClick={() => void reopenClosedPoFromList(po)}
                                    >
                                      {listActionId === po.id ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <RotateCcw className="h-4 w-4" />
                                      )}
                                      <span className="sr-only">เปิด PO กลับ Active</span>
                                    </Button>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="top">
                                  <p>เปิด PO กลับ Active — ปิด payroll / timesheet รายเดือนหลังวางบิล</p>
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {po.status === 'pending' && isAdminUser && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex shrink-0">
                                    <Button
                                      variant="destructive"
                                      size="icon"
                                      className="h-8 w-8 shrink-0"
                                      disabled={listActionId === po.id}
                                      onClick={() => void deletePendingPoFromList(po)}
                                    >
                                      <Trash2 className="h-4 w-4" />
                                      <span className="sr-only">ลบ PO ที่ยัง Pending</span>
                                    </Button>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="top">
                                  <p>ลบ PO ที่ยัง Pending (เฉพาะแอดมิน)</p>
                                </TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" asChild>
                                  <Link href={`/purchase-orders/${po.id}`}>
                                    <ChevronRight className="h-4 w-4" />
                                    <span className="sr-only">รายละเอียด PO</span>
                                  </Link>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="top">
                                <p>รายละเอียด PO</p>
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={showShareColumn ? 8 : 7} className="text-center py-16 text-muted-foreground italic">{emptyText}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </TooltipProvider>
  );

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 max-w-[1600px] mx-auto">
        {/* 1. Page Header & Description */}
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight text-primary flex items-center gap-3">
            <ShoppingCart className="h-8 w-8" /> ใบสั่งซื้อลูกค้า (Customer POs Management)
          </h1>
          <p className="text-muted-foreground text-lg">
            จัดการใบสั่งซื้อบริการกำลังคน (Client Issued POs) โควต้าพนักงานรายตำแหน่ง และราคาสรุปรายโครงการ
          </p>
        </div>

        {/* 2. Operational Notice Box */}
        <Alert className="bg-primary/5 border-primary/20 shadow-sm">
          <Info className="h-5 w-5 text-primary" />
          <AlertTitle className="font-bold text-lg">การสร้าง PO ตามเอกสารต้นทาง (Source-locked Policy)</AlertTitle>
          <AlertDescription className="text-sm">
            PO จะสร้างได้จาก <b>สัญญา</b> หรือ <b>ใบเสนอราคา</b> เท่านั้น เพื่อให้ข้อมูลเชื่อมต่อถึงบัญชี/ใบแจ้งหนี้ได้ต่อเนื่อง และป้องกัน PO ลอยที่ไม่อ้างอิงเอกสารต้นทาง
          </AlertDescription>
        </Alert>

        {/* 3. Action Bar */}
        <DocumentListFilterBar
          idPrefix="customer-po"
          searchValue={searchTerm}
          onSearchChange={setSearchTerm}
          searchPlaceholder="ค้นหาเลขที่ PO หรือ ชื่อโครงการ..."
          searchAriaLabel="ค้นหา Customer PO"
          yearCe={yearFilterCe}
          monthScope={monthScope}
          yearOptionsCe={yearOptionsCe}
          onYearCeChange={setYearFilterCe}
          onMonthScopeChange={setMonthScope}
          extraFilters={
            <DocumentStatusFilterSelect
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as 'all' | PurchaseOrder['status'])}
              options={[
                { value: 'pending', label: 'PENDING' },
                { value: 'active', label: 'ACTIVE' },
                { value: 'closed', label: 'CLOSED' },
              ]}
            />
          }
          actions={
            <>
              <Button type="button" variant="outline" className="h-11 gap-2" onClick={() => setPrintDialogOpen(true)}>
                <Printer className="h-4 w-4" /> พิมพ์รายการ
              </Button>
              <Dialog open={canCreatePO && isCreateOpen} onOpenChange={setIsCreateOpen}>
                <DialogTrigger asChild>
                  <Button className="gap-2 h-11 px-6 bg-primary shadow-md text-base font-bold" disabled={!canCreatePO}>
                    <Plus className="h-5 w-5" /> สร้าง Customer PO ใหม่ (New PO)
                  </Button>
                </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto grid-cols-1">
              <div className="flex min-w-0 flex-col gap-4">
              <DialogHeader>
                <DialogTitle>ลงทะเบียนใบสั่งซื้อใหม่ (New Customer PO Registration)</DialogTitle>
                <DialogDescription>เลือกบริษัทคู่ค้าและสัญญาหลักที่เกี่ยวข้องเพื่อทำการจองโควต้าพนักงาน</DialogDescription>
              </DialogHeader>
              <Alert className="w-full">
                <Info className="h-4 w-4" />
                <AlertDescription>
                  PO ออกได้จาก <b>สัญญา</b> หรือ <b>ใบเสนอราคา</b> เท่านั้น ถ้าลูกค้ามีสัญญา Active อยู่แล้ว ให้สร้างจากสัญญาโดยตรง
                  หากยังไม่มีสัญญา ต้องมีใบเสนอราคาก่อนจึงจะเปิด PO ได้
                </AlertDescription>
              </Alert>
              <div className="grid grid-cols-2 gap-4 py-4">
                <div className="grid gap-2 col-span-2">
                  <Label>หัวข้อใบสั่งซื้อ (PO Subject/Title)</Label>
                  <Input value={newPO.title || ''} onChange={e => setNewPO({...newPO, title: e.target.value})} placeholder="เช่น โครงการบำรุงรักษา Shutdown ประจำปี 2024" />
                </div>
                <div className="grid gap-2">
                  <Label>เลขที่อ้างอิงภายใน (Internal PO Code)</Label>
                  <Input 
                    value={newPO.poCode} 
                    disabled 
                    className="bg-muted font-mono font-bold text-primary" 
                  />
                  <p className="text-[10px] text-muted-foreground italic">* ระบบจะรันเลขที่จริงให้อัตโนมัติเมื่อกดบันทึก</p>
                </div>
                <div className="grid gap-2">
                  <Label>ชื่อโครงการเฉพาะทาง (Project Name)</Label>
                  <Input value={newPO.projectName || ''} onChange={e => setNewPO({...newPO, projectName: e.target.value})} />
                </div>
                <div className="grid gap-2">
                  <Label>เลขที่เอกสาร PO ของลูกค้า (External PO No.)</Label>
                  <Input
                    value={newPO.customerPONumber || ''}
                    onChange={e => setNewPO({...newPO, customerPONumber: e.target.value})}
                    placeholder="เช่น PO-CLIENT-2026-00123"
                  />
                </div>
                <div className="grid gap-2">
                  <Label>วันที่ออก PO ของลูกค้า (Customer PO issue date)</Label>
                  <DatePickerThaiBE
                    value={newPO.customerPoIssueDate ?? Date.now()}
                    onChange={(ms) => setNewPO({ ...newPO, customerPoIssueDate: ms })}
                  />
                  <p className="text-[10px] text-muted-foreground">
                    ระยะเวลาปฏิบัติงานในระบบจะดึงจากสัญญาหลักหรือใบเสนอราคาที่เลือกอัตโนมัติ
                  </p>
                </div>
                <div className="grid gap-2">
                  <Label>แหล่งที่มาเอกสาร (PO Source)</Label>
                  <Select
                    onValueChange={(v: 'contract' | 'quotation') =>
                      setNewPO({
                        ...newPO,
                        poType: v,
                        contractId: '',
                        quotationId: '',
                        customerId: '',
                        serviceAgreementNo: '',
                        poWorkMode: newPO.poWorkMode ?? 'OFFSHORE',
                      })
                    }
                    value={(newPO.poType as any) || 'contract'}
                  >
                    <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="contract">ตามสัญญาหลัก (Contract-based)</SelectItem>
                      <SelectItem value="quotation">ตามใบเสนอราคา (Quotation-based)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label>อ้างอิงสัญญาหลัก</Label>
                  <Select
                    onValueChange={v => setNewPO({ ...newPO, contractId: v })}
                    value={newPO.contractId || ''}
                    disabled={newPO.poType !== 'contract'}
                  >
                    <SelectTrigger className="h-11"><SelectValue placeholder="เลือกสัญญาหลักที่ Active..." /></SelectTrigger>
                    <SelectContent>
                      {activeContracts?.map(c => (
                        <SelectItem key={c.id} value={c.id}>{c.contractNumber} - {c.title}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {newPO.poType === 'contract' && (
                    <>
                      <Label className="text-muted-foreground pt-1">Service agreement No. (จากสัญญา)</Label>
                      <Input
                        readOnly
                        className="bg-muted font-mono text-sm h-10"
                        value={(activeContracts?.find((c) => c.id === newPO.contractId)?.serviceAgreementNo ?? '').trim()}
                        placeholder={newPO.contractId ? '— ยังไม่ระบุในสัญญาหลัก —' : 'เลือกสัญญาหลักก่อน'}
                      />
                    </>
                  )}
                </div>
                {newPO.poType === 'contract' && (
                  <div className="grid gap-2 col-span-2">
                    <Label>โหมดงาน PO (Onshore / Offshore)</Label>
                    <Select
                      value={newPO.poWorkMode ?? 'OFFSHORE'}
                      onValueChange={(v) => setNewPO({ ...newPO, poWorkMode: v as JobMode })}
                    >
                      <SelectTrigger className="h-11">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="OFFSHORE">Offshore (ค่าเริ่มต้น)</SelectItem>
                        <SelectItem value="ONSHORE">Onshore</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      ใช้รวมกลุ่มเอกสาร PO Active ต่อลูกค้า — เอกสารเก่าในระบบถือเป็น Offshore
                    </p>
                  </div>
                )}
                <div className="grid gap-2">
                  <Label>อ้างอิงใบเสนอราคา</Label>
                  <Select
                    onValueChange={v => setNewPO({...newPO, quotationId: v})}
                    value={newPO.quotationId || ''}
                    disabled={newPO.poType !== 'quotation'}
                  >
                    <SelectTrigger className="h-11"><SelectValue placeholder="เลือกใบเสนอราคาที่ sent/accepted..." /></SelectTrigger>
                    <SelectContent>
                      {eligibleQuotations?.map(q => (
                        <SelectItem key={q.id} value={q.id}>{q.quotationNo} - {q.projectTitle}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2 col-span-2">
                  <Label>ลูกค้า (Customer)</Label>
                  <Input
                    disabled
                    value={customers?.find((c) => c.id === newPO.customerId)?.name || 'ระบบจะดึงจากเอกสารต้นทางอัตโนมัติ'}
                  />
                </div>
                <div className="grid gap-2 col-span-2">
                  <Label>รายละเอียดเพิ่มเติม</Label>
                  <Textarea value={newPO.description || ''} onChange={e => setNewPO({...newPO, description: e.target.value})} />
                </div>
              </div>
              <DialogFooter className="w-full sm:justify-end">
                <Button variant="outline" onClick={() => setIsCreateOpen(false)} disabled={isCreating}>ยกเลิก</Button>
                <Button
                  onClick={handleCreate}
                  className="bg-primary font-bold"
                  disabled={
                    isCreating
                    || !newPO.title
                    || !newPO.customerId
                    || (newPO.poType === 'contract' && !newPO.contractId)
                    || (newPO.poType === 'quotation' && !newPO.quotationId)
                  }
                >
                  {isCreating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  ยืนยันและไปจัดการรายการโควต้า (Confirm)
                </Button>
              </DialogFooter>
              </div>
            </DialogContent>
          </Dialog>
            </>
          }
        />

        {isPOLoading ? (
          <Card className="shadow-lg border-none overflow-hidden">
            <CardContent className="py-20 text-center text-muted-foreground italic animate-pulse">
              กำลังโหลดข้อมูลใบสั่งซื้อ (Loading Customer POs)...
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="shadow-lg border-none overflow-hidden">
              <CardHeader className="pb-2">
                <CardTitle className="text-lg flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  1. สร้างจากสัญญา
                  <span className="text-sm font-normal text-muted-foreground">({contractPos.length})</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {renderPoTable(contractPos, 'ไม่พบ PO จากสัญญาในช่วงที่กรอง')}
              </CardContent>
            </Card>
            <Card className="shadow-lg border-none overflow-hidden">
              <CardHeader className="pb-2">
                <CardTitle className="text-lg flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  2. สร้างจากใบเสนอราคา
                  <span className="text-sm font-normal text-muted-foreground">({quotationPos.length})</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {renderPoTable(quotationPos, 'ไม่พบ PO จากใบเสนอราคาในช่วงที่กรอง')}
              </CardContent>
            </Card>
          </>
        )}

        <Dialog open={printDialogOpen} onOpenChange={setPrintDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>พิมพ์รายการใบสั่งซื้อลูกค้า</DialogTitle>
              <DialogDescription>
                เลือกพิมพ์ตามเดือนที่ตั้งไว้ หรือพิมพ์ทุกรายการในชุดข้อมูลล่าสุด (สูงสุด 500 รายการต่อส่วน)
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="rounded-md border bg-muted/30 p-3 space-y-1">
                <p className="font-semibold text-xs uppercase text-muted-foreground">ตัวกรองปัจจุบัน</p>
                <ul className="list-disc list-inside text-xs text-muted-foreground">
                  <li>{describeYearMonthScopeFilter(yearFilterCe, monthScope)}</li>
                  {statusFilter !== 'all' ? <li>สถานะ: {statusFilter.toUpperCase()}</li> : null}
                  {searchTerm.trim() ? <li>ค้นหา: {searchTerm.trim()}</li> : null}
                </ul>
                <p className="text-xs font-medium pt-1">
                  จะพิมพ์ {filteredPos.length} รายการ (สัญญา {contractPos.length} · ใบเสนอราคา {quotationPos.length})
                </p>
              </div>
              <p className="text-xs text-muted-foreground">ข้อมูลทั้งหมดในระบบ: {visiblePos.length} รายการ</p>
            </div>
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                disabled={printBusy}
                onClick={() => void runPoListPrint('all')}
              >
                {printBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                พิมพ์ทั้งหมด
              </Button>
              <Button
                type="button"
                className="w-full sm:w-auto"
                disabled={printBusy}
                onClick={() => void runPoListPrint('filtered')}
              >
                {printBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                พิมพ์ตามตัวกรอง
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 5. Next-Step Guidance */}
        <Card className="bg-primary/5 border-primary/10 border-dashed">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2 text-primary font-bold">
              <Info className="h-5 w-5" /> แนวทางปฏิบัติถัดไป (Workflow Guidance)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="flex items-start gap-3 p-4 bg-white rounded-md border shadow-sm">
                <div className="bg-primary/10 p-2 rounded text-primary font-bold">1</div>
                <div>
                  <p className="font-bold">โควต้า PO และชุด PO Active</p>
                  <p className="text-muted-foreground text-xs">
                    สายสัญญา: กำหนดโควต้าตามบรรทัด PO — ระบบรวบรวมเป็น{' '}
                    <strong>PO Active</strong> ต่อลูกค้าและ Onshore/Offshore — ใช้เป็นหน่วยเดียวกันสำหรับโควต้าที่ยังเปิดอยู่
                    สายใบเสนอราคา: ขายครั้งเดียวจบ (ไม่ผ่าน PO Active แบบสายสัญญา) — เรียกเก็บผ่าน «รายการใบแจ้งหนี้» ก่อนใบกำกับภาษี
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-4 bg-white rounded-md border shadow-sm">
                <div className="bg-primary/10 p-2 rounded text-primary font-bold">2</div>
                <div>
                  <p className="font-bold">มอบหมาย → Mobilization → Timesheet</p>
                  <p className="text-muted-foreground text-xs">
                    จาก <strong>คิวเติมโควต้า (PO Active)</strong> ไปมอบหมายคนตามชุดโควต้า — Mobilization แล้วลงเวลา — สรุปรายเดือน ส่งอนุมัติ ใบแจ้งหนี้ / payroll ตามลำดับงาน
                    (เมนู Waves / Assignments ยังอยู่ภายใต้ Operations หากต้องใช้เส้นทางเดิม)
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
          <CardFooter className="pt-0 justify-end gap-2 flex-wrap">
            <Button variant="link" className="gap-2 text-primary font-bold" asChild>
              <Link href="/po-active-quota-queue">
                ไปยังคิวเติมโควต้า (PO Active) <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    </AppShell>
  );
}

export default function CustomerPOsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">
          กำลังโหลดหน้าใบสั่งซื้อ…
        </div>
      }
    >
      <CustomerPOsPageContent />
    </Suspense>
  );
}
