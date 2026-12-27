
'use client';

import { useState, use, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { formatDateThaiBE, timestampToHtmlDateValue } from '@/lib/date-thai';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Trash2,
  ArrowLeft,
  FileText,
  Building2,
  Calendar,
  CheckCircle2,
  Loader2,
  Pencil,
  Save,
  Lock,
  X,
  RotateCcw,
  UserMinus,
  ShieldAlert,
} from 'lucide-react';
import { useFirestore, useDoc, useCollection, useMemoFirebase } from '@/firebase';
import { doc, collection, query, where, updateDoc, getDocs, writeBatch, type DocumentData } from 'firebase/firestore';
import { 
  PurchaseOrder, 
  POLine, 
  Customer, 
  MainContract, 
  Position, 
  Assignment,
  Worker,
  Quotation,
  Wave,
  ContractBillingMode,
  CommercialInvoice,
} from '@/lib/types';
import Link from 'next/link';
import { billingModeLabel } from '@/lib/commercial/resolve-billing-mode';
import { resyncPoLineRateSnapshotsForPo } from '@/lib/commercial/po-line-rate-snapshot';
import { listBlockingCommercialInvoicesForPo } from '@/lib/commercial/po-invoice-edit-lock';
import { createCommercialDraftFromQuotationPoLines } from '@/lib/services/commercial-invoice-service';
import { useToast } from '@/hooks/use-toast';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { writeAuditLog } from '@/lib/services/audit-service';
import { useAppUser } from '@/hooks/use-app-user';
import { canView, canEdit, canCreate, isSystemAdmin, canApprovePurchaseAsManager } from '@/lib/permissions';
import { officerCanAccessDocument } from '@/lib/documents/own-created-list';
import {
  aggregateActiveLineTotals,
  buildPoFulfillmentByLine,
} from '@/lib/ops/po-fulfillment-read-model';
import {
  assignmentDeploymentStatusLabelTh,
  buildMobilizationUnassignPatch,
  listAssignmentsBlockingPurchaseOrderClose,
  listAssignmentsWaitingMobBeforePurchaseOrderClose,
  purchaseOrderContractCloseBlocked,
} from '@/lib/ops/po-close-assignment-policy';
import { pickRosterLinePerWorker } from '@/lib/ops/assignment-roster';
import {
  compareAssignmentWorkerNamesTh,
  mobilizationWorkerNameFromWorker,
} from '@/lib/ops/mobilization-worker-name';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  normalizePoActiveBundleId,
  rebuildAllPoActiveBundlesForCustomer,
  resolvePoActiveBundleKeyForPo,
} from '@/lib/ops/po-active-bundle';
import { PoActiveBundleLinesPanel } from '@/components/commercial/po-active-bundle-lines-panel';
import { resolveSafeInternalReturnPath } from '@/lib/navigation/safe-return-path';
import { DocumentShareButton } from '@/components/documents/document-share-controls';

export default function CustomerPODetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const canViewPo = useMemo(() => canView(currentUser, 'customer_pos'), [currentUser]);
  const canEditPo = useMemo(() => canEdit(currentUser, 'customer_pos'), [currentUser]);
  const canCreateInvoice = useMemo(() => canCreate(currentUser, 'draft_invoices'), [currentUser]);
  const canApprovePo = useMemo(() => canApprovePurchaseAsManager(currentUser), [currentUser]);
  const isAdminUser = useMemo(() => isSystemAdmin(currentUser), [currentUser]);
  const [backHref, setBackHref] = useState('/purchase-orders');

  useEffect(() => {
    const returnTo = new URLSearchParams(window.location.search).get('returnTo');
    setBackHref(resolveSafeInternalReturnPath(returnTo, '/purchase-orders'));
  }, []);

  const poRef = useMemoFirebase(() => (firestore && canViewPo ? doc(firestore, 'purchase_orders', id) : null), [firestore, id, canViewPo]);
  const { data: po, isLoading: isPOLoading } = useDoc<PurchaseOrder>(poRef as any);

  const poLinesQuery = useMemoFirebase(() => (firestore && canViewPo ? collection(firestore, 'purchase_orders', id, 'po_lines') : null), [firestore, id, canViewPo]);
  const { data: poLines } = useCollection<POLine>(poLinesQuery as any);

  const assignmentsQuery = useMemoFirebase(() => {
    if (!firestore || !canViewPo) return null;
    return query(collection(firestore, 'mobilizations'), where('poId', '==', id));
  }, [firestore, id, canViewPo]);
  const { data: allAssignments } = useCollection<Assignment>(assignmentsQuery as any);

  const wavesQuery = useMemoFirebase(() => {
    if (!firestore || !canViewPo) return null;
    return query(collection(firestore, 'waves'), where('poId', '==', id));
  }, [firestore, id, canViewPo]);
  const { data: poWaves } = useCollection<Wave>(wavesQuery as any);

  const customersQuery = useMemoFirebase(() => (firestore && canViewPo ? collection(firestore, 'customers') : null), [firestore, canViewPo]);
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const contractRef = useMemoFirebase(() => (firestore && canViewPo && po?.contractId ? doc(firestore, 'main_contracts', po.contractId) : null), [firestore, po?.contractId, canViewPo]);
  const { data: contract } = useDoc<MainContract>(contractRef as any);

  const positionsQuery = useMemoFirebase(() => (firestore && canViewPo ? collection(firestore, 'positions') : null), [firestore, canViewPo]);
  const { data: allPositions } = useCollection<Position>(positionsQuery as any);

  const quotationRef = useMemoFirebase(
    () => (firestore && po?.quotationId ? doc(firestore, 'quotations', po.quotationId) : null),
    [firestore, po?.quotationId]
  );
  const { data: quotation } = useDoc<Quotation>(quotationRef as any);

  const invoicesQuery = useMemoFirebase(
    () => (firestore && canViewPo ? query(collection(firestore, 'commercial_invoices'), where('poId', '==', id)) : null),
    [firestore, canViewPo, id],
  );
  const { data: poInvoices } = useCollection<CommercialInvoice>(invoicesQuery as any);
  const blockingInvoices = useMemo(() => listBlockingCommercialInvoicesForPo(poInvoices), [poInvoices]);
  const isInvoiceLocked = blockingInvoices.length > 0;

  const poLinesForPanel = useMemo(
    () => (poLines ?? []).map((l) => ({ ...l, poId: l.poId || id })),
    [poLines, id],
  );

  const poActiveBundleKey = useMemo(
    () => (po ? resolvePoActiveBundleKeyForPo(po) : ''),
    [po],
  );

  const fulfillmentRows = useMemo(
    () => buildPoFulfillmentByLine(poLines, allAssignments, poWaves, id),
    [poLines, allAssignments, poWaves, id]
  );
  const fulfillmentTotals = useMemo(() => aggregateActiveLineTotals(fulfillmentRows), [fulfillmentRows]);

  const isContractBasedPO = (po?.poType || 'contract') === 'contract';

  const poCloseBlockingAssignments = useMemo(
    () => listAssignmentsBlockingPurchaseOrderClose(allAssignments, id),
    [allAssignments, id],
  );
  const workersQuery = useMemoFirebase(
    () => (firestore && canViewPo && isContractBasedPO ? collection(firestore, 'workers') : null),
    [firestore, canViewPo, isContractBasedPO],
  );
  const { data: allWorkers } = useCollection<Worker>(workersQuery as any);

  const poCloseWaitingMobAssignments = useMemo(() => {
    const raw = listAssignmentsWaitingMobBeforePurchaseOrderClose(allAssignments, id);
    return pickRosterLinePerWorker(raw).sort((a, b) =>
      compareAssignmentWorkerNamesTh(a, b, allWorkers),
    );
  }, [allAssignments, id, allWorkers]);

  const poCloseStaffingBlocksClose = useMemo(
    () => purchaseOrderContractCloseBlocked(allAssignments, id),
    [allAssignments, id],
  );

  const [isApprovingPo, setIsApprovingPo] = useState(false);
  const [isClosingPo, setIsClosingPo] = useState(false);
  const [isReopeningPo, setIsReopeningPo] = useState(false);
  const [isDeletingPoDoc, setIsDeletingPoDoc] = useState(false);
  const [isEditingHeader, setIsEditingHeader] = useState(false);
  const [isSavingHeader, setIsSavingHeader] = useState(false);
  const [isCreatingInvoice, setIsCreatingInvoice] = useState(false);
  const [unassigningMobId, setUnassigningMobId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editProjectName, setEditProjectName] = useState('');
  const [editCustomerPoNumber, setEditCustomerPoNumber] = useState('');
  const [editCustomerPoIssueDate, setEditCustomerPoIssueDate] = useState<number | undefined>(undefined);
  const [editStartDate, setEditStartDate] = useState(0);
  const [editEndDate, setEditEndDate] = useState(0);
  const [editNotes, setEditNotes] = useState('');

  useEffect(() => {
    if (!po || isEditingHeader) return;
    setEditTitle(po.title || '');
    setEditProjectName(po.projectName || '');
    setEditCustomerPoNumber(po.customerPONumber || '');
    setEditCustomerPoIssueDate(
      po.customerPoIssueDate != null && Number(po.customerPoIssueDate) > 0
        ? Number(po.customerPoIssueDate)
        : undefined,
    );
    setEditStartDate(Number(po.startDate) || 0);
    setEditEndDate(Number(po.endDate) || 0);
    setEditNotes(po.notes || '');
  }, [po, isEditingHeader]);

  const effectiveBillingMode = useMemo((): ContractBillingMode => {
    if (po?.billingMode === 'TRIP' || po?.billingMode === 'MONTHLY') return po.billingMode;
    if (contract?.billingMode === 'TRIP' || contract?.billingMode === 'MONTHLY') return contract.billingMode;
    return 'MONTHLY';
  }, [po?.billingMode, contract?.billingMode]);

  const handleApprovePO = async () => {
    if (!canApprovePo) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'เฉพาะผู้จัดการ/แอดมินที่อนุมัติ PO ได้' });
      return;
    }
    if (!poRef || !firestore || !currentUser || !po || po.status !== 'pending') return;
    setIsApprovingPo(true);
    try {
      await updateDoc(poRef, {
        status: 'active',
        poWorkMode: po.poWorkMode ?? 'OFFSHORE',
        updatedAt: Date.now(),
      });
      if (po.contractId) {
        try {
          const positionsById = new Map((allPositions ?? []).map((p) => [p.id, p]));
          await resyncPoLineRateSnapshotsForPo(
            firestore,
            {
              id: po.id,
              contractId: po.contractId,
              poWorkMode: po.poWorkMode ?? 'OFFSHORE',
            },
            positionsById,
          );
        } catch (e) {
          console.warn('PO line rate sync on approve failed', e);
        }
      }
      writeAuditLog(firestore, currentUser, {
        actionType: 'UPDATE',
        entityType: 'PurchaseOrder',
        entityId: id,
        entityLabel: po.poCode,
        changedFields: ['status', 'poWorkMode'],
        sourceModule: 'commercial',
        purchaseOrderId: id,
        afterSummary: 'Approved PO → active',
      });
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
            : 'สถานะ Active — มอบหมายจาก PO / PO Active ได้ (ไม่บังคับ Wave)',
      });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'อนุมัติไม่สำเร็จ', description: 'ลองใหม่หรือตรวจสิทธิ์ Firestore' });
    } finally {
      setIsApprovingPo(false);
    }
  };

  const handleDeleteEntirePO = async () => {
    if (!isAdminUser) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'ลบ PO ทั้งฉบับได้เฉพาะ System Admin' });
      return;
    }
    if (!firestore || !currentUser || !po || po.status !== 'pending') return;
    if (
      !confirm(
        `ลบ PO ${po.poCode} ถาวร?\n\nรวมบรรทัดโควต้าทั้งหมด — ใช้ได้เฉพาะ PO ที่ยัง Pending และยังไม่ควรมี Wave/มอบหมาย`,
      )
    ) {
      return;
    }
    if ((poWaves?.length || 0) > 0 || (allAssignments?.length || 0) > 0) {
      if (
        !confirm(
          'ตรวจพบ Wave หรือ Mobilization ผูก PO นี้ — การลบอาจทำให้ข้อมูลอ้างอิงเสีย\n\nยืนยันลบต่อหรือไม่?',
        )
      ) {
        return;
      }
    }
    setIsDeletingPoDoc(true);
    try {
      const linesCol = collection(firestore, 'purchase_orders', id, 'po_lines');
      const snap = await getDocs(linesCol);
      const batch = writeBatch(firestore);
      snap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(firestore, 'purchase_orders', id));
      await batch.commit();
      writeAuditLog(firestore, currentUser, {
        actionType: 'DELETE',
        entityType: 'PurchaseOrder',
        entityId: id,
        entityLabel: po.poCode,
        sourceModule: 'commercial',
        purchaseOrderId: id,
        afterSummary: 'Deleted pending PO and lines',
      });
      toast({ title: 'ลบ PO แล้ว', description: po.poCode });
      router.push('/purchase-orders');
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'ลบไม่สำเร็จ', description: 'ตรวจสอบข้อมูลหรือสิทธิ์' });
    } finally {
      setIsDeletingPoDoc(false);
    }
  };

  const handleUnassignMobForPoClose = async (mob: Assignment) => {
    if (!firestore || !currentUser || !canEditPo || !mob.workerId) return;
    const workerName =
      mobilizationWorkerNameFromWorker(allWorkers?.find((w) => w.id === mob.workerId)) ||
      mob.assignmentNo ||
      mob.workerId;
    if (
      !window.confirm(
        `Unassign ${workerName} ออกจาก PO นี้?\n\nถอนออกจากโควต้า PO — ใช้ก่อนปิด PO เมื่อคนรอ mobilization`,
      )
    ) {
      return;
    }
    setUnassigningMobId(mob.id);
    const now = Date.now();
    try {
      await updateDoc(
        doc(firestore, 'mobilizations', mob.id),
        buildMobilizationUnassignPatch(now, currentUser.id) as DocumentData,
      );
      await updateDoc(doc(firestore, 'workers', mob.workerId), {
        workerStatus: 'AVAILABLE',
        updatedAt: now,
      });
      toast({ title: 'Unassign แล้ว', description: `${workerName} — ถอนออกจาก PO นี้แล้ว` });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Unassign ไม่สำเร็จ' });
    } finally {
      setUnassigningMobId(null);
    }
  };

  const handleClosePo = async () => {
    if (!canEditPo) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'คุณไม่มีสิทธิ์แก้ไข PO' });
      return;
    }
    if (!poRef || !firestore || !currentUser || !po || po.status !== 'active') return;
    if (isContractBasedPO) {
      if (poCloseBlockingAssignments.length > 0) {
        toast({
          variant: 'destructive',
          title: 'ยังไม่สามารถปิด PO ได้',
          description: 'ยังมีลูกจ้างอยู่ระหว่างทำงาน — ให้จบงาน / demobilize ก่อนปิด PO',
        });
        return;
      }
      if (poCloseWaitingMobAssignments.length > 0) {
        toast({
          variant: 'destructive',
          title: 'ยังไม่สามารถปิด PO ได้',
          description: `ยังมีลูกจ้างรอ mobilization ${poCloseWaitingMobAssignments.length} คน — กด Unassign ในรายการด้านล่างจนครบก่อนปิด PO`,
        });
        return;
      }
      if (!confirm('ปิด PO นี้ถาวร?\n\nจะไม่มอบหมายเพิ่มใน PO เดิม — งานใหม่ต้องใช้ PO ฉบับใหม่')) return;
    } else {
      if (
        !confirm(
          'ปิด PO นี้ถาวร?\n\nPO จากใบเสนอราคา (ขายสินค้า/บริการครั้งเดียว) — ไม่มี Wave/Timesheet ใช้เมื่อส่งมอบและวางบิลครบแล้ว',
        )
      ) {
        return;
      }
    }
    setIsClosingPo(true);
    try {
      const now = Date.now();
      await updateDoc(poRef, { status: 'closed', updatedAt: now });
      writeAuditLog(firestore, currentUser, {
        actionType: 'UPDATE',
        entityType: 'PurchaseOrder',
        entityId: id,
        entityLabel: po.poCode,
        changedFields: ['status'],
        sourceModule: 'commercial',
        purchaseOrderId: id,
        afterSummary: isContractBasedPO
          ? 'Closed PO — staffing closed on this document'
          : 'Closed quotation-based PO — billing path only',
      });
      try {
        await rebuildAllPoActiveBundlesForCustomer(firestore, po.customerId);
      } catch (e) {
        console.warn(e);
      }
      toast({
        title: 'ปิด PO แล้ว',
        description: isContractBasedPO
          ? 'ไม่สามารถมอบหมายเพิ่มใน PO นี้'
          : 'จบงานขาย — ไม่มี Wave/Timesheet ผูก PO นี้',
      });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'ปิด PO ไม่สำเร็จ' });
    } finally {
      setIsClosingPo(false);
    }
  };

  /** เปิด PO ที่ปิดแล้วกลับ Active — ใช้เมื่อวางบิลแล้วแต่ยังต้องปิด payroll / ดู timesheet */
  const handleReopenPo = async () => {
    if (!canApprovePo) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'เฉพาะผู้จัดการ/แอดมินที่เปิด PO กลับได้' });
      return;
    }
    if (!poRef || !firestore || !currentUser || !po || po.status !== 'closed') return;
    if (
      !confirm(
        'เปิด PO กลับเป็น Active?\n\nใช้เมื่อวางบิล/ปิดงานขายแล้ว แต่ยังต้องปิดงวด payroll หรือดู timesheet รายเดือน\nไม่ควรมอบหมายคนใหม่ถ้างานจบแล้ว — ปิด PO อีกครั้งได้หลังจ่ายค่าแรงครบ',
      )
    ) {
      return;
    }
    setIsReopeningPo(true);
    try {
      await updateDoc(poRef, { status: 'active', updatedAt: Date.now() });
      writeAuditLog(firestore, currentUser, {
        actionType: 'UPDATE',
        entityType: 'PurchaseOrder',
        entityId: id,
        entityLabel: po.poCode,
        changedFields: ['status'],
        sourceModule: 'commercial',
        purchaseOrderId: id,
        afterSummary: 'Reopened closed PO to Active — payroll / monthly timesheet access',
      });
      try {
        await rebuildAllPoActiveBundlesForCustomer(firestore, po.customerId);
      } catch (e) {
        console.warn(e);
      }
      toast({
        title: 'เปิด PO กลับเป็น Active แล้ว',
        description:
          'ชุด PO Active และเอกสาร timesheet รายเดือนจะแสดง PO นี้อีกครั้ง — ไปที่ศูนย์ลงเวลาหรือโต๊ะ payroll',
      });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'เปิด PO กลับไม่สำเร็จ' });
    } finally {
      setIsReopeningPo(false);
    }
  };

  const beginEditHeader = () => {
    if (!canEditPo) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'คุณไม่มีสิทธิ์แก้ไข PO' });
      return;
    }
    if (isInvoiceLocked) {
      toast({
        variant: 'destructive',
        title: 'แก้ไขไม่ได้',
        description: 'PO นี้ออกใบแจ้งหนี้แล้ว — ยกเลิกใบแจ้งหนี้ก่อนจึงจะแก้รายละเอียดได้',
      });
      return;
    }
    if (!po) return;
    setEditTitle(po.title || '');
    setEditProjectName(po.projectName || '');
    setEditCustomerPoNumber(po.customerPONumber || '');
    setEditCustomerPoIssueDate(
      po.customerPoIssueDate != null && Number(po.customerPoIssueDate) > 0
        ? Number(po.customerPoIssueDate)
        : undefined,
    );
    setEditStartDate(Number(po.startDate) || 0);
    setEditEndDate(Number(po.endDate) || 0);
    setEditNotes(po.notes || '');
    setIsEditingHeader(true);
  };

  const handleSaveHeader = async () => {
    if (!poRef || !firestore || !currentUser || !po) return;
    if (!canEditPo) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'คุณไม่มีสิทธิ์แก้ไข PO' });
      return;
    }
    if (isInvoiceLocked) {
      toast({
        variant: 'destructive',
        title: 'แก้ไขไม่ได้',
        description: 'PO นี้ออกใบแจ้งหนี้แล้ว — ยกเลิกใบแจ้งหนี้ก่อนจึงจะแก้รายละเอียดได้',
      });
      setIsEditingHeader(false);
      return;
    }
    const title = editTitle.trim();
    if (!title) {
      toast({ variant: 'destructive', title: 'ข้อมูลไม่ครบ', description: 'กรุณาระบุชื่อโครงการ / หัวข้อ' });
      return;
    }
    if (editStartDate > 0 && editEndDate > 0 && editEndDate < editStartDate) {
      toast({ variant: 'destructive', title: 'วันที่ไม่ถูกต้อง', description: 'วันสิ้นสุดต้องไม่ก่อนวันเริ่มงาน' });
      return;
    }
    const nextCustomerPo = editCustomerPoNumber.trim();
    const nextProject = editProjectName.trim();
    const nextNotes = editNotes.trim();
    const nextIssue =
      editCustomerPoIssueDate != null && Number(editCustomerPoIssueDate) > 0
        ? Number(editCustomerPoIssueDate)
        : undefined;
    const changed: string[] = [];
    if (title !== (po.title || '')) changed.push('title');
    if (nextProject !== (po.projectName || '')) changed.push('projectName');
    if (nextCustomerPo !== (po.customerPONumber || '')) changed.push('customerPONumber');
    if ((nextIssue ?? 0) !== (Number(po.customerPoIssueDate) || 0)) changed.push('customerPoIssueDate');
    if (editStartDate !== Number(po.startDate)) changed.push('startDate');
    if (editEndDate !== Number(po.endDate)) changed.push('endDate');
    if (nextNotes !== (po.notes || '')) changed.push('notes');
    if (changed.length === 0) {
      setIsEditingHeader(false);
      toast({ title: 'ไม่มีการเปลี่ยนแปลง' });
      return;
    }
    const editorName = currentUser.displayName || currentUser.email || currentUser.id;
    const now = Date.now();
    setIsSavingHeader(true);
    try {
      await updateDoc(poRef, {
        title,
        projectName: nextProject,
        customerPONumber: nextCustomerPo,
        customerPoIssueDate: nextIssue ?? null,
        startDate: editStartDate,
        endDate: editEndDate,
        notes: nextNotes,
        updatedAt: now,
        lastEditedAt: now,
        lastEditedByUid: currentUser.id,
        lastEditedByName: editorName,
      });
      writeAuditLog(firestore, currentUser, {
        actionType: 'UPDATE',
        entityType: 'PurchaseOrder',
        entityId: id,
        entityLabel: po.poCode,
        changedFields: changed,
        sourceModule: 'commercial',
        purchaseOrderId: id,
        afterSummary: `แก้ไขหัว PO โดย ${editorName}: ${changed.join(', ')}`,
      });
      setIsEditingHeader(false);
      toast({ title: 'บันทึกแล้ว', description: `แก้ไขโดย ${editorName}` });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'บันทึกไม่สำเร็จ', description: 'ลองใหม่หรือตรวจสิทธิ์ Firestore' });
    } finally {
      setIsSavingHeader(false);
    }
  };

  const handleCreateQuotationInvoice = async () => {
    if (!firestore || !currentUser || !po) return;
    if (!canCreateInvoice) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์', description: 'คุณไม่มีสิทธิ์สร้างใบแจ้งหนี้' });
      return;
    }
    if ((po.poType || 'contract') !== 'quotation') return;
    if (po.status !== 'active') {
      toast({ variant: 'destructive', title: 'ยังสร้างใบไม่ได้', description: 'อนุมัติ PO เป็น Active ก่อนออกใบแจ้งหนี้' });
      return;
    }
    setIsCreatingInvoice(true);
    try {
      const { id: invoiceId, invoiceNo } = await createCommercialDraftFromQuotationPoLines(firestore, {
        poId: id,
        periodStart: timestampToHtmlDateValue(po.startDate || Date.now()),
        periodEnd: timestampToHtmlDateValue(po.endDate || Date.now()),
        issueDate: timestampToHtmlDateValue(Date.now()),
        actor: currentUser,
      });
      toast({ title: 'สร้างใบแจ้งหนี้แล้ว', description: `เลขที่ ${invoiceNo}` });
      router.push(`/draft-invoices/${invoiceId}`);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'สร้างใบแจ้งหนี้ไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setIsCreatingInvoice(false);
    }
  };

  if (userLoading || !currentUser) return null;
  if (!canViewPo) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงเมนูนี้</div>
      </AppShell>
    );
  }
  if (isPOLoading || !po) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="flex items-center justify-center min-h-[50vh]">
          <Loader2 className="h-12 w-12 text-primary animate-spin" />
        </div>
      </AppShell>
    );
  }
  if (!officerCanAccessDocument(currentUser, po)) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="max-w-5xl mx-auto py-10 text-center text-muted-foreground">
          คุณไม่มีสิทธิ์เข้าถึงเอกสารนี้
        </div>
      </AppShell>
    );
  }

  const customer = customers?.find(c => c.id === po.customerId);
  const displayServiceAgreementNo = (
    (po.serviceAgreementNo || contract?.serviceAgreementNo || '').trim() || ''
  );

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6">
        {po.status === 'closed' && isContractBasedPO ? (
          <Alert className="border-amber-200 bg-amber-50/80">
            <AlertTitle className="text-amber-950">PO ปิดแล้ว — ตาราง timesheet รายเดือนอาจไม่แสดงชุดนี้</AlertTitle>
            <AlertDescription className="text-amber-900 text-sm leading-relaxed">
              ถ้าวางบิลแล้วแต่ยังจ่ายค่าแรงไม่ครบ ให้ผู้มีสิทธิ์อนุมัติ PO กด{' '}
              <strong>เปิด PO กลับ (Active)</strong> ด้านล่าง แล้วไปปิดงวด payroll — ไม่ต้องมอบหมายคนใหม่ถ้างานจบแล้ว
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href={backHref}><ArrowLeft className="h-5 w-5" /></Link>
          </Button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight">{po.title}</h1>
              <Badge variant="outline" className="font-mono text-primary border-primary/20">{po.poCode}</Badge>
              <Badge variant={po.status === 'active' ? 'default' : 'secondary'}>{po.status.toUpperCase()}</Badge>
              {isContractBasedPO && (
                <Badge variant="outline" className="text-[10px] font-semibold">
                  PO Active: {(po.poWorkMode ?? 'OFFSHORE') === 'ONSHORE' ? 'Onshore' : 'Offshore'}
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground flex flex-wrap items-center gap-4 mt-1 text-sm">
              <span className="flex items-center gap-1 font-medium"><Building2 className="h-3.5 w-3.5" /> {customer?.name || '...'}</span>
              {isContractBasedPO ? (
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="flex items-center gap-1">
                    <FileText className="h-3.5 w-3.5" /> สัญญา: {contract?.contractNumber || '—'}
                  </span>
                  {displayServiceAgreementNo ? (
                    <span className="font-mono text-muted-foreground">SA No.: {displayServiceAgreementNo}</span>
                  ) : null}
                </span>
              ) : (
                <span className="flex items-center gap-1 text-xs">
                  <FileText className="h-3.5 w-3.5" /> ใบเสนอราคา: {quotation?.quotationNo || po.quotationId || '—'}
                  {quotation && (
                    <Badge variant="outline" className="text-[10px] ml-1">{quotation.status}</Badge>
                  )}
                </span>
              )}
              {po.customerPONumber && (
                <span className="flex items-center gap-1 text-xs"><FileText className="h-3.5 w-3.5" /> Customer PO: {po.customerPONumber}</span>
              )}
              {po.customerPoIssueDate != null && Number(po.customerPoIssueDate) > 0 && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Calendar className="h-3.5 w-3.5" /> วันที่ออก PO ลูกค้า: {formatDateThaiBE(po.customerPoIssueDate)}
                </span>
              )}
            </div>
          </div>
          <DocumentShareButton
            collectionName="purchase_orders"
            documentId={po.id}
            currentUser={currentUser}
            sharedWith={po.sharedWith}
            sharedWithUids={po.sharedWithUids}
            className="shrink-0 self-start"
          />
        </div>

        {isContractBasedPO && po.status === 'active' && po.poActiveBundleId && (
          <Card className="border-primary/25 bg-primary/5">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">เอกสาร PO Active</CardTitle>
              <CardDescription className="text-xs max-w-3xl">
                หลังกำหนดบรรทัดโควต้าด้านล่างแล้ว — เปิด PO Active เพื่อมอบหมายคนตามตำแหน่ง แล้วทำ Mobilization จากรายการที่มอบหมาย
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2 pt-0">
              <Button size="sm" asChild>
                <Link
                  href={`/po-active/${encodeURIComponent(normalizePoActiveBundleId(po.poActiveBundleId))}`}
                >
                  เปิด PO Active
                </Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link
                  href={
                    po.poActiveBundleId
                      ? `/assignments?poActiveBundleId=${encodeURIComponent(normalizePoActiveBundleId(po.poActiveBundleId))}`
                      : `/assignments?poActiveBundleId=${encodeURIComponent(poActiveBundleKey)}`
                  }
                >
                  มอบหมาย (PO Active)
                </Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link href="/po-active-quota-queue">คิวเติมโควต้า</Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/mobilization?poId=${encodeURIComponent(id)}`}>Mobilization</Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {isContractBasedPO && po.status === 'active' && !po.poActiveBundleId && (
          <Card className="border-amber-200 bg-amber-50/60">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">ยังไม่ผูก PO Active bundle</CardTitle>
              <CardDescription className="text-xs">
                ใบนี้ยังไม่ผูกเอกสาร PO Active bundle — ลองบันทึกหัว PO หรือรีเฟรชหน้า / เปิดคิวเติมโควต้าเพื่อให้ระบบซิงก์กลุ่มหลังอนุมัติ
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" asChild>
                <Link href="/po-active-quota-queue">คิวเติมโควต้า (PO Active)</Link>
              </Button>
            </CardContent>
          </Card>
        )}

        <div className="space-y-10">
          <section className="space-y-4">
            <h2 className="text-lg font-semibold tracking-tight border-b pb-2">ข้อมูลหัว PO</h2>
            <div>
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle>รายละเอียด Customer PO (Header Info)</CardTitle>
                  <CardDescription className="text-xs mt-1">
                    เลขที่ PO ภายใน ({po.poCode}) รันอัตโนมัติ — แก้ไม่ได้
                    {(po.lastEditedByName || po.createdByName) ? (
                      <>
                        {' · '}
                        {po.lastEditedByName
                          ? `แก้ไขล่าสุดโดย ${po.lastEditedByName}${po.lastEditedAt ? ` (${formatDateThaiBE(po.lastEditedAt)})` : ''}`
                          : `สร้างโดย ${po.createdByName}`}
                      </>
                    ) : null}
                  </CardDescription>
                </div>
                {canEditPo && !isEditingHeader && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 gap-1.5"
                    disabled={isInvoiceLocked}
                    title={
                      isInvoiceLocked
                        ? 'ออกใบแจ้งหนี้แล้ว — ยกเลิกใบแจ้งหนี้ก่อนจึงแก้ได้'
                        : 'แก้ไขรายละเอียดหัว PO'
                    }
                    onClick={() => beginEditHeader()}
                  >
                    {isInvoiceLocked ? <Lock className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                    แก้ไข
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-6">
                {isInvoiceLocked && (
                  <Alert>
                    <Lock className="h-4 w-4" />
                    <AlertTitle>ล็อกการแก้ไข — มีใบแจ้งหนี้แล้ว</AlertTitle>
                    <AlertDescription className="text-sm">
                      ยกเลิกใบแจ้งหนี้ก่อนจึงจะแก้ชื่อโครงการ / เลข PO ลูกค้า / วันที่ / หมายเหตุได้
                      {blockingInvoices[0] ? (
                        <>
                          {' '}
                          <Link
                            href={`/draft-invoices/${encodeURIComponent(blockingInvoices[0].id)}`}
                            className="font-semibold text-primary underline"
                          >
                            เปิด {blockingInvoices[0].invoiceNo || 'ใบแจ้งหนี้'}
                          </Link>
                        </>
                      ) : null}
                    </AlertDescription>
                  </Alert>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold">หัวข้อ / ชื่อโครงการ</Label>
                    <Input
                      disabled={!isEditingHeader}
                      value={isEditingHeader ? editTitle : (po.title || '')}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold">เลขที่ PO ภายใน (รันอัตโนมัติ)</Label>
                    <Input disabled className="bg-muted font-mono" value={po.poCode || ''} />
                  </div>
                  {isContractBasedPO && (
                    <div className="space-y-2 min-w-0">
                      <Label className="font-bold truncate" title="Service agreement No. (จากสัญญา / snapshot บน PO)">
                        Service agreement No.
                      </Label>
                      <Input
                        disabled
                        className="bg-muted font-mono"
                        value={displayServiceAgreementNo || '—'}
                        title="ค่าที่บันทึกบน PO ตอนสร้าง; ถ้า PO เก่าไม่มี snapshot จะแสดงจากสัญญาปัจจุบันเมื่อมี"
                      />
                    </div>
                  )}
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold truncate" title="เลขที่เอกสาร PO ของลูกค้า (External Ref)">
                      เลขที่เอกสาร PO ของลูกค้า
                    </Label>
                    <Input
                      disabled={!isEditingHeader}
                      value={isEditingHeader ? editCustomerPoNumber : (po.customerPONumber || '')}
                      onChange={(e) => setEditCustomerPoNumber(e.target.value)}
                      placeholder="เช่น PO-CLIENT-2026-00123"
                    />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold">วันที่ออก PO ของลูกค้า</Label>
                    {isEditingHeader ? (
                      <DatePickerThaiBE
                        allowClear
                        value={editCustomerPoIssueDate}
                        onChange={(ms) => setEditCustomerPoIssueDate(ms)}
                        onClear={() => setEditCustomerPoIssueDate(undefined)}
                      />
                    ) : po.customerPoIssueDate == null || Number(po.customerPoIssueDate) <= 0 ? (
                      <p className="text-sm text-muted-foreground py-2 border rounded-md px-3 bg-muted/30">ยังไม่ระบุ</p>
                    ) : (
                      <DatePickerThaiBE
                        disabled
                        value={po.customerPoIssueDate as number}
                        onChange={() => {}}
                      />
                    )}
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold">ชื่อโครงการเฉพาะทาง (Project Name)</Label>
                    <Input
                      disabled={!isEditingHeader}
                      value={isEditingHeader ? editProjectName : (po.projectName || '')}
                      onChange={(e) => setEditProjectName(e.target.value)}
                    />
                  </div>
                  {isContractBasedPO && (
                    <div className="space-y-2 min-w-0">
                      <Label className="font-bold">โหมดงาน PO (Onshore / Offshore)</Label>
                      <Select disabled value={po.poWorkMode ?? 'OFFSHORE'}>
                        <SelectTrigger className="h-10">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="OFFSHORE">Offshore (ค่าเริ่มต้น — รวม PO เก่า)</SelectItem>
                          <SelectItem value="ONSHORE">Onshore</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  {isContractBasedPO && (
                    <div className="space-y-2 min-w-0">
                      <Label className="font-bold">โหมดวางบิล (Billing Mode)</Label>
                      <Select disabled value={po.billingMode ?? '__inherit__'}>
                        <SelectTrigger className="h-10">
                          <SelectValue placeholder="ใช้ตามสัญญาหลัก" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__inherit__">
                            ใช้ตามสัญญา ({billingModeLabel(contract?.billingMode ?? 'MONTHLY')})
                          </SelectItem>
                          <SelectItem value="MONTHLY">MONTHLY — ปิด PO+เดือน</SelectItem>
                          <SelectItem value="TRIP">TRIP — รอบ M1→D1</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] text-muted-foreground truncate" title={`ที่ใช้จริง: ${billingModeLabel(effectiveBillingMode)}`}>
                        ที่ใช้จริง: <strong>{billingModeLabel(effectiveBillingMode)}</strong>
                        {effectiveBillingMode === 'TRIP' && (
                          <>
                            {' · '}
                            <Link href="/accounting/trip-billing" className="text-primary underline">
                              Trip
                            </Link>
                          </>
                        )}
                      </p>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold">วันที่เริ่มงานตาม PO</Label>
                    <DatePickerThaiBE
                      disabled={!isEditingHeader}
                      value={isEditingHeader ? editStartDate : po.startDate}
                      onChange={(ms) => setEditStartDate(ms)}
                    />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label className="font-bold">วันที่สิ้นสุดงานตาม PO</Label>
                    <DatePickerThaiBE
                      disabled={!isEditingHeader}
                      value={isEditingHeader ? editEndDate : po.endDate}
                      onChange={(ms) => setEditEndDate(ms)}
                    />
                  </div>
                  <div className="space-y-2 min-w-0 sm:col-span-2">
                    <Label className="font-bold">สถานะใบสั่งซื้อ</Label>
                    <Select disabled value={po.status || 'pending'}>
                      <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pending">Pending</SelectItem>
                        {po.status === 'active' && (
                          <SelectItem value="active">Active</SelectItem>
                        )}
                        <SelectItem value="closed">Closed</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      <strong>Pending → Active:</strong> ปุ่มอนุมัติ PO · <strong>Closed → Active:</strong> ปุ่มเปิด PO กลับ (สำหรับปิด payroll หลังวางบิล)
                    </p>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="font-bold">หมายเหตุ</Label>
                  <Textarea
                    disabled={!isEditingHeader}
                    value={isEditingHeader ? editNotes : (po.notes || '')}
                    onChange={(e) => setEditNotes(e.target.value)}
                  />
                </div>
                <div className="flex flex-wrap gap-2 justify-end pt-2 border-t">
                  {isEditingHeader && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-10 gap-1.5"
                        disabled={isSavingHeader}
                        onClick={() => setIsEditingHeader(false)}
                      >
                        <X className="h-4 w-4" />
                        ยกเลิก
                      </Button>
                      <Button
                        type="button"
                        className="h-10 gap-1.5"
                        disabled={isSavingHeader}
                        onClick={() => void handleSaveHeader()}
                      >
                        {isSavingHeader ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                        บันทึกการแก้ไข
                      </Button>
                    </>
                  )}
                  {po.status === 'pending' && canApprovePo && (
                    <Button
                      className="gap-2 bg-emerald-600 hover:bg-emerald-700 h-10"
                      disabled={isApprovingPo}
                      onClick={() => void handleApprovePO()}
                    >
                      {isApprovingPo ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      อนุมัติ PO (Active)
                    </Button>
                  )}
                  {po.status === 'closed' && canApprovePo && (
                    <Button
                      className="gap-2 bg-emerald-600 hover:bg-emerald-700 h-10"
                      disabled={isReopeningPo}
                      onClick={() => void handleReopenPo()}
                    >
                      {isReopeningPo ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RotateCcw className="h-4 w-4" />
                      )}
                      เปิด PO กลับ (Active)
                    </Button>
                  )}
                  {po.status === 'pending' && isAdminUser && (
                    <Button
                      variant="destructive"
                      className="h-10"
                      disabled={isDeletingPoDoc}
                      onClick={() => void handleDeleteEntirePO()}
                    >
                      {isDeletingPoDoc ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      ลบ PO (Pending)
                    </Button>
                  )}
                  {isContractBasedPO && po.status === 'active' && canEditPo && (
                    <Button
                      variant="outline"
                      className="h-10 border-amber-600 text-amber-900"
                      disabled={isClosingPo || poCloseStaffingBlocksClose}
                      title={
                        poCloseBlockingAssignments.length > 0
                          ? 'ยังมีลูกจ้างอยู่ระหว่างทำงาน — ปิด PO ไม่ได้'
                          : poCloseWaitingMobAssignments.length > 0
                            ? `ต้อง Unassign คนรอ mobilization ${poCloseWaitingMobAssignments.length} คนก่อนปิด PO`
                            : undefined
                      }
                      onClick={() => void handleClosePo()}
                    >
                      {isClosingPo ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      ปิด PO (ไม่สร้าง Wave เพิ่ม)
                    </Button>
                  )}
                  {!isContractBasedPO && po.status === 'active' && canEditPo && (
                    <Button
                      variant="outline"
                      className="h-10 border-amber-600 text-amber-900"
                      disabled={isClosingPo}
                      onClick={() => void handleClosePo()}
                    >
                      {isClosingPo ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      ปิด PO (งานจากใบเสนอราคา)
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {!isContractBasedPO && (
              <Card className="mt-6 border-primary/20 bg-primary/5">
                <CardHeader>
                  <CardTitle className="text-base">งานขายจากใบเสนอราคา (ไม่ใช้ PO Lines / Wave)</CardTitle>
                  <CardDescription>
                    รายการและราคาอ้างอิงจากใบเสนอราคา — อนุมัติ PO แล้วไปออกใบวางบิล / ใบกำกับภาษีได้เลย
                    ไม่ต้องเพิ่มแถวโควต้าตำแหน่งในระบบ PO Lines
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  {!!po.quotationId?.trim() && (
                    <Button variant="outline" asChild>
                      <Link href={`/quotations/${encodeURIComponent(po.quotationId)}`}>เปิดใบเสนอราคา</Link>
                    </Button>
                  )}
                  {blockingInvoices[0] ? (
                    <Button asChild>
                      <Link href={`/draft-invoices/${encodeURIComponent(blockingInvoices[0].id)}`}>เปิดใบแจ้งหนี้</Link>
                    </Button>
                  ) : (
                    <Button
                      disabled={!canCreateInvoice || isCreatingInvoice || po.status !== 'active'}
                      onClick={() => void handleCreateQuotationInvoice()}
                    >
                      {isCreatingInvoice ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      สร้างใบแจ้งหนี้
                    </Button>
                  )}
                  <Button variant="outline" asChild>
                    <Link href="/tax-invoices">ใบกำกับภาษี</Link>
                  </Button>
                </CardContent>
              </Card>
            )}
            </div>
          </section>

          {isContractBasedPO && po.status === 'active' && poCloseStaffingBlocksClose ? (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold tracking-tight border-b pb-2">เงื่อนไขก่อนปิด PO</h2>
              {poCloseBlockingAssignments.length > 0 ? (
                <Alert variant="destructive" className="bg-destructive/5 border-destructive/30">
                  <ShieldAlert className="h-4 w-4" />
                  <AlertTitle>ยังไม่สามารถปิด PO ได้</AlertTitle>
                  <AlertDescription className="text-sm space-y-2">
                    <p>ยังมีลูกจ้างอยู่ระหว่างทำงานบน PO นี้ — ให้จบงานหรือ demobilize ที่ Mobilization / Wave Board ก่อน</p>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {pickRosterLinePerWorker(poCloseBlockingAssignments)
                        .sort((a, b) => compareAssignmentWorkerNamesTh(a, b, allWorkers))
                        .map((mob) => {
                          const name =
                            mobilizationWorkerNameFromWorker(
                              allWorkers?.find((w) => w.id === mob.workerId),
                            ) || mob.assignmentNo;
                          return (
                            <li key={mob.id}>
                              <span className="font-medium">{name}</span>
                              <span className="text-muted-foreground">
                                {' '}
                                — {assignmentDeploymentStatusLabelTh(mob.deploymentStatus)}
                              </span>
                            </li>
                          );
                        })}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              {poCloseWaitingMobAssignments.length > 0 ? (
                <Card className="border-amber-200 bg-amber-50/40">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base flex items-center gap-2 text-amber-950">
                      <UserMinus className="h-4 w-4 shrink-0" />
                      ลูกจ้างรอ mobilization — ต้อง Unassign ก่อนปิด PO
                    </CardTitle>
                    <CardDescription className="text-amber-900/90 text-sm leading-relaxed">
                      ถอนมอบหมายทีละคนจากรายการด้านล่างจนครบ — จากนั้นปุ่ม{' '}
                      <strong>ปิด PO</strong> จึงจะใช้ได้
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-amber-100/50">
                          <TableHead className="pl-6">ลูกจ้าง</TableHead>
                          <TableHead>รหัสมอบหมาย</TableHead>
                          <TableHead>สถานะ</TableHead>
                          <TableHead className="text-right pr-6">ดำเนินการ</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {poCloseWaitingMobAssignments.map((mob) => {
                          const name =
                            mobilizationWorkerNameFromWorker(
                              allWorkers?.find((w) => w.id === mob.workerId),
                            ) || mob.workerName || '—';
                          const busy = unassigningMobId === mob.id;
                          return (
                            <TableRow key={mob.id}>
                              <TableCell className="pl-6 font-medium">{name}</TableCell>
                              <TableCell className="font-mono text-xs text-muted-foreground">
                                {mob.assignmentNo || mob.id}
                              </TableCell>
                              <TableCell className="text-sm">
                                {assignmentDeploymentStatusLabelTh(mob.deploymentStatus)}
                              </TableCell>
                              <TableCell className="text-right pr-6">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-8 border-amber-700 text-amber-950 hover:bg-amber-100"
                                  disabled={!canEditPo || (unassigningMobId != null && !busy)}
                                  onClick={() => void handleUnassignMobForPoClose(mob)}
                                >
                                  {busy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <UserMinus className="h-3.5 w-3.5 mr-1" />
                                  )}
                                  Unassign
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              ) : null}
            </section>
          ) : null}

          {isContractBasedPO && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold tracking-tight border-b pb-2">
                บรรทัดโควต้า (ตำแหน่ง / จำนวนคน)
              </h2>
              <PoActiveBundleLinesPanel
                bundlePos={[po]}
                bundleLines={poLinesForPanel}
                allPositions={allPositions}
                allMobs={allAssignments}
              />
              {po.status === 'pending' && (
                <p className="text-xs text-muted-foreground px-1">
                  กำหนดตำแหน่งและจำนวนคนที่ต้องการใน PO ก่อน — หลังอนุมัติเป็น Active ให้ไป{' '}
                  <Link href="/po-active-quota-queue" className="text-primary font-semibold underline">
                    คิว PO Active
                  </Link>{' '}
                  เพื่อมอบหมายคนและ Mobilization
                </p>
              )}
              {po.status === 'active' && (
                <Card className="border-dashed border-primary/30 bg-muted/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">ขั้นตอนถัดไป (มอบหมาย / Mobilization)</CardTitle>
                    <CardDescription className="text-sm">
                      หน้า PO ใช้กำหนดตำแหน่งและโควต้าเท่านั้น — มอบหมายคนและ Pre-Mob ทำที่ PO Active / Assignments
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-2 pt-0">
                    {po.poActiveBundleId && (
                      <Button size="sm" asChild>
                        <Link
                          href={`/po-active/${encodeURIComponent(normalizePoActiveBundleId(po.poActiveBundleId))}`}
                        >
                          เปิด PO Active
                        </Link>
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" asChild>
                      <Link href="/po-active-quota-queue">คิวเติมโควต้า</Link>
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link
                        href={`/assignments?poActiveBundleId=${encodeURIComponent(
                          po.poActiveBundleId
                            ? normalizePoActiveBundleId(po.poActiveBundleId)
                            : poActiveBundleKey,
                        )}`}
                      >
                        มอบหมายคน (Assign)
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              )}
            </section>
          )}

          {!isContractBasedPO && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold tracking-tight border-b pb-2">วางบิล / เอกสาร</h2>
              <Card className="border-dashed border-2 border-muted">
                <CardHeader>
                  <CardTitle>ไม่ใช้มอบหมายคนงาน / Wave</CardTitle>
                  <CardDescription>
                    PO จากใบเสนอราคาในที่นี้หมายถึงขายสินค้าหรือบริการครั้งเดียวจบ (ไม่ผูก payroll / ไม่เปิด Wave)
                    หลังส่งมอบตาม PO ให้ไปที่ใบวางบิล → ใบกำกับภาษี → รับเงิน
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  {blockingInvoices[0] ? (
                    <Button asChild>
                      <Link href={`/draft-invoices/${encodeURIComponent(blockingInvoices[0].id)}`}>เปิดใบแจ้งหนี้</Link>
                    </Button>
                  ) : (
                    <Button
                      disabled={!canCreateInvoice || isCreatingInvoice || po.status !== 'active'}
                      onClick={() => void handleCreateQuotationInvoice()}
                    >
                      {isCreatingInvoice ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      สร้างใบแจ้งหนี้
                    </Button>
                  )}
                  <Button variant="outline" asChild>
                    <Link href="/tax-invoices">ใบกำกับภาษี</Link>
                  </Button>
                </CardContent>
              </Card>
            </section>
          )}


        </div>
      </div>
    </AppShell>
  );
}
