'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { FileQuestion, Plus, ChevronRight, Loader2, PackageSearch, Search, Trash2, Filter } from 'lucide-react';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  type Firestore,
} from 'firebase/firestore';
import { useAppUser } from '@/hooks/use-app-user';
import { canView, canApprovePurchaseAsManager, isSystemAdmin } from '@/lib/permissions';
import {
  documentCreatorDisplayName,
  filterToOwnCreatedDocuments,
} from '@/lib/documents/own-created-list';
import { canManageDocumentShare } from '@/lib/documents/document-share';
import { DocumentShareListMarker } from '@/components/documents/document-share-controls';
import { isSimpleAdmin } from '@/lib/simple-tier-model';
import { PurchaseRequest, PurchaseRequestStatus, User, Vendor } from '@/lib/types';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';
import { YearMonthScopeSelects } from '@/components/accounting/year-month-scope-selects';

async function deletePurchaseRequestCascade(firestore: Firestore, prId: string) {
  const linesSnap = await getDocs(collection(firestore, 'purchase_requests', prId, 'lines'));
  for (const d of linesSnap.docs) {
    await deleteDoc(d.ref);
  }
  await deleteDoc(doc(firestore, 'purchase_requests', prId));
}

function effectivePrStatus(r: Pick<PurchaseRequest, 'status' | 'linkedPurchaseId'>): PurchaseRequestStatus {
  if (r.status === 'APPROVED' && r.linkedPurchaseId) return 'PO_ISSUED';
  return r.status;
}

function statusBadge(s: PurchaseRequestStatus) {
  const map: Record<PurchaseRequestStatus, { label: string; className: string }> = {
    DRAFT: { label: 'ฉบับร่าง', className: 'bg-slate-100 text-slate-800' },
    PENDING_APPROVAL: { label: 'รออนุมัติ', className: 'bg-amber-100 text-amber-900' },
    APPROVED: { label: 'อนุมัติแล้ว', className: 'bg-green-100 text-green-900' },
    PO_ISSUED: { label: 'ออก PO แล้ว', className: 'bg-blue-100 text-blue-900' },
    REJECTED: { label: 'ไม่อนุมัติ', className: 'bg-red-100 text-red-800' },
    CANCELLED: { label: 'ยกเลิก', className: 'bg-muted' },
  };
  const c = map[s] || { label: s, className: 'bg-muted' };
  return <Badge className={c.className}>{c.label}</Badge>;
}

const PR_STATUS_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: 'all', label: 'ทุกสถานะ' },
  { value: 'DRAFT', label: 'ฉบับร่าง' },
  { value: 'PENDING_APPROVAL', label: 'รออนุมัติ' },
  { value: 'APPROVED', label: 'อนุมัติแล้ว' },
  { value: 'PO_ISSUED', label: 'ออก PO แล้ว' },
  { value: 'REJECTED', label: 'ไม่อนุมัติ' },
  { value: 'CANCELLED', label: 'ยกเลิก' },
];

function statusFilterMatches(
  filter: string,
  r: Pick<PurchaseRequest, 'status' | 'linkedPurchaseId'>,
): boolean {
  if (filter === 'all') return true;
  return effectivePrStatus(r) === filter;
}

function prCreatedYm(r: Pick<PurchaseRequest, 'createdAt'>): string {
  const d = new Date(r.createdAt);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function StorePurchaseRequestsPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PurchaseRequest | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const okStore = useMemo(
    () => !!currentUser && canView(currentUser, 'store_inventory'),
    [currentUser]
  );
  const canApprove = useMemo(() => canApprovePurchaseAsManager(currentUser), [currentUser]);
  const ok = okStore || canApprove;

  const showAdminDelete = useMemo(
    () => !!currentUser && (isSystemAdmin(currentUser) || isSimpleAdmin(currentUser)),
    [currentUser]
  );
  const showShareColumn = useMemo(() => canManageDocumentShare(currentUser), [currentUser]);
  /** คอลัมน์ลบ: แอดมิน หรือผู้มีสิทธิ์คลัง (ลบฉบับร่างได้เอง) */
  const showPrDeleteColumn = showAdminDelete || okStore;

  const handleConfirmDeletePr = async () => {
    if (!firestore || !deleteTarget) return;
    if (deleteTarget.linkedPurchaseId) {
      toast({
        variant: 'destructive',
        title: 'ลบไม่ได้',
        description: 'PR นี้ผูกกับใบสั่งซื้อแล้ว — ต้องถอนหรือจัดการ PO ก่อน',
      });
      setDeleteTarget(null);
      return;
    }
    if (!showAdminDelete && deleteTarget.status !== 'DRAFT') {
      toast({
        variant: 'destructive',
        title: 'ลบไม่ได้',
        description: 'ผู้ใช้คลังลบได้เฉพาะ PR ฉบับร่าง',
      });
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    try {
      await deletePurchaseRequestCascade(firestore, deleteTarget.id);
      toast({
        title: 'ลบ PR แล้ว',
        description: deleteTarget.requestNo,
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

  const prQuery = useMemoFirebase(() => {
    if (!firestore || !ok) return null;
    return query(collection(firestore, 'purchase_requests'), orderBy('createdAt', 'desc'));
  }, [firestore, ok]);

  const { data: list, isLoading } = useCollection<PurchaseRequest>(prQuery as any);

  const visibleList = useMemo(
    () => filterToOwnCreatedDocuments(currentUser, list),
    [currentUser, list],
  );
  const vendorsQuery = useMemoFirebase(() => (firestore && ok ? collection(firestore, 'vendors') : null), [firestore, ok]);
  const { data: vendors } = useCollection<Vendor>(vendorsQuery as any);

  const [statusFilter, setStatusFilter] = useState('all');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());

  const yearOptionsCe = useMemo(
    () => buildYearCeOptions((visibleList || []).map((r) => prCreatedYm(r))),
    [visibleList],
  );

  const rows = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return (visibleList || [])
      .filter((r) => statusFilterMatches(statusFilter, r))
      .filter((r) => ymMatchesYearMonthScope(prCreatedYm(r), yearFilterCe, monthScope))
      .filter((r) => {
        if (!qq) return true;
        return (
          (r.requestNo && r.requestNo.toLowerCase().includes(qq)) ||
          (r.title && r.title.toLowerCase().includes(qq)) ||
          (vendors?.find((v) => v.id === r.vendorId)?.vendorName || '').toLowerCase().includes(qq)
        );
      });
  }, [visibleList, q, statusFilter, vendors, yearFilterCe, monthScope]);

  if (isUserLoading || userLoading || !currentUser) {
    return (
      <div className="flex min-h-[50vh] w-full items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }
  if (!ok) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <p className="p-8 text-center text-muted-foreground">คุณไม่มีสิทธิ์</p>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto max-w-[1600px] space-y-6">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-primary">
            <FileQuestion className="h-8 w-8" /> คำขออนุมัติสั่งซื้อ (PR)
          </h1>
          <p className="text-muted-foreground text-lg">
            สร้าง PR แล้วส่งให้ผู้จัดการฝ่ายปฏิบัติการอนุมัติ — อนุมัติแล้วแผนกคลัง/จัดซื้อจะสร้างใบสั่งซื้อโดยอ้างอิง PR
          </p>
        </div>

        {canApprove && (list || []).filter((r) => r.status === 'PENDING_APPROVAL').length > 0 && (
          <p className="text-sm text-amber-800">
            มี PR รออนุมัติ {(list || []).filter((r) => r.status === 'PENDING_APPROVAL').length} รายการ — เปิดรายละเอียดเพื่ออนุมัติ/ไม่อนุมัติ
          </p>
        )}

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card p-4 rounded-lg border shadow-sm">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-11 pl-9"
                placeholder="ค้นหาเลขที่ หัวข้อ หรือคู่ค้า..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <YearMonthScopeSelects
              idPrefix="purchase-requests"
              yearCe={yearFilterCe}
              monthScope={monthScope}
              yearOptionsCe={yearOptionsCe}
              onYearCeChange={setYearFilterCe}
              onMonthScopeChange={setMonthScope}
              yearTriggerClassName="h-11 w-[7.5rem]"
              monthTriggerClassName="h-11 w-[9.5rem]"
            />
            <div className="w-[210px]">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-11 gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4" />
                    <SelectValue placeholder="ตัวกรองสถานะ" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {PR_STATUS_FILTER_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Button variant="outline" className="h-11" asChild>
              <Link href="/purchases">
                <PackageSearch className="mr-2 h-4 w-4" />
                ใบสั่งซื้อ
              </Link>
            </Button>
            {okStore && (
              <Button className="h-11 gap-2 px-6 font-bold shadow-md" asChild>
                <Link href="/store/purchase-requests/new">
                  <Plus className="h-5 w-5" /> สร้าง PR
                </Link>
              </Button>
            )}
          </div>
        </div>

        <Card className="border-none shadow-md">
          <CardHeader>
            <CardTitle className="text-lg">รายการ PR</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="py-16 text-center text-muted-foreground">กำลังโหลด…</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">เลขที่ PR</TableHead>
                    <TableHead>หัวข้อ / รายละเอียด</TableHead>
                    <TableHead>คู่ค้า (เสนอ)</TableHead>
                    <TableHead className="text-right">ประมาณการ</TableHead>
                    <TableHead>ผู้สร้าง</TableHead>
                    {showShareColumn && <TableHead className="w-12 text-center">แชร์</TableHead>}
                    <TableHead>สถานะ</TableHead>
                    {showPrDeleteColumn && (
                      <TableHead className="w-14 px-2 text-center text-muted-foreground">ลบ</TableHead>
                    )}
                    <TableHead className="pr-6 text-right">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const v = vendors?.find((x) => x.id === r.vendorId);
                    const prTrashVisible =
                      showAdminDelete ||
                      (okStore && r.status === 'DRAFT' && !r.linkedPurchaseId);
                    const prTrashDisabled = showAdminDelete ? Boolean(r.linkedPurchaseId) : false;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/30"
                        onClick={() => router.push(`/store/purchase-requests/${r.id}`)}
                      >
                        <TableCell className="pl-6 font-mono font-bold text-primary">{r.requestNo}</TableCell>
                        <TableCell>
                          <div className="font-medium">{r.title || '—'}</div>
                          {r.notes && <p className="line-clamp-1 text-xs text-muted-foreground">{r.notes}</p>}
                        </TableCell>
                        <TableCell>{v?.vendorName || '—'}</TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {(() => {
                            const amt = r.totalAmount ?? r.estimatedAmount;
                            return amt != null && amt > 0
                              ? `฿${amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                              : '—';
                          })()}
                        </TableCell>
                        <TableCell className="text-sm whitespace-nowrap">
                          {documentCreatorDisplayName(r)}
                        </TableCell>
                        {showShareColumn && (
                          <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                            <DocumentShareListMarker
                              collectionName="purchase_requests"
                              documentId={r.id}
                              currentUser={currentUser}
                              sharedWith={r.sharedWith}
                              sharedWithUids={r.sharedWithUids}
                            />
                          </TableCell>
                        )}
                        <TableCell>{statusBadge(effectivePrStatus(r))}</TableCell>
                        {showPrDeleteColumn && (
                          <TableCell
                            className="w-14 px-2 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {prTrashVisible ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="text-destructive hover:text-destructive hover:bg-destructive/10"
                                title={
                                  prTrashDisabled
                                    ? 'ผูกใบสั่งซื้อแล้ว — ลบจากที่นี่ไม่ได้'
                                    : showAdminDelete
                                      ? 'ลบ PR (ผู้ดูแลระบบ)'
                                      : 'ลบ PR ฉบับร่าง'
                                }
                                disabled={prTrashDisabled}
                                onClick={() => setDeleteTarget(r)}
                              >
                                <Trash2 className="h-5 w-5" />
                              </Button>
                            ) : null}
                          </TableCell>
                        )}
                        <TableCell
                          className="pr-6 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button type="button" size="icon" variant="ghost" asChild>
                            <Link href={`/store/purchase-requests/${r.id}`}>
                              <ChevronRight className="h-5 w-5" />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={(showPrDeleteColumn ? 8 : 7) + (showShareColumn ? 1 : 0)} className="py-16 text-center text-muted-foreground">
                        ไม่มีรายการ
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
              <AlertDialogTitle>ลบ PR นี้ถาวร?</AlertDialogTitle>
              <AlertDialogDescription>
                {deleteTarget && (
                  <>
                    จะลบ <span className="font-mono font-semibold">{deleteTarget.requestNo}</span> และบรรทัดรายการทั้งหมด
                    การกระทำนี้ไม่สามารถย้อนกลับได้ — ใช้เมื่อข้อมูลผิดหรือทดสอบระบบเท่านั้น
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
                onClick={() => void handleConfirmDeletePr()}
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
