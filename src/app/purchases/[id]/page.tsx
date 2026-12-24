'use client';

import { useState, use, useMemo, useEffect } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  ArrowLeft,
  Plus,
  Trash2,
  PackageSearch,
  CheckCircle2,
  Loader2,
  Calculator,
  Printer,
  Send,
  XCircle,
  RotateCcw,
  PackageCheck,
  Pencil,
} from 'lucide-react';
import { useFirestore, useDoc, useMemoFirebase, useCollection } from '@/firebase';
import { doc, collection, updateDoc, deleteField } from 'firebase/firestore';
import { roundMoney2, supplierWithholdingOnMilestone } from '@/lib/ops/purchase-payment-milestones';
import {
  SUPPLIER_WHT_CATEGORY_OPTIONS,
  inferSupplierWhtCategoryFromRate,
  isSupplierWithholdingCategory,
  supplierWhtCategoryDefaultRate,
  supplierWhtCategoryLabel,
  type SupplierWithholdingCategory,
} from '@/lib/ops/supplier-wht-category';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  buildPurchaseOrderPrintHtml,
  openStandardPrintWindow,
  sanitizePrintFileBaseName,
} from '@/lib/documents/standard-document-print';
import { useDocumentPrintLocale } from '@/hooks/use-document-print-locale';
import { DocumentPrintLocaleToggle } from '@/components/documents/document-print-locale-toggle';
import { updateDocumentNonBlocking, addDocumentNonBlocking, deleteDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import {
  Purchase,
  PurchaseRequest,
  PurchaseLine,
  PurchasePaymentMilestone,
  PurchaseStatus,
  User,
  Vendor,
  StoreItem,
  formatStoreItemLabel,
} from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAppUser } from '@/hooks/use-app-user';
import { canView, canEdit, canDelete, canApprovePurchaseAsManager } from '@/lib/permissions';
import { salesOfficerCanAccessDocument } from '@/lib/documents/own-created-list';
import { Switch } from '@/components/ui/switch';
import { computePurchaseTotalsFromLines, sumLineAmounts } from '@/lib/purchase/pr-totals';
import { PurchaseCancellationPanel } from '@/components/purchases/purchase-cancellation-panel';
import { PrintMarksDialog, type PrintMarksCopy } from '@/components/documents/print-marks-dialog';
import { usePersistedPrintMarks } from '@/components/documents/use-persisted-print-marks';
import { useResolvedUserSignature, useUserSignatureState } from '@/components/documents/use-user-signature-url';
import { loadDocumentPrintImages } from '@/lib/storage/print-signature-image';
import { isPurchaseRequestApproved, resolvePurchaseOpsApprover } from '@/lib/purchases/purchase-approver';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function statusLabelTh(status: PurchaseStatus): string {
  const m: Record<string, string> = {
    DRAFT: 'ฉบับร่าง',
    PENDING_APPROVAL: 'รออนุมัติ',
    RETURNED_FOR_REVISION: 'ส่งกลับแก้ไข',
    APPROVED: 'อนุมัติแล้ว',
    REJECTED: 'ไม่อนุมัติ',
    ISSUED: 'ออกใบสั่งแล้ว',
    COMPLETED: 'เสร็จสิ้น',
    PENDING_CANCELLATION: 'รอยกเลิก',
    CANCELLED: 'ยกเลิก',
  };
  return m[status] || status;
}

function canEditLinesStatus(status: PurchaseStatus): boolean {
  return status === 'DRAFT' || status === 'RETURNED_FOR_REVISION';
}

/** หลังอนุมัติ / ส่งคู่ค้าแล้ว — เปิดโหมดแก้ไขด้วยปุ่ม (ไม่ต้องย้อนสถานะเป็นร่าง) */
function canPostApprovalEdit(status: PurchaseStatus): boolean {
  return status === 'APPROVED' || status === 'ISSUED';
}

function approvalStatusPillClass(status: PurchaseStatus): string {
  switch (status) {
    case 'APPROVED':
    case 'ISSUED':
    case 'COMPLETED':
      return 'bg-green-600 text-white border-transparent hover:bg-green-600';
    case 'REJECTED':
    case 'CANCELLED':
      return 'bg-red-600 text-white border-transparent hover:bg-red-600';
    case 'PENDING_APPROVAL':
    case 'PENDING_CANCELLATION':
      return 'bg-amber-500 text-white border-transparent hover:bg-amber-500';
    case 'RETURNED_FOR_REVISION':
      return 'bg-orange-500 text-white border-transparent hover:bg-orange-500';
    default:
      return 'bg-slate-600 text-white border-transparent hover:bg-slate-600';
  }
}

export default function PurchaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const canViewPurchases = useMemo(() => canView(currentUser, 'purchases'), [currentUser]);
  const canEditPurchases = useMemo(() => canEdit(currentUser, 'purchases'), [currentUser]);
  const canDeletePurchases = useMemo(() => canDelete(currentUser, 'purchases'), [currentUser]);
  const canApprove = useMemo(() => canApprovePurchaseAsManager(currentUser), [currentUser]);
  const purchaseRef = useMemoFirebase(
    () => (firestore && canViewPurchases ? doc(firestore, 'purchases', id) : null),
    [firestore, id, canViewPurchases]
  );
  const { data: purchase, isLoading: isPurchaseLoading } = useDoc<Purchase>(purchaseRef as any);

  const prRef = useMemoFirebase(
    () =>
      firestore && canViewPurchases && purchase?.purchaseRequestId
        ? doc(firestore, 'purchase_requests', purchase.purchaseRequestId)
        : null,
    [firestore, canViewPurchases, purchase?.purchaseRequestId]
  );
  const { data: linkedPr, isLoading: isLinkedPrLoading } = useDoc<PurchaseRequest>(prRef as any);

  const hasPurchaseRequisition = Boolean(purchase?.purchaseRequestId);

  /**
   * ผู้อนุมัติทางธุรกิจ: PO อ้าง PR = ผู้จัดการที่อนุมัติ PR ในหน้าอนุมัติ
   * ไม่ใช่ผู้ที่กด「ยืนยัน PO」— เจ้าหน้าที่ผู้จัดทำอนุมัติเอกสารเองไม่ได้
   */
  const opsApprover = useMemo(
    () => resolvePurchaseOpsApprover(purchase, linkedPr),
    [purchase, linkedPr],
  );
  const displayOpsApproverName = opsApprover?.name || '';
  const opsApprovalDecidedAt = opsApprover?.decidedAt;

  /** PO อ้าง PR: ผู้ยืนยันรายละเอียด PO (ไม่ใช่ผู้อนุมัติ) — รายการเก่าเก็บไว้ในช่องผู้อนุมัติของ PO */
  const poConfirmation = (() => {
    if (!purchase?.purchaseRequestId?.trim()) return null;
    const legacy = purchase.poConfirmedAt == null;
    const at = legacy ? purchase.approvalDecidedAt : purchase.poConfirmedAt;
    const legacyName = purchase.approvalDecisionByName?.trim() || '';
    const name = legacy
      ? legacyName && legacyName !== displayOpsApproverName
        ? legacyName
        : ''
      : purchase.poConfirmedByName?.trim() || '';
    if (at == null && !name) return null;
    return { at, name };
  })();

  /** ลายเซ็นบนใบพิมพ์: ผู้จัดทำ = ผู้สร้าง PO · ผู้อนุมัติ = ผู้จัดการที่อนุมัติ (ไม่ต้องกดขอลายเซ็นซ้ำ) */
  const preparerSignature = useResolvedUserSignature(purchase?.createdByUid, purchase?.createdByName);
  const approverSignature = useUserSignatureState(opsApprover?.uid);
  const approvalSourceLoaded =
    !!purchase && purchase.id === id && (!purchase.purchaseRequestId?.trim() || !!linkedPr || purchase.poConfirmedAt != null);
  /** `undefined` = ยังโหลดข้อมูลผู้อนุมัติไม่เสร็จ — ยังไม่ล้างติ๊กที่จำไว้ */
  const approverSignatureReady: boolean | undefined = !approvalSourceLoaded
    ? undefined
    : !opsApprover?.uid
      ? false
      : approverSignature.loaded
        ? Boolean(approverSignature.url)
        : undefined;
  const {
    includePreparerSignature,
    setIncludePreparerSignature,
    includeAuthorizedSignature,
    setIncludeAuthorizedSignature,
    includeStamp,
    setIncludeStamp,
  } = usePersistedPrintMarks('purchases', id, approverSignatureReady);
  const [marksDialogOpen, setMarksDialogOpen] = useState(false);

  const linesQuery = useMemoFirebase(
    () => (firestore && canViewPurchases ? collection(firestore, 'purchases', id, 'lines') : null),
    [firestore, id, canViewPurchases]
  );
  const { data: lines } = useCollection<PurchaseLine>(linesQuery as any);

  const milestonesQuery = useMemoFirebase(
    () => (firestore && canViewPurchases ? collection(firestore, 'purchases', id, 'payment_milestones') : null),
    [firestore, id, canViewPurchases]
  );
  const { data: paymentMilestones } = useCollection<PurchasePaymentMilestone>(milestonesQuery as any);

  type CompanyDocumentProfile = {
    companyNameTh?: string;
    companyNameEn?: string;
    taxId?: string;
    phone?: string;
    email?: string;
    addressLine1?: string;
    addressLine2?: string;
    documentHeaderLogoUrl?: string;
    documentHeaderStampUrl?: string;
  };
  const companyProfileRef = useMemoFirebase(
    () => (firestore && canViewPurchases ? doc(firestore, 'system', 'company_profile') : null),
    [firestore, canViewPurchases]
  );
  const { data: companyProfile } = useDoc<CompanyDocumentProfile>(companyProfileRef as any);

  const { printLocale, setPrintLocale } = useDocumentPrintLocale();

  const vendorsQuery = useMemoFirebase(
    () => (firestore && canViewPurchases ? collection(firestore, 'vendors') : null),
    [firestore, canViewPurchases]
  );
  const { data: vendors } = useCollection<Vendor>(vendorsQuery as any);

  const storeItemsQuery = useMemoFirebase(
    () => (firestore && canViewPurchases ? collection(firestore, 'store_items') : null),
    [firestore, canViewPurchases]
  );
  const { data: storeItems } = useCollection<StoreItem>(storeItemsQuery as any);

  const vendor = vendors?.find((v) => v.id === purchase?.vendorId);

  const lineMode = purchase?.purchaseLineMode || 'SERVICE';

  const [isAddingLine, setIsAddingLine] = useState(false);
  const [newLine, setNewLine] = useState<Partial<PurchaseLine>>({
    itemDescription: '',
    quantity: 1,
    unitPrice: 0,
  });
  const [selectedStoreItemId, setSelectedStoreItemId] = useState<string>('');
  const [managerComment, setManagerComment] = useState('');
  const [whtEnabled, setWhtEnabled] = useState(false);
  const [whtCategory, setWhtCategory] = useState<SupplierWithholdingCategory>('SERVICE');
  const [whtRateInput, setWhtRateInput] = useState('3');
  const [whtSaving, setWhtSaving] = useState(false);
  const [discountInput, setDiscountInput] = useState('0');
  const [discountSaving, setDiscountSaving] = useState(false);
  /** โหมดแก้ไขหลังอนุมัติ / ISSUED — กดปุ่ม「แก้ไข」 */
  const [postApprovalEditing, setPostApprovalEditing] = useState(false);

  useEffect(() => {
    if (!purchase) return;
    setWhtEnabled(!!purchase.supplierWithholdingEnabled);
    const cat = purchase.supplierWithholdingCategory;
    if (isSupplierWithholdingCategory(cat)) {
      setWhtCategory(cat);
    } else if (purchase.supplierWithholdingEnabled) {
      setWhtCategory(inferSupplierWhtCategoryFromRate(Number(purchase.supplierWithholdingRatePercent) || 3));
    } else {
      setWhtCategory('SERVICE');
    }
    setWhtRateInput(String(purchase.supplierWithholdingRatePercent ?? 3));
    setDiscountInput(String(purchase.discountAmount ?? 0));
  }, [
    purchase?.id,
    purchase?.supplierWithholdingEnabled,
    purchase?.supplierWithholdingRatePercent,
    purchase?.supplierWithholdingCategory,
    purchase?.discountAmount,
  ]);

  useEffect(() => {
    if (!purchase || !canPostApprovalEdit(purchase.status)) {
      setPostApprovalEditing(false);
    }
  }, [purchase?.id, purchase?.status]);

  const draftOrReturnedEditable =
    !!purchase && canEditLinesStatus(purchase.status) && canEditPurchases;
  const postApprovalEditActive =
    !!purchase && canPostApprovalEdit(purchase.status) && canEditPurchases && postApprovalEditing;

  /**
   * รายการ:
   * - ฉบับร่าง/ส่งกลับแก้: PO ที่ไม่อ้าง PR แก้ได้ตามเดิม
   * - หลังอนุมัติ/ISSUED เมื่อกด「แก้ไข」: แก้ได้รวม PO ที่อ้าง PR
   */
  const linesEditable = Boolean(
    (draftOrReturnedEditable && !hasPurchaseRequisition) || postApprovalEditActive,
  );

  const fiscalTermsEditable = Boolean(
    (purchase &&
      (purchase.status === 'DRAFT' || purchase.status === 'RETURNED_FOR_REVISION') &&
      canEditPurchases) ||
      postApprovalEditActive,
  );

  const lineSumGross = useMemo(
    () => sumLineAmounts((lines ?? []).map((l) => ({ amount: Number(l.amount) || 0 }))),
    [lines],
  );

  /** ส่วนลด: ฉบับร่าง/อนุมัติ (PR) หรือหลังกดแก้ไขตอน APPROVED/ISSUED */
  const discountEditable = Boolean(
    !!purchase &&
      canEditPurchases &&
      (postApprovalEditActive ||
        (hasPurchaseRequisition &&
          (purchase.status === 'DRAFT' || purchase.status === 'APPROVED')) ||
        (!hasPurchaseRequisition &&
          (purchase.status === 'DRAFT' || purchase.status === 'RETURNED_FOR_REVISION'))),
  );

  const showPostApprovalEditButton = Boolean(
    purchase && canEditPurchases && canPostApprovalEdit(purchase.status),
  );

  const recalculateTotals = (currentLines: PurchaseLine[], discountAmount = purchase?.discountAmount ?? 0) => {
    if (!purchaseRef || !purchase) return;
    const lineSum = sumLineAmounts(currentLines.map((l) => ({ amount: Number(l.amount) || 0 })));
    const totals = computePurchaseTotalsFromLines(lineSum, purchase.vatTreatment, discountAmount);

    updateDoc(purchaseRef, {
      discountAmount: roundMoney2(Number(discountAmount) || 0),
      amountBeforeTax: totals.amountBeforeTax,
      vatAmount: totals.vatAmount,
      totalAmount: totals.totalAmount,
      updatedAt: Date.now(),
    });
  };

  const savePurchaseDiscount = async () => {
    if (!purchaseRef || !purchase || !discountEditable) return;
    const raw = String(discountInput).trim().replace(/,/g, '');
    const parsed = raw === '' || raw === '.' ? 0 : parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      toast({ variant: 'destructive', title: 'ส่วนลดไม่ถูกต้อง', description: 'ใส่ตัวเลขไม่ติดลบ' });
      return;
    }
    setDiscountSaving(true);
    try {
      const totals = computePurchaseTotalsFromLines(lineSumGross, purchase.vatTreatment, parsed);
      await updateDocumentNonBlocking(purchaseRef, {
        discountAmount: totals.discountAmount,
        amountBeforeTax: totals.amountBeforeTax,
        vatAmount: totals.vatAmount,
        totalAmount: totals.totalAmount,
        updatedAt: Date.now(),
      });
      setDiscountInput(String(totals.discountAmount));
      toast({ title: 'บันทึกส่วนลดแล้ว', description: 'ยอดก่อนภาษีและ VAT อัปเดตตามส่วนลด' });
    } finally {
      setDiscountSaving(false);
    }
  };

  const handleAddLine = async () => {
    if (!linesEditable) {
      toast({ variant: 'destructive', title: 'แก้ไขไม่ได้', description: 'สถานะเอกสารไม่อนุญาตให้แก้รายการ' });
      return;
    }
    if (!firestore) return;

    if (lineMode === 'INVENTORY') {
      const si = storeItems?.find((s) => s.id === selectedStoreItemId);
      if (!si) {
        toast({ variant: 'destructive', title: 'เลือกรายการคลัง', description: 'ถ้ายังไม่มีรายการ ให้ไปเพิ่มที่ทะเบียนคลังก่อน' });
        return;
      }
      if (!newLine.quantity || newLine.unitPrice == null) return;
      const desc = formatStoreItemLabel(si);
      const amount = Number(newLine.quantity) * Number(newLine.unitPrice);
      await addDocumentNonBlocking(collection(firestore, 'purchases', id, 'lines'), {
        itemDescription: desc,
        storeItemId: si.id,
        storeItemCode: si.itemCode,
        quantity: Number(newLine.quantity),
        unitPrice: Number(newLine.unitPrice),
        purchaseId: id,
        amount,
        createdAt: Date.now(),
      });
      recalculateTotals([
        ...(lines || []),
        {
          id: 'tmp',
          purchaseId: id,
          itemDescription: desc,
          storeItemId: si.id,
          storeItemCode: si.itemCode,
          quantity: Number(newLine.quantity),
          unitPrice: Number(newLine.unitPrice),
          amount,
          createdAt: Date.now(),
        },
      ]);
    } else {
      if (!newLine.itemDescription || !newLine.quantity || newLine.unitPrice == null) return;
      const amount = Number(newLine.quantity) * Number(newLine.unitPrice);
      await addDocumentNonBlocking(collection(firestore, 'purchases', id, 'lines'), {
        ...newLine,
        purchaseId: id,
        amount,
        createdAt: Date.now(),
      });
      recalculateTotals([...(lines || []), { ...newLine, amount } as PurchaseLine]);
    }

    setIsAddingLine(false);
    setNewLine({ itemDescription: '', quantity: 1, unitPrice: 0 });
    setSelectedStoreItemId('');
    toast({ title: 'เพิ่มรายการสำเร็จ' });
  };

  const handleDeleteLine = async (lineId: string) => {
    if (!linesEditable || !canDeletePurchases) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ไม่สามารถลบรายการในสถานะนี้' });
      return;
    }
    if (!firestore) return;
    await deleteDocumentNonBlocking(doc(firestore, 'purchases', id, 'lines', lineId));
    recalculateTotals(lines?.filter((l) => l.id !== lineId) || []);
    toast({ title: 'ลบรายการสำเร็จ' });
  };

  const validateBeforeFinalizePo = (forPrFlow: boolean) => {
    if (!lines?.length) {
      toast({
        variant: 'destructive',
        title: 'ไม่มีรายการ',
        description: forPrFlow ? 'เพิ่มรายการก่อนยืนยัน PO' : 'เพิ่มรายการก่อนส่งขออนุมัติ',
      });
      return false;
    }
    if (!purchase) return false;
    return true;
  };

  /** PO อ้าง PR: อนุมัติทางธุรกิจอยู่ที่ PR แล้ว — ฝ่ายคลัง/จัดซื้อยืนยันรายละเอียด PO เพื่อพิมพ์/ส่งคู่ค้า (ไม่ส่งรออนุมัติซ้ำ) */
  const confirmPoFromApprovedPr = async () => {
    if (!purchaseRef || !canEditPurchases || !purchase) return;
    if (!hasPurchaseRequisition) return;
    if (isLinkedPrLoading) {
      toast({ title: 'กรุณารอ', description: 'กำลังโหลดข้อมูล PR' });
      return;
    }
    if (purchase.purchaseRequestId && !linkedPr) {
      toast({ variant: 'destructive', title: 'ไม่พบ PR', description: 'ไม่สามารถอ่านเอกสาร PR ที่อ้างอิงได้' });
      return;
    }
    /** การอนุมัติทำได้ในหน้าอนุมัติ PR เท่านั้น — ผู้กดยืนยัน PO ไม่ใช่ผู้อนุมัติ */
    if (!isPurchaseRequestApproved(linkedPr)) {
      toast({
        variant: 'destructive',
        title: 'PR ยังไม่ได้รับอนุมัติ',
        description: 'ต้องให้ผู้จัดการอนุมัติ PR ในหน้าอนุมัติก่อน จึงจะยืนยัน PO ได้',
      });
      return;
    }
    if (!validateBeforeFinalizePo(true)) return;
    const now = Date.now();
    const prApproverName = linkedPr?.decidedByName?.trim() || '';
    const prApproverUid = linkedPr?.decidedByUid?.trim() || '';
    const confirmerName = currentUser?.displayName || currentUser?.email || '';
    const confirmerUid = currentUser?.id || '';
    try {
      await updateDocumentNonBlocking(purchaseRef, {
        status: 'APPROVED' as PurchaseStatus,
        /** ผู้อนุมัติ = ผู้จัดการที่อนุมัติ PR (เวลาอนุมัติของ PR) — ไม่บันทึกผู้กดยืนยัน PO เป็นผู้อนุมัติ */
        approvalDecidedAt: linkedPr?.decidedAt ?? now,
        approvalRequestedAt: deleteField(),
        approvalDecisionByUid: prApproverUid || deleteField(),
        approvalDecisionByName: prApproverName || deleteField(),
        approvalComment: 'อนุมัติทางธุรกิจตาม PR ที่อนุมัติแล้ว — ยืนยันรายละเอียด PO',
        poConfirmedAt: now,
        ...(confirmerUid ? { poConfirmedByUid: confirmerUid } : {}),
        ...(confirmerName ? { poConfirmedByName: confirmerName } : {}),
        updatedAt: now,
      });
      toast({ title: 'ยืนยัน PO แล้ว', description: 'สามารถพิมพ์และยืนยันส่งคู่ค้าได้' });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'บันทึกไม่สำเร็จ' });
    }
  };

  /** ใช้เฉพาะ PO เก่าหรือกรณีพิเศษที่ไม่อ้าง PR (ไม่กระทบรายการจาก PR) */
  const submitForApproval = async () => {
    if (!purchaseRef || !canEditPurchases || !purchase) return;
    if (hasPurchaseRequisition) {
      toast({
        variant: 'destructive',
        title: 'อนุมัติที่ PR แล้ว',
        description: 'ใบสั่งซื้อนี้อ้าง PR — ใช้ปุ่ม "ยืนยัน PO (อ้าง PR อนุมัติแล้ว)" แทนการส่งอนุมัติซ้ำ',
      });
      return;
    }
    if (!validateBeforeFinalizePo(false)) return;
    await updateDocumentNonBlocking(purchaseRef, {
      status: 'PENDING_APPROVAL' as PurchaseStatus,
      approvalRequestedAt: Date.now(),
      updatedAt: Date.now(),
    });
    toast({ title: 'ส่งขออนุมัติแล้ว', description: 'รอผู้จัดการปฏิบัติการพิจารณา' });
  };

  const managerDecision = async (
    decision: 'APPROVED' | 'REJECTED' | 'RETURNED_FOR_REVISION',
    extra?: { rejectionReason?: string }
  ) => {
    if (!purchaseRef || !canApprove) return;
    const name = currentUser?.displayName || currentUser?.email || '';
    await updateDocumentNonBlocking(purchaseRef, {
      status: decision,
      approvalDecidedAt: Date.now(),
      approvalDecisionByUid: currentUser?.id,
      approvalDecisionByName: name,
      approvalComment: managerComment || null,
      rejectionReason: decision === 'REJECTED' ? extra?.rejectionReason || managerComment || null : null,
      updatedAt: Date.now(),
    });
    setManagerComment('');
    toast({
      title: decision === 'APPROVED' ? 'อนุมัติแล้ว' : decision === 'REJECTED' ? 'ไม่อนุมัติ' : 'ส่งกลับแก้ไข',
    });
  };

  const confirmSentToVendor = async () => {
    if (!purchaseRef || !canEditPurchases || !currentUser) return;
    if (purchase?.status !== 'APPROVED') return;
    const name = currentUser.displayName || currentUser.email || '';
    await updateDocumentNonBlocking(purchaseRef, {
      status: 'ISSUED' as PurchaseStatus,
      issuedAt: Date.now(),
      issuedByUid: currentUser.id,
      issuedByName: name,
      updatedAt: Date.now(),
    });
    toast({ title: 'บันทึกแล้ว', description: 'ยืนยันว่าส่ง PO ให้คู่ค้าแล้ว — สถานะเป็น ISSUED' });
  };

  const canPrintPurchase =
    !!purchase &&
    ['APPROVED', 'ISSUED', 'COMPLETED'].includes(purchase.status) &&
    (purchase.approvalDecidedAt != null ||
      purchase.issuedAt != null ||
      (hasPurchaseRequisition && purchase.status === 'APPROVED'));

  const stampReady = Boolean((companyProfile?.documentHeaderStampUrl || '').trim());

  /** ใบสั่งซื้อไม่มีปุ่มขอลายเซ็น — ลายเซ็นผู้อนุมัติมาพร้อมการอนุมัติของผู้จัดการ */
  const printMarksCopy: PrintMarksCopy = {
    preparerLabel: 'ลายเซ็นผู้จัดทำ',
    authorizedLabel: 'ลายเซ็นผู้อนุมัติ',
    authorizedSlot: 'ช่องขวา',
    authorizedReadyNote: 'ลายเซ็นของผู้จัดการที่อนุมัติ',
    authorizedBlockedNote: !opsApprover
      ? 'ยังไม่มีผู้จัดการอนุมัติ — ยังติ๊กไม่ได้'
      : !opsApprover.uid
        ? 'ไม่พบบัญชีผู้อนุมัติในระบบ — ยังติ๊กไม่ได้'
        : approverSignatureReady === undefined
          ? 'กำลังโหลดลายเซ็น'
          : 'ผู้อนุมัติยังไม่มีลายเซ็นในโปรไฟล์ — ยังติ๊กไม่ได้',
    authorizedBlockedTip: !opsApprover
      ? 'ยังไม่มีผู้จัดการอนุมัติเอกสารนี้ — ลายเซ็นผู้อนุมัติจะมาเองเมื่อผู้จัดการกดอนุมัติในหน้าอนุมัติ ไม่ต้องกดขอลายเซ็น'
      : !opsApprover.uid
        ? 'เอกสารนี้บันทึกไว้เฉพาะชื่อผู้อนุมัติ ไม่มีบัญชีผู้ใช้ จึงดึงลายเซ็นมาแสดงไม่ได้'
        : approverSignatureReady === undefined
          ? 'กำลังโหลดลายเซ็นผู้อนุมัติ — ลองอีกครั้งในอีกสักครู่'
          : `${opsApprover.name || 'ผู้อนุมัติ'} ยังไม่ได้อัปโหลดลายเซ็นในโปรไฟล์ — ให้อัปโหลดที่หน้าจัดการผู้ใช้งาน แล้วจึงจะติ๊กได้ (ไม่ต้องกดขอลายเซ็น)`,
    stampPlacement: 'วางกึ่งกลางระหว่างผู้จัดทำกับผู้อนุมัติ',
    dialogDescription:
      'ตัวเลือกถูกจำไว้กับเอกสารนี้ ลายเซ็นผู้อนุมัติมาจากผู้จัดการที่อนุมัติ ไม่ต้องขอลายเซ็นซ้ำ — เลือกแสดงหรือไม่แสดงก็ได้',
  };

  const handlePrint = async () => {
    if (!purchase) return;
    if (!canPrintPurchase) {
      toast({
        variant: 'destructive',
        title: 'พิมพ์ไม่ได้',
        description: hasPurchaseRequisition
          ? 'ยืนยัน PO (อ้าง PR) ก่อน — หรือรออนุมัติหากเป็น PO แบบไม่อ้าง PR'
          : 'ต้องได้รับการอนุมัติจากผู้จัดการก่อน หรือยืนยันตามขั้นตอน',
      });
      return;
    }
    try {
      /** ใส่เฉพาะรูปที่ติ๊กไว้และมีไฟล์จริง — ไม่มีลายเซ็นในโปรไฟล์ = พิมพ์ช่องว่างให้เซ็นมือ */
      const withApprover = includeAuthorizedSignature && approverSignatureReady === true;
      const images = await loadDocumentPrintImages({
        includePreparer: includePreparerSignature && Boolean(preparerSignature.url),
        preparerUid: preparerSignature.uid,
        includeAuthorized: withApprover,
        signerUid: opsApprover?.uid,
        includeStamp: withApprover && includeStamp && stampReady,
      });
      const body = buildPurchaseOrderPrintHtml({
        company: companyProfile ?? undefined,
        purchase,
        vendor,
        lines: lines ?? [],
        milestones: paymentMilestones ?? [],
        linkedPurchaseRequest: linkedPr ?? undefined,
        printedAtMs: Date.now(),
        locale: printLocale,
        printMarks: {
          preparerSignatureImageUrl: images.preparer,
          authorizedSignatureImageUrl: images.authorized,
          stampImageUrl: images.stamp,
        },
      });
      if (
        !(await openStandardPrintWindow({
          windowTitle: purchase.purchaseNo || 'PO',
          bodyInnerHtml: body,
          htmlLang: printLocale,
        }))
      ) {
        toast({
          variant: 'destructive',
          title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
          description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
        });
      }
    } catch (e) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'พิมพ์ไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'เกิดข้อผิดพลาดขณะประกอบเอกสาร',
      });
    }
  };

  const saveSupplierWithholding = async () => {
    if (!purchaseRef || !canEditPurchases || !purchase) return;
    if (
      purchase.status !== 'DRAFT' &&
      purchase.status !== 'RETURNED_FOR_REVISION' &&
      !(canPostApprovalEdit(purchase.status) && postApprovalEditing)
    ) {
      return;
    }
    const r = parseFloat(String(whtRateInput).replace(',', '.'));
    if (!Number.isFinite(r) || r < 0 || r > 100) {
      toast({ variant: 'destructive', title: 'อัตราไม่ถูกต้อง', description: 'ใส่ตัวเลข 0–100 (เช่น 3 สำหรับ 3%)' });
      return;
    }
    setWhtSaving(true);
    try {
      await updateDocumentNonBlocking(purchaseRef, {
        supplierWithholdingEnabled: whtEnabled,
        supplierWithholdingRatePercent: whtEnabled ? r : null,
        supplierWithholdingCategory: whtEnabled ? whtCategory : null,
        updatedAt: Date.now(),
      });
      toast({ title: 'บันทึกการตั้งค่าหัก ณ ที่จ่ายแล้ว' });
    } finally {
      setWhtSaving(false);
    }
  };

  const canPrintWithholdingSummary =
    !!purchase &&
    lineMode === 'SERVICE' &&
    !!purchase.supplierWithholdingEnabled &&
    (Number(purchase.supplierWithholdingRatePercent) || 0) > 0 &&
    (purchase.totalAmount ?? 0) > 0;

  const handlePrintSupplierWithholding = () => {
    if (!purchase) return;
    if (!purchase.supplierWithholdingEnabled) {
      toast({ variant: 'destructive', title: 'ยังไม่เปิดใช้หัก ณ ที่จ่าย' });
      return;
    }
    const rate = Number(purchase.supplierWithholdingRatePercent) || 0;
    if (rate <= 0) {
      toast({ variant: 'destructive', title: 'กำหนดอัตราหัก ณ ที่จ่ายก่อน' });
      return;
    }
    const grossPo = roundMoney2(Number(purchase.totalAmount) || 0);
    const { wht, netPaid: net, baseBeforeVat } = supplierWithholdingOnMilestone(grossPo, rate, purchase);
    const w = window.open('', '_blank');
    if (!w) {
      toast({ variant: 'destructive', title: 'เปิดหน้าต่างพิมพ์ไม่ได้', description: 'อนุญาตป๊อปอัปในเบราว์เซอร์' });
      return;
    }
    const rows = `<tr>
      <td style="padding:6px;border:1px solid #ccc">1</td>
      <td style="padding:6px;border:1px solid #ccc">${escapeHtml('ยอดตามใบสั่งซื้อ (รวมภาษีมูลค่าเพิ่ม)')}</td>
      <td style="padding:6px;border:1px solid #ccc;text-align:right">${grossPo.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="padding:6px;border:1px solid #ccc;text-align:right">${wht.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="padding:6px;border:1px solid #ccc;text-align:right;font-weight:bold">${net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
    </tr>`;
    const totalBase = grossPo;
    const totalWht = wht;
    const totalNet = net;
    const vn = vendor?.vendorName || '—';
    const titleBase = sanitizePrintFileBaseName(`PO-WHT-summary-${purchase.purchaseNo || 'PO'}`);
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(titleBase)}</title>
  <style>body{font-family:system-ui,sans-serif;padding:24px;max-width:900px;margin:0 auto} table{border-collapse:collapse;width:100%;margin-top:16px} th{background:#f3f4f6;text-align:left;padding:8px;border:1px solid #ccc}</style></head><body>
  <h1>สรุปหัก ณ ที่จ่าย — ผู้รับเงิน (คู่ค้า)</h1>
  <p><strong>เลขที่ PO:</strong> ${escapeHtml(purchase.purchaseNo)} &nbsp;|&nbsp; <strong>คู่ค้า:</strong> ${escapeHtml(vn)}</p>
  <p><strong>อัตราหัก ณ ที่จ่าย:</strong> ${rate}% (ฐานคำนวณ = ส่วนยอดก่อนภาษีมูลค่าเพิ่มตามสัดส่วนยอดสุทธิ PO — สุทธิจ่าย = ยอดรวม VAT − หัก ณ ที่จ่าย; การแบ่งงวดจ่ายทำในเอกสารรับวางบิล ไม่ระบุใน PO)</p>
  <table>
    <thead><tr>
      <th>งวด</th><th>รายละเอียด</th><th style="text-align:right">ฐานจ่าย (บาท)</th><th style="text-align:right">หัก ณ ที่จ่าย (บาท)</th><th style="text-align:right">สุทธิจ่าย (บาท)</th>
    </tr></thead>
    <tbody>${rows}
    <tr style="font-weight:bold;background:#fafafa">
      <td colspan="2" style="padding:8px;border:1px solid #ccc">รวม</td>
      <td style="padding:8px;border:1px solid #ccc;text-align:right">${totalBase.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="padding:8px;border:1px solid #ccc;text-align:right">${totalWht.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="padding:8px;border:1px solid #ccc;text-align:right">${totalNet.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
    </tr>
    </tbody>
  </table>
  <p style="margin-top:24px;font-size:12px;color:#666">เอกสารสำหรับแผนกบัญชีและแผนกจัดซื้อ/สโตร์ — ตรวจสอบประเภทเงินได้รับและอัตราตามประกาศกรมสรรพากร</p>
  </body></html>`);
    w.document.close();
    w.document.title = titleBase;
    w.focus();
    w.print();
  };

  if (userLoading) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-background">
        <Loader2 className="h-12 w-12 animate-spin text-primary" aria-label="กำลังโหลด" />
      </div>
    );
  }
  if (!currentUser) {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center gap-4 px-4 text-center bg-background">
        <p className="text-muted-foreground max-w-md">
          ยังโหลดโปรไฟล์ผู้ใช้ไม่สำเร็จ — ลองรีเฟรชหรือเข้าสู่ระบบใหม่
        </p>
        <Button type="button" variant="outline" onClick={() => router.push('/purchases')}>
          กลับรายการซื้อ
        </Button>
      </div>
    );
  }
  if (!canViewPurchases) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงเมนูนี้</div>
      </AppShell>
    );
  }
  if (isPurchaseLoading || !purchase) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-12 w-12 text-primary animate-spin" />
      </div>
    );
  }
  if (purchase.purchaseRequestId && isLinkedPrLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-12 w-12 text-primary animate-spin" />
      </div>
    );
  }
  if (
    !salesOfficerCanAccessDocument(
      currentUser,
      purchase.purchaseRequestId ? linkedPr : purchase,
    )
  ) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">
          คุณไม่มีสิทธิ์เข้าถึงเอกสารนี้
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="max-w-[1600px] mx-auto space-y-6">
        <div className="flex items-center justify-between print:hidden">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => router.push('/purchases')}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">รายละเอียดการสั่งซื้อ</h1>
              <div className="text-sm text-muted-foreground flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-primary">{purchase.purchaseNo}</span>
                <Separator orientation="vertical" className="h-3" />
                <span>คู่ค้า: {vendor?.vendorName || '...'}</span>
                <Separator orientation="vertical" className="h-3" />
                <span>
                  แบบรายการ:{' '}
                  {lineMode === 'INVENTORY' ? 'เลือกจากคลัง' : 'สั่งจ้าง / คีย์มือ'}
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <Badge
              variant="outline"
              className="py-1.5 px-4 font-bold border-primary/20 bg-primary/5 text-primary lg:hidden"
            >
              {statusLabelTh(purchase.status)}
            </Badge>
            {showPostApprovalEditButton && (
              <Button
                type="button"
                variant={postApprovalEditing ? 'secondary' : 'outline'}
                className="font-bold gap-2"
                onClick={() => setPostApprovalEditing((v) => !v)}
              >
                <Pencil className="h-4 w-4" />
                {postApprovalEditing ? 'ปิดโหมดแก้ไข' : 'แก้ไข'}
              </Button>
            )}
            {canPrintPurchase && (
              <>
                <DocumentPrintLocaleToggle printLocale={printLocale} setPrintLocale={setPrintLocale} showLabel />
                <Button variant="outline" className="font-bold gap-2" onClick={() => setMarksDialogOpen(true)}>
                  <Printer className="h-4 w-4" /> พิมพ์เอกสาร
                </Button>
              </>
            )}
            {canPrintWithholdingSummary && (
              <Button variant="secondary" className="font-bold gap-2" onClick={handlePrintSupplierWithholding}>
                <Printer className="h-4 w-4" /> พิมพ์สรุปหัก ณ ที่จ่าย
              </Button>
            )}
          </div>
        </div>

        <PrintMarksDialog
          open={marksDialogOpen}
          onOpenChange={setMarksDialogOpen}
          includePreparerSignature={includePreparerSignature}
          includeAuthorizedSignature={includeAuthorizedSignature}
          includeStamp={includeStamp}
          onPreparerSignature={setIncludePreparerSignature}
          onAuthorizedSignature={setIncludeAuthorizedSignature}
          onStamp={setIncludeStamp}
          preparerReady={Boolean(preparerSignature.url)}
          preparerName={purchase.createdByName}
          authorizedReady={approverSignatureReady === true}
          authorizedName={displayOpsApproverName}
          stampReady={stampReady}
          copy={printMarksCopy}
          onConfirm={() => {
            setMarksDialogOpen(false);
            void handlePrint();
          }}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* โซนซ้าย: รายการ + สรุปยอด + หัก ณ ที่จ่าย (การชำระผ่านใบรับวางบิล — ไม่จัดการใน PO) */}
          <div className="order-2 lg:order-1 lg:col-span-7 space-y-6 w-full min-w-0">
            {postApprovalEditActive ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-950 print:hidden">
                <p className="font-semibold">โหมดแก้ไข — สถานะยังเป็น「{statusLabelTh(purchase.status)}」</p>
                <p className="text-xs mt-1 text-amber-900/90">
                  แก้รายการ ส่วนลด และหัก ณ ที่จ่ายได้โดยตรง · กด「ปิดโหมดแก้ไข」เมื่อเสร็จ
                </p>
              </div>
            ) : null}
            <Card className="shadow-md">
              <CardHeader className="flex flex-row items-center justify-between border-b pb-4">
                <div>
                  <CardTitle className="text-lg">รายการสินค้า / บริการ</CardTitle>
                  <CardDescription>
                    {hasPurchaseRequisition ? (
                      <>
                        {postApprovalEditActive ? (
                          <>โหมดแก้ไข — แก้รายการใน PO ได้โดยตรง (อ้างอิงจาก PR)</>
                        ) : (
                          <>
                            รายการมาจาก PR ที่อนุมัติแล้ว — กด「แก้ไข」ด้านบนหากต้องการปรับใน PO
                          </>
                        )}
                        {linkedPr?.requestNo ? (
                          <>
                            {' '}
                            ·{' '}
                            <Link className="text-primary underline font-medium" href={`/store/purchase-requests/${purchase.purchaseRequestId}`}>
                              {linkedPr.requestNo}
                            </Link>
                          </>
                        ) : null}
                      </>
                    ) : lineMode === 'INVENTORY' ? (
                      'เลือกจากทะเบียนคลัง — ถ้ายังไม่มีรายการให้ไปเพิ่มที่คลังก่อน'
                    ) : (
                      'สั่งจ้างหรือระบุรายการด้วยตนเอง'
                    )}
                  </CardDescription>
                </div>
                {linesEditable && (
                  <Dialog open={isAddingLine} onOpenChange={setIsAddingLine}>
                    <DialogTrigger asChild>
                      <Button className="bg-primary font-bold">
                        <Plus className="h-4 w-4 mr-2" /> เพิ่มรายการ
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-lg">
                      <DialogHeader>
                        <DialogTitle>เพิ่มรายการ</DialogTitle>
                      </DialogHeader>
                      {lineMode === 'INVENTORY' ? (
                        <div className="grid gap-4 py-4">
                          <div className="space-y-2">
                            <Label>รายการจากคลัง</Label>
                            <Select value={selectedStoreItemId} onValueChange={setSelectedStoreItemId}>
                              <SelectTrigger>
                                <SelectValue placeholder="เลือกรายการ..." />
                              </SelectTrigger>
                              <SelectContent className="max-h-72">
                                {(storeItems || [])
                                  .filter((i) => i.active !== false)
                                  .map((i) => (
                                    <SelectItem key={i.id} value={i.id}>
                                      {formatStoreItemLabel(i)} ({i.itemCode})
                                    </SelectItem>
                                  ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>จำนวน</Label>
                              <Input
                                type="number"
                                value={newLine.quantity}
                                onChange={(e) => setNewLine({ ...newLine, quantity: parseFloat(e.target.value) })}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>ราคาต่อหน่วย</Label>
                              <Input
                                type="number"
                                value={newLine.unitPrice}
                                onChange={(e) => setNewLine({ ...newLine, unitPrice: parseFloat(e.target.value) })}
                              />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="grid gap-4 py-4">
                          <div className="space-y-2">
                            <Label>รายละเอียด</Label>
                            <Input
                              value={newLine.itemDescription}
                              onChange={(e) => setNewLine({ ...newLine, itemDescription: e.target.value })}
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>จำนวน</Label>
                              <Input
                                type="number"
                                value={newLine.quantity}
                                onChange={(e) => setNewLine({ ...newLine, quantity: parseFloat(e.target.value) })}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>ราคาต่อหน่วย</Label>
                              <Input
                                type="number"
                                value={newLine.unitPrice}
                                onChange={(e) => setNewLine({ ...newLine, unitPrice: parseFloat(e.target.value) })}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                      <DialogFooter>
                        <Button variant="outline" onClick={() => setIsAddingLine(false)}>
                          ยกเลิก
                        </Button>
                        <Button onClick={handleAddLine}>ยืนยัน</Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                )}
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader className="bg-muted/30">
                    <TableRow>
                      <TableHead>รายละเอียด</TableHead>
                      <TableHead className="text-right">จำนวน</TableHead>
                      <TableHead className="text-right">ราคา/หน่วย</TableHead>
                      <TableHead className="text-right font-bold">ยอดรวม</TableHead>
                      <TableHead className="text-right print:hidden">จัดการ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines?.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="font-medium">
                          <div>{line.itemDescription}</div>
                          {line.storeItemCode && (
                            <div className="text-[10px] font-mono text-muted-foreground mt-0.5">{line.storeItemCode}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">{line.quantity.toLocaleString()}</TableCell>
                        <TableCell className="text-right">{line.unitPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                        <TableCell className="text-right font-bold text-primary">
                          ฿ {line.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-right print:hidden">
                          {linesEditable && canDeletePurchases ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-destructive"
                              onClick={() => handleDeleteLine(line.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                    {(!lines || lines.length === 0) && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-20 text-muted-foreground italic">
                          ยังไม่มีรายการ
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card className="border-primary/10 shadow-lg">
              <CardHeader className="bg-primary/5 border-b">
                <CardTitle className="text-base flex items-center gap-2">
                  <Calculator className="h-5 w-5" /> สรุปยอดเงิน
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-6 space-y-4">
                {discountEditable && (
                  <div className="rounded-lg border border-dashed border-primary/30 bg-muted/20 p-4 space-y-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                      <div className="space-y-1">
                        <Label htmlFor="po-discount">ส่วนลด (หักจากยอดก่อนภาษี)</Label>
                        <p className="text-xs text-muted-foreground">
                          {hasPurchaseRequisition && !postApprovalEditActive
                            ? 'ใส่ส่วนลดรวมก่อนพิมพ์/ส่ง PO ให้คู่ค้า — กด「แก้ไข」หากต้องการปรับรายการด้วย'
                            : 'ส่วนลดหักจากยอดก่อนภาษี — บันทึกแล้วระบบคำนวณ VAT และยอดสุทธิใหม่'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="relative w-full sm:w-40">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
                            ฿
                          </span>
                          <Input
                            id="po-discount"
                            className="pl-8 text-right tabular-nums"
                            inputMode="decimal"
                            readOnly={false}
                            disabled={discountSaving}
                            value={discountInput}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (v === '' || /^\d*\.?\d*$/.test(v)) setDiscountInput(v);
                            }}
                          />
                        </div>
                        {discountEditable && (
                          <Button type="button" variant="secondary" disabled={discountSaving} onClick={() => void savePurchaseDiscount()}>
                            {discountSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                            บันทึกส่วนลด
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                {(purchase.discountAmount ?? 0) > 0 && (
                  <div className="flex justify-between items-center text-sm border-b pb-2">
                    <span className="text-muted-foreground">รวมบรรทัด</span>
                    <span className="font-mono font-semibold">
                      ฿ {lineSumGross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                {(purchase.discountAmount ?? 0) > 0 && (
                  <div className="flex justify-between items-center text-sm border-b pb-2 text-amber-900 dark:text-amber-200">
                    <span>ส่วนลด</span>
                    <span className="font-mono font-semibold">
                      − ฿ {(purchase.discountAmount ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center text-sm border-b pb-2">
                  <span className="text-muted-foreground">ยอดรวมก่อนภาษี</span>
                  <span className="font-bold">
                    ฿ {purchase.amountBeforeTax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-sm border-b pb-2">
                  <span className="text-muted-foreground">ภาษีมูลค่าเพิ่ม (7%)</span>
                  <span className="font-bold">
                    ฿ {purchase.vatAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-lg pt-2">
                  <span className="font-black text-primary uppercase">ยอดสุทธิ</span>
                  <span className="font-black text-2xl text-primary">
                    ฿ {purchase.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </CardContent>
            </Card>

            {lineMode === 'SERVICE' && (
              <Card className="border-slate-200 shadow-md">
                <CardHeader className="border-b bg-slate-50/60 flex flex-row items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <CardTitle className="text-base">หัก ณ ที่จ่าย</CardTitle>
                    <CardDescription>
                      {fiscalTermsEditable
                        ? hasPurchaseRequisition
                          ? 'เลือกประเภทตามอัตราหักมาตรฐาน (บริการ / ขนส่ง / โฆษณา / เช่า / นายหน้า) — ปกติคัดลอกจาก PR · บัญชียังแก้ได้ตอนทำจ่าย'
                          : 'เลือกประเภทและอัตราหัก ณ ที่จ่ายตามเพทเทิร์นเดียวกับใบกำกับภาษี — ใช้ประกอบการจ่ายผ่านบัญชีและเอกสารรับวางบิล'
                        : showPostApprovalEditButton
                          ? hasPurchaseRequisition
                            ? 'ค่าหัก ณ ที่จ่ายมาจาก PR — กด「แก้ไข」เมื่อต้องปรับประเภทหรืออัตรา'
                            : 'กด「แก้ไข」ด้านบนเพื่อปรับประเภท/อัตราหัก ณ ที่จ่าย'
                          : 'กำหนดได้ตอนฉบับร่าง หรือหลังกด「แก้ไข」 — บัญชีแก้ได้ตอนทำจ่ายเพื่อใบหักสรรพากร'}
                    </CardDescription>
                  </div>
                  {showPostApprovalEditButton && !postApprovalEditing ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0 gap-1.5 font-semibold"
                      onClick={() => setPostApprovalEditing(true)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      แก้ไข
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="pt-4 space-y-4">
                  {fiscalTermsEditable ? (
                    <div className="space-y-4 print:hidden">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <Switch
                            id="wht-enabled"
                            checked={whtEnabled}
                            onCheckedChange={setWhtEnabled}
                          />
                          <Label htmlFor="wht-enabled" className="cursor-pointer">
                            ใช้การคำนวณหัก ณ ที่จ่ายตามยอด PO (ประกอบจ่ายผ่านใบรับวางบิล)
                          </Label>
                        </div>
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="space-y-1">
                            <Label htmlFor="wht-rate">อัตรา (%)</Label>
                            <Input
                              id="wht-rate"
                              className="w-24"
                              inputMode="decimal"
                              disabled={!whtEnabled}
                              value={whtRateInput}
                              onChange={(e) => setWhtRateInput(e.target.value)}
                            />
                          </div>
                          <Button type="button" onClick={() => void saveSupplierWithholding()} disabled={whtSaving}>
                            {whtSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                            บันทึก
                          </Button>
                        </div>
                      </div>
                      {whtEnabled ? (
                        <div className="space-y-2 rounded-md border bg-muted/20 p-3">
                          <p className="text-xs font-semibold text-muted-foreground">ประเภทเงินได้</p>
                          <RadioGroup
                            value={whtCategory}
                            onValueChange={(v) => {
                              if (!isSupplierWithholdingCategory(v)) return;
                              setWhtCategory(v);
                              setWhtRateInput(String(supplierWhtCategoryDefaultRate(v)));
                            }}
                            className="gap-2"
                          >
                            {SUPPLIER_WHT_CATEGORY_OPTIONS.map((opt) => (
                              <label
                                key={opt.id}
                                className="flex cursor-pointer items-start gap-3 rounded-md border border-muted bg-background px-3 py-2 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                              >
                                <RadioGroupItem value={opt.id} id={`po-wht-cat-${opt.id}`} className="mt-0.5" />
                                <span className="min-w-0">
                                  <span className="block text-sm font-semibold leading-tight">{opt.title}</span>
                                  <span className="text-xs text-muted-foreground">{opt.detail}</span>
                                </span>
                              </label>
                            ))}
                          </RadioGroup>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="rounded-md border bg-muted/30 px-3 py-2.5 text-sm print:hidden">
                      {purchase.supplierWithholdingEnabled &&
                      (purchase.supplierWithholdingRatePercent ?? 0) > 0 ? (
                        <p>
                          <span className="font-semibold text-foreground">เปิดใช้แล้ว</span>
                          <span className="text-muted-foreground">
                            {' '}
                            ·{' '}
                            {supplierWhtCategoryLabel(
                              isSupplierWithholdingCategory(purchase.supplierWithholdingCategory)
                                ? purchase.supplierWithholdingCategory
                                : inferSupplierWhtCategoryFromRate(
                                    Number(purchase.supplierWithholdingRatePercent) || 3,
                                  ),
                            )}{' '}
                            · อัตรา {purchase.supplierWithholdingRatePercent}%
                            {hasPurchaseRequisition ? ' (จาก PR / ตามที่บันทึกใน PO)' : ''}
                          </span>
                        </p>
                      ) : (
                        <p className="text-muted-foreground">
                          ยังไม่เปิดใช้หัก ณ ที่จ่าย
                          {hasPurchaseRequisition ? ' — กด「แก้ไข」หากลืมตั้งตอนทำ PR' : ''}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="hidden print:block text-sm">
                    {purchase.supplierWithholdingEnabled && (purchase.supplierWithholdingRatePercent ?? 0) > 0 ? (
                      <p>
                        <strong>หัก ณ ที่จ่าย:</strong>{' '}
                        {supplierWhtCategoryLabel(purchase.supplierWithholdingCategory)} · อัตรา{' '}
                        {purchase.supplierWithholdingRatePercent}% (ฐาน = ส่วนก่อน VAT ตามสัดส่วนยอดสุทธิ PO)
                      </p>
                    ) : (
                      <p>ไม่มีการหัก ณ ที่จ่ายตามการตั้งค่าเอกสารนี้</p>
                    )}
                  </div>
                  {fiscalTermsEditable ? (
                    purchase.supplierWithholdingEnabled && (purchase.supplierWithholdingRatePercent ?? 0) > 0 ? (
                      <p className="text-xs text-muted-foreground print:hidden">
                        บันทึกแล้ว: หัก {purchase.supplierWithholdingRatePercent}% จากฐานก่อน VAT ตามสัดส่วนยอดสุทธิ PO
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground print:hidden">ยังไม่เปิดใช้หัก ณ ที่จ่ายตามเอกสารนี้</p>
                    )
                  ) : null}
                </CardContent>
              </Card>
            )}

          </div>

          {/* โซนขวา: สถานะ + ความเห็นผู้จัดการ (บน) · การดำเนินการ (ล่าง) */}
          <div className="order-1 lg:order-2 lg:col-span-5 flex flex-col gap-6 print:hidden lg:sticky lg:top-4 w-full min-w-0 lg:min-h-[min(78vh,880px)] lg:justify-between">
            <Card className="border shadow-md">
              <CardHeader className="pb-3 border-b bg-muted/30">
                <CardTitle className="text-base">
                  {hasPurchaseRequisition ? 'สถานะ PO (อ้าง PR)' : 'สถานะการอนุมัติ PO'}
                </CardTitle>
                <CardDescription>
                  {hasPurchaseRequisition ? (
                    <span>
                      อนุมัติเชิงธุรกิจทำที่ PR แล้ว — ฝ่ายคลัง/จัดซื้อยืนยันรายละเอียด PO ก่อนพิมพ์/ส่งคู่ค้า
                      {linkedPr && purchase.purchaseRequestId && (
                        <span className="block mt-1">
                          <Link
                            href={`/store/purchase-requests/${purchase.purchaseRequestId}`}
                            className="font-semibold text-primary underline"
                          >
                            เปิด PR: {linkedPr.requestNo}
                          </Link>
                        </span>
                      )}
                    </span>
                  ) : (
                    <>ผู้จัดการปฏิบัติการ (กรณี PO ไม่อ้าง PR — รายการเก่า)</>
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-4 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">สถานะ:</span>
                  <Badge className={`${approvalStatusPillClass(purchase.status)} border-0`}>
                    {purchase.status === 'APPROVED'
                      ? 'อนุมัติ'
                      : purchase.status === 'REJECTED'
                        ? 'ไม่อนุมัติ'
                        : statusLabelTh(purchase.status)}
                  </Badge>
                </div>

                {purchase.status === 'REJECTED' && purchase.rejectionReason && (
                  <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                    <p className="font-semibold text-destructive mb-1">เหตุผลไม่อนุมัติ</p>
                    <p className="text-muted-foreground">{purchase.rejectionReason}</p>
                  </div>
                )}

                {hasPurchaseRequisition && purchase.status === 'PENDING_APPROVAL' && (
                  <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-3">
                    PO นี้อ้าง PR — ไม่ควรอยู่สถานะ «รออนุมัติ» กรุณาใช้ «ยืนยัน PO (อ้าง PR)» แทน หรือให้ผู้ดูแลแก้สถานะ
                  </p>
                )}

                {purchase.status === 'PENDING_APPROVAL' && canApprove && !hasPurchaseRequisition ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="mgr-comment">ความเห็น (ผู้จัดการปฏิบัติการ)</Label>
                      <Textarea
                        id="mgr-comment"
                        placeholder="ความเห็นหรือหมายเหตุ (ถ้ามี)"
                        value={managerComment}
                        onChange={(e) => setManagerComment(e.target.value)}
                        rows={4}
                        className="resize-y min-h-[100px]"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                      <Button className="bg-green-600 hover:bg-green-700 font-bold" onClick={() => managerDecision('APPROVED')}>
                        <CheckCircle2 className="h-4 w-4 mr-2" /> อนุมัติ
                      </Button>
                      <Button variant="destructive" onClick={() => managerDecision('REJECTED')}>
                        <XCircle className="h-4 w-4 mr-2" /> ไม่อนุมัติ
                      </Button>
                      <Button variant="outline" onClick={() => managerDecision('RETURNED_FOR_REVISION')}>
                        <RotateCcw className="h-4 w-4 mr-2" /> ส่งกลับแก้ไข
                      </Button>
                    </div>
                  </>
                ) : purchase.status === 'PENDING_APPROVAL' && !canApprove && !hasPurchaseRequisition ? (
                  <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-3">
                    รอผู้จัดการปฏิบัติการพิจารณา — คุณดูรายการได้แต่ไม่มีสิทธิ์อนุมัติ
                  </p>
                ) : purchase.status === 'PENDING_APPROVAL' && hasPurchaseRequisition ? null : (
                  <>
                    {purchase.approvalComment ? (
                      <div className="space-y-1">
                        <Label className="text-muted-foreground">ความเห็นผู้จัดการปฏิบัติการ</Label>
                        <p className="text-sm rounded-md border bg-muted/30 p-3 whitespace-pre-wrap">{purchase.approvalComment}</p>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground italic">ยังไม่มีความเห็นในระบบ</p>
                    )}
                    {(purchase.status === 'APPROVED' ||
                      purchase.status === 'REJECTED' ||
                      purchase.status === 'RETURNED_FOR_REVISION') &&
                      (displayOpsApproverName || opsApprovalDecidedAt) && (
                        <p className="text-xs text-muted-foreground">
                          {displayOpsApproverName
                            ? `${hasPurchaseRequisition ? 'อนุมัติ PR โดย' : 'โดย'} ${displayOpsApproverName}`
                            : ''}
                          {opsApprovalDecidedAt
                            ? ` · ${new Date(opsApprovalDecidedAt).toLocaleString('th-TH')}`
                            : ''}
                        </p>
                      )}
                    {purchase.status === 'APPROVED' && poConfirmation && (
                      <p className="text-xs text-muted-foreground">
                        ยืนยันรายละเอียด PO
                        {poConfirmation.name ? ` โดย ${poConfirmation.name}` : ''}
                        {poConfirmation.at
                          ? ` · ${new Date(poConfirmation.at).toLocaleString('th-TH')}`
                          : ''}
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            <PurchaseCancellationPanel
              purchase={purchase}
              currentUser={currentUser}
              canEdit={canEditPurchases}
              canApprove={canApprove}
            />

            <Card className="bg-primary text-primary-foreground shadow-lg">
              <CardHeader className="pb-4 border-b border-white/10">
                <CardTitle className="text-sm font-bold uppercase tracking-wider opacity-80">การดำเนินการ</CardTitle>
              </CardHeader>
              <CardContent className="pt-6 space-y-3">
                {(purchase.status === 'DRAFT' || purchase.status === 'RETURNED_FOR_REVISION') &&
                  canEditPurchases &&
                  hasPurchaseRequisition && (
                    <Button
                      className="w-full bg-white text-primary hover:bg-slate-100 font-bold"
                      onClick={() => void confirmPoFromApprovedPr()}
                    >
                      <CheckCircle2 className="h-4 w-4 mr-2" /> ยืนยัน PO (อ้าง PR อนุมัติแล้ว)
                    </Button>
                  )}
                {(purchase.status === 'DRAFT' || purchase.status === 'RETURNED_FOR_REVISION') &&
                  canEditPurchases &&
                  !hasPurchaseRequisition && (
                    <Button
                      className="w-full bg-white text-primary hover:bg-slate-100 font-bold"
                      onClick={submitForApproval}
                    >
                      <Send className="h-4 w-4 mr-2" /> ส่งขออนุมัติการซื้อ
                    </Button>
                  )}
                {purchase.status === 'APPROVED' && (
                  <>
                    <p className="text-sm text-white/90">
                      อนุมัติโดย {displayOpsApproverName || '—'}{' '}
                      {opsApprovalDecidedAt ? new Date(opsApprovalDecidedAt).toLocaleString('th-TH') : ''}
                    </p>
                    {canEditPurchases && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="w-full bg-white/15 text-white hover:bg-white/25 font-bold border border-white/30"
                        onClick={() => setPostApprovalEditing((v) => !v)}
                      >
                        <Pencil className="h-4 w-4 mr-2" />
                        {postApprovalEditing ? 'ปิดโหมดแก้ไข' : 'แก้ไขรายการ / หัก ณ ที่จ่าย'}
                      </Button>
                    )}
                    {canEditPurchases && (
                      <Button
                        className="w-full bg-white text-primary hover:bg-slate-100 font-bold"
                        onClick={() => void confirmSentToVendor()}
                      >
                        <PackageCheck className="h-4 w-4 mr-2" /> ยืนยันส่ง PO ให้คู่ค้าแล้ว
                      </Button>
                    )}
                    <p className="text-xs text-white/80 leading-relaxed">
                      หลังส่งคู่ค้าแล้วระบบจะตั้งสถานะ ISSUED — การชำระและปิดยอดทำผ่านเอกสารรับวางบิลอ้างอิง PO และขั้นตอนบัญชี (ไม่จัดการใน PO)
                    </p>
                  </>
                )}
                {purchase.status === 'ISSUED' && (
                  <div className="text-sm text-white/90 space-y-3">
                    <div className="space-y-1">
                      <p className="font-semibold">ส่งให้คู่ค้าแล้ว (ISSUED)</p>
                      {purchase.issuedAt ? (
                        <p>
                          บันทึกเมื่อ {new Date(purchase.issuedAt).toLocaleString('th-TH')}
                          {purchase.issuedByName ? ` — ${purchase.issuedByName}` : ''}
                        </p>
                      ) : (
                        <p className="text-white/70">รายการเก่า: ยังไม่มีวันที่บันทึกการส่ง</p>
                      )}
                    </div>
                    {canEditPurchases && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="w-full bg-white/15 text-white hover:bg-white/25 font-bold border border-white/30"
                        onClick={() => setPostApprovalEditing((v) => !v)}
                      >
                        <Pencil className="h-4 w-4 mr-2" />
                        {postApprovalEditing ? 'ปิดโหมดแก้ไข' : 'แก้ไขรายการ / หัก ณ ที่จ่าย'}
                      </Button>
                    )}
                    <p className="text-xs text-white/80 leading-relaxed">
                      การชำระและบันทึกจ่ายผ่านใบรับวางบิล / บัญชี — ไม่ผูกสถานะชำระกับหน้า PO นี้
                      {postApprovalEditing
                        ? ' · กำลังแก้ไข PO โดยตรง (ภาษีในใบรับวางบิลหลังส่งบัญชีแก้ได้ที่หน้ารับวางบิล)'
                        : ''}
                    </p>
                  </div>
                )}
                {purchase.status === 'COMPLETED' && (
                  <p className="text-sm text-white/90">
                    PO ปิดแล้ว (COMPLETED) — บันทึกตามขั้นตอนบัญชีหรือข้อมูลย้อนหลัง
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
