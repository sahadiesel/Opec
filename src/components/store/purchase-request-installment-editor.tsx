'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { PrPaymentMilestoneDraft } from '@/lib/types';
import {
  defaultPrInstallmentRows,
  resequencePrMilestones,
  withAutoLastMilestoneAmount,
} from '@/lib/purchase/pr-installment-draft';

export function PurchaseRequestInstallmentEditor({
  credit,
  multiple,
  milestones,
  totalAmount,
  onMultipleChange,
  onMilestonesChange,
}: {
  credit: boolean;
  multiple: boolean;
  milestones: PrPaymentMilestoneDraft[];
  totalAmount: number;
  onMultipleChange: (multiple: boolean) => void;
  onMilestonesChange: (rows: PrPaymentMilestoneDraft[]) => void;
}) {
  if (!credit) return null;

  const rows = withAutoLastMilestoneAmount(milestones, totalAmount);
  const lastSequence = rows.length > 0 ? rows[rows.length - 1].sequence : 0;

  const setMultiple = (next: boolean) => {
    onMultipleChange(next);
    if (next) {
      const base = milestones.length >= 2 ? milestones : defaultPrInstallmentRows();
      onMilestonesChange(withAutoLastMilestoneAmount(base, totalAmount));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-56 space-y-2">
          <Label>การชำระ</Label>
          <Select value={multiple ? 'MULTI' : 'SINGLE'} onValueChange={(value) => setMultiple(value === 'MULTI')}>
            <SelectTrigger className="h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="SINGLE">งวดเดียว</SelectItem>
              <SelectItem value="MULTI">หลายงวด</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {multiple ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onMilestonesChange(
                withAutoLastMilestoneAmount(
                  resequencePrMilestones([
                    ...rows,
                    { sequence: rows.length + 1, label: `งวดที่ ${rows.length + 1}`, amount: 0 },
                  ]),
                  totalAmount,
                ),
              )
            }
          >
            เพิ่มงวด
          </Button>
        ) : null}
      </div>

      {multiple ? (
        <>
          <Label className="text-base font-semibold">แผนงวดชำระ (ร่าง)</Label>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">งวด</TableHead>
                <TableHead>ชื่อเรียก</TableHead>
                <TableHead className="w-36">ครบกำหนด</TableHead>
                <TableHead className="w-36 text-right">ยอดงวด</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => {
                const isLast = row.sequence === lastSequence;
                return (
                  <TableRow key={row.sequence}>
                    <TableCell>{index + 1}</TableCell>
                    <TableCell>
                      <Input
                        value={row.label}
                        onChange={(e) =>
                          onMilestonesChange(
                            rows.map((item) =>
                              item.sequence === row.sequence ? { ...item, label: e.target.value } : item,
                            ),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="date"
                        value={row.dueDate || ''}
                        onChange={(e) =>
                          onMilestonesChange(
                            rows.map((item) =>
                              item.sequence === row.sequence ? { ...item, dueDate: e.target.value } : item,
                            ),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        className="text-right tabular-nums"
                        inputMode="decimal"
                        readOnly={isLast}
                        value={row.amount || ''}
                        onChange={(e) => {
                          if (isLast) return;
                          const amount = parseFloat(e.target.value) || 0;
                          onMilestonesChange(
                            withAutoLastMilestoneAmount(
                              rows.map((item) => (item.sequence === row.sequence ? { ...item, amount } : item)),
                              totalAmount,
                            ),
                          );
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={rows.length <= 2}
                        onClick={() =>
                          onMilestonesChange(
                            withAutoLastMilestoneAmount(
                              resequencePrMilestones(rows.filter((item) => item.sequence !== row.sequence)),
                              totalAmount,
                            ),
                          )
                        }
                      >
                        ×
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            งวดสุดท้ายคำนวณอัตโนมัติจากยอดสุทธิรวมภาษี{' '}
            <span className="font-mono font-semibold">฿{totalAmount.toFixed(2)}</span> ยอดงวดเป็นยอดเต็ม
            ยังไม่หัก ณ ที่จ่าย — การหักและออกหนังสือรับรองทำตอนบัญชีจ่ายตามระบบปกติ
          </p>
        </>
      ) : null}
    </div>
  );
}
