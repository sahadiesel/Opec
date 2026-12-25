'use client';

import { use, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AlertTriangle, ArrowLeft, CreditCard, Loader2, Paperclip, UserRound } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { roundMoney2, formatMoney2 } from '@/lib/ops/purchase-payment-milestones';
import { useFirestore, useDoc, useMemoFirebase, useCollection, useFirebaseApp } from '@/firebase';
import {
  prepareCashAdvancePaymentProof,
  uploadCashAdvancePaymentProof,
  validateCashAdvancePaymentProof,
} from '@/lib/storage/cash-advance-payment-proofs';
import { doc, updateDoc } from 'firebase/firestore';
import { useAppUser } from '@/hooks/use-app-user';
import {
  canView,
  canExecuteBankCashbookPayments,
  isHrManager,
  isOperationManager,
  isPayrollOfficer,
} from '@/lib/permissions';
import { isSystemAdmin } from '@/lib/permission-core';
import { recordCashbookMovementWithBalance, recordPettyCashMovement } from '@/lib/services/cashbook-bank-movement';
import type {
  BankAccount,
  CashAdvanceRequest,
  CashAdvanceStatus,
  OfficeStaff,
  User,
  Worker,
} from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { formatDateTimeThaiBE } from '@/lib/date-thai';
import { collection, query, where } from 'firebase/firestore';

/**
 * ทำจ่ายเบิกล่วงหน้า (Petty / บัญชีธนาคาร + cashbook)
 * ต้องสอดคล้อง Firestore rules ของ bank_accounts / cashbook_entries
 * (= system_admin / accounting_manager) — ไม่โชว์ปุ่มจ่ายให้ accounting_officer ที่ rules ปฏิเสธ
 */
function canAccountingPayCashAdvance(u: User | null): boolean {
  return canExecuteBankCashbookPayments(u);
}

function canPayrollAct(u: User | null): boolean {
  if (!u) return false;
  return isSystemAdmin(u) || isPayrollOfficer(u) || isHrManager(u) || isOperationManager(u);
}

function canManagerAct(u: User | null): boolean {
  if (!u) return false;
  return isSystemAdmin(u) || isHrManager(u) || isOperationManager(u);
}

function isPettyCashAccount(account: Pick<BankAccount, 'accountType'> | null | undefined): boolean {
  return String(account?.accountType || '').trim().toUpperCase().replace(/\s+/g, '_') === 'PETTY_CASH';
}

function accountOptionLabel(account: BankAccount): string {
  const kind = isPettyCashAccount(account) ? 'Petty Cash' : account.bankName || account.accountName || account.id;
  const number = account.accountNumber ? ` · ${account.accountNumber}` : '';
  return `${account.accountCode} — ${kind}${number}`;
}

function isImageProofName(fileName?: string, url?: string): boolean {
  return /\.(jpe?g|png|webp|gif)(\?|$)/i.test(`${fileName || ''} ${url || ''}`);
}

type CashAdvanceProofItem = {
  url: string;
  fileName?: string;
};

function cashAdvanceProofStamp(user: User): { uploadedAt: number; uploadedByUid: string; uploadedByName: string } {
  return {
    uploadedAt: Date.now(),
    uploadedByUid: user.id,
    uploadedByName: user.displayName || user.email || user.id,
  };
}

function cashAdvanceSlip(row: CashAdvanceRequest): CashAdvanceProofItem | null {
  if (row.paymentProofUrl) return { url: row.paymentProofUrl, fileName: row.paymentProofFileName };
  const first = (row.paymentProofs ?? []).find((item) => item?.url);
  if (first?.url) return { url: first.url, fileName: first.fileName };
  return null;
}

function CashAdvanceProofPanel({
  slip,
  canAttach,
  busy,
  onAttach,
}: {
  slip: CashAdvanceProofItem | null;
  canAttach?: boolean;
  busy?: boolean;
  onAttach?: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const image = !!slip && isImageProofName(slip.fileName, slip.url);
  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">สลิปการโอน</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {slip ? (
          <a href={slip.url} target="_blank" rel="noreferrer" className="block space-y-2">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={slip.url} alt={slip.fileName || 'สลิปการโอน'} className="max-h-40 w-full rounded-md border object-contain" />
            ) : null}
            <span className="text-sm font-medium text-primary underline">{slip.fileName || 'เปิดสลิปการโอน'}</span>
          </a>
        ) : (
          <p className="text-sm text-muted-foreground">ยังไม่มีสลิปการโอน</p>
        )}
        {canAttach && onAttach ? (
          <div>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onAttach(file);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
              {busy ? 'กำลังบีบอัดไฟล์…' : slip ? 'เปลี่ยนสลิปการโอน' : 'แนบสลิปการโอน'}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function CashAdvanceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const pathname = usePathname();
  const fromAccountingQueue = pathname.startsWith('/accounting/cash-advances-payout');
  const { currentUser, isLoading: userLoading } = useAppUser();
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const { toast } = useToast();
  const proofInputRef = useRef<HTMLInputElement>(null);

  const okView = useMemo(() => !!currentUser && canView(currentUser, 'cash_advances'), [currentUser]);

  const ref = useMemoFirebase(() => (firestore && okView ? doc(firestore, 'cash_advance_requests', id) : null), [
    firestore,
    id,
    okView,
  ]);
  const { data: row, isLoading } = useDoc<CashAdvanceRequest>(ref as any);

  const workerRef = useMemoFirebase(
    () => (firestore && row?.subjectType === 'worker' && row.workerId ? doc(firestore, 'workers', row.workerId) : null),
    [firestore, row?.subjectType, row?.workerId],
  );
  const { data: recipientWorker } = useDoc<Worker>(workerRef as any);

  const officeStaffRef = useMemoFirebase(
    () =>
      firestore && row?.subjectType === 'office_staff' && row.officeStaffId
        ? doc(firestore, 'office_staff', row.officeStaffId)
        : null,
    [firestore, row?.subjectType, row?.officeStaffId],
  );
  const { data: recipientOfficeStaff } = useDoc<OfficeStaff>(officeStaffRef as any);

  const canPayHere = !!currentUser && fromAccountingQueue && canAccountingPayCashAdvance(currentUser);

  const activeBanksQ = useMemoFirebase(() => {
    if (!firestore || !canPayHere) return null;
    return query(collection(firestore, 'bank_accounts'), where('status', '==', 'ACTIVE'));
  }, [firestore, canPayHere]);
  const { data: activeBankAccounts } = useCollection<BankAccount>(activeBanksQ as any);

  const payoutAccountOptions = useMemo(() => {
    return [...(activeBankAccounts ?? [])].sort((a, b) =>
      String(a.accountCode || '').localeCompare(String(b.accountCode || ''), 'th', { numeric: true }),
    );
  }, [activeBankAccounts]);

  const recipientBank = useMemo(() => {
    const live = row?.subjectType === 'worker' ? recipientWorker : recipientOfficeStaff;
    return {
      bankName: row?.recipientBankNameSnapshot || live?.bankName || '',
      accountName: row?.recipientBankAccountNameSnapshot || live?.bankAccountName || '',
      accountNumber: row?.recipientBankAccountNumberSnapshot || live?.bankAccountNumber || '',
    };
  }, [
    row?.subjectType,
    row?.recipientBankNameSnapshot,
    row?.recipientBankAccountNameSnapshot,
    row?.recipientBankAccountNumberSnapshot,
    recipientWorker,
    recipientOfficeStaff,
  ]);
  const recipientBankComplete =
    !!recipientBank.bankName.trim() && !!recipientBank.accountName.trim() && !!recipientBank.accountNumber.trim();

  const [rejectPayroll, setRejectPayroll] = useState('');
  const [rejectMgr, setRejectMgr] = useState('');
  const [payoutAccountId, setPayoutAccountId] = useState('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paidNote, setPaidNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [proofBusy, setProofBusy] = useState(false);
  const [proofPrepared, setProofPrepared] = useState<{
    body: Blob;
    contentType: string;
    fileName: string;
    sizeBytes: number;
  } | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    };
  }, [proofPreviewUrl]);

  const selectedPayoutAccount = useMemo(
    () => payoutAccountOptions.find((account) => account.id === payoutAccountId) ?? null,
    [payoutAccountOptions, payoutAccountId],
  );
  const payoutAmount = roundMoney2(Number(row?.amountBaht || 0));
  const payoutBalance = roundMoney2(Number(selectedPayoutAccount?.currentBalance || 0));
  const payoutBalanceAfter = roundMoney2(payoutBalance - payoutAmount);
  const payoutFundsEnough = !!selectedPayoutAccount && payoutBalance >= payoutAmount;

  const isSubject = row?.subjectLinkedUserId === currentUser?.id;

  const patch = async (updates: Record<string, unknown>) => {
    if (!firestore || !ref) return;
    setBusy(true);
    try {
      await updateDoc(ref, { ...updates, updatedAt: Date.now() });
      toast({ title: 'บันทึกแล้ว' });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'ไม่สำเร็จ', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const confirmSubject = () =>
    patch({
      status: 'PENDING_PAYROLL_REVIEW' satisfies CashAdvanceStatus,
      subjectConfirmedAt: Date.now(),
    });

  const payrollApprove = () =>
    patch({
      status: 'PENDING_MANAGER_APPROVAL' satisfies CashAdvanceStatus,
      payrollReviewedAt: Date.now(),
      payrollReviewedByUid: currentUser?.id,
      payrollReviewedByName: currentUser?.displayName || currentUser?.email,
      payrollRejectReason: null,
    });

  const payrollReject = () =>
    patch({
      status: 'REJECTED_PAYROLL' satisfies CashAdvanceStatus,
      payrollReviewedAt: Date.now(),
      payrollReviewedByUid: currentUser?.id,
      payrollReviewedByName: currentUser?.displayName || currentUser?.email,
      payrollRejectReason: rejectPayroll.trim() || '-',
    });

  const mgrApprove = () => {
    const bankSnapshot = {
      ...(recipientBank.bankName.trim() ? { recipientBankNameSnapshot: recipientBank.bankName.trim() } : {}),
      ...(recipientBank.accountName.trim()
        ? { recipientBankAccountNameSnapshot: recipientBank.accountName.trim() }
        : {}),
      ...(recipientBank.accountNumber.trim()
        ? { recipientBankAccountNumberSnapshot: recipientBank.accountNumber.trim() }
        : {}),
    };
    return patch({
      status: 'PENDING_PAYMENT' satisfies CashAdvanceStatus,
      managerApprovedAt: Date.now(),
      managerApprovedByUid: currentUser?.id,
      managerApprovedByName: currentUser?.displayName || currentUser?.email,
      managerRejectReason: null,
      ...bankSnapshot,
    });
  };

  const mgrReject = () =>
    patch({
      status: 'REJECTED_MANAGER' satisfies CashAdvanceStatus,
      managerApprovedAt: Date.now(),
      managerApprovedByUid: currentUser?.id,
      managerApprovedByName: currentUser?.displayName || currentUser?.email,
      managerRejectReason: rejectMgr.trim() || '-',
    });

  const openPayoutConfirm = () => {
    if (!fromAccountingQueue) {
      toast({ variant: 'destructive', title: 'กรุณาทำจ่ายจากหน้า “รอจ่ายเงิน” เท่านั้น' });
      return;
    }
    if (!selectedPayoutAccount) {
      toast({ variant: 'destructive', title: 'เลือกบัญชีที่ตัดจ่าย' });
      return;
    }
    if (!payDate) {
      toast({ variant: 'destructive', title: 'เลือกวันที่รายการ' });
      return;
    }
    if (!isPettyCashAccount(selectedPayoutAccount) && !recipientBankComplete) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลบัญชีผู้รับไม่ครบ',
        description: 'กรุณาให้ HR แก้ทะเบียนบัญชีธนาคารของลูกจ้าง/พนักงานก่อนโอน',
      });
      return;
    }
    setConfirmOpen(true);
  };

  const confirmPayout = async () => {
    if (!fromAccountingQueue) {
      toast({ variant: 'destructive', title: 'กรุณาทำจ่ายจากหน้า “รอจ่ายเงิน” เท่านั้น' });
      return;
    }
    if (!firestore || !currentUser || !row || !selectedPayoutAccount) {
      toast({ variant: 'destructive', title: 'เลือกบัญชีที่ตัดจ่าย' });
      return;
    }
    if (!payoutFundsEnough) {
      toast({
        variant: 'destructive',
        title: 'เงินในบัญชีไม่พอจ่าย',
        description: 'เลือกบัญชีอื่น หรือเติมเงินก่อนตัดรายการนี้',
      });
      return;
    }
    const petty = isPettyCashAccount(selectedPayoutAccount);
    if (!petty && !recipientBankComplete) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลบัญชีผู้รับไม่ครบ',
        description: 'กรุณาให้ HR แก้ทะเบียนบัญชีธนาคารของลูกจ้าง/พนักงานก่อนโอน',
      });
      return;
    }
    setBusy(true);
    try {
      const uploaded = await uploadProofIfAny(row.id);
      if (petty) {
        const { pettyCashEntryId, entryNo } = await recordPettyCashMovement(firestore, currentUser, {
          bankAccountId: selectedPayoutAccount.id,
          direction: 'OUT',
          amount: payoutAmount,
          entryDate: payDate,
          description: `เบิกล่วงหน้า ${row.requestNo} — ${row.subjectNameSnapshot}`,
        });
        await updateDoc(doc(firestore, 'cash_advance_requests', row.id), {
          status: 'PAID_PETTY_CASH' satisfies CashAdvanceStatus,
          paidAt: Date.now(),
          paidByUid: currentUser.id,
          paidByName: currentUser.displayName || currentUser.email,
          paymentNote: paidNote.trim() || null,
          ...proofFields(uploaded),
          pettyCashBankAccountId: selectedPayoutAccount.id,
          pettyCashEntryId,
          pettyCashEntryNo: entryNo,
          updatedAt: Date.now(),
        });
        toast({
          title: 'ตัดจ่ายจาก Petty แล้ว',
          description: `${entryNo} — รอหักจากสลิปเมื่อสร้าง Payroll งวดถัดไป`,
        });
      } else {
        const { cashbookEntryId, entryNo } = await recordCashbookMovementWithBalance(firestore, currentUser, {
          bankAccountId: selectedPayoutAccount.id,
          direction: 'OUT',
          amount: payoutAmount,
          entryDate: payDate,
          description: `เบิกล่วงหน้า ${row.requestNo} — ${row.subjectNameSnapshot}`,
          paymentMethod: 'TRANSFER',
          entryType: 'PAYROLL',
          referenceType: 'PAYMENT',
          referenceId: row.id,
        });
        await updateDoc(doc(firestore, 'cash_advance_requests', row.id), {
          status: 'PAID_OTHER' satisfies CashAdvanceStatus,
          paidAt: Date.now(),
          paidByUid: currentUser.id,
          paidByName: currentUser.displayName || currentUser.email,
          paymentNote: paidNote.trim() || 'จ่ายจากบัญชีธนาคาร · บันทึก cashbook',
          ...proofFields(uploaded),
          paymentBankAccountId: selectedPayoutAccount.id,
          cashbookEntryId,
          cashbookEntryNo: entryNo,
          updatedAt: Date.now(),
        });
        toast({
          title: 'ตัดจ่ายและลง cashbook แล้ว',
          description: `${entryNo} — สถานะจ่ายแล้ว รอหักจากสลิปเมื่อสร้าง Payroll งวดถัดไป`,
        });
      }
      setConfirmOpen(false);
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'จ่ายไม่สำเร็จ', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const clearProof = () => {
    setProofPrepared(null);
    setProofPreviewUrl(null);
    if (proofInputRef.current) proofInputRef.current.value = '';
  };

  const onProofSelected = async (file: File | null) => {
    if (!file) {
      clearProof();
      return;
    }
    const err = validateCashAdvancePaymentProof(file);
    if (err) {
      toast({ variant: 'destructive', title: 'แนบไฟล์ไม่ได้', description: err });
      if (proofInputRef.current) proofInputRef.current.value = '';
      return;
    }
    setProofBusy(true);
    try {
      const prepared = await prepareCashAdvancePaymentProof(file);
      setProofPrepared(prepared);
      setProofPreviewUrl(prepared.contentType.startsWith('image/') ? URL.createObjectURL(prepared.body) : null);
    } catch (e: unknown) {
      clearProof();
      toast({
        variant: 'destructive',
        title: 'บีบอัดไฟล์ไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setProofBusy(false);
    }
  };

  const uploadProofIfAny = async (cashAdvanceId: string) => {
    if (!proofPrepared || !currentUser) return null;
    return uploadCashAdvancePaymentProof(firebaseApp, cashAdvanceId, currentUser.id, proofPrepared);
  };

  const proofFields = (uploaded: Awaited<ReturnType<typeof uploadCashAdvancePaymentProof>> | null) =>
    uploaded && currentUser
      ? {
          paymentProofUrl: uploaded.downloadUrl,
          paymentProofFileName: uploaded.fileName,
          paymentProofStoragePath: uploaded.storagePath,
          paymentProofSizeBytes: uploaded.sizeBytes,
          paymentProofs: [
            {
              url: uploaded.downloadUrl,
              fileName: uploaded.fileName,
              storagePath: uploaded.storagePath,
              sizeBytes: uploaded.sizeBytes,
              ...cashAdvanceProofStamp(currentUser),
            },
          ],
        }
      : {};

  const attachTransferSlip = async (file: File) => {
    if (!firestore || !currentUser || !row) return;
    if (!canAccountingPayCashAdvance(currentUser)) {
      toast({ variant: 'destructive', title: 'แนบสลิปไม่ได้', description: 'เฉพาะผู้จัดการบัญชีหรือผู้ดูแลระบบ' });
      return;
    }
    const err = validateCashAdvancePaymentProof(file);
    if (err) {
      toast({ variant: 'destructive', title: 'แนบไฟล์ไม่ได้', description: err });
      return;
    }
    setProofBusy(true);
    try {
      const prepared = await prepareCashAdvancePaymentProof(file);
      const uploaded = await uploadCashAdvancePaymentProof(firebaseApp, row.id, currentUser.id, prepared);
      const stamp = cashAdvanceProofStamp(currentUser);
      await updateDoc(doc(firestore, 'cash_advance_requests', row.id), {
        paymentProofUrl: uploaded.downloadUrl,
        paymentProofFileName: uploaded.fileName,
        paymentProofStoragePath: uploaded.storagePath,
        paymentProofSizeBytes: uploaded.sizeBytes,
        paymentProofs: [
          {
            url: uploaded.downloadUrl,
            fileName: uploaded.fileName,
            storagePath: uploaded.storagePath,
            sizeBytes: uploaded.sizeBytes,
            ...stamp,
          },
        ],
        updatedAt: stamp.uploadedAt,
      });
      toast({
        title: 'แนบสลิปการโอนแล้ว',
        description: `${uploaded.fileName} · ${(uploaded.sizeBytes / 1024).toFixed(0)} KB`,
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'แนบสลิปไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setProofBusy(false);
    }
  };

  const payOther = async () => {
    if (!fromAccountingQueue) {
      toast({ variant: 'destructive', title: 'กรุณาทำจ่ายจากหน้า “รอจ่ายเงิน” เท่านั้น' });
      return;
    }
    if (!firestore || !currentUser || !row) return;
    setBusy(true);
    try {
      const uploaded = await uploadProofIfAny(row.id);
      await updateDoc(doc(firestore, 'cash_advance_requests', row.id), {
        status: 'PAID_OTHER' satisfies CashAdvanceStatus,
        paidAt: Date.now(),
        paidByUid: currentUser.id,
        paidByName: currentUser.displayName || currentUser.email,
        paymentNote: paidNote.trim() || 'ทำจ่ายนอก Petty (บันทึกโดยบัญชี)',
        ...proofFields(uploaded),
        updatedAt: Date.now(),
      });
      toast({ title: 'บันทึกแล้ว' });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'ไม่สำเร็จ', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  if (userLoading || !currentUser) return null;

  if (!okView) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="max-w-3xl mx-auto py-16 text-center text-muted-foreground">ไม่มีสิทธิ์</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="max-w-3xl mx-auto space-y-6">
        <Button variant="ghost" size="sm" className="gap-2 -ml-2" asChild>
          <Link href={fromAccountingQueue ? '/accounting/cash-advances-payout' : '/hr/cash-advances'}>
            <ArrowLeft className="h-4 w-4" /> {fromAccountingQueue ? 'กลับไปคิวจ่าย (บัญชี)' : 'กลับ'}
          </Link>
        </Button>

        {isLoading || !row ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-10 w-10 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-xl">{row.requestNo}</CardTitle>
                    <CardDescription>{row.subjectNameSnapshot}</CardDescription>
                  </div>
                  <Badge variant="secondary">
                    {(row.status === 'PAID_PETTY_CASH' || row.status === 'PAID_OTHER') &&
                    row.payrollRecoveryBatchId
                      ? 'หักจากสลิปแล้ว'
                      : (row.status === 'PAID_PETTY_CASH' || row.status === 'PAID_OTHER') &&
                          !row.payrollRecoveryBatchId
                        ? 'จ่ายแล้ว · รอหักจากสลิป'
                        : row.status === 'PENDING_PAYMENT'
                          ? 'รอจ่าย (บัญชี)'
                          : row.status}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                  <span>
                    <span className="text-muted-foreground">ประเภท:</span>{' '}
                    {row.subjectType === 'worker' ? 'ลูกจ้าง' : 'พนักงานออฟฟิศ'}
                  </span>
                  <span>
                    <span className="text-muted-foreground">จำนวน:</span>{' '}
                    <strong>฿{Number(row.amountBaht).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">เหตุผล:</span> {row.reason}
                </p>
                <div className="grid gap-3 pt-2 sm:grid-cols-3">
                  <div className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">ผู้ทำเรื่องเบิก</p>
                    <p className="mt-1 font-medium tabular-nums">
                      {formatDateTimeThaiBE(row.createdAt) || '—'}
                    </p>
                    <p className="text-sm">{row.createdByName?.trim() || '—'}</p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">ผู้อนุมัติ</p>
                    <p className="mt-1 font-medium tabular-nums">
                      {row.managerApprovedAt ? formatDateTimeThaiBE(row.managerApprovedAt) : '—'}
                    </p>
                    <p className="text-sm">{row.managerApprovedByName?.trim() || '—'}</p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">ผู้ทำจ่าย</p>
                    <p className="mt-1 font-medium tabular-nums">
                      {row.paidAt ? formatDateTimeThaiBE(row.paidAt) : '—'}
                    </p>
                    <p className="text-sm">{row.paidByName?.trim() || '—'}</p>
                  </div>
                </div>
                {fromAccountingQueue && row.status === 'PENDING_PAYMENT' ? (
                  <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2">
                    <div className="rounded-lg border bg-blue-50/60 p-3 dark:bg-blue-950/20">
                      <p className="flex items-center gap-2 font-semibold text-blue-950 dark:text-blue-100">
                        <UserRound className="h-4 w-4" />
                        บัญชีรับเงินของผู้เบิก
                      </p>
                      <dl className="mt-2 space-y-1 text-xs">
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted-foreground">ธนาคาร</dt>
                          <dd className="text-right font-medium">{recipientBank.bankName || '—'}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted-foreground">ชื่อบัญชี</dt>
                          <dd className="text-right font-medium">{recipientBank.accountName || '—'}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted-foreground">เลขที่บัญชี</dt>
                          <dd className="text-right font-mono font-semibold">{recipientBank.accountNumber || '—'}</dd>
                        </div>
                      </dl>
                    </div>
                    <div className="rounded-lg border bg-amber-50/60 p-3 dark:bg-amber-950/20">
                      <p className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-100">
                        <CreditCard className="h-4 w-4" />
                        ยอดที่ต้องทำจ่าย
                      </p>
                      <p className="mt-2 text-2xl font-bold text-amber-950 dark:text-amber-100">
                        ฿{Number(row.amountBaht).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                    </div>
                    {!recipientBankComplete ? (
                      <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive sm:col-span-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        ข้อมูลบัญชีผู้รับไม่ครบ — ให้ HR แก้ทะเบียนของลูกจ้าง/พนักงานก่อนโอนจากบัญชีธนาคาร
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {row.subjectConfirmedAt ? (
                  <p className="text-xs text-muted-foreground">
                    ยืนยันผู้ถือเรื่องเมื่อ {new Date(row.subjectConfirmedAt).toLocaleString('th-TH')}
                  </p>
                ) : null}
                {(row.pettyCashEntryNo || row.cashbookEntryNo) ? (
                  <p className="text-xs text-muted-foreground">
                    {row.pettyCashEntryNo ? (
                      <>เลขที่ Petty: <span className="font-mono">{row.pettyCashEntryNo}</span>{' '}</>
                    ) : null}
                    {row.cashbookEntryNo ? (
                      <>Cashbook: <span className="font-mono">{row.cashbookEntryNo}</span></>
                    ) : null}
                  </p>
                ) : null}
                {row.paymentNote ? (
                  <p>
                    <span className="text-muted-foreground">หมายเหตุการจ่าย:</span> {row.paymentNote}
                  </p>
                ) : null}
                {row.paymentProofUrl ? (
                  <p>
                    <span className="text-muted-foreground">หลักฐานการจ่าย:</span>{' '}
                    <a
                      href={row.paymentProofUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary underline"
                    >
                      {row.paymentProofFileName || 'เปิดไฟล์แนบ'}
                    </a>
                  </p>
                ) : null}
              </CardContent>
            </Card>

            {row.status === 'PENDING_PAYMENT' && !fromAccountingQueue ? (
              <div className="grid gap-3 md:grid-cols-[7fr_3fr]">
                <Card className="border-blue-200 bg-blue-50/60 dark:bg-blue-950/20">
                  <CardHeader>
                    <CardTitle className="text-base">ผู้จัดการอนุมัติแล้ว — ส่งเข้าคิวรอจ่ายเงิน</CardTitle>
                    <CardDescription>
                      หน้านี้ใช้ดูประวัติคำขอเท่านั้น การเลือกบัญชี ตัดยอด และบันทึก Cashbook ทำได้เฉพาะหน้า
                      “รอจ่ายเงิน” ของฝ่ายบัญชี
                    </CardDescription>
                  </CardHeader>
                  {canAccountingPayCashAdvance(currentUser) ? (
                    <CardContent>
                      <Button asChild>
                        <Link href={`/accounting/cash-advances-payout/${row.id}`}>เปิดรายการในหน้ารอจ่ายเงิน</Link>
                      </Button>
                    </CardContent>
                  ) : null}
                </Card>
                <CashAdvanceProofPanel slip={cashAdvanceSlip(row)} />
              </div>
            ) : null}

            {row.status === 'PAID_PETTY_CASH' || row.status === 'PAID_OTHER' ? (
              <div className="grid gap-3 md:grid-cols-[7fr_3fr]">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">จ่ายแล้ว</CardTitle>
                    <CardDescription>
                      {row.paymentNote?.trim() || 'บัญชีบันทึกการจ่ายแล้ว สลิปการโอนเปิดดูได้ทางขวา'}
                    </CardDescription>
                  </CardHeader>
                </Card>
                <CashAdvanceProofPanel
                  slip={cashAdvanceSlip(row)}
                  canAttach={canAccountingPayCashAdvance(currentUser)}
                  busy={proofBusy}
                  onAttach={(file) => void attachTransferSlip(file)}
                />
              </div>
            ) : null}

            {row.status === 'PENDING_SUBJECT_CONFIRMATION' && isSubject && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">ยืนยันการรับทราบคำขอ (จากฝ่าย Office)</CardTitle>
                  <CardDescription>บันทึกเป็น log ว่าทราบรายการที่เปิดแทนคุณแล้ว</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button onClick={() => void confirmSubject()} disabled={busy}>
                    ยืนยันและส่งให้ Payroll ตรวจ
                  </Button>
                </CardContent>
              </Card>
            )}

            {row.status === 'PENDING_PAYROLL_REVIEW' && canPayrollAct(currentUser) && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Payroll — ตรวจสอบ</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void payrollApprove()} disabled={busy}>
                      ผ่าน → ส่งผู้จัดการ
                    </Button>
                  </div>
                  <div className="space-y-2">
                    <Label>เหตุผลปฏิเสธ (ถ้ามี)</Label>
                    <Textarea value={rejectPayroll} onChange={(e) => setRejectPayroll(e.target.value)} rows={2} />
                    <Button variant="destructive" onClick={() => void payrollReject()} disabled={busy}>
                      ปฏิเสธ
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {row.status === 'PENDING_MANAGER_APPROVAL' && canManagerAct(currentUser) && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">ผู้จัดการอนุมัติ</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void mgrApprove()} disabled={busy}>
                      อนุมัติ → ส่งบัญชีจ่าย
                    </Button>
                  </div>
                  <div className="space-y-2">
                    <Label>เหตุผลปฏิเสธ</Label>
                    <Textarea value={rejectMgr} onChange={(e) => setRejectMgr(e.target.value)} rows={2} />
                    <Button variant="destructive" onClick={() => void mgrReject()} disabled={busy}>
                      ปฏิเสธ
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {row.status === 'PENDING_PAYMENT' && canPayHere && (
              <Card className="border-primary/30">
                <CardHeader>
                  <CardTitle className="text-base">บัญชี — ทำจ่ายและลงบันทึก</CardTitle>
                  <CardDescription>
                    เลือกบัญชีตัดจ่ายได้ทั้งบัญชีธนาคารและ Petty Cash ในรายการเดียวกัน กดตัดบัญชีแล้วตรวจยอดในหน้าต่างยืนยันก่อนบันทึก
                    หลังจ่ายสถานะเป็น <strong>จ่ายแล้ว · รอหักจากสลิป</strong> เมื่อสร้าง Payroll งวดถัดไป
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="rounded-lg border bg-muted/40 px-3 py-3 text-sm">
                    <div className="grid gap-3 md:grid-cols-[3fr_2fr] md:items-end">
                      <div className="min-w-0 space-y-2">
                        <Label>บัญชีบริษัทที่จะตัดเงิน</Label>
                        <Select value={payoutAccountId} onValueChange={setPayoutAccountId}>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="เลือกบัญชีธนาคารหรือ Petty Cash" />
                          </SelectTrigger>
                          <SelectContent>
                            {payoutAccountOptions.length === 0 ? (
                              <div className="px-3 py-2 text-xs text-muted-foreground">ไม่มีบัญชี ACTIVE</div>
                            ) : (
                              payoutAccountOptions.map((a) => (
                                <SelectItem key={a.id} value={a.id}>
                                  {accountOptionLabel(a)}
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex min-w-0 items-end gap-2">
                        <div className="min-w-0 flex-1 space-y-2">
                          <Label>วันที่รายการ</Label>
                          <Input
                            type="date"
                            className="w-full px-2"
                            value={payDate}
                            onChange={(e) => setPayDate(e.target.value)}
                          />
                        </div>
                        <Button
                          type="button"
                          className="shrink-0"
                          onClick={openPayoutConfirm}
                          disabled={busy || proofBusy || !payoutAccountId}
                        >
                          ตัดบัญชี
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label>หมายเหตุการจ่าย (ใช้ร่วมทุกช่องทาง)</Label>
                      <Textarea
                        value={paidNote}
                        onChange={(e) => setPaidNote(e.target.value)}
                        rows={5}
                        className="min-h-[8.5rem]"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>แนบสลิปการโอน</Label>
                      <div className="flex min-h-[8.5rem] flex-col rounded-md border border-dashed bg-muted/20 p-3">
                        <input
                          ref={proofInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                          className="hidden"
                          onChange={(e) => void onProofSelected(e.target.files?.[0] ?? null)}
                        />
                        {proofPrepared ? (
                          <div className="flex min-h-0 flex-1 flex-col gap-2">
                            {proofPreviewUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={proofPreviewUrl}
                                alt="ตัวอย่างสลิป"
                                className="max-h-24 w-full rounded object-contain"
                              />
                            ) : (
                              <p className="flex items-center gap-2 text-sm">
                                <Paperclip className="h-4 w-4 shrink-0" />
                                <span className="truncate">{proofPrepared.fileName}</span>
                              </p>
                            )}
                            <p className="truncate text-xs text-muted-foreground">
                              {proofPrepared.fileName} · {(proofPrepared.sizeBytes / 1024).toFixed(0)} KB
                            </p>
                            <div className="mt-auto flex gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy || proofBusy}
                                onClick={() => proofInputRef.current?.click()}
                              >
                                เปลี่ยนไฟล์
                              </Button>
                              <Button type="button" variant="ghost" size="sm" disabled={busy || proofBusy} onClick={clearProof}>
                                เอาออก
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-sm text-muted-foreground"
                            disabled={busy || proofBusy}
                            onClick={() => proofInputRef.current?.click()}
                          >
                            {proofBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Paperclip className="h-5 w-5" />}
                            <span>{proofBusy ? 'กำลังบีบอัดไฟล์…' : 'เลือกไฟล์สลิปหรือ PDF'}</span>
                            <span className="text-xs">บีบอัดให้ไม่เกิน 500 KB ก่อนบันทึก</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t pt-4">
                    <Button variant="outline" onClick={() => void payOther()} disabled={busy || proofBusy}>
                      ทำเครื่องหมายจ่ายแล้ว (โอนนอกระบบ · ไม่ลง cashbook ที่นี่)
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>ยืนยันตัดบัญชี</DialogTitle>
                  <DialogDescription>
                    ตรวจยอดเงินเบิก บัญชีที่ตัด และยอดคงเหลือหลังตัด ก่อนบันทึก
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">ยอดเงินเบิก</span>
                    <strong>฿{formatMoney2(payoutAmount, 'th-TH')}</strong>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">ตัดจากบัญชี</span>
                    <strong className="text-right">{selectedPayoutAccount ? accountOptionLabel(selectedPayoutAccount) : '—'}</strong>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">ยอดคงเหลือปัจจุบัน</span>
                    <strong>฿{formatMoney2(payoutBalance, 'th-TH')}</strong>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">บัญชีนี้เหลือหลังตัด</span>
                    <strong>฿{formatMoney2(payoutBalanceAfter, 'th-TH')}</strong>
                  </div>
                  {proofPrepared ? (
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">ไฟล์แนบ</span>
                      <strong className="text-right">
                        {proofPrepared.fileName} · {(proofPrepared.sizeBytes / 1024).toFixed(0)} KB
                      </strong>
                    </div>
                  ) : null}
                  {!payoutFundsEnough ? (
                    <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-destructive">
                      บัญชีที่เลือกมีเงินไม่พอจ่าย จึงตัดและบันทึกไม่ได้
                    </p>
                  ) : null}
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
                    ยกเลิก
                  </Button>
                  <Button type="button" onClick={() => void confirmPayout()} disabled={busy || !payoutFundsEnough}>
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    ยืนยันตัดและบันทึก
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
      </div>
    </AppShell>
  );
}
