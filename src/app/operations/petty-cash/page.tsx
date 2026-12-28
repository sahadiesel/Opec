'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, List, Loader2, Plus, Printer, Wallet } from 'lucide-react';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import {
  htmlDateValueToTimestampMs,
  timestampToHtmlDateValue,
  formatStoredDateThaiBE,
  formatPayrollYearMonthThaiBE,
} from '@/lib/date-thai';
import { BankAccount, CashbookEntry, PettyCashEntry, User } from '@/lib/types';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { collection, query, where } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import { canCreate } from '@/lib/permissions';
import { recordInterBankTransfer, recordPettyCashMovement } from '@/lib/services/cashbook-bank-movement';
import { InterAccountTransferDialog } from '@/components/accounting/inter-account-transfer-dialog';
import {
  isBankAccountUsableStatus,
  isPettyCashLikeAccount,
} from '@/lib/petty-cash/accounts';
import {
  canAccessOperationsPettyCashPage,
  canOverseeAllPettyCashFunds,
} from '@/lib/petty-cash/holder-access';
import { usePettyCashHolder } from '@/hooks/use-petty-cash-holder';
import { useAppUser } from '@/hooks/use-app-user';
import { FirestorePermissionError } from '@/firebase/errors';
import {
  buildPettyCashListPrintHtml,
  fmtPettyCashPrintBaht,
  type PettyCashListPrintRow,
} from '@/lib/documents/petty-cash-list-print';
import { openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import { cn } from '@/lib/utils';

/** คอลัมน์เงินเข้า/ออก/คงเหลือ — กว้างเท่ากัน (~+10% จากเดิม) */
const MONEY_COL =
  'w-[7.25rem] min-w-[7.25rem] max-w-[7.25rem] px-2 py-1.5 text-center align-middle';
const DATA_COL = 'px-2 py-1.5 align-middle';

function endOfMonthYmd(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return `${ym}-31`;
  const last = new Date(y, m, 0);
  const d = String(last.getDate()).padStart(2, '0');
  return `${y}-${String(m).padStart(2, '0')}-${d}`;
}

function compareMovement(
  a: { entryDate: string; entryNo: string },
  b: { entryDate: string; entryNo: string },
): number {
  const d = a.entryDate.localeCompare(b.entryDate);
  if (d !== 0) return d;
  return a.entryNo.localeCompare(b.entryNo, undefined, { numeric: true });
}


/** คำอธิบายรายการที่ฝ่ายบัญชีลงในสมุดกลาง — ฝั่ง Petty ไม่ใช่ “รายรับ-รายจ่าย P&L” แต่คือ เงินเข้า-ออกกอง */
function ledgerLineLabelForPettyFund(
  t: CashbookEntry['entryType'],
  direction: 'IN' | 'OUT',
): string {
  if (t === 'TRANSFER') {
    return direction === 'IN'
      ? 'รับเงินเติมเข้ากอง (โอนจากบัญชีบริษัท)'
      : 'นำเงินออกกอง (โอนกลับ/คืน บัญชีบริษัท)';
  }
  if (t === 'PETTY_CASH') {
    return direction === 'IN' ? 'รับเงินเข้ากอง' : 'จ่ายออก (บันทึกโดยบัญชี)';
  }
  const map: Record<string, string> = {
    CUSTOMER_RECEIPT: 'รับเงิน (ลงบัญชี — อ้างกอง Petty)',
    SUPPLIER_PAYMENT: 'จ่าย (ลงบัญชี — อ้างกอง Petty)',
    PAYROLL: 'เงินเดือน (ลงบัญชี)',
    TAX: 'ภาษี (ลงบัญชี)',
    OTHER: 'อื่น ๆ (ลงบัญชี)',
  };
  return map[t] ?? t;
}

export default function OperationsPettyCashPage() {
  const { currentUser, isLoading: appUserLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const { isHolder } = usePettyCashHolder(currentUser);
  const accessUser = useMemo(() => {
    if (!currentUser) return null;
    return isHolder ? { ...currentUser, pettyCashHolder: true } : currentUser;
  }, [currentUser, isHolder]);

  const allowed = useMemo(
    () => (accessUser ? canAccessOperationsPettyCashPage(accessUser) : false),
    [accessUser],
  );
  const overseeAllFunds = useMemo(
    () => canOverseeAllPettyCashFunds(accessUser),
    [accessUser],
  );

  const canCreateBankAccounts = useMemo(
    () => !!currentUser && canCreate(currentUser, 'bank_accounts'),
    [currentUser],
  );

  /** สอดคล้อง cash-advances — กรอง ACTIVE ฝั่ง client (รองรับเอกสารที่ไม่มี status) */
  const pettyAccountsByTypeQuery = useMemoFirebase(() => {
    if (!firestore || !firebaseUser || !allowed) return null;
    return query(collection(firestore, 'bank_accounts'), where('accountType', '==', 'PETTY_CASH'));
  }, [firestore, firebaseUser, allowed]);

  /** รองรับ legacy ที่ยังไม่มี accountType แต่ bankName ตรงตามฟอร์มบัญชี */
  const pettyAccountsByBankNameQuery = useMemoFirebase(() => {
    if (!firestore || !firebaseUser || !allowed) return null;
    return query(collection(firestore, 'bank_accounts'), where('bankName', '==', 'Petty Cash'));
  }, [firestore, firebaseUser, allowed]);

  const allBankAccountsQuery = useMemoFirebase(() => {
    if (!firestore || !firebaseUser || !allowed) return null;
    return collection(firestore, 'bank_accounts');
  }, [firestore, firebaseUser, allowed]);

  const { data: pettyByType, isLoading: loadingPettyByType, error: errorPettyByType } =
    useCollection<BankAccount>(pettyAccountsByTypeQuery as any);
  const { data: pettyByName, isLoading: loadingPettyByName, error: errorPettyByName } =
    useCollection<BankAccount>(pettyAccountsByBankNameQuery as any);
  const { data: allBankAccounts } = useCollection<BankAccount>(allBankAccountsQuery);

  const mergedPettyBankRows = useMemo(() => {
    const m = new Map<string, BankAccount>();
    for (const a of [...(pettyByType ?? []), ...(pettyByName ?? [])]) {
      m.set(a.id, a);
    }
    return [...m.values()];
  }, [pettyByType, pettyByName]);

  const bankPettyListError = errorPettyByType ?? errorPettyByName;
  const loadingPetty = loadingPettyByType || loadingPettyByName;

  const pettyAccounts = useMemo(() => {
    const uid = currentUser?.id || '';
    return mergedPettyBankRows
      .filter(isPettyCashLikeAccount)
      .filter(isBankAccountUsableStatus)
      .filter((a) => {
        if (overseeAllFunds) return true;
        return String(a.holderUserId || '') === uid;
      })
      .sort((a, b) => String(a.accountCode || '').localeCompare(String(b.accountCode || '')));
  }, [mergedPettyBankRows, overseeAllFunds, currentUser?.id]);

  const transferAccounts = useMemo(() => {
    const map = new Map<string, BankAccount>();
    for (const a of [...(allBankAccounts ?? []), ...mergedPettyBankRows]) {
      if (isBankAccountUsableStatus(a)) map.set(a.id, a);
    }
    return [...map.values()];
  }, [allBankAccounts, mergedPettyBankRows]);

  const [selectedAccountId, setSelectedAccountId] = useState('');

  const [selectedMonth, setSelectedMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  const monthStart = useMemo(() => `${selectedMonth}-01`, [selectedMonth]);
  const monthEnd = useMemo(() => endOfMonthYmd(selectedMonth), [selectedMonth]);

  useEffect(() => {
    if (!pettyAccounts?.length) return;
    setSelectedAccountId((prev) => {
      if (prev && pettyAccounts.some((a) => a.id === prev)) return prev;
      return pettyAccounts[0].id;
    });
  }, [pettyAccounts]);

  /** ใช้เฉพาะ equality บน bankAccountId (ไม่ต้อง deploy composite index สำหรับ entryDate) — กรองเดือนใน useMemo */
  const cashbookByAccountQ = useMemoFirebase(() => {
    if (!firestore || !selectedAccountId || !allowed) return null;
    return query(
      collection(firestore, 'cashbook_entries'),
      where('bankAccountId', '==', selectedAccountId),
    );
  }, [firestore, selectedAccountId, allowed]);

  const pettyByAccountQ = useMemoFirebase(() => {
    if (!firestore || !selectedAccountId || !allowed) return null;
    return query(
      collection(firestore, 'petty_cash_entries'),
      where('bankAccountId', '==', selectedAccountId),
    );
  }, [firestore, selectedAccountId, allowed]);

  const { data: allCbForAccount, isLoading: cashbookLoad } = useCollection<CashbookEntry>(cashbookByAccountQ as any);
  const { data: allPtForAccount, isLoading: pettyLoad } = useCollection<PettyCashEntry>(pettyByAccountQ as any);

  const preCbRows = useMemo(
    () => (allCbForAccount ?? []).filter((e) => e.entryDate < monthStart),
    [allCbForAccount, monthStart],
  );
  const prePtRows = useMemo(
    () => (allPtForAccount ?? []).filter((e) => e.entryDate < monthStart),
    [allPtForAccount, monthStart],
  );

  const cashbookRows = useMemo(
    () =>
      (allCbForAccount ?? []).filter(
        (e) => e.entryDate >= monthStart && e.entryDate <= monthEnd,
      ),
    [allCbForAccount, monthStart, monthEnd],
  );

  const pettyRows = useMemo(
    () =>
      (allPtForAccount ?? []).filter(
        (e) => e.entryDate >= monthStart && e.entryDate <= monthEnd,
      ),
    [allPtForAccount, monthStart, monthEnd],
  );

  const selectedAccount = pettyAccounts?.find((a) => a.id === selectedAccountId);
  const openingBalanceNum = Number(selectedAccount?.openingBalance ?? 0);

  const preMonthNet = useMemo(() => {
    let n = 0;
    for (const e of preCbRows ?? []) {
      n += (e.direction === 'IN' ? 1 : -1) * e.amount;
    }
    for (const e of prePtRows ?? []) {
      n += (e.direction === 'IN' ? 1 : -1) * e.amount;
    }
    return n;
  }, [preCbRows, prePtRows]);

  const balanceAtStartOfSelectedMonth = useMemo(
    () => openingBalanceNum + preMonthNet,
    [openingBalanceNum, preMonthNet],
  );

  const movementRows = useMemo(() => {
    const list: Array<{
      key: string;
      entryDate: string;
      entryNo: string;
      description: string;
      direction: 'IN' | 'OUT';
      amount: number;
      source: 'cashbook' | 'petty';
      entryType: string;
      paymentMethod?: string;
      recordedByName?: string;
    }> = [];
    for (const e of cashbookRows ?? []) {
      list.push({
        key: `cb-${e.id}`,
        entryDate: e.entryDate,
        entryNo: e.entryNo,
        description: e.description,
        direction: e.direction,
        amount: e.amount,
        source: 'cashbook',
        entryType: ledgerLineLabelForPettyFund(e.entryType, e.direction),
        paymentMethod: e.paymentMethod,
        recordedByName: e.createdByName?.trim() || undefined,
      });
    }
    for (const e of pettyRows ?? []) {
      list.push({
        key: `pt-${e.id}`,
        entryDate: e.entryDate,
        entryNo: e.entryNo,
        description: e.description,
        direction: e.direction,
        amount: e.amount,
        source: 'petty',
        entryType: 'รายการหน้างาน',
        paymentMethod: e.paymentMethod,
        recordedByName: e.createdByName?.trim() || undefined,
      });
    }
    return list;
  }, [cashbookRows, pettyRows]);

  const movementRowsChronological = useMemo(
    () => [...movementRows].sort(compareMovement),
    [movementRows],
  );

  const movementRowsWithBalance = useMemo(() => {
    let bal = balanceAtStartOfSelectedMonth;
    return movementRowsChronological.map((row) => {
      const effect = row.direction === 'IN' ? row.amount : -row.amount;
      bal += effect;
      return { ...row, balanceAfter: bal };
    });
  }, [movementRowsChronological, balanceAtStartOfSelectedMonth]);

  const monthTotals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const r of movementRows) {
      if (r.direction === 'IN') totalIn += r.amount;
      else totalOut += r.amount;
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [movementRows]);

  const movementBlockLoading = cashbookLoad || pettyLoad;

  const [direction, setDirection] = useState<'IN' | 'OUT'>('OUT');
  const [amount, setAmount] = useState(0);
  const [description, setDescription] = useState('');
  const [entryDate, setEntryDate] = useState(timestampToHtmlDateValue(Date.now()));
  const [saving, setSaving] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferSubmitting, setTransferSubmitting] = useState(false);

  const closingBalance = useMemo(() => {
    if (movementRowsWithBalance.length > 0) {
      return movementRowsWithBalance[movementRowsWithBalance.length - 1]!.balanceAfter;
    }
    return balanceAtStartOfSelectedMonth;
  }, [movementRowsWithBalance, balanceAtStartOfSelectedMonth]);

  const handlePrintList = useCallback(async () => {
    if (!selectedAccount) return;
    setPrintBusy(true);
    try {
      const printRows: PettyCashListPrintRow[] = [
        {
          entryDate: formatStoredDateThaiBE(monthStart),
          entryNo: '—',
          description: 'ยอดยกมา (ก่อนรายการในเดือน)',
          entryType: `ยอดตั้งต้น ${fmtPettyCashPrintBaht(openingBalanceNum)} + สะสมก่อนเดือน ${
            preMonthNet >= 0 ? '+' : '−'
          }${fmtPettyCashPrintBaht(Math.abs(preMonthNet)).replace(/^฿/, '')}`,
          sourceLabel: '',
          inLabel: '—',
          outLabel: '—',
          balanceLabel: fmtPettyCashPrintBaht(balanceAtStartOfSelectedMonth),
        },
        ...movementRowsWithBalance.map((row) => ({
          entryDate: formatStoredDateThaiBE(row.entryDate),
          entryNo: row.entryNo,
          description: row.description,
          entryType: row.entryType,
          sourceLabel: row.source === 'petty' ? 'ฝ่ายหน้างาน' : 'ฝ่ายบัญชี',
          inLabel:
            row.direction === 'IN' ? fmtPettyCashPrintBaht(row.amount) : '—',
          outLabel:
            row.direction === 'OUT' ? fmtPettyCashPrintBaht(row.amount) : '—',
          balanceLabel: fmtPettyCashPrintBaht(row.balanceAfter),
        })),
      ];

      const generatedAt = new Date().toLocaleString('th-TH', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const body = buildPettyCashListPrintHtml({
        accountCode: selectedAccount.accountCode || selectedAccount.id,
        accountName: selectedAccount.accountName || 'Petty Cash',
        monthLabel: formatPayrollYearMonthThaiBE(selectedMonth),
        monthYm: selectedMonth,
        openingBalanceLabel: fmtPettyCashPrintBaht(openingBalanceNum),
        broughtForwardLabel: fmtPettyCashPrintBaht(balanceAtStartOfSelectedMonth),
        totalInLabel: fmtPettyCashPrintBaht(monthTotals.totalIn),
        totalOutLabel: fmtPettyCashPrintBaht(monthTotals.totalOut),
        netLabel: fmtPettyCashPrintBaht(monthTotals.net),
        closingBalanceLabel: fmtPettyCashPrintBaht(closingBalance),
        rows: printRows,
        generatedAt,
        printedBy: currentUser?.displayName,
      });

      const ok = await openStandardPrintWindow({
        windowTitle: 'PettyCash-List',
        suggestedFileName: `PettyCash-${selectedAccount.accountCode || 'PC'}-${selectedMonth}`,
        bodyInnerHtml: body,
        htmlLang: 'th',
      });
      if (!ok) {
        toast({
          variant: 'destructive',
          title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
          description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
        });
      }
    } finally {
      setPrintBusy(false);
    }
  }, [
    selectedAccount,
    monthStart,
    openingBalanceNum,
    preMonthNet,
    balanceAtStartOfSelectedMonth,
    movementRowsWithBalance,
    selectedMonth,
    monthTotals,
    closingBalance,
    currentUser?.displayName,
    toast,
  ]);

  const handleSubmit = async () => {
    if (!firestore || !currentUser) return;
    if (!selectedAccountId) {
      toast({ variant: 'destructive', title: 'ยังไม่มีบัญชี Petty Cash', description: 'ให้ฝ่ายบัญชีสร้างบัญชีประเภท Petty Cash ที่เมนูบัญชีธนาคาร' });
      return;
    }
    if (!description.trim() || !amount || amount <= 0) {
      toast({ variant: 'destructive', title: 'ข้อมูลไม่ครบ', description: 'ระบุรายละเอียดและจำนวนเงิน' });
      return;
    }
    setSaving(true);
    try {
      const { entryNo } = await recordPettyCashMovement(firestore, currentUser as User, {
        bankAccountId: selectedAccountId,
        direction,
        amount,
        entryDate,
        description: description.trim(),
      });
      toast({ title: 'บันทึกรายการแล้ว', description: `เลขที่ ${entryNo} — อัปเดตเฉพาะกอง Petty หน้างานนี้` });
      setAmount(0);
      setDescription('');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ';
      toast({ variant: 'destructive', title: 'Error', description: msg });
    } finally {
      setSaving(false);
    }
  };

  const handleTransfer = async (params: {
    fromBankAccountId: string;
    toBankAccountId: string;
    amount: number;
    entryDate: string;
    memo: string;
  }) => {
    if (!firestore || !currentUser) return;
    if (!params.fromBankAccountId || !params.toBankAccountId || !params.amount || params.amount <= 0) {
      toast({ variant: 'destructive', title: 'ข้อมูลไม่ครบ', description: 'เลือกบัญชีต้นทาง/ปลายทาง และยอดโอน' });
      return;
    }
    const fromAcc = transferAccounts.find((a) => a.id === params.fromBankAccountId);
    if (fromAcc && Number(fromAcc.currentBalance) + 0.0001 < params.amount) {
      toast({ variant: 'destructive', title: 'ยอดไม่พอ', description: 'ยอดคงเหลือของบัญชีต้นทางไม่พอสำหรับโอน' });
      return;
    }
    setTransferSubmitting(true);
    try {
      const { outEntryNo, inEntryNo } = await recordInterBankTransfer(firestore, currentUser as User, params);
      toast({
        title: 'บันทึกการโอนสำเร็จ',
        description: `รายการ ${outEntryNo} / ${inEntryNo}`,
      });
      setTransferOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถบันทึกได้';
      toast({ variant: 'destructive', title: 'โอนไม่สำเร็จ', description: msg });
    } finally {
      setTransferSubmitting(false);
    }
  };

  if (appUserLoading || isUserLoading || !currentUser) return null;

  if (!allowed) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="max-w-xl mx-auto py-20 text-center text-muted-foreground">
          คุณไม่มีสิทธิ์เข้าใช้งานหน้านี้
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="space-y-6 max-w-7xl mx-auto px-1 sm:px-0">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight text-primary flex items-center gap-3">
            <Banknote className="h-8 w-8" /> เบิกจ่าย Petty Cash (หน้างาน)
          </h1>
        </div>

        {bankPettyListError && (
          <Alert variant="destructive">
            <AlertTitle>โหลดรายการบัญชีไม่สำเร็จ</AlertTitle>
            <AlertDescription>
              {bankPettyListError instanceof FirestorePermissionError
                ? 'สิทธิ์ Firestore ไม่อนุญาตให้อ่านกอง Petty (bank_accounts) — ตรวจ users/{uid}: assignedRoleKey=operations_manager หรือ accessGroup=operations + accessLevel=manager แล้วให้แอดมินบันทึกบทบาทอีกครั้ง'
                : bankPettyListError.message}
            </AlertDescription>
          </Alert>
        )}

        {!loadingPetty && !bankPettyListError && (!pettyAccounts || pettyAccounts.length === 0) && (
          <Card className="border-dashed border-primary/30 bg-primary/5">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Wallet className="h-5 w-5" /> ยังไม่มีบัญชี Petty Cash
              </CardTitle>
              <CardDescription>
                {canCreateBankAccounts
                  ? 'ฝ่ายบัญชีเปิดบัญชีประเภท Petty Cash ที่เมนูบัญชีธนาคาร — ถ้าคุณมีสิทธิ์บัญชีเต็มสามารถสร้างกองได้จากปุ่มด้านล่าง (ฝ่ายปฏิบัติการไม่สร้างกองจากหน้านี้)'
                  : 'ให้ฝ่ายบัญชีเปิดบัญชีประเภท Petty Cash และกำหนดชื่อคุณเป็นผู้ถือบัญชี — จากนั้นเมนูนี้จะใช้ลงรายการรับ-จ่ายได้'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {canCreateBankAccounts && (
                <Button asChild className="font-bold">
                  <Link href="/bank-accounts/new?preset=petty">สร้างบัญชี Petty Cash</Link>
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {pettyAccounts && pettyAccounts.length > 0 && (
          <>
            <Card className="w-full">
              <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-3">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="text-lg">บันทึกรายการ</CardTitle>
                  <CardDescription>
                    บันทึกรับ/จ่ายเงินสดกอง Petty หน้างาน — ดูรายการโอนจากฝ่ายบัญชีในตารางด้านล่าง
                  </CardDescription>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  {selectedAccount ? (
                    <div className="rounded-lg border bg-muted/40 px-4 py-2 text-right">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                        ยอดคงเหลือปัจจุบัน
                      </p>
                      <p className="font-mono text-xl font-black tabular-nums text-primary">
                        {selectedAccount.currency}{' '}
                        {(Number(selectedAccount.currentBalance) || 0).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </p>
                      {selectedAccount.holderName ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">ผู้ถือบัญชี: {selectedAccount.holderName}</p>
                      ) : null}
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 gap-2 font-semibold"
                    onClick={() => setTransferOpen(true)}
                    disabled={!selectedAccountId}
                  >
                    <ArrowLeftRight className="h-4 w-4" /> โอนระหว่างบัญชี
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
                  {pettyAccounts.length > 1 ? (
                    <div className="w-full space-y-1.5 sm:w-auto xl:w-[16rem]">
                      <Label>กอง Petty</Label>
                      <Select value={selectedAccountId} onValueChange={setSelectedAccountId}>
                        <SelectTrigger className="h-11">
                          <SelectValue placeholder="เลือกกอง" />
                        </SelectTrigger>
                        <SelectContent>
                          {pettyAccounts.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.accountCode} — {a.accountName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                  <div className="w-full space-y-1.5 sm:w-auto xl:w-[11rem]">
                    <Label>วันที่</Label>
                    <DatePickerThaiBE
                      className="h-11 w-full"
                      value={htmlDateValueToTimestampMs(entryDate)}
                      onChange={(ms) => setEntryDate(timestampToHtmlDateValue(ms))}
                    />
                  </div>
                  <div className="w-full space-y-1.5 sm:w-auto xl:w-[10.5rem]">
                    <Label>ทิศทาง</Label>
                    <Select value={direction} onValueChange={(v: 'IN' | 'OUT') => setDirection(v)}>
                      <SelectTrigger className="h-11">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="IN">รับเงินเข้า (IN)</SelectItem>
                        <SelectItem value="OUT">จ่ายออก (OUT)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Label>รายการ</Label>
                    <Input
                      className="h-11"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="เช่น ค่าอุปกรณ์หน้างาน, ค่ารถรับส่ง"
                    />
                  </div>
                  <div className="w-full space-y-1.5 sm:w-auto xl:w-[9rem]">
                    <Label>จำนวนเงิน</Label>
                    <Input
                      type="number"
                      className="h-11 font-bold text-lg"
                      value={amount || ''}
                      onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
                    />
                  </div>
                  <div className="w-full sm:w-auto xl:w-[10.5rem]">
                    <Button className="h-11 w-full font-bold gap-2" onClick={handleSubmit} disabled={saving}>
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                      บันทึกรายการ
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="w-full">
              <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 py-4">
                <CardTitle className="flex min-w-0 items-center gap-2 text-lg leading-none">
                  <List className="h-5 w-5 shrink-0 text-primary" />
                  <span className="truncate">
                    รายการเคลื่อนไหว — รายรับ-รายจ่าย-คงเหลือ (กอง {selectedAccount?.accountCode})
                  </span>
                </CardTitle>
                <div className="flex shrink-0 items-center gap-2">
                  <Input
                    type="month"
                    className="h-9 w-[12.5rem] font-mono"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    aria-label="เดือน"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 gap-2 font-bold"
                    disabled={printBusy || movementBlockLoading || !selectedAccount}
                    onClick={() => void handlePrintList()}
                  >
                    {printBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Printer className="h-4 w-4" />
                    )}
                    พิมพ์รายการ
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {movementBlockLoading ? (
                  <div className="py-12 text-center text-muted-foreground">
                    <Loader2 className="h-8 w-8 animate-spin text-primary inline" />
                  </div>
                ) : (
                  <>
                    <div className="mb-3 flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
                      <div className="grid gap-1 sm:grid-cols-3 sm:gap-4">
                        <div>
                          <span className="text-muted-foreground">ยอดตั้งต้น (ตอนสร้างกอง / งบยกมา):</span>{' '}
                          <span className="font-mono font-bold">
                            ฿ {openingBalanceNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">รายก่อนเดือนนี้ (สะสม):</span>{' '}
                          <span className={preMonthNet >= 0 ? 'font-mono font-bold text-emerald-800' : 'font-mono font-bold text-red-800'}>
                            {preMonthNet >= 0 ? '+' : '−'}฿ {Math.abs(preMonthNet).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">ยอดยกมา ณ วันต้นเดือน:</span>{' '}
                          <span className="font-mono font-black text-primary">
                            ฿ {balanceAtStartOfSelectedMonth.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 border-t border-primary/10 pt-2 text-xs text-muted-foreground md:flex-row md:flex-wrap md:items-center md:gap-3">
                        <span>
                          รวมรับเดือนนี้:{' '}
                          <span className="font-bold text-emerald-800">
                            ฿ {monthTotals.totalIn.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </span>
                        <span className="hidden md:inline">|</span>
                        <span>
                          รวมจ่ายเดือนนี้:{' '}
                          <span className="font-bold text-red-800">
                            ฿ {monthTotals.totalOut.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </span>
                        <span className="hidden md:inline">|</span>
                        <span>
                          สุทธิเดือน (รับ−จ่าย):{' '}
                          <span className="font-black text-primary">
                            ฿ {monthTotals.net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </span>
                        {selectedAccount && (
                          <>
                            <span className="hidden md:inline">|</span>
                            <span>
                              ยอดระบบ (กอง):{' '}
                              <span className="font-mono font-bold">
                                ฿ {(Number(selectedAccount.currentBalance) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="overflow-x-auto rounded-md border">
                      <Table className="min-w-[980px] table-fixed">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className={cn(DATA_COL, 'h-9 w-[6.5rem] text-left')}>วันที่</TableHead>
                            <TableHead className={cn(DATA_COL, 'h-9 w-[7.5rem] text-left')}>เลขที่</TableHead>
                            <TableHead className={cn(DATA_COL, 'h-9 min-w-[12rem]')}>รายละเอียด / ประเภท</TableHead>
                            <TableHead className={cn(MONEY_COL, 'h-9 font-semibold')}>รับ (เข้า)</TableHead>
                            <TableHead className={cn(MONEY_COL, 'h-9 font-semibold')}>จ่าย (ออก)</TableHead>
                            <TableHead className={cn(MONEY_COL, 'h-9 font-semibold')}>คงเหลือ</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          <TableRow className="bg-muted/50 font-medium">
                            <TableCell className={cn(DATA_COL, 'whitespace-nowrap text-sm text-muted-foreground')}>
                              {formatStoredDateThaiBE(monthStart)}
                            </TableCell>
                            <TableCell className={cn(DATA_COL, 'text-xs')}>—</TableCell>
                            <TableCell className={DATA_COL}>
                              <div className="text-sm font-bold leading-tight">ยอดยกมา (ก่อนรายการในเดือน)</div>
                              <div className="text-[11px] leading-tight text-muted-foreground">
                                ยอดตั้งต้น ฿{openingBalanceNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} + รายสะสมก่อนเดือน{' '}
                                {preMonthNet >= 0 ? '+' : '−'}
                                {Math.abs(preMonthNet).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </div>
                            </TableCell>
                            <TableCell className={cn(MONEY_COL, 'text-sm text-muted-foreground')}>—</TableCell>
                            <TableCell className={cn(MONEY_COL, 'text-sm text-muted-foreground')}>—</TableCell>
                            <TableCell className={cn(MONEY_COL, 'text-sm font-bold text-primary')}>
                              <span className="inline-flex items-center justify-center gap-0.5 whitespace-nowrap font-mono tabular-nums">
                                ฿{balanceAtStartOfSelectedMonth.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </TableCell>
                          </TableRow>
                          {movementRowsWithBalance.map((row) => {
                            const inAm = row.direction === 'IN' ? row.amount : 0;
                            const outAm = row.direction === 'OUT' ? row.amount : 0;
                            return (
                              <TableRow key={row.key}>
                                <TableCell className={cn(DATA_COL, 'whitespace-nowrap text-sm')}>
                                  {formatStoredDateThaiBE(row.entryDate)}
                                </TableCell>
                                <TableCell className={cn(DATA_COL, 'font-mono text-xs font-medium')}>{row.entryNo}</TableCell>
                                <TableCell className={DATA_COL}>
                                  <div className="text-sm font-medium leading-tight">{row.description}</div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1 leading-tight">
                                    <Badge variant="secondary" className="h-5 px-1.5 py-0 text-[10px]">
                                      {row.source === 'petty' ? 'ฝ่ายหน้างาน' : 'ฝ่ายบัญชี (รวมโอนจากธ.ก.)'}
                                    </Badge>
                                    <span className="text-[11px] text-muted-foreground">{row.entryType}</span>
                                    {row.recordedByName ? (
                                      <span className="text-[11px] text-muted-foreground">· บันทึกโดย {row.recordedByName}</span>
                                    ) : null}
                                    {row.paymentMethod && (
                                      <span className="text-[11px] text-muted-foreground">· {row.paymentMethod}</span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className={cn(MONEY_COL, 'text-sm font-medium text-emerald-800')}>
                                  {inAm > 0 ? (
                                    <span className="inline-flex items-center justify-center gap-0.5 whitespace-nowrap font-mono tabular-nums">
                                      ฿{inAm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </TableCell>
                                <TableCell className={cn(MONEY_COL, 'text-sm font-medium text-red-800')}>
                                  {outAm > 0 ? (
                                    <span className="inline-flex items-center justify-center gap-0.5 whitespace-nowrap font-mono tabular-nums">
                                      ฿{outAm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </TableCell>
                                <TableCell className={cn(MONEY_COL, 'text-sm font-bold text-primary')}>
                                  <span className="inline-flex items-center justify-center gap-0.5 whitespace-nowrap font-mono tabular-nums">
                                    ฿{row.balanceAfter.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                          {movementRowsWithBalance.length === 0 && (
                            <TableRow>
                              <TableCell colSpan={6} className="py-4 text-center text-sm text-muted-foreground">
                                ยังไม่มีรายการเคลื่อนไหวในเดือน {formatStoredDateThaiBE(monthStart)} – {formatStoredDateThaiBE(monthEnd)} (ยอดยกมาข้างบนใช้คำนวณต่อ)
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </>
        )}

        {transferOpen ? (
          <InterAccountTransferDialog
            open={transferOpen}
            onOpenChange={setTransferOpen}
            accounts={transferAccounts}
            fromAccounts={pettyAccounts}
            defaultFromId={selectedAccountId}
            submitting={transferSubmitting}
            onSubmit={handleTransfer}
          />
        ) : null}
      </div>
    </AppShell>
  );
}
