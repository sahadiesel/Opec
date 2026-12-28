'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { htmlDateValueToTimestampMs, timestampToHtmlDateValue } from '@/lib/date-thai';
import { bankAccountTransferLabel, isBankAccountUsableStatus } from '@/lib/petty-cash/accounts';
import type { BankAccount } from '@/lib/types';

export function InterAccountTransferDialog({
  open,
  onOpenChange,
  accounts,
  fromAccounts,
  defaultFromId,
  lockFromAccount,
  submitting,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: BankAccount[];
  fromAccounts?: BankAccount[];
  defaultFromId?: string;
  lockFromAccount?: boolean;
  submitting: boolean;
  onSubmit: (params: {
    fromBankAccountId: string;
    toBankAccountId: string;
    amount: number;
    entryDate: string;
    memo: string;
  }) => Promise<void> | void;
}) {
  const usable = useMemo(
    () => accounts.filter(isBankAccountUsableStatus),
    [accounts],
  );
  const usableFrom = useMemo(
    () => (fromAccounts ?? accounts).filter(isBankAccountUsableStatus),
    [fromAccounts, accounts],
  );

  const [fromId, setFromId] = useState(defaultFromId || '');
  const [toId, setToId] = useState('');
  const [amount, setAmount] = useState(0);
  const [entryDate, setEntryDate] = useState(() => timestampToHtmlDateValue(Date.now()));
  const [memo, setMemo] = useState('โอนระหว่างบัญชี');

  const resetForm = () => {
    setFromId(defaultFromId || '');
    setToId('');
    setAmount(0);
    setEntryDate(timestampToHtmlDateValue(Date.now()));
    setMemo('โอนระหว่างบัญชี');
  };

  const handleOpenChange = (next: boolean) => {
    if (next) resetForm();
    onOpenChange(next);
  };

  const fromAccount = usable.find((a) => a.id === fromId);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>โอนระหว่างบัญชี</DialogTitle>
          <DialogDescription>
            โอนได้ระหว่างกอง Petty Cash ด้วยกัน หรือระหว่างกอง Petty Cash กับบัญชีบริษัท
            ระบบจะสร้างคู่รายการรับ/จ่ายและปรับยอดทั้งสองบัญชี
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="space-y-2">
            <Label>จากบัญชี</Label>
            <Select
              value={fromId}
              onValueChange={setFromId}
              disabled={lockFromAccount}
            >
              <SelectTrigger className="h-11">
                <SelectValue placeholder="เลือกบัญชีต้นทาง" />
              </SelectTrigger>
              <SelectContent>
                {usableFrom.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {bankAccountTransferLabel(b)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fromAccount ? (
              <p className="text-xs text-muted-foreground">
                ยอดคงเหลือ{' '}
                {fromAccount.currency}{' '}
                {(Number(fromAccount.currentBalance) || 0).toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label>ไปบัญชี</Label>
            <Select value={toId} onValueChange={setToId}>
              <SelectTrigger className="h-11">
                <SelectValue placeholder="เลือกบัญชีปลายทาง" />
              </SelectTrigger>
              <SelectContent>
                {usable
                  .filter((b) => b.id !== fromId)
                  .map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {bankAccountTransferLabel(b)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>วันที่ทำรายการ</Label>
            <DatePickerThaiBE
              className="h-11"
              value={htmlDateValueToTimestampMs(entryDate)}
              onChange={(ms) => setEntryDate(timestampToHtmlDateValue(ms))}
            />
          </div>
          <div className="space-y-2">
            <Label>จำนวนเงิน</Label>
            <Input
              type="number"
              className="h-11 font-bold text-lg"
              value={amount || ''}
              onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
            />
          </div>
          <div className="space-y-2">
            <Label>หมายเหตุ</Label>
            <Input className="h-11" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            ยกเลิก
          </Button>
          <Button
            className="font-bold"
            disabled={submitting}
            onClick={() =>
              void onSubmit({
                fromBankAccountId: fromId,
                toBankAccountId: toId,
                amount,
                entryDate,
                memo,
              })
            }
          >
            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            บันทึกการโอน
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
