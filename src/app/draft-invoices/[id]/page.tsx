'use client';

import { use, useEffect, useMemo, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  ArrowLeft,
  Building2,
  FileText,
  Info,
  Loader2,
  Send,
  CheckCircle2,
  Printer,
  Plus,
  Trash2,
  Ban,
  Pencil,
  FileBadge,
  RefreshCw,
  Paperclip,
  ExternalLink,
} from 'lucide-react';
import {
  CommercialInvoice,
  CommercialInvoiceAttachment,
  CommercialInvoiceLine,
  Customer,
  MainContract,
  PurchaseOrder,
  Quotation,
  BankAccount,
  User,
} from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { useCollection, useFirestore, useDoc, useMemoFirebase, useUser, useFirebaseApp } from '@/firebase';
import { useWorkersByIds } from '@/hooks/use-workers-by-ids';
import {
  loadWorkerDisplayNames,
  replaceWorkerIdsWithDisplayNames,
  workerIdsInInvoiceText,
  workerRegistryDisplayName,
} from '@/lib/commercial/invoice-worker-display-name';
import { useAppUser } from '@/hooks/use-app-user';
import { canCreate, canEdit, canView, isSystemAdmin } from '@/lib/permissions';
import { isSimpleAccounting, isSimpleAdmin } from '@/lib/simple-tier-model';
import { collection, doc, query, where } from 'firebase/firestore';
import { formatDateTimeThaiBE, formatStoredDateThaiBE, htmlDateValueToTimestampMs, timestampToHtmlDateValue } from '@/lib/date-thai';
import { TripBillingPeriodEditor } from '@/components/commercial/trip-billing-period-editor';
import {
  evaluateTripInvoicePeriod,
  previewTripInvoicePeriodForInvoice,
} from '@/lib/services/trip-invoice-period';
import { isPlausibleBillingYmd, plausibleBillingYmd } from '@/lib/commercial/trip-invoice-period';
import { shouldOmitCommercialInvoiceGenerationWarning } from '@/lib/services/billing-line-generator';
import {
  listBillingRetroPrompts,
  type BillingRetroChoices,
  type BillingRetroPromptSet,
} from '@/lib/commercial/billing-reversal-days';
import { BillingReversalConfirmDialog } from '@/components/commercial/billing-reversal-confirm-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  confirmCommercialInvoiceBilling,
  reopenCommercialInvoiceForCustomerRevision,
  sendCommercialDraftToCustomer,
  voidCommercialInvoice,
  saveCommercialDraftInvoiceAsNewRevision,
  regenerateCommercialDraftInvoiceFromTimesheets,
  addCommercialInvoiceAttachment,
  removeCommercialInvoiceAttachment,
  QUOTATION_PO_WAVE_PLACEHOLDER,
  PO_MONTH_WAVE_PLACEHOLDER,
} from '@/lib/services/commercial-invoice-service';
import { prepareCommercialBillingLines } from '@/lib/commercial/mob-demob-invoice-lines';
import { isCommercialInvoiceLatestEditable } from '@/lib/commercial/commercial-invoice-revision';
import {
  COMMERCIAL_INVOICE_ATTACHMENT_MIME_ACCEPT,
  MAX_COMMERCIAL_INVOICE_ATTACHMENT_BYTES,
  MAX_COMMERCIAL_INVOICE_ATTACHMENTS,
  deleteCommercialInvoiceAttachmentFile,
  uploadCommercialInvoiceAttachment,
  validateCommercialInvoiceAttachmentFile,
} from '@/lib/storage/commercial-invoice-attachments';
import {
  buildCommercialInvoicePrintHtml,
  COMMERCIAL_INVOICE_PRINT_MODES,
  commercialInvoicePrintModeLabel,
  openStandardPrintWindow,
  type CommercialInvoicePrintMode,
} from '@/lib/documents/standard-document-print';
import { stripCommercialLinePoPrefix, translateCommercialLineDescriptionToEn, translateCommercialWaveCodeToEn } from '@/lib/documents/commercial-line-description-en';
import { presentDocumentLineUnit } from '@/lib/documents/line-unit';
import { printT, type PrintDocumentLocale } from '@/lib/documents/document-print-i18n';
import { useDocumentPrintLocale } from '@/hooks/use-document-print-locale';
import { DocumentPrintLocaleToggle } from '@/components/documents/document-print-locale-toggle';
import { DocumentShareButton } from '@/components/documents/document-share-controls';
import { AuthorizedSignatoryActions } from '@/components/documents/authorized-signatory-actions';
import { PrintMarksDialog } from '@/components/documents/print-marks-dialog';
import { usePersistedPrintMarks } from '@/components/documents/use-persisted-print-marks';
import { useResolvedUserSignature } from '@/components/documents/use-user-signature-url';
import { authorizedSignatureReady } from '@/lib/types/document-signature';
import { loadDocumentPrintImages, userIdFromSignatureUrl } from '@/lib/storage/print-signature-image';
import {
  createTaxInvoiceDraftFromIssuedCommercial,
  updateLinkedInvoiceTermNotes,
} from '@/lib/services/tax-invoice-from-commercial-service';
import { verifyOpecCustomerPaymentForCommercial } from '@/lib/services/commercial-payment-flow-service';
import {
  QUOTATION_TAX_TERMS_OPTIONS,
  isTaxExemptTerms,
  normalizeQuotationTaxTerms,
  quotationTaxTermsLabel,
  taxPercentFromTaxTerms,
  type QuotationTaxTerms,
} from '@/lib/commercial/quotation-tax-terms';
import { updateDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function newLineId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function statusBadge(invoice: CommercialInvoice) {
  const status = invoice.status;
  if (status === 'PENDING_CUSTOMER' && invoice.customerRevisionRequestedAt) {
    return (
      <Badge className="bg-orange-700" title="ลูกค้าแจ้งร้องขอแก้ไขผ่าน portal">
        ร้องขอแก้ไข
      </Badge>
    );
  }
  switch (status) {
    case 'DRAFT':
      return (
        <Badge variant="secondary" title="ตรวจยอดภายใน — ยังไม่แสดงใน portal ลูกค้า">
          ตรวจภายใน (DRAFT)
        </Badge>
      );
    case 'PENDING_CUSTOMER':
      return <Badge className="bg-amber-600">รอลูกค้าตรวจ</Badge>;
    case 'ISSUED':
      return <Badge className="bg-green-600">ยืนยันเรียกเก็บแล้ว</Badge>;
    case 'VOID':
      return <Badge variant="outline">ยกเลิก</Badge>;
    case 'REVISED':
      return <Badge className="bg-slate-600">มีการแก้ไข (REVISED)</Badge>;
    default:
      if (invoice.supersededByInvoiceId) {
        return <Badge className="bg-slate-600">มีการแก้ไข (REVISED)</Badge>;
      }
      return <Badge variant="outline">{status}</Badge>;
  }
}

export default function DraftInvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: authUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const { toast } = useToast();
  const attachInputRef = useRef<HTMLInputElement>(null);
  const notesCardRef = useRef<HTMLDivElement>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [voidBusy, setVoidBusy] = useState(false);
  const [regenerateBusy, setRegenerateBusy] = useState(false);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [tripBillStartMs, setTripBillStartMs] = useState<number | null>(null);
  const [tripBillEndMs, setTripBillEndMs] = useState<number | null>(null);
  const [tripBillMeta, setTripBillMeta] = useState<{
    suggestedStart: string;
    suggestedEnd: string;
    lastD1: string;
  } | null>(null);
  const [tripPeriodConfirm, setTripPeriodConfirm] = useState<{ messages: string[] } | null>(null);
  const [tripPeriodEditing, setTripPeriodEditing] = useState(false);
  const tripPeriodAckRef = useRef(false);
  const tripPeriodSaveRef = useRef(false);
  const tripPeriodOverrideRef = useRef<{ startYmd: string; endYmd: string } | null>(null);
  const [retroPrompts, setRetroPrompts] = useState<BillingRetroPromptSet | null>(null);
  const [taxFromComBusy, setTaxFromComBusy] = useState(false);
  const [offerTaxDialogOpen, setOfferTaxDialogOpen] = useState(false);
  const [offerExemptDialogOpen, setOfferExemptDialogOpen] = useState(false);
  const [taxTermsSaving, setTaxTermsSaving] = useState(false);
  const [draftLines, setDraftLines] = useState<CommercialInvoiceLine[]>([]);
  const [notesDraft, setNotesDraft] = useState('');
  /** ต้องกด「แก้ไข/เพิ่มรายการ」ก่อน จึงแก้จำนวน/ราคา/หมายเหตุได้ */
  const [linesEditing, setLinesEditing] = useState(false);
  /** ใบที่ออกใบกำกับภาษีแล้ว — แก้ได้เฉพาะ Term & Note */
  const [notesOnlyEditing, setNotesOnlyEditing] = useState(false);
  const [verifyPayBusy, setVerifyPayBusy] = useState(false);
  const [verifyBankId, setVerifyBankId] = useState<string>('');
  const [verifyEntryDate, setVerifyEntryDate] = useState('');
  const [attachUploading, setAttachUploading] = useState(false);
  const [attachRemovingId, setAttachRemovingId] = useState<string | null>(null);

  const isAccountingActor = useMemo(
    () => !!currentUser && (isSystemAdmin(currentUser) || isSimpleAccounting(currentUser)),
    [currentUser],
  );

  const canSee = useMemo(
    () => !!currentUser && canView(currentUser, 'draft_invoices'),
    [currentUser]
  );
  const canAct = useMemo(
    () => !!currentUser && canEdit(currentUser, 'draft_invoices'),
    [currentUser]
  );
  const canAdminVoid = useMemo(
    () => !!currentUser && (isSystemAdmin(currentUser) || isSimpleAdmin(currentUser)),
    [currentUser],
  );
  const canCreateTax = useMemo(
    () => !!currentUser && canCreate(currentUser, 'tax_invoices'),
    [currentUser]
  );

  const invRef = useMemoFirebase(
    () => (firestore && canSee ? doc(firestore, 'commercial_invoices', id) : null),
    [firestore, canSee, id]
  );
  const { data: invoice, isLoading } = useDoc<CommercialInvoice>(invRef as any);
  const preparerSignature = useResolvedUserSignature(invoice?.createdByUid, invoice?.createdByName);

  const bankListQ = useMemoFirebase(() => {
    if (!firestore || !isAccountingActor) return null;
    /** ไม่ใส่ orderBy ใน query — หลีกเลี่ยง composite index; เรียงชื่อฝั่ง client */
    return query(collection(firestore, 'bank_accounts'), where('status', '==', 'ACTIVE'));
  }, [firestore, isAccountingActor]);
  const { data: bankListRaw } = useCollection<BankAccount>(bankListQ as any);
  const bankList = useMemo(() => {
    const list = bankListRaw ?? [];
    return [...list].sort((a, b) =>
      (a.accountName || '').localeCompare(b.accountName || '', 'th', { sensitivity: 'base' }),
    );
  }, [bankListRaw]);

  const visibleGenerationWarnings = useMemo(() => {
    const raw = invoice?.generationWarnings;
    if (!raw?.length) return [];
    return raw.filter((w) => !shouldOmitCommercialInvoiceGenerationWarning(w));
  }, [invoice?.generationWarnings]);

  const noteWorkerIds = useMemo(
    () => workerIdsInInvoiceText(invoice?.notes, invoice?.coveredWorkerIds),
    [invoice?.notes, invoice?.coveredWorkerIds],
  );
  const noteWorkersById = useWorkersByIds(firestore, noteWorkerIds);
  const noteWorkerNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const [id, worker] of noteWorkersById) {
      const name = workerRegistryDisplayName(worker);
      if (name) m.set(id, name);
    }
    return m;
  }, [noteWorkersById]);

  useEffect(() => {
    if (!invoice) return;
    setDraftLines(prepareCommercialBillingLines((invoice.lines ?? []).map((l) => ({ ...l }))));
    setNotesDraft(invoice.notes ?? '');
    setLinesEditing(false);
    setNotesOnlyEditing(false);
  }, [invoice?.id, invoice?.updatedAt]);

  useEffect(() => {
    if (!invoice || noteWorkerNameById.size === 0) return;
    setNotesDraft((prev) => {
      const stored = invoice.notes ?? '';
      const resolved = replaceWorkerIdsWithDisplayNames(stored, noteWorkerNameById);
      if (prev !== stored && prev !== resolved) return prev;
      return resolved;
    });
  }, [invoice?.id, invoice?.notes, noteWorkerNameById]);

  useEffect(() => {
    setVerifyEntryDate((d) => (d ? d : timestampToHtmlDateValue(Date.now())));
  }, []);

  const custRef = useMemoFirebase(
    () =>
      firestore && invoice?.customerId ? doc(firestore, 'customers', invoice.customerId) : null,
    [firestore, invoice?.customerId]
  );
  const { data: customer } = useDoc<Customer>(custRef as any);

  const companyProfileRef = useMemoFirebase(
    () => (firestore && canSee ? doc(firestore, 'system', 'company_profile') : null),
    [firestore, canSee]
  );
  const { data: companyProfile } = useDoc<{
    companyNameTh?: string;
    companyNameEn?: string;
    taxId?: string;
    phone?: string;
    email?: string;
    addressLine1?: string;
    addressLine2?: string;
    documentHeaderStampUrl?: string;
  }>(companyProfileRef as any);

  const poRef = useMemoFirebase(
    () =>
      firestore &&
      invoice?.poId &&
      invoice.poId !== '__quotation_po__' &&
      invoice.poId !== '__equipment_rental__' &&
      !invoice.poId.startsWith('__')
        ? doc(firestore, 'purchase_orders', invoice.poId)
        : null,
    [firestore, invoice?.poId]
  );
  const { data: purchaseOrder } = useDoc<PurchaseOrder>(poRef as any);

  const contractIdForPrint = invoice?.contractId || purchaseOrder?.contractId;
  const mainContractRef = useMemoFirebase(
    () =>
      firestore && contractIdForPrint
        ? doc(firestore, 'main_contracts', contractIdForPrint)
        : null,
    [firestore, contractIdForPrint]
  );
  const { data: mainContract } = useDoc<MainContract>(mainContractRef as any);

  const quotationRef = useMemoFirebase(
    () =>
      firestore && purchaseOrder?.quotationId
        ? doc(firestore, 'quotations', purchaseOrder.quotationId)
        : null,
    [firestore, purchaseOrder?.quotationId],
  );
  const { data: quotation } = useDoc<Quotation>(quotationRef as any);

  const { printLocale, setPrintLocale } = useDocumentPrintLocale();
  const [printMode, setPrintMode] = useState<CommercialInvoicePrintMode>('invoice');
  const [marksDialogOpen, setMarksDialogOpen] = useState(false);
  const {
    includePreparerSignature,
    setIncludePreparerSignature,
    includeAuthorizedSignature,
    setIncludeAuthorizedSignature,
    includeStamp,
    setIncludeStamp,
  } = usePersistedPrintMarks(
    'commercial_invoices',
    id,
    invoice && invoice.id === id ? authorizedSignatureReady(invoice.authorizedSignatory) : undefined,
  );

  /** โหมด ENG ขณะแก้ไข — คงข้อความบรรทัดเป็นอังกฤษ (ไม่ต้องสลับไทย) */
  useEffect(() => {
    if (!linesEditing || printLocale !== 'en') return;
    setDraftLines((rows) =>
      rows.map((r) => ({
        ...r,
        description: translateCommercialLineDescriptionToEn(r.description || ''),
      })),
    );
  }, [linesEditing, printLocale]);

  const invoiceTaxTerms = useMemo(
    () => (invoice ? normalizeQuotationTaxTerms(invoice.taxTerms, invoice.vatPercent) : 'VAT_7'),
    [invoice],
  );
  const invoiceIsTaxExempt = isTaxExemptTerms(invoiceTaxTerms);

  const previewTotals = useMemo(() => {
    if (!invoice) return { before: 0, vat: 0, total: 0 };
    const before = roundMoney(
      draftLines.reduce((s, l) => s + roundMoney(l.quantity * l.unitPrice), 0),
    );
    const vatPct = taxPercentFromTaxTerms(invoiceTaxTerms);
    const vat = roundMoney((before * vatPct) / 100);
    return { before, vat, total: roundMoney(before + vat) };
  }, [draftLines, invoice, invoiceTaxTerms]);

  const canRegenerateFromTimesheets = useMemo(() => {
    if (!invoice || !canAct || invoice.status !== 'DRAFT') return false;
    return invoice.waveId !== QUOTATION_PO_WAVE_PLACEHOLDER;
  }, [invoice, canAct]);

  const isTripInvoice = Boolean(
    invoice &&
      (invoice.billingMode === 'TRIP' ||
        invoice.sourceTripBillingBatchId ||
        (invoice.memberMobCycleIds?.length ?? 0) > 0),
  );

  useEffect(() => {
    if (!invoice || !isTripInvoice || tripPeriodEditing) return;
    if (!isPlausibleBillingYmd(invoice.periodStart) || !isPlausibleBillingYmd(invoice.periodEnd)) {
      return;
    }
    setTripBillStartMs(htmlDateValueToTimestampMs(invoice.periodStart) ?? null);
    setTripBillEndMs(htmlDateValueToTimestampMs(invoice.periodEnd) ?? null);
  }, [invoice?.id, invoice?.periodStart, invoice?.periodEnd, isTripInvoice, tripPeriodEditing]);

  useEffect(() => {
    if (!firestore || !invoice || !isTripInvoice) {
      setTripBillMeta(null);
      return;
    }
    let cancelled = false;
    void previewTripInvoicePeriodForInvoice(firestore, {
      mobCycleIds: invoice.memberMobCycleIds ?? [],
      workerIds: invoice.coveredWorkerIds ?? [],
      poIds: [invoice.poId, ...(invoice.sourcePoIds ?? [])],
    })
      .then((preview) => {
        if (cancelled || !preview) return;
        setTripBillMeta({
          suggestedStart: preview.range.startYmd,
          suggestedEnd: preview.range.endYmd,
          lastD1: preview.lastD1,
        });
        const storedOk =
          isPlausibleBillingYmd(invoice.periodStart) && isPlausibleBillingYmd(invoice.periodEnd);
        if (!storedOk) {
          setTripBillStartMs(htmlDateValueToTimestampMs(preview.range.startYmd) ?? null);
          setTripBillEndMs(htmlDateValueToTimestampMs(preview.range.endYmd) ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) setTripBillMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [firestore, invoice?.id, isTripInvoice, invoice?.memberMobCycleIds, invoice?.coveredWorkerIds, invoice?.poId]);

  const docEn = printLocale === 'en';
  const moneyLoc = docEn ? 'en-GB' : 'th-TH';
  const docL = printLocale as PrintDocumentLocale;

  const lineDescription = useMemo(() => {
    return (raw: string, workerName?: string) => {
      const base = stripCommercialLinePoPrefix(raw || '—') + (workerName ? ` (${workerName})` : '');
      if (printLocale === 'en') return translateCommercialLineDescriptionToEn(base);
      return base;
    };
  }, [printLocale]);

  const waveDisplay = useMemo(() => {
    if (invoice?.waveId === QUOTATION_PO_WAVE_PLACEHOLDER) {
      const no = (quotation?.quotationNo || '').trim();
      if (docEn) return no ? `Quotation (${no})` : 'Quotation';
      return no ? `ใบเสนอราคา (${no})` : 'ใบเสนอราคา';
    }
    const raw =
      invoice?.waveId === PO_MONTH_WAVE_PLACEHOLDER
        ? invoice.waveCode || (docEn ? 'PO+month (all waves)' : 'PO+งวด (รวม wave)')
        : invoice?.waveCode || '—';
    return docEn ? translateCommercialWaveCodeToEn(raw) : raw;
  }, [invoice?.waveCode, invoice?.waveId, docEn, quotation?.quotationNo]);

  const lineCols = useMemo(() => {
    const L = printLocale as PrintDocumentLocale;
    return L === 'en'
      ? { desc: 'Description', qty: 'Qty', uom: 'Unit', unit: 'Unit price', amt: 'Amount' }
      : { desc: 'รายละเอียด', qty: 'จำนวน', uom: 'หน่วย', unit: 'ราคา/หน่วย', amt: 'จำนวนเงิน' };
  }, [printLocale]);

  const handlePrintCommercial = async (
    withPreparerSignature = false,
    withAuthorizedSignature = false,
    withStamp = false,
  ) => {
    if (!invoice) return;
    const authorizedReady = authorizedSignatureReady(invoice.authorizedSignatory);
    const images = await loadDocumentPrintImages({
      includePreparer: withPreparerSignature,
      preparerUid: preparerSignature.uid,
      includeAuthorized: withAuthorizedSignature && authorizedReady,
      signerUid:
        invoice.authorizedSignatory?.signerUid ||
        userIdFromSignatureUrl(invoice.authorizedSignatory?.signatureImageUrl),
      includeStamp: withStamp,
    });
    if (withPreparerSignature && !images.preparer) {
      toast({ title: 'ยังไม่มีลายเซ็นผู้จัดเตรียมเอกสาร', description: 'พิมพ์ช่องซ้ายโดยไม่มีรูปลายเซ็น' });
    }
    if (withAuthorizedSignature && (!authorizedReady || !images.authorized)) {
      toast({ title: 'ยังไม่มีลายเซ็นผู้มีอำนาจลงนาม', description: 'พิมพ์ช่องกลางโดยไม่มีรูปลายเซ็น' });
    }
    if (withStamp && !images.stamp) {
      toast({ title: 'ยังไม่มีตรายาง', description: 'พิมพ์โดยไม่มีตรายาง — ตั้งได้ที่หัวเอกสารบริษัท' });
    }
    const printNameById =
      noteWorkerNameById.size > 0 || !firestore
        ? noteWorkerNameById
        : await loadWorkerDisplayNames(firestore, noteWorkerIds);
    const invoiceForPrint = {
      ...(invoice.status === 'DRAFT' && canAct ? { ...invoice, notes: notesDraft } : invoice),
      notes: replaceWorkerIdsWithDisplayNames(
        invoice.status === 'DRAFT' && canAct ? notesDraft : invoice.notes,
        printNameById,
      ),
    };
    const body = buildCommercialInvoicePrintHtml({
      company: companyProfile ?? undefined,
      invoice: invoiceForPrint,
      customer: customer ?? undefined,
      purchaseOrder: purchaseOrder ?? undefined,
      mainContract: mainContract ?? undefined,
      quotation: quotation ?? undefined,
      lines: prepareCommercialBillingLines(draftLines),
      amountBeforeTax: previewTotals.before,
      vatAmount: previewTotals.vat,
      totalAmount: previewTotals.total,
      printedAtMs: Date.now(),
      locale: printLocale,
      printMode,
      printMarks: {
        preparerSignatureImageUrl: images.preparer,
        authorizedSignatureImageUrl: images.authorized,
        stampImageUrl: images.stamp,
      },
    });
    if (
      !(await openStandardPrintWindow({
        windowTitle: invoice.invoiceNo,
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
  };

  if (isUserLoading || userLoading || !currentUser) return null;

  if (!canSee) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-6 text-muted-foreground">ไม่มีสิทธิ์</div>
      </AppShell>
    );
  }

  if (isLoading) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-6">กำลังโหลด…</div>
      </AppShell>
    );
  }

  if (!invoice) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-6 space-y-4">
          <p className="text-muted-foreground">ไม่พบใบแจ้งหนี้ — อาจถูกลบหรือยกเลิกแล้ว</p>
          <Button variant="outline" asChild>
            <Link href="/draft-invoices">
              <ArrowLeft className="mr-2 h-4 w-4" />
              กลับรายการใบแจ้งหนี้
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/accounting/trip-billing">ไปหน้าทำใบแจ้งหนี้แบบ Trip</Link>
          </Button>
        </div>
      </AppShell>
    );
  }

  const handleSendToCustomer = async () => {
    if (!firestore || !currentUser || !canAct) return;
    setActionBusy(true);
    try {
      await sendCommercialDraftToCustomer(firestore, invoice.id, currentUser);
      toast({
        title: 'ส่งให้ลูกค้าแล้ว',
        description: invoice.customerRevisionRequestedAt
          ? 'ส่งเวอร์ชันแก้ไขให้ลูกค้าตรวจอีกครั้ง — สถานะรอลูกค้า'
          : 'เอกสารปรากฏใน Client Portal — สถานะรอลูกค้าตรวจสอบ',
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ส่งไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleReopenForRevision = async () => {
    if (!firestore || !currentUser || !canAct) return;
    setActionBusy(true);
    try {
      await reopenCommercialInvoiceForCustomerRevision(firestore, invoice.id, currentUser);
      toast({
        title: 'เปิดโหมดแก้ไขแล้ว',
        description: 'แก้ไขรายการในตารางด้านล่าง บันทึก แล้วส่งกลับให้ลูกค้าตรวจอีกครั้ง',
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'เปิดแก้ไขไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setActionBusy(false);
    }
  };

  const canEditAttachments =
    !!canAct &&
    !!invoice &&
    isCommercialInvoiceLatestEditable(invoice) &&
    (invoice.status === 'DRAFT' || invoice.status === 'PENDING_CUSTOMER');
  const invoiceAttachments = invoice?.attachments ?? [];
  const isLatestRevision = !!invoice && isCommercialInvoiceLatestEditable(invoice);
  const supersededById = (invoice?.supersededByInvoiceId || '').trim();

  const handleAttachFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length || !firestore || !currentUser || !authUser || !invoice || !canEditAttachments) {
      e.target.value = '';
      return;
    }
    setAttachUploading(true);
    try {
      let count = invoiceAttachments.length;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (count >= MAX_COMMERCIAL_INVOICE_ATTACHMENTS) {
          toast({
            variant: 'destructive',
            title: 'ครบจำนวนไฟล์แล้ว',
            description: `แนบได้สูงสุด ${MAX_COMMERCIAL_INVOICE_ATTACHMENTS} ไฟล์ — ลบบางรายการก่อนเพิ่ม`,
          });
          break;
        }
        const v = validateCommercialInvoiceAttachmentFile(file);
        if (v) {
          toast({ variant: 'destructive', title: file.name, description: v });
          continue;
        }
        const att = await uploadCommercialInvoiceAttachment(
          firebaseApp,
          invoice.id,
          file,
          authUser.uid,
          currentUser.displayName || authUser.email || currentUser.id,
        );
        await addCommercialInvoiceAttachment(firestore, invoice.id, att, currentUser);
        count += 1;
      }
      toast({
        title: 'แนบเอกสารแล้ว',
        description: `ลูกค้าจะเปิดดูไฟล์เหล่านี้ได้ตอนตรวจใบวางบิล (สูงสุด ${MAX_COMMERCIAL_INVOICE_ATTACHMENTS} ไฟล์ · รูปบีบไม่เกิน 500 KB · PDF ไม่เกิน ${MAX_COMMERCIAL_INVOICE_ATTACHMENT_BYTES / (1024 * 1024)} MB)`,
      });
    } catch (err) {
      console.error(err);
      toast({
        variant: 'destructive',
        title: 'แนบเอกสารไม่สำเร็จ',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAttachUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveAttachment = async (att: CommercialInvoiceAttachment) => {
    if (!firestore || !currentUser || !invoice || !canEditAttachments) return;
    setAttachRemovingId(att.id);
    try {
      try {
        await deleteCommercialInvoiceAttachmentFile(firebaseApp, att.storagePath);
      } catch {
        /* file may already be gone */
      }
      await removeCommercialInvoiceAttachment(firestore, invoice.id, att.id, currentUser);
      toast({ title: 'ลบเอกสารแนบแล้ว' });
    } catch (err) {
      console.error(err);
      toast({
        variant: 'destructive',
        title: 'ลบไม่สำเร็จ',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAttachRemovingId(null);
    }
  };

  const handleManagerConfirm = async () => {
    if (!firestore || !currentUser || !canAct || !invoice) return;
    setActionBusy(true);
    try {
      await confirmCommercialInvoiceBilling(firestore, invoice, currentUser, 'INTERNAL');
      toast({
        title: 'ยืนยันแล้ว',
        description: 'บันทึกการยืนยันยอดเรียกเก็บ (ฝั่ง OPEC)',
      });
      if (isTaxExemptTerms(normalizeQuotationTaxTerms(invoice.taxTerms, invoice.vatPercent))) {
        setOfferExemptDialogOpen(true);
      } else if (canCreateTax && !invoice.linkedTaxInvoiceId) {
        setOfferTaxDialogOpen(true);
      }
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ยืนยันไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveTaxTerms = async (next: QuotationTaxTerms) => {
    if (!firestore || !invoice || invoice.status !== 'DRAFT' || !canAct) return;
    if (!isCommercialInvoiceLatestEditable(invoice)) {
      toast({ variant: 'destructive', title: 'แก้ไขไม่ได้', description: 'เอกสารรุ่นนี้ถูกแทนที่แล้ว' });
      return;
    }
    setTaxTermsSaving(true);
    try {
      const vatPercent = taxPercentFromTaxTerms(next);
      const amountBeforeTax = roundMoney(Number(invoice.amountBeforeTax) || 0);
      const vatAmount = roundMoney((amountBeforeTax * vatPercent) / 100);
      const totalAmount = roundMoney(amountBeforeTax + vatAmount);
      await updateDocumentNonBlocking(doc(firestore, 'commercial_invoices', invoice.id), {
        taxTerms: next,
        vatPercent,
        vatAmount,
        totalAmount,
        updatedAt: Date.now(),
      });
      toast({ title: 'บันทึกข้อกำหนดภาษีแล้ว', description: quotationTaxTermsLabel(next) });
    } catch (e) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTaxTermsSaving(false);
    }
  };

  const handleSaveDraftLines = async () => {
    if (!firestore || !currentUser || !canAct || !invoice || invoice.status !== 'DRAFT') return;
    if (!isCommercialInvoiceLatestEditable(invoice)) {
      toast({
        variant: 'destructive',
        title: 'แก้ไขไม่ได้',
        description: 'เอกสารรุ่นนี้ถูกแทนที่แล้ว — เปิดรุ่นล่าสุดเพื่อแก้ไข',
      });
      return;
    }
    setSaveBusy(true);
    try {
      const created = await saveCommercialDraftInvoiceAsNewRevision(
        firestore,
        invoice.id,
        draftLines,
        currentUser,
        { notes: notesDraft },
      );
      toast({
        title: 'บันทึกรุ่นใหม่แล้ว',
        description: `เลขที่ ${created.invoiceNo} — เอกสารเดิมเปิดดูได้อย่างเดียว`,
      });
      setLinesEditing(false);
      router.push(`/draft-invoices/${created.id}`);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaveBusy(false);
    }
  };

  const cancelLinesEditing = () => {
    if (!invoice) return;
    setDraftLines(prepareCommercialBillingLines((invoice.lines ?? []).map((l) => ({ ...l }))));
    setNotesDraft(replaceWorkerIdsWithDisplayNames(invoice.notes ?? '', noteWorkerNameById));
    setLinesEditing(false);
  };

  const handleSaveIssuedTermNotes = async () => {
    if (!firestore || !currentUser || !invoice?.linkedTaxInvoiceId || invoice.status !== 'ISSUED') return;
    setSaveBusy(true);
    try {
      const saved = await updateLinkedInvoiceTermNotes(firestore, invoice, notesDraft, currentUser);
      setNotesOnlyEditing(false);
      toast({
        title: 'บันทึก Term & Note แล้ว',
        description: saved.taxInvoiceNo
          ? `อัปเดตใบเรียกเก็บและใบกำกับภาษี ${saved.taxInvoiceNo} แล้ว — รายการ เลขที่ และวันที่ยังเหมือนเดิม`
          : 'อัปเดตใบเรียกเก็บและใบกำกับภาษีแล้ว — รายการ เลขที่ และวันที่ยังเหมือนเดิม',
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaveBusy(false);
    }
  };

  const displayTripStartYmd =
    plausibleBillingYmd(invoice?.periodStart) || tripBillMeta?.suggestedStart || '';
  const displayTripEndYmd =
    plausibleBillingYmd(invoice?.periodEnd) || tripBillMeta?.suggestedEnd || '';

  const seedTripPeriodPickers = (startYmd: string, endYmd: string) => {
    setTripBillStartMs(startYmd ? htmlDateValueToTimestampMs(startYmd) ?? null : null);
    setTripBillEndMs(endYmd ? htmlDateValueToTimestampMs(endYmd) ?? null : null);
  };

  const tripPeriodPayload = (acknowledgeWarnings?: boolean) => {
    if (!isTripInvoice) return undefined;
    const startYmd =
      plausibleBillingYmd(tripPeriodOverrideRef.current?.startYmd) ||
      plausibleBillingYmd(timestampToHtmlDateValue(tripBillStartMs)) ||
      plausibleBillingYmd(displayTripStartYmd) ||
      plausibleBillingYmd(tripBillMeta?.suggestedStart);
    const endYmd =
      plausibleBillingYmd(tripPeriodOverrideRef.current?.endYmd) ||
      plausibleBillingYmd(timestampToHtmlDateValue(tripBillEndMs)) ||
      plausibleBillingYmd(displayTripEndYmd) ||
      plausibleBillingYmd(tripBillMeta?.suggestedEnd);
    if (!startYmd || !endYmd) return undefined;
    return {
      startYmd,
      endYmd,
      suggestedStart: tripBillMeta?.suggestedStart,
      suggestedEnd: tripBillMeta?.suggestedEnd,
      lastD1: tripBillMeta?.lastD1,
      acknowledgeWarnings,
    };
  };

  const beginRegenerate = async (
    acknowledgeTripPeriod = false,
    opts?: { applyImmediately?: boolean },
  ) => {
    if (!firestore || !currentUser || !canAct || !invoice || !canRegenerateFromTimesheets) return;
    setRegenerateBusy(true);
    try {
      if (isTripInvoice) {
        const startYmd =
          plausibleBillingYmd(tripPeriodOverrideRef.current?.startYmd) ||
          plausibleBillingYmd(timestampToHtmlDateValue(tripBillStartMs)) ||
          plausibleBillingYmd(displayTripStartYmd) ||
          plausibleBillingYmd(tripBillMeta?.suggestedStart);
        const endYmd =
          plausibleBillingYmd(tripPeriodOverrideRef.current?.endYmd) ||
          plausibleBillingYmd(timestampToHtmlDateValue(tripBillEndMs)) ||
          plausibleBillingYmd(displayTripEndYmd) ||
          plausibleBillingYmd(tripBillMeta?.suggestedEnd);
        if (!startYmd || !endYmd) {
          throw new Error('กำหนดวันเริ่มต้นและวันสิ้นสุดของงวด Trip');
        }
        const evaluation = await evaluateTripInvoicePeriod(firestore, {
          startYmd,
          endYmd,
          poIds: [invoice.poId, ...(invoice.sourcePoIds ?? [])],
          workerIds: invoice.coveredWorkerIds ?? [],
          suggestedStart: tripBillMeta?.suggestedStart || invoice.periodStart,
          suggestedEnd: tripBillMeta?.suggestedEnd || invoice.periodEnd,
          lastD1: tripBillMeta?.lastD1 || '',
          ignoreInvoiceId: invoice.id,
        });
        if (evaluation.blockMessage) throw new Error(evaluation.blockMessage);
        if (evaluation.confirmMessages.length > 0 && !acknowledgeTripPeriod) {
          tripPeriodAckRef.current = false;
          setTripPeriodConfirm({ messages: evaluation.confirmMessages });
          return;
        }
        tripPeriodAckRef.current = acknowledgeTripPeriod || evaluation.confirmMessages.length === 0;
      }
      const poId = String(invoice.poId || '').trim();
      if (!poId) {
        setRegenConfirmOpen(true);
        return;
      }
      const period = tripPeriodPayload(tripPeriodAckRef.current);
      const covered = (invoice.coveredWorkerIds ?? []).map((id) => id.trim()).filter(Boolean);
      const prompts = await listBillingRetroPrompts(
        firestore,
        poId,
        period?.startYmd || invoice.periodStart,
        period?.endYmd || invoice.periodEnd,
        covered.length > 0 ? covered : undefined,
      );
      if (prompts.reversals.length > 0 || prompts.addedDays.length > 0) setRetroPrompts(prompts);
      else if (opts?.applyImmediately) await handleRegenerateFromTimesheets();
      else setRegenConfirmOpen(true);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ตรวจวันหักเงินคืนหรือวันจ่ายเพิ่มไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRegenerateBusy(false);
    }
  };

  const handleRegenerateFromTimesheets = async (choices?: BillingRetroChoices) => {
    if (!firestore || !currentUser || !canAct || !invoice || !canRegenerateFromTimesheets) return;
    setRegenerateBusy(true);
    try {
      const tripPeriod = tripPeriodPayload(tripPeriodAckRef.current);
      const res = await regenerateCommercialDraftInvoiceFromTimesheets(
        firestore,
        invoice.id,
        currentUser,
        {
          ...(choices
            ? {
                billingReversalIncludeByWorkerId: choices.reversalIncludeByWorkerId,
                billingAddedDayIncludeByWorkerId: choices.addedDayIncludeByWorkerId,
              }
            : {}),
          ...(tripPeriod ? { tripPeriod } : {}),
        },
      );
      toast({
        title: tripPeriodSaveRef.current ? 'บันทึกช่วงวันที่แล้ว' : 'ดึงรายการใหม่แล้ว',
        description: `${res.lineCount} บรรทัด (จาก ${res.timesheetCount} แถว timesheet) — ค่าแรงคำนวณตามช่วงวันที่ที่บันทึก`,
      });
      setTripPeriodEditing(false);
      tripPeriodSaveRef.current = false;
      tripPeriodOverrideRef.current = null;
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ดึงรายการใหม่ไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRegenerateBusy(false);
    }
  };

  const handleVoid = async () => {
    if (!firestore || !currentUser || !invoice) return;
    const draftLike = invoice.status === 'DRAFT' || invoice.status === 'PENDING_CUSTOMER';
    if (!canAdminVoid && !(canAct && draftLike)) return;
    setVoidBusy(true);
    try {
      await voidCommercialInvoice(firestore, invoice.id, currentUser);
      toast({
        title: 'ยกเลิกแล้ว',
        description: 'ยกเลิกแล้ว — คนในใบนี้กลับไปเลือกสร้างใบใหม่ได้',
      });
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

  const handleCreateTaxFromCommercial = async () => {
    if (!firestore || !currentUser || !invoice) return;
    if (!isCommercialInvoiceLatestEditable(invoice) || invoice.status !== 'ISSUED') {
      toast({
        variant: 'destructive',
        title: 'ออกใบกำกับไม่ได้',
        description: 'เลือกได้เฉพาะใบแจ้งหนี้ที่ยืนยันแล้วและเป็นฉบับล่าสุด',
      });
      return;
    }
    setTaxFromComBusy(true);
    try {
      const { taxInvoiceId } = await createTaxInvoiceDraftFromIssuedCommercial(firestore, invoice.id, currentUser);
      toast({
        title: 'สร้างใบกำกับภาษีร่างแล้ว',
        description:
          'ยังไม่ออกเลข INV — ส่งลูกค้า/พิมพ์ได้จากหน้าใบกำกับ (มีประทับ DRAFT) จนกว่าจะกด ISSUED',
      });
      router.push(`/tax-invoices/${taxInvoiceId}`);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ไม่สามารถสร้าง',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTaxFromComBusy(false);
    }
  };

  const handleVerifyOpecPayment = async () => {
    if (!firestore || !currentUser || !invoice) return;
    if (!verifyBankId.trim() || !verifyEntryDate?.trim()) {
      toast({ variant: 'destructive', title: 'กรุณาเลือกบัญชีและวันที่รับเงิน' });
      return;
    }
    setVerifyPayBusy(true);
    try {
      const r = await verifyOpecCustomerPaymentForCommercial(
        firestore,
        invoice.id,
        currentUser as User,
        { bankAccountId: verifyBankId, entryDate: verifyEntryDate },
      );
      toast({
        title: 'ยืนยันรับเงินแล้ว',
        description: r.taxInvoiceNo
          ? `ออกใบกำกับ ${r.taxInvoiceNo} (ISSUED) · สมุด ${r.entryNo} — ตรวจรายละเอียดที่เมนูใบกำกับ/ใบเสร็จ`
          : `สินค้ายกเว้นภาษี · ออกใบเสร็จและลงสมุด ${r.entryNo} แล้ว — ไม่สร้างใบกำกับภาษี`,
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setVerifyPayBusy(false);
    }
  };

  const patchDraftLine = (lineId: string, patch: Partial<CommercialInvoiceLine>) => {
    setDraftLines((rows) =>
      rows.map((r) => {
        if (r.id !== lineId) return r;
        const next = { ...r, ...patch };
        const qty = roundMoney(Number(next.quantity) || 0);
        const unit = roundMoney(Number(next.unitPrice) || 0);
        return { ...next, quantity: qty, unitPrice: unit, amount: roundMoney(qty * unit) };
      }),
    );
  };

  const removeDraftLine = (lineId: string) => {
    setDraftLines((rows) => rows.filter((r) => r.id !== lineId));
  };

  const addManualAdjustmentLine = () => {
    setDraftLines((rows) => [
      ...rows,
      {
        id: newLineId(),
        description: docEn
          ? 'New line (specify details)'
          : 'รายการใหม่ (ระบุรายละเอียด)',
        quantity: 1,
        unitPrice: 0,
        amount: 0,
        lineSource: 'manual',
      },
    ]);
  };

  const canEditDraftLines = Boolean(
    invoice && invoice.status === 'DRAFT' && canAct && linesEditing && isLatestRevision,
  );
  const canEditIssuedTermNotes = Boolean(
    invoice &&
      invoice.status === 'ISSUED' &&
      invoice.linkedTaxInvoiceId &&
      isLatestRevision &&
      (canAct || canCreateTax),
  );

  /** ปุ่มขออนุมัติลายเซ็นต์ — DRAFT/รอลูกค้าอยู่กับชุดปุ่มดำเนินการ · ISSUED อยู่ในกล่องขั้นตอนบัญชี */
  const signatoryWithActionRow =
    (invoice.status === 'DRAFT' || invoice.status === 'PENDING_CUSTOMER') &&
    isLatestRevision &&
    (canAct || canAdminVoid);
  const signatoryActions =
    invoice.status !== 'VOID' && currentUser ? (
      <AuthorizedSignatoryActions
        sourceCollection="commercial_invoices"
        sourceId={invoice.id}
        documentNo={invoice.invoiceNo}
        documentLabel="ใบแจ้งหนี้"
        mark={invoice.authorizedSignatory}
        currentUser={currentUser}
        layout={signatoryWithActionRow ? 'inline' : 'stack'}
      />
    ) : null;

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 p-4 md:p-6 max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/draft-invoices">
              <ArrowLeft className="h-4 w-4 mr-1" />
              รายการ
            </Link>
          </Button>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-bold flex items-center gap-2 flex-wrap">
              <FileText className="h-6 w-6 shrink-0" />
              <span className="font-mono">{invoice.invoiceNo}</span>
              {statusBadge(invoice)}
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {printT(docL, 'commercialNotTaxInvoice')}
            </p>
          </div>
          <div className="print:hidden flex flex-col items-end gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <DocumentPrintLocaleToggle
              printLocale={printLocale}
              setPrintLocale={setPrintLocale}
              showLabel
            />
            <Select value={printMode} onValueChange={(v) => setPrintMode(v as CommercialInvoicePrintMode)}>
              <SelectTrigger className="h-9 w-[13rem] text-xs" aria-label="รูปแบบเอกสารพิมพ์">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COMMERCIAL_INVOICE_PRINT_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode} className="text-xs">
                    {commercialInvoicePrintModeLabel(mode, docL)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              type="button"
              onClick={() => {
                if (printMode !== 'invoice') {
                  void handlePrintCommercial(false, false, false);
                  return;
                }
                setMarksDialogOpen(true);
              }}
            >
              <Printer className="h-4 w-4" />
              พิมพ์
            </Button>
            <DocumentShareButton
              collectionName="commercial_invoices"
              documentId={invoice.id}
              currentUser={currentUser}
              sharedWith={invoice.sharedWith}
              sharedWithUids={invoice.sharedWithUids}
              size="sm"
            />
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
              >
                <Info className="h-4 w-4" />
                ขั้นตอนการเรียกเก็บ
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 space-y-2 text-sm">
              <p>
                <strong>ตรวจภายใน (DRAFT)</strong> — ตรวจยอดและรายการให้ถูกต้อง จากนั้นกด{' '}
                <strong>ส่งให้ลูกค้าตรวจสอบ</strong> เพื่อแสดงใน Client Portal
              </p>
              <p>
                <strong>รอลูกค้าตรวจ</strong> — ลูกค้า (Approver) หรือผู้จัดการฝั่ง OPEC สามารถกดยืนยันยอดได้
              </p>
              <p className="text-xs text-muted-foreground">
                หลังยืนยันเรียกเก็บแล้ว — ฝ่ายบัญชีสร้าง <strong>ใบกำกับภาษี (กับใบวางบิล)</strong> ส่งลูกค้า — แยกจาก{' '}
                <strong>ใบเสร็จรับเงิน</strong> ที่ออกหลังลูกค้าโอนแล้วบัญชีตรวจสอบและยืนยันรับเงิน (ยังไม่ e-Tax)
              </p>
            </PopoverContent>
          </Popover>
          {/* ยืนยันเรียกเก็บแล้ว (ISSUED) อยู่ในกล่องขั้นตอนบัญชี · DRAFT/รอลูกค้าอยู่กับชุดปุ่มด้านล่าง */}
          {invoice.status !== 'ISSUED' && !signatoryWithActionRow ? signatoryActions : null}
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
          preparerName={invoice.createdByName}
          authorizedReady={authorizedSignatureReady(invoice.authorizedSignatory)}
          authorizedPending={invoice.authorizedSignatory?.status === 'PENDING'}
          authorizedName={invoice.authorizedSignatory?.signerName}
          stampReady={Boolean((companyProfile?.documentHeaderStampUrl || '').trim())}
          onConfirm={() => {
            setMarksDialogOpen(false);
            void handlePrintCommercial(includePreparerSignature, includeAuthorizedSignature, includeStamp);
          }}
        />

        {invoice.status === 'REVISED' || supersededById ? (
          <Alert className="border-slate-300 bg-slate-50/90 dark:bg-slate-900/40">
            <Info className="h-4 w-4" />
            <AlertTitle>เอกสารรุ่นเก่า (REVISED) — เปิดดูอย่างเดียว</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>รุ่นนี้ถูกแทนที่แล้วหลังบันทึกแก้ไข — แก้ไขหรือส่งลูกค้าได้เฉพาะรุ่นล่าสุดเท่านั้น</p>
              {supersededById ? (
                <Button type="button" variant="outline" size="sm" asChild>
                  <Link href={`/draft-invoices/${supersededById}`}>เปิดรุ่นล่าสุด</Link>
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {invoice.customerRevisionRequestedAt && (
          <Alert className="border-purple-300 bg-purple-50/80 dark:bg-purple-950/30">
            <AlertTitle>ข้อความจากลูกค้า (ร้องขอแก้ไข)</AlertTitle>
            <AlertDescription className="space-y-2">
              <span className="block text-xs text-muted-foreground">
                แจ้งเมื่อ {formatDateTimeThaiBE(invoice.customerRevisionRequestedAt)}
              </span>
              <p className="whitespace-pre-wrap text-sm">
                {invoice.customerRevisionRequestNote?.trim() ? invoice.customerRevisionRequestNote : '—'}
              </p>
              {canAct && invoice.status === 'PENDING_CUSTOMER' && (
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    type="button"
                    className="gap-2 shrink-0"
                    onClick={() => void handleReopenForRevision()}
                    disabled={actionBusy}
                  >
                    {actionBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                    แก้ไขรายการ
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0 border-purple-400"
                    disabled
                    title='กด "แก้ไขรายการ" ก่อน แล้วแก้ในตาราง บันทึก และใช้ปุ่มส่งกลับด้านบน'
                  >
                    ส่งกลับไปให้ลูกค้าตรวจสอบ
                  </Button>
                </div>
              )}
              {canAct && invoice.status === 'DRAFT' && (
                <p className="text-xs text-muted-foreground pt-1">
                  แก้ไขรายการในตารางด้านล่าง แล้วใช้ปุ่ม &quot;ส่งกลับไปให้ลูกค้าตรวจสอบ&quot; ด้านบนเมื่อเสร็จ
                </p>
              )}
            </AlertDescription>
          </Alert>
        )}

        {invoice.status === 'ISSUED' && invoice.customerApprovedAt && (
          <p className="text-sm text-green-700">
            ยืนยันเรียกเก็บแล้ว {formatDateTimeThaiBE(invoice.customerApprovedAt)}
            {invoice.customerApprovedByName ? ` · ${invoice.customerApprovedByName}` : ''}
            {invoice.customerApprovalSource === 'CLIENT_PORTAL' ? ' (ลูกค้า)' : ' (OPEC)'}
          </p>
        )}

        {invoice.status === 'ISSUED' && invoice.customerPaymentReportedAt && !invoice.opecPaymentVerifiedAt && (
          <Alert className="border-amber-200 bg-amber-50/80 dark:bg-amber-950/25">
            <AlertTitle>ลูกค้าแจ้งชำระเงิน</AlertTitle>
            <AlertDescription className="space-y-3 text-sm">
              {invoice.customerPaymentProofUrl ? (
                <p>
                  หลักฐานแนบ:{' '}
                  <a
                    className="text-primary underline font-medium"
                    href={invoice.customerPaymentProofUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    เปิดไฟล์
                  </a>
                  {invoice.customerPaymentProofFileName ? ` (${invoice.customerPaymentProofFileName})` : ''}
                </p>
              ) : (
                <p>ไม่มี URL แนบ (ข้อมูลเก่า)</p>
              )}
              {isAccountingActor ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
                  <div className="space-y-1 min-w-[200px]">
                    <Label className="text-xs">รับเข้าบัญชีธนาคาร</Label>
                    <Select value={verifyBankId} onValueChange={setVerifyBankId}>
                      <SelectTrigger>
                        <SelectValue placeholder="เลือกบัญชี" />
                      </SelectTrigger>
                      <SelectContent>
                        {(bankList ?? []).map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.accountName} — {b.bankName} ({b.accountNumber})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">วันที่รับเงิน (ลงสมุด)</Label>
                    <Input
                      type="date"
                      className="w-[11rem]"
                      value={verifyEntryDate}
                      onChange={(e) => setVerifyEntryDate(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    className="gap-2"
                    disabled={verifyPayBusy || !verifyBankId}
                    onClick={() => void handleVerifyOpecPayment()}
                  >
                    {verifyPayBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    {invoiceIsTaxExempt
                      ? 'ยืนยันรับเงิน · ออกใบเสร็จ (ยกเว้นภาษี) · ลง cashbook'
                      : 'ยืนยันรับเงิน · ออกใบกำกับ (ISSUED) · ลง cashbook'}
                  </Button>
                </div>
              ) : (
                <p className="text-muted-foreground text-xs">เฉพาะบัญชี/แอดมิน — ตรวจสอบหลักฐานแล้วกดยืนยันตามขั้นตอน</p>
              )}
            </AlertDescription>
          </Alert>
        )}

        {invoice.status === 'ISSUED' && invoice.opecPaymentVerifiedAt && (
          <p className="text-sm text-slate-700 dark:text-slate-300">
            รับรองรับเงินแล้ว {formatDateTimeThaiBE(invoice.opecPaymentVerifiedAt)}
            {invoice.opecPaymentCashbookEntryId
              ? ` · cashbook: ${invoice.opecPaymentCashbookEntryId.slice(0, 8)}…`
              : ''}
          </p>
        )}

        {invoice.status === 'ISSUED' && invoiceIsTaxExempt && (
          <Alert className="border-amber-300 bg-amber-50/90 dark:bg-amber-950/30">
            <Info className="h-4 w-4" />
            <AlertTitle>สินค้า/บริการยกเว้นภาษี — ไม่ต้องออกใบกำกับภาษี</AlertTitle>
            <AlertDescription className="space-y-2 text-sm">
              <p>
                ตามข้อกำหนดภาษีของใบเสนอราคา/ใบแจ้งหนี้นี้ ระบบ<strong>ข้ามการออกใบกำกับภาษี</strong> —
                เมื่อลูกค้าคอนเฟิร์มการจ่ายเงินแล้ว ให้แจ้งฝ่ายบัญชีตรวจสอบหลักฐาน แล้วออก<strong>ใบเสร็จรับเงิน</strong>ตามปกติ
              </p>
              <p className="text-xs text-muted-foreground">
                สถานะแจ้งจ่ายจากลูกค้า:{' '}
                {invoice.customerPaymentReportedAt
                  ? `แจ้งแล้ว ${formatDateTimeThaiBE(invoice.customerPaymentReportedAt)} — รอบัญชีตรวจสอบ`
                  : 'ยังไม่มีการแจ้งจากลูกค้า'}
              </p>
            </AlertDescription>
          </Alert>
        )}

        {invoice.status === 'ISSUED' && !invoiceIsTaxExempt && (
          <Alert className="border-emerald-200 bg-emerald-50/80 dark:bg-emerald-950/25">
            <FileBadge className="h-4 w-4" />
            <AlertTitle>ขั้นตอนบัญชี — ใบกำกับภาษี แยกจาก ใบเสร็จรับเงิน</AlertTitle>
            <AlertDescription className="space-y-2 text-sm">
              <p>
                สร้าง <strong>ใบวางบิล + ใบกำกับภาษี (ตัวจริง)</strong> จากใบนี้เพื่อส่งลูกค้า — <strong>ใบเสร็จรับเงิน</strong> ออก
                หลังลูกค้าโอนและบัญชียืนยันรับเงิน (พิมพ์/ e-Tax ตามนโยบายบริษัท)
              </p>
              <div className="flex flex-wrap items-end gap-2">
              {invoice.linkedTaxInvoiceId ? (
                <Button variant="default" className="gap-2 w-fit" asChild>
                  <Link href={`/tax-invoices/${invoice.linkedTaxInvoiceId}`}>
                    <FileBadge className="h-4 w-4" />
                    เปิดใบกำกับภาษี
                  </Link>
                </Button>
              ) : canCreateTax ? (
                <Button
                  type="button"
                  className="gap-2 w-fit"
                  disabled={taxFromComBusy}
                  onClick={() => void handleCreateTaxFromCommercial()}
                >
                  {taxFromComBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileBadge className="h-4 w-4" />}
                  สร้างใบกำกับภาษี(ตัวจริง)
                </Button>
              ) : (
                <p className="text-muted-foreground">
                  ให้ผู้มีสิทธิ์เมนูใบกำกับภาษีสร้างจากใบเรียกเก็บนี้ (หรือขอสิทธิ์บัญชี)
                </p>
              )}
              {canAdminVoid && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button type="button" variant="destructive" className="gap-2" disabled={voidBusy}>
                        {voidBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                        ยกเลิกใบนี้ (VOID)
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>ยกเลิกใบแจ้งหนี้นี้?</AlertDialogTitle>
                        <AlertDialogDescription>
                          เฉพาะผู้ดูแลระบบ — ใช้เมื่อยอดยืนยันแล้วแต่ยังไม่ถูกต้อง สถานะจะเป็น VOID และสร้างใบใหม่จากงวด / PO ได้
                          {invoice.linkedTaxInvoiceId
                            ? ' · ถ้ามีใบกำกับภาษีที่ยังใช้งานอยู่ ต้องยกเลิกใบกำกับภาษีก่อน'
                            : ' · ยังไม่มีใบกำกับภาษีผูก — ยกเลิกได้ทันที'}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>ไม่</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          onClick={() => void handleVoid()}
                        >
                          ยืนยันยกเลิก
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
              )}
              {canEditIssuedTermNotes && !notesOnlyEditing ? (
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2 bg-white"
                  onClick={() => {
                    setNotesDraft(replaceWorkerIdsWithDisplayNames(invoice.notes ?? '', noteWorkerNameById));
                    setNotesOnlyEditing(true);
                    window.setTimeout(() => {
                      notesCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 50);
                  }}
                >
                  <Pencil className="h-4 w-4" />
                  แก้ไข
                </Button>
              ) : null}
              {signatoryActions ? <div className="ml-auto">{signatoryActions}</div> : null}
              </div>
            </AlertDescription>
          </Alert>
        )}

        <div
          className={
            visibleGenerationWarnings.length > 0 ||
            canEditAttachments ||
            invoiceAttachments.length > 0 ||
            (invoice.status === 'DRAFT' && isLatestRevision)
              ? 'grid gap-4 items-start lg:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]'
              : 'grid gap-4 items-start'
          }
        >
          <div className="min-w-0 space-y-4">
        <Card>
          <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 text-sm">
            <div
              className={`sm:col-span-2 grid gap-3 ${
                invoice.coveredWorkerIds && invoice.coveredWorkerIds.length > 0
                  ? 'sm:grid-cols-3'
                  : 'sm:grid-cols-2'
              }`}
            >
            <div className="flex items-start gap-2">
              <Building2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
              <div>
                <div className="text-muted-foreground text-xs">{printT(docL, 'customerInfo')}</div>
                <div className="font-medium">{customer?.name ?? invoice.customerId}</div>
              </div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs">{printT(docL, 'docDate')}</div>
              <div>{formatStoredDateThaiBE(invoice.issueDate)}</div>
            </div>
            {invoice.coveredWorkerIds && invoice.coveredWorkerIds.length > 0 ? (
              <div>
                <div className="text-muted-foreground text-xs">
                  {docEn ? 'Workers in this partial invoice' : 'คนงานในใบ partial'}
                </div>
                <div className="text-sm">
                  {invoice.coveredWorkerIds.length} {docEn ? 'worker(s)' : 'คน'}
                  {invoice.partialPoMonthBatchNo
                    ? ` · ${docEn ? 'Batch' : 'รอบ'} ${invoice.partialPoMonthBatchNo}`
                    : ''}
                </div>
              </div>
            ) : null}
            </div>
            <div className="sm:col-span-2">
              <div className="text-muted-foreground text-xs">Wave</div>
              <div className="font-mono">
                {invoice.waveId === QUOTATION_PO_WAVE_PLACEHOLDER ||
                invoice.waveId === PO_MONTH_WAVE_PLACEHOLDER ? (
                  <span>{waveDisplay}</span>
                ) : (
                  <>
                    <span className="font-mono">{waveDisplay}</span>
                    <span className="text-muted-foreground text-xs ml-2 font-mono">
                      ({invoice.waveId.slice(0, 10)}…)
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className={isTripInvoice && canRegenerateFromTimesheets ? 'sm:col-span-2' : undefined}>
              <div className="text-muted-foreground text-xs">
                {invoice.waveId === QUOTATION_PO_WAVE_PLACEHOLDER
                  ? printT(docL, 'billingPeriod')
                  : printT(docL, 'timesheetPeriod')}
              </div>
              {isTripInvoice && canRegenerateFromTimesheets ? (
                <div className="mt-1">
                  <TripBillingPeriodEditor
                    editing={tripPeriodEditing}
                    canEdit
                    saving={regenerateBusy}
                    startMs={tripBillStartMs}
                    endMs={tripBillEndMs}
                    onStart={setTripBillStartMs}
                    onEnd={setTripBillEndMs}
                    displayStartYmd={displayTripStartYmd}
                    displayEndYmd={displayTripEndYmd}
                    suggestedStart={tripBillMeta?.suggestedStart}
                    suggestedEnd={tripBillMeta?.suggestedEnd}
                    lastD1={tripBillMeta?.lastD1}
                    disabled={saveBusy || actionBusy || linesEditing}
                    onEdit={() => {
                      seedTripPeriodPickers(displayTripStartYmd, displayTripEndYmd);
                      setTripPeriodEditing(true);
                    }}
                    onCancel={() => {
                      setTripPeriodEditing(false);
                      tripPeriodSaveRef.current = false;
                      tripPeriodOverrideRef.current = null;
                    }}
                    onSave={() => {
                      const startYmd =
                        plausibleBillingYmd(timestampToHtmlDateValue(tripBillStartMs)) ||
                        plausibleBillingYmd(displayTripStartYmd);
                      const endYmd =
                        plausibleBillingYmd(timestampToHtmlDateValue(tripBillEndMs)) ||
                        plausibleBillingYmd(displayTripEndYmd);
                      tripPeriodOverrideRef.current =
                        startYmd && endYmd ? { startYmd, endYmd } : null;
                      tripPeriodSaveRef.current = true;
                      void beginRegenerate(false, { applyImmediately: true });
                    }}
                    onResetSuggested={
                      tripBillMeta
                        ? () =>
                            seedTripPeriodPickers(tripBillMeta.suggestedStart, tripBillMeta.suggestedEnd)
                        : undefined
                    }
                  />
                </div>
              ) : (
                <div>
                  {formatStoredDateThaiBE(invoice.periodStart)} — {formatStoredDateThaiBE(invoice.periodEnd)}
                </div>
              )}
            </div>
            <div className="sm:col-span-2 grid gap-3 sm:grid-cols-3 sm:items-start">
              <div>
                <div className="text-muted-foreground text-xs">PO</div>
                {invoice.equipmentRentalContractId ? (
                  <Link
                    className="text-primary underline font-mono"
                    href={`/rent-contracts/${invoice.equipmentRentalContractId}`}
                  >
                    เปิดสัญญาเช่า
                  </Link>
                ) : invoice.poId?.startsWith('__') ? (
                  <span className="text-muted-foreground text-sm">—</span>
                ) : (
                  <Link className="text-primary underline font-mono" href={`/purchase-orders/${invoice.poId}`}>
                    เปิด PO
                  </Link>
                )}
              </div>
              <div>
                <div className="text-muted-foreground text-xs">{docEn ? 'Created by' : 'ผู้สร้าง'}</div>
                <div>{invoice.createdByName}</div>
              </div>
              <div className="space-y-1.5">
                <div className="text-muted-foreground text-xs">ข้อกำหนดภาษี</div>
                {invoice.status === 'DRAFT' && canAct && isLatestRevision ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={invoiceTaxTerms}
                      disabled={taxTermsSaving}
                      onValueChange={(v) => void handleSaveTaxTerms(v as QuotationTaxTerms)}
                    >
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {QUOTATION_TAX_TERMS_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {taxTermsSaving ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                  </div>
                ) : (
                  <div className="font-medium">{quotationTaxTermsLabel(invoiceTaxTerms)}</div>
                )}
                {invoiceIsTaxExempt ? (
                  <p className="text-xs text-amber-800">
                    ยกเว้นภาษี — ยืนยันใบแจ้งหนี้แล้วจะข้ามใบกำกับภาษี ไปออกใบเสร็จรับเงินได้หลังลูกค้าจ่าย
                  </p>
                ) : null}
              </div>
            </div>
          </CardContent>
        </Card>

        {canAct && invoice.status === 'DRAFT' && isLatestRevision && (
          <div className="print:hidden space-y-3">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
              {!linesEditing ? (
                <Button
                  type="button"
                  className="h-10 w-full justify-center gap-2 px-3"
                  onClick={() => setLinesEditing(true)}
                  disabled={actionBusy || saveBusy || regenerateBusy}
                >
                  <Pencil className="h-4 w-4" />
                  แก้ไข/เพิ่มรายการ
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-10 w-full justify-center gap-2 px-3"
                    onClick={() => void handleSaveDraftLines()}
                    disabled={saveBusy}
                  >
                    {saveBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    บันทึกเป็นรุ่นใหม่ (R…)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 w-full justify-center gap-2 px-3"
                    onClick={addManualAdjustmentLine}
                    disabled={saveBusy}
                  >
                    <Plus className="h-4 w-4" />
                    เพิ่มบรรทัด
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-10 w-full justify-center gap-2 px-3"
                    onClick={cancelLinesEditing}
                    disabled={saveBusy}
                  >
                    ยกเลิกแก้ไข
                  </Button>
                </>
              )}
              {canRegenerateFromTimesheets && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 w-full justify-center gap-2 border-blue-300 px-3 text-blue-800 hover:bg-blue-50 dark:text-blue-200 dark:hover:bg-blue-950/40"
                    disabled={regenerateBusy || saveBusy || actionBusy || linesEditing}
                    onClick={() => void beginRegenerate()}
                  >
                    {regenerateBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    ดึงจาก timesheet ใหม่
                  </Button>
                  <AlertDialog
                    open={tripPeriodConfirm != null}
                    onOpenChange={(open) => !open && setTripPeriodConfirm(null)}
                  >
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>ยืนยันช่วงงวด Trip?</AlertDialogTitle>
                        <AlertDialogDescription asChild>
                          <div className="space-y-2 text-sm text-muted-foreground">
                            {tripPeriodConfirm?.messages.map((m) => (
                              <p key={m}>{m}</p>
                            ))}
                          </div>
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
                        <AlertDialogAction onClick={() => {
                          setTripPeriodConfirm(null);
                          void beginRegenerate(true, {
                            applyImmediately: tripPeriodSaveRef.current,
                          });
                        }}>
                          ยืนยันช่วงวันที่
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <AlertDialog open={regenConfirmOpen} onOpenChange={setRegenConfirmOpen}>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>ดึงรายการจาก timesheet ใหม่?</AlertDialogTitle>
                        <AlertDialogDescription>
                          ระบบจะคำนวณบรรทัดค่าแรงจาก timesheet ที่บันทึกในงวดนี้อีกครั้ง รวมวันทำงานที่ payroll
                          จ่ายแล้ว แม้จะอยู่ในช่วงระหว่างรอบขึ้นไซต์ (รวมทุก wave ใต้ PO สำหรับงวด PO+เดือน)
                          และแทนที่บรรทัดเดิมจาก timesheet — บรรทัดที่เพิ่มเองจะยังอยู่ · เลขที่ใบและสถานะ DRAFT ไม่เปลี่ยน
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void handleRegenerateFromTimesheets()}>
                          ดึงใหม่
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <BillingReversalConfirmDialog
                    reversalPrompts={retroPrompts?.reversals ?? null}
                    addedDayPrompts={retroPrompts?.addedDays ?? null}
                    confirmLabel="ดึงใหม่"
                    busy={regenerateBusy}
                    onCancel={() => setRetroPrompts(null)}
                    onConfirm={(choices) => {
                      setRetroPrompts(null);
                      void handleRegenerateFromTimesheets(choices);
                    }}
                  />
                </>
              )}
              {canAct && (
                <Button
                  className="h-10 w-full justify-center gap-2 px-3"
                  onClick={() => void handleSendToCustomer()}
                  disabled={actionBusy || linesEditing || saveBusy}
                >
                  {actionBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {invoice.customerRevisionRequestedAt
                    ? 'ส่งกลับไปให้ลูกค้าตรวจสอบ (Portal)'
                    : 'ส่งให้ลูกค้าตรวจสอบ (Portal)'}
                </Button>
              )}
              {canAct && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="destructive" className="h-10 w-full justify-center gap-2 px-3" disabled={voidBusy}>
                      {voidBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                      ยกเลิกใบนี้
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>ยกเลิกใบแจ้งหนี้นี้?</AlertDialogTitle>
                      <AlertDialogDescription>
                        ใช้เมื่อเลือกคนไม่ตรงที่ต้องการ เช่น เลือก 3 คนแต่จะออกบิลแค่ 2 คนก่อน
                        สถานะจะเป็น VOID และคนในใบนี้กลับไปเลือกสร้างใบใหม่ได้ (ไม่ลบประวัติเอกสาร)
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>ไม่</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={() => void handleVoid()}
                      >
                      ยืนยันยกเลิก
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              )}
              {signatoryActions}
            </div>
          </div>
        )}

        {invoice.status === 'DRAFT' && isLatestRevision && !canAct && canAdminVoid ? (
          <div className="print:hidden space-y-3">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button type="button" variant="destructive" className="h-10 w-full justify-center gap-2 px-3" disabled={voidBusy}>
                    {voidBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                    ยกเลิกใบนี้ (VOID)
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>ยกเลิกใบแจ้งหนี้นี้?</AlertDialogTitle>
                    <AlertDialogDescription>
                      เฉพาะผู้ดูแลระบบ — สถานะจะเป็น VOID และสามารถสร้างใบใหม่จากงวด / PO ได้อีกครั้ง
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>ไม่</AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      onClick={() => void handleVoid()}
                    >
                    ยืนยันยกเลิก
                  </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              {signatoryActions}
            </div>
          </div>
        ) : null}

        {invoice.status === 'PENDING_CUSTOMER' && (
          <div className="print:hidden space-y-3">
          <Alert className="border-amber-200 bg-amber-50/80">
            <AlertTitle>รอการยืนยันยอด</AlertTitle>
            <AlertDescription>
              {invoice.sentToCustomerAt && (
                <span className="block text-sm">
                  ส่งให้ลูกค้าเมื่อ {formatDateTimeThaiBE(invoice.sentToCustomerAt)}
                  {invoice.sentToCustomerByName ? ` · โดย ${invoice.sentToCustomerByName}` : ''}
                </span>
              )}
              {(canAct || canAdminVoid) && isLatestRevision && (
                <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-3">
                  {canAct && (
                    <Button className="h-10 w-full justify-center gap-2 px-3" variant="default" onClick={() => void handleManagerConfirm()} disabled={actionBusy}>
                      {actionBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      ยืนยันยอดเรียกเก็บ (ฝั่ง OPEC)
                    </Button>
                  )}
                  {canAct && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button type="button" variant="destructive" className="h-10 w-full justify-center gap-2 px-3" disabled={voidBusy}>
                          {voidBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                          ยกเลิกใบนี้
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>ยกเลิกใบแจ้งหนี้นี้?</AlertDialogTitle>
                          <AlertDialogDescription>
                            สถานะจะเป็น VOID และคนในใบนี้กลับไปเลือกสร้างใบใหม่ได้ (ไม่ลบประวัติเอกสาร)
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>ไม่</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => void handleVoid()}
                          >
                            ยืนยันยกเลิก
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                  {signatoryActions}
                </div>
              )}
            </AlertDescription>
          </Alert>
          </div>
        )}

          </div>

          {visibleGenerationWarnings.length > 0 ||
          canEditAttachments ||
          invoiceAttachments.length > 0 ||
          (invoice.status === 'DRAFT' && isLatestRevision) ? (
            <aside className="print:hidden space-y-4 lg:sticky lg:top-4">
              {visibleGenerationWarnings.length > 0 ? (
                <Alert className="border-amber-200 bg-amber-50/80">
                  <AlertTitle>คำเตือนตอนคำนวณ</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4 text-sm space-y-1">
                      {visibleGenerationWarnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              {canEditAttachments ||
              invoiceAttachments.length > 0 ||
              (invoice.status === 'DRAFT' && isLatestRevision) ? (
                <CommercialInvoiceAttachmentsPanel
                  attachments={invoiceAttachments}
                  canEdit={canEditAttachments}
                  uploading={attachUploading}
                  removingId={attachRemovingId}
                  inputRef={attachInputRef}
                  onPick={() => attachInputRef.current?.click()}
                  onFileChange={(e) => void handleAttachFiles(e)}
                  onRemove={(att) => void handleRemoveAttachment(att)}
                  layout="vertical"
                />
              ) : null}
            </aside>
          ) : null}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {docEn ? 'Line items' : 'รายการ'} (
              {prepareCommercialBillingLines(
                invoice.status === 'DRAFT' && canAct ? draftLines : (invoice.lines ?? []),
              ).length}{' '}
              {docEn ? 'rows' : 'แถว'})
            </CardTitle>
            <CardDescription>
              {docEn
                ? `From billable timesheets — ${invoice.timesheetCount ?? '—'} timesheet row(s) total`
                : `จาก timesheet ที่พร้อมวางบิล — รวม ${invoice.timesheetCount ?? '—'} แถว timesheet`}
              {invoice.waveId === PO_MONTH_WAVE_PLACEHOLDER && (
                <span className="block mt-2 rounded-md border border-amber-200 bg-amber-50/90 px-3 py-2 text-sm text-amber-950">
                  <strong className="font-semibold">หมายเหตุ PO+งวด (รวมทุก wave):</strong> ยอดต่อตำแหน่งรวมจาก timesheet ทุก wave / mobilization ใต้ PO ในงวดวันที่เดียวกัน
                  — ไม่เท่ากับการนับเฉพาะหนึ่ง wave บนหน้า «สรุปรายเดือน» คอลัมน์ «รวมชม.» เป็นชั่วโมงทำงาน (เช่น 1 วัน W ≈ 12 ชม.) ไม่ใช่จำนวนวันในคอลัมน์จำนวนของใบนี้
                </span>
              )}
              {invoice.status === 'DRAFT' && canAct && (
                <span className="block mt-1 text-xs">
                  {linesEditing
                    ? 'โหมดแก้ไข — แก้ข้อความ/จำนวน/ราคาได้ และกด「เพิ่มบรรทัด」สำหรับส่วนลดหรือค่าเพิ่ม (ราคาติดลบได้) แล้วกดบันทึก'
                    : 'กด「แก้ไข/เพิ่มรายการ」ก่อน จึงจะแก้ตัวเลขหรือเพิ่มบรรทัดได้'}
                </span>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">{lineCols.desc}</TableHead>
                  <TableHead className="text-right w-24">{lineCols.qty}</TableHead>
                  <TableHead className="text-right w-24">{lineCols.uom}</TableHead>
                  <TableHead className="text-right w-36">{lineCols.unit}</TableHead>
                  <TableHead className="text-right pr-6 w-36">{lineCols.amt}</TableHead>
                  {canEditDraftLines && (
                    <TableHead className="w-12 print:hidden" aria-label="ลบ" />
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(linesEditing
                  ? draftLines
                  : prepareCommercialBillingLines(
                      invoice.status === 'DRAFT' && canAct ? draftLines : (invoice.lines ?? []),
                    )
                ).map((line) => {
                  const isManualLine = line.lineSource === 'manual';
                  const presented = presentDocumentLineUnit(line);
                  const displayDesc = lineDescription(presented.description, line.workerName);
                  const displayUnit = presented.unit;
                  return (
                  <TableRow key={line.id}>
                    <TableCell className="pl-6 max-w-md align-top">
                      {canEditDraftLines ? (
                        <Input
                          className="font-medium text-sm h-9"
                          value={presented.description}
                          onChange={(e) => patchDraftLine(line.id, { description: e.target.value })}
                        />
                      ) : (
                        <div className="font-medium text-sm leading-snug">{displayDesc}</div>
                      )}
                      {isManualLine && (
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {docEn ? 'Manual adjustment' : 'ปรับยอดด้วยมือ'}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right align-top">
                      {canEditDraftLines ? (
                        <Input
                          className="text-right h-9 font-mono text-sm"
                          type="number"
                          step="any"
                          value={line.quantity}
                          onChange={(e) =>
                            patchDraftLine(line.id, { quantity: Number(e.target.value) || 0 })
                          }
                        />
                      ) : (
                        line.quantity
                      )}
                    </TableCell>
                    <TableCell className="text-right align-top">
                      {canEditDraftLines ? (
                        <Input
                          className="text-right h-9 text-sm"
                          value={line.unit ?? (displayUnit === '—' ? '' : displayUnit)}
                          placeholder={lineCols.uom}
                          onChange={(e) => patchDraftLine(line.id, { unit: e.target.value })}
                        />
                      ) : (
                        displayUnit
                      )}
                    </TableCell>
                    <TableCell className="text-right align-top">
                      {canEditDraftLines ? (
                        <Input
                          className="text-right h-9 font-mono text-sm"
                          type="number"
                          step="any"
                          value={line.unitPrice}
                          onChange={(e) =>
                            patchDraftLine(line.id, { unitPrice: Number(e.target.value) || 0 })
                          }
                        />
                      ) : (
                        <>฿{line.unitPrice.toLocaleString(moneyLoc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>
                      )}
                    </TableCell>
                    <TableCell className="text-right pr-6 font-medium align-top font-mono text-sm">
                      ฿
                      {roundMoney(line.quantity * line.unitPrice).toLocaleString(moneyLoc, {
                        minimumFractionDigits: 2, maximumFractionDigits: 2,
                      })}
                    </TableCell>
                    {canEditDraftLines && (
                      <TableCell className="print:hidden align-top">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => removeDraftLine(line.id)}
                          aria-label="ลบแถว"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card ref={notesCardRef} className="border-none shadow-sm bg-white">
          <CardContent className="pt-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
              <div className="space-y-2 order-2 lg:order-1">
                <Label className="text-xs font-black uppercase text-muted-foreground tracking-widest flex items-center gap-2">
                  <Info className="h-3 w-3" /> Term &amp; Note (เงื่อนไขและหมายเหตุ)
                </Label>
                {canEditIssuedTermNotes ? (
                  <p className="text-[11px] text-muted-foreground">
                    ออกใบกำกับภาษีแล้ว — กดแก้ไขเพื่อแก้ได้เฉพาะช่องนี้ เมื่อบันทึก ใบกำกับภาษีจะเปลี่ยนตาม
                    ส่วนรายการ เลขที่ และวันที่คงเดิม
                  </p>
                ) : null}
                <Textarea
                  className={`text-sm min-h-[120px] resize-y${notesOnlyEditing ? ' border-primary ring-1 ring-primary' : ''}`}
                  placeholder="ระบุเงื่อนไขการเรียกเก็บหรือหมายเหตุที่ต้องการแสดงในเอกสารพิมพ์..."
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  disabled={!canEditDraftLines && !notesOnlyEditing}
                />
                {notesOnlyEditing ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={saveBusy}
                      onClick={() => void handleSaveIssuedTermNotes()}
                    >
                      {saveBusy ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
                      บันทึก
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={saveBusy}
                      onClick={() => {
                        setNotesDraft(replaceWorkerIdsWithDisplayNames(invoice.notes ?? '', noteWorkerNameById));
                        setNotesOnlyEditing(false);
                      }}
                    >
                      ยกเลิก
                    </Button>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col sm:flex-row sm:justify-end text-sm order-1 lg:order-2">
                <div className="text-right space-y-1 w-full">
                  <div>
                    <span className="text-muted-foreground">
                      {docEn
                        ? `${printT(docL, 'subtotal')} (${invoice.vatPercent}% VAT)`
                        : `ยอดก่อน VAT (${invoice.vatPercent}%)`}{' '}
                    </span>
                    <span className="font-mono font-medium">
                      ฿
                      {(invoice.status === 'DRAFT' && canAct
                        ? previewTotals.before
                        : invoice.amountBeforeTax
                      ).toLocaleString(moneyLoc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">{printT(docL, 'vat')} </span>
                    <span className="font-mono font-medium">
                      ฿
                      {(invoice.status === 'DRAFT' && canAct ? previewTotals.vat : invoice.vatAmount).toLocaleString(
                        moneyLoc,
                        { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                      )}
                    </span>
                  </div>
                  <div className="text-lg font-bold text-primary pt-2">
                    {printT(docL, 'grandTotal')} ฿
                    {(invoice.status === 'DRAFT' && canAct ? previewTotals.total : invoice.totalAmount).toLocaleString(
                      moneyLoc,
                      { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                    )}{' '}
                    {invoice.currency}
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={offerTaxDialogOpen} onOpenChange={setOfferTaxDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>สร้างใบกำกับภาษี(ตัวจริง) ?</AlertDialogTitle>
            <AlertDialogDescription>
              ระบบจะสร้างใบวางบิลและใบกำกับภาษี (ตัวจริง) จากใบเรียกเก็บนี้เพื่อส่งลูกค้า (คนละชุดกับใบเสร็จรับเงิน) — หลังลูกค้าโอน
              บัญชียืนยันรับเงินแล้วจะออกใบเสร็จรับเงิน ปิด AR / ลง cashbook ตามเมนูบัญชี
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">ภายหลัง</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                setOfferTaxDialogOpen(false);
                void handleCreateTaxFromCommercial();
              }}
            >
              สร้างเลย
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={offerExemptDialogOpen} onOpenChange={setOfferExemptDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>สินค้า/บริการยกเว้นภาษี</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-sm text-left">
              <p>
                ใบแจ้งหนี้นี้กำหนดเป็น<strong>สินค้ายกเว้นภาษี</strong> — ระบบจะ<strong>ไม่ออกใบกำกับภาษี</strong>
              </p>
              <p>
                เมื่อลูกค้าคอนเฟิร์มการจ่ายเงินแล้ว ให้แจ้งฝ่ายบัญชีตรวจสอบหลักฐาน จากนั้นฝ่ายบัญชีจะออก
                <strong>ใบเสร็จรับเงิน</strong>ตามปกติ (ข้ามขั้นตอนใบกำกับ)
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button type="button" onClick={() => setOfferExemptDialogOpen(false)}>
              รับทราบ
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}

function CommercialInvoiceAttachmentsPanel({
  attachments,
  canEdit,
  uploading,
  removingId,
  inputRef,
  onPick,
  onFileChange,
  onRemove,
  layout = 'vertical',
}: {
  attachments: CommercialInvoiceAttachment[];
  canEdit: boolean;
  uploading: boolean;
  removingId: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: () => void;
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onRemove: (att: CommercialInvoiceAttachment) => void;
  layout?: 'vertical' | 'horizontal';
}) {
  const maxPdfMb = MAX_COMMERCIAL_INVOICE_ATTACHMENT_BYTES / (1024 * 1024);
  const horizontal = layout === 'horizontal';
  return (
    <Card className="border-2 border-blue-400 bg-blue-50/50 dark:border-blue-600 dark:bg-blue-950/25 shadow-sm w-full">
      <CardContent
        className={
          horizontal
            ? 'flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between'
            : 'space-y-3 px-4 pb-4 pt-4'
        }
      >
        <div className={horizontal ? 'min-w-0 flex-1 space-y-1' : 'space-y-1'}>
          <div className="text-sm font-semibold text-blue-900 dark:text-blue-100 flex items-center gap-2">
            <Paperclip className="h-4 w-4" />
            เอกสารแนบ
            <Badge variant="secondary" className="font-normal text-[10px]">
              {attachments.length}/{MAX_COMMERCIAL_INVOICE_ATTACHMENTS}
            </Badge>
          </div>
          <p className="text-xs text-blue-900/70 dark:text-blue-100/70">
            รูปบีบไม่เกิน 500 KB หรือ PDF ไม่เกิน {maxPdfMb} MB · สูงสุด {MAX_COMMERCIAL_INVOICE_ATTACHMENTS} ไฟล์ — ลูกค้าเปิดดูได้ตอนตรวจใบวางบิล
          </p>
        </div>

        <div className={horizontal ? 'flex flex-wrap items-center gap-2 shrink-0' : 'space-y-3'}>
          {canEdit && (
            <>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={COMMERCIAL_INVOICE_ATTACHMENT_MIME_ACCEPT}
                className="hidden"
                onChange={onFileChange}
              />
              <Button
                type="button"
                variant="outline"
                className={
                  horizontal
                    ? 'gap-2 border-blue-300 bg-white text-blue-900 hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100'
                    : 'w-full gap-2 border-blue-300 bg-white text-blue-900 hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100'
                }
                disabled={uploading || attachments.length >= MAX_COMMERCIAL_INVOICE_ATTACHMENTS}
                onClick={onPick}
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                แนบเอกสาร
              </Button>
            </>
          )}
          {attachments.length === 0 ? (
            <p className="text-xs text-muted-foreground">{horizontal ? 'ยังไม่มีไฟล์แนบ' : 'ยังไม่มีไฟล์แนบ'}</p>
          ) : (
            <ul className={horizontal ? 'flex flex-wrap gap-1.5' : 'space-y-1.5'}>
              {attachments.map((att) => (
                <li
                  key={att.id}
                  className="flex items-center gap-2 rounded-md border border-blue-200/80 bg-white/80 dark:bg-background/40 px-2 py-1.5 text-xs max-w-full"
                >
                  <a
                    href={att.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 max-w-[14rem] truncate font-medium text-primary hover:underline inline-flex items-center gap-1"
                    title={att.fileName}
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    <span className="truncate">{att.fileName}</span>
                  </a>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 text-destructive"
                      disabled={removingId === att.id}
                      onClick={() => onRemove(att)}
                      aria-label="ลบไฟล์"
                    >
                      {removingId === att.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
