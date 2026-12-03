'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { 
  Plus, 
  Search, 
  Filter, 
  ChevronRight, 
  FileSignature, 
  Building2, 
  Calendar,
  Info,
  Loader2,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Quotation, QuotationStatus, User, Customer } from '@/lib/types';
import { StatusBadge } from '@/components/ui/status-badge';
import { quotationStatusBadge } from '@/lib/commercial/quotation-status-badge';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { collection, query, orderBy, where, getDocs, deleteDoc, doc, limit, type Firestore } from 'firebase/firestore';
import { addDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { useToast } from '@/hooks/use-toast';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription,
  DialogHeader, 
  DialogTitle, 
  DialogTrigger,
  DialogFooter
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CustomerSearchSelect } from '@/components/commercial/customer-search-select';
import {
  QuotationPaymentFieldSlot,
  QuotationPaymentTermFields,
} from '@/components/commercial/quotation-payment-term-fields';
import {
  mergeQuotationPayment,
  quotationPaymentCreateFields,
  quotationPaymentTermError,
} from '@/lib/commercial/quotation-payment-term';
import {
  QUOTATION_TAX_TERMS_OPTIONS,
  normalizeQuotationTaxTerms,
  taxPercentFromTaxTerms,
  type QuotationTaxTerms,
} from '@/lib/commercial/quotation-tax-terms';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { generateNextDocumentCode, getPreviewPattern } from '@/lib/services/numbering-service';
import { useAppUser } from '@/hooks/use-app-user';
import { canView, isSystemAdmin } from '@/lib/permissions';
import {
  documentCreatorDisplayName,
  filterToOwnCreatedDocuments,
} from '@/lib/documents/own-created-list';
import { canManageDocumentShare } from '@/lib/documents/document-share';
import { DocumentShareListMarker } from '@/components/documents/document-share-controls';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { htmlDateValueToTimestampMs, timestampToHtmlDateValue } from '@/lib/date-thai';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';
import { YearMonthScopeSelects } from '@/components/accounting/year-month-scope-selects';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

async function deleteQuotationCascade(firestore: Firestore, quotationId: string) {
  const poSnap = await getDocs(
    query(
      collection(firestore, 'purchase_orders'),
      where('quotationId', '==', quotationId),
      limit(1)
    )
  );
  if (!poSnap.empty) {
    throw new Error('LINKED_PO');
  }

  const linesSnap = await getDocs(collection(firestore, 'quotations', quotationId, 'lines'));
  for (const d of linesSnap.docs) {
    await deleteDoc(d.ref);
  }
  await deleteDoc(doc(firestore, 'quotations', quotationId));
}

export default function QuotationsPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const isAuthorized = useMemo(() => canView(currentUser, 'quotations'), [currentUser]);
  const showAdminDelete = useMemo(() => isSystemAdmin(currentUser), [currentUser]);
  const showShareColumn = useMemo(() => canManageDocumentShare(currentUser), [currentUser]);
  const [deleteTarget, setDeleteTarget] = useState<Quotation | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const quotationsQuery = useMemoFirebase(() => {
    if (!firestore || !isAuthorized) return null;
    return query(collection(firestore, 'quotations'), orderBy('createdAt', 'desc'));
  }, [firestore, isAuthorized]);

  const { data: quotations, isLoading } = useCollection<Quotation>(quotationsQuery as any);

  const customersQuery = useMemoFirebase(() => (firestore && isAuthorized ? collection(firestore, 'customers') : null), [firestore, isAuthorized]);
  const { data: customers } = useCollection<Customer>(customersQuery as any);

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QuotationStatus>('all');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [newQuotation, setNewQuotation] = useState<Partial<Quotation>>({
    quotationNo: getPreviewPattern('quotation'),
    issueDate: new Date().toISOString().split('T')[0],
    validUntilDate: new Date(Date.now() + 2592000000).toISOString().split('T')[0], // 30 days
    currency: 'THB',
    status: 'draft',
    projectTitle: '',
    subtotal: 0,
    discountAmount: 0,
    taxTerms: 'VAT_7',
    taxPercent: 7,
    taxAmount: 0,
    grandTotal: 0,
    paymentKind: 'cash',
  });

  const handleCreate = async () => {
    if (!firestore || !currentUser) return;
    if (!newQuotation.customerId || !newQuotation.projectTitle) {
      toast({ variant: "destructive", title: "ข้อมูลไม่ครบ", description: "กรุณาระบุชื่อใบเสนอราคาและลูกค้า" });
      return;
    }
    const paymentError = quotationPaymentTermError(newQuotation);
    if (paymentError) {
      toast({ variant: "destructive", title: "การจ่ายเงินไม่ครบ", description: paymentError });
      return;
    }

    setIsCreating(true);
    try {
      // 1. Generate unique quotation number atomically
      const { code: finalNo } = await generateNextDocumentCode(firestore, 'quotation', { 
        actor: currentUser.displayName 
      });

      const customer = customers?.find(c => c.id === newQuotation.customerId);

      // 2. Create the document
      const taxTerms = normalizeQuotationTaxTerms(newQuotation.taxTerms, newQuotation.taxPercent);
      const taxPercent = taxPercentFromTaxTerms(taxTerms);
      const docRef = await addDocumentNonBlocking(collection(firestore, 'quotations'), {
        ...newQuotation,
        ...quotationPaymentCreateFields(newQuotation),
        taxTerms,
        taxPercent,
        quotationNo: finalNo,
        baseQuotationNo: finalNo,
        revisionNo: 0,
        customerNameSnapshot: customer?.name || '',
        billingAddressSnapshot: customer?.billingAddress || '',
        createdAt: Date.now(),
        createdBy: currentUser.displayName,
        createdByUid: currentUser.id,
        updatedAt: Date.now(),
        updatedBy: currentUser.id
      });

      setIsDialogOpen(false);
      toast({ title: "สร้างใบเสนอราคาสำเร็จ", description: `เลขที่เอกสาร: ${finalNo}` });
      if (docRef) router.push(`/quotations/${docRef.id}`);
    } catch (e) {
      console.error(e);
      toast({ variant: "destructive", title: "Error", description: "ไม่สามารถสร้างใบเสนอราคาได้" });
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmDeleteQuotation = async () => {
    if (!firestore || !deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteQuotationCascade(firestore, deleteTarget.id);
      toast({ title: 'ลบใบเสนอราคาแล้ว', description: `เลขที่ ${deleteTarget.quotationNo}` });
      setDeleteTarget(null);
    } catch (e: unknown) {
      const code = e instanceof Error ? e.message : '';
      if (code === 'LINKED_PO') {
        toast({
          variant: 'destructive',
          title: 'ลบไม่ได้',
          description: 'มีใบสั่งซื้อลูกค้าอ้างถึงใบเสนอราคานี้ — แก้ที่ PO ก่อน',
        });
      } else {
        console.error(e);
        toast({
          variant: 'destructive',
          title: 'ลบไม่สำเร็จ',
          description: e instanceof Error ? e.message : 'ลองใหม่อีกครั้ง',
        });
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const getStatusBadge = (status: QuotationStatus) => (
    <StatusBadge {...quotationStatusBadge(status)} />
  );

  const visibleQuotations = useMemo(
    () => filterToOwnCreatedDocuments(currentUser, quotations),
    [currentUser, quotations],
  );

  const yearOptionsCe = useMemo(
    () => buildYearCeOptions(visibleQuotations.map((q) => (q.issueDate || '').slice(0, 7))),
    [visibleQuotations],
  );

  const filteredQuotations = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return visibleQuotations.filter((q) => {
      if (!ymMatchesYearMonthScope((q.issueDate || '').slice(0, 7), yearFilterCe, monthScope)) {
        return false;
      }
      const statusMatched = statusFilter === 'all' || q.status === statusFilter;
      if (!statusMatched) return false;
      if (!term) return true;
      const no = (q.quotationNo || '').toLowerCase();
      const customer = (q.customerNameSnapshot || '').toLowerCase();
      const title = (q.projectTitle || '').toLowerCase();
      const status = (q.status || '').toLowerCase();
      return no.includes(term) || customer.includes(term) || title.includes(term) || status.includes(term);
    });
  }, [visibleQuotations, searchTerm, statusFilter, yearFilterCe, monthScope]);

  if (isUserLoading || userLoading || !currentUser) return null;

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 max-w-[1600px] mx-auto">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight text-primary flex items-center gap-3">
            <FileSignature className="h-8 w-8" /> ใบเสนอราคา (Quotations)
          </h1>
          <p className="text-muted-foreground text-lg">
            จัดการใบเสนอราคาเพื่อส่งให้ลูกค้าพิจารณาก่อนจัดทำสัญญาหลักหรือใบสั่งซื้อ
          </p>
        </div>

        <Alert className="bg-primary/5 border-primary/20 shadow-sm">
          <Info className="h-5 w-5 text-primary" />
          <AlertTitle className="font-bold">นโยบายเลขที่เอกสาร (Quotation Numbering)</AlertTitle>
          <AlertDescription className="text-sm">
            ระบบจะรันเลขที่ใบเสนอราคาให้โดยอัตโนมัติ (QT-YYYY-XXXXX) เมื่อมีการยืนยันการบันทึก เพื่อความต่อเนื่องของข้อมูลทางบัญชี
          </AlertDescription>
        </Alert>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card p-4 rounded-lg border shadow-sm">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="ค้นหาเลขที่ หรือ ชื่อใบเสนอราคา..."
                className="pl-9 h-11"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <YearMonthScopeSelects
              idPrefix="quotations"
              yearCe={yearFilterCe}
              monthScope={monthScope}
              yearOptionsCe={yearOptionsCe}
              onYearCeChange={setYearFilterCe}
              onMonthScopeChange={setMonthScope}
              yearTriggerClassName="h-11 w-[7.5rem]"
              monthTriggerClassName="h-11 w-[9.5rem]"
            />
            <div className="w-[210px]">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | QuotationStatus)}>
                <SelectTrigger className="h-11 gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4" />
                    <SelectValue placeholder="ตัวกรองสถานะ" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ทุกสถานะ</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="sent">Sent</SelectItem>
                  <SelectItem value="accepted">Accepted</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                  <SelectItem value="revised">Revised</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          
          <Dialog open={isAuthorized && isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2 h-11 px-6 bg-primary shadow-md text-base font-bold">
                <Plus className="h-5 w-5" /> สร้างใบเสนอราคาใหม่ (New Quotation)
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>สร้างใบเสนอราคาใหม่</DialogTitle>
                <DialogDescription>ระบุรายละเอียดเบื้องต้นเพื่อเริ่มต้นจัดทำข้อเสนอเชิงพาณิชย์</DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-4">
                <div className="space-y-2">
                  <Label>ชื่อใบเสนอราคา / หัวข้อโครงการ</Label>
                  <Input
                    value={newQuotation.projectTitle}
                    onChange={(e) => setNewQuotation({ ...newQuotation, projectTitle: e.target.value })}
                    placeholder="เช่น โครงการ Maintenance Platform A"
                  />
                </div>
                <div className="space-y-2">
                  <Label>เลขที่เอกสาร (Internal Ref)</Label>
                  <Input value={newQuotation.quotationNo} disabled className="bg-muted/50 font-mono font-bold" />
                  <p className="text-[10px] text-muted-foreground italic">* เลขที่จริงจะถูกออกให้โดยระบบเมื่อกดบันทึก</p>
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label>ลูกค้า (Customer)</Label>
                  <CustomerSearchSelect
                    customers={customers}
                    value={newQuotation.customerId}
                    onChange={(customerId) => setNewQuotation({ ...newQuotation, customerId })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>วันที่ออกเอกสาร</Label>
                  <DatePickerThaiBE
                    value={htmlDateValueToTimestampMs(newQuotation.issueDate)}
                    onChange={(ms) =>
                      setNewQuotation({ ...newQuotation, issueDate: timestampToHtmlDateValue(ms) })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>วันหมดอายุข้อเสนอ</Label>
                  <DatePickerThaiBE
                    value={htmlDateValueToTimestampMs(newQuotation.validUntilDate)}
                    onChange={(ms) =>
                      setNewQuotation({ ...newQuotation, validUntilDate: timestampToHtmlDateValue(ms) })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>การจ่ายเงิน (Term of payment)</Label>
                  <QuotationPaymentTermFields
                    value={newQuotation}
                    onChange={(next) => setNewQuotation((prev) => mergeQuotationPayment(prev, next))}
                    endSlot={
                      <QuotationPaymentFieldSlot label="ข้อกำหนดภาษี" className="w-full min-w-[14rem]">
                        <Select
                          value={normalizeQuotationTaxTerms(newQuotation.taxTerms, newQuotation.taxPercent)}
                          onValueChange={(v) => {
                            const taxTerms = v as QuotationTaxTerms;
                            setNewQuotation({
                              ...newQuotation,
                              taxTerms,
                              taxPercent: taxPercentFromTaxTerms(taxTerms),
                            });
                          }}
                        >
                          <SelectTrigger className="h-10">
                            <SelectValue placeholder="เลือกข้อกำหนดภาษี" />
                          </SelectTrigger>
                          <SelectContent>
                            {QUOTATION_TAX_TERMS_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </QuotationPaymentFieldSlot>
                    }
                  />
                  {normalizeQuotationTaxTerms(newQuotation.taxTerms, newQuotation.taxPercent) === 'TAX_EXEMPT' ? (
                    <p className="text-[10px] text-amber-800 leading-snug">
                      สินค้า/บริการยกเว้นภาษี — เมื่อยืนยันใบแจ้งหนี้จะข้ามใบกำกับภาษี ไปออกใบเสร็จรับเงินได้
                    </p>
                  ) : null}
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setIsDialogOpen(false)} disabled={isCreating}>ยกเลิก</Button>
                <Button onClick={handleCreate} className="bg-primary font-bold" disabled={isCreating}>
                  {isCreating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  สร้างและไปจัดการราคา (Confirm)
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>

        <Card className="shadow-lg border-none overflow-hidden">
          <CardContent className="p-0">
            {isLoading ? (
              <div className="py-20 text-center text-muted-foreground italic animate-pulse">กำลังโหลดข้อมูล...</div>
            ) : (
              <Table>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead className="h-[2.4rem] py-2 pl-6 font-bold">เลขที่ (No.)</TableHead>
                    <TableHead className="h-[2.4rem] py-2 font-bold">ลูกค้า (Customer)</TableHead>
                    <TableHead className="h-[2.4rem] py-2 font-bold">รายละเอียด (Title)</TableHead>
                    <TableHead className="h-[2.4rem] py-2 text-right font-bold">มูลค่าสุทธิ</TableHead>
                    <TableHead className="h-[2.4rem] py-2 font-bold">ผู้สร้าง</TableHead>
                    {showShareColumn && (
                      <TableHead className="h-[2.4rem] w-12 py-2 text-center font-bold">แชร์</TableHead>
                    )}
                    <TableHead className="h-[2.4rem] py-2 font-bold">สถานะ</TableHead>
                    <TableHead className="h-[2.4rem] py-2 pr-6 text-right">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredQuotations.map((q) => {
                    return (
                      <TableRow 
                        key={q.id} 
                        className="cursor-pointer hover:bg-muted/30 group transition-all" 
                        onClick={() => router.push(`/quotations/${q.id}`)}
                      >
                        <TableCell className="py-[12.8px] pl-6 font-bold text-primary font-mono">{q.quotationNo}</TableCell>
                        <TableCell className="py-[12.8px]">
                          <div className="flex items-center gap-2 text-sm font-bold text-primary">
                            <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                            {q.customerNameSnapshot || 'N/A'}
                          </div>
                        </TableCell>
                        <TableCell className="py-[12.8px] text-sm font-medium">{q.projectTitle}</TableCell>
                        <TableCell className="py-[12.8px] text-right font-black text-primary">
                          {q.currency} {(q.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="py-[12.8px] text-sm whitespace-nowrap">
                          {documentCreatorDisplayName(q)}
                        </TableCell>
                        {showShareColumn && (
                          <TableCell className="py-[12.8px] text-center" onClick={(e) => e.stopPropagation()}>
                            <DocumentShareListMarker
                              collectionName="quotations"
                              documentId={q.id}
                              currentUser={currentUser}
                              sharedWith={q.sharedWith}
                              sharedWithUids={q.sharedWithUids}
                            />
                          </TableCell>
                        )}
                        <TableCell className="py-[12.8px]">{getStatusBadge(q.status)}</TableCell>
                        <TableCell
                          className="py-[12.8px] text-right pr-6"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-0.5">
                            {showAdminDelete && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                                title="ลบใบเสนอราคา (ผู้ดูแลระบบ)"
                                onClick={() => setDeleteTarget(q)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 group-hover:text-primary"
                              onClick={() => router.push(`/quotations/${q.id}`)}
                            >
                              <ChevronRight className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {filteredQuotations.length === 0 && !isLoading && (
                    <TableRow>
                      <TableCell colSpan={showShareColumn ? 8 : 7} className="text-center py-16 text-muted-foreground italic">
                        ไม่มีใบเสนอราคาในช่วงปีและเดือนที่เลือก
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && !isDeleting && setDeleteTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>ลบใบเสนอราคานี้?</AlertDialogTitle>
              <AlertDialogDescription>
                {deleteTarget && (
                  <>
                    จะลบถาวรเลขที่ <span className="font-mono font-semibold">{deleteTarget.quotationNo}</span> และรายการบรรทัด
                    {deleteTarget.status !== 'draft' ? (
                      <span className="block pt-2 text-amber-700">
                        คำเตือน: เอกสารไม่ใช่ฉบับร่าง — ตรวจสอบให้แน่ใจก่อนลบ
                      </span>
                    ) : null}
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isDeleting} type="button">
                ยกเลิก
              </AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                disabled={isDeleting}
                onClick={() => void handleConfirmDeleteQuotation()}
              >
                {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'ลบ'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </AppShell>
  );
}
