'use client';

import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  QUOTATION_CREDIT_COUNT_FROM_OPTIONS,
  formatQuotationPaymentTermLine,
  type QuotationPaymentDraft,
} from '@/lib/commercial/quotation-payment-term';
import type { QuotationCreditCountFrom, QuotationPaymentKind } from '@/lib/types';
import { cn } from '@/lib/utils';

export function QuotationPaymentFieldSlot({
  label,
  children,
  className,
}: {
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <span className="block h-4 text-[10px] font-medium leading-4 text-muted-foreground">
        {label || '\u00a0'}
      </span>
      {children}
    </div>
  );
}

export function QuotationPaymentTermFields({
  value,
  onChange,
  disabled,
  endSlot,
}: {
  value: QuotationPaymentDraft;
  onChange: (next: QuotationPaymentDraft) => void;
  disabled?: boolean;
  /** ช่องต่อท้ายบรรทัดเดียวกัน เช่น ข้อกำหนดภาษี */
  endSlot?: ReactNode;
}) {
  const kind = value.paymentKind;
  const printed = formatQuotationPaymentTermLine(value, 'th');

  const setKind = (next: QuotationPaymentKind) => {
    if (next === 'cash') {
      onChange({ paymentKind: 'cash' });
      return;
    }
    onChange({
      paymentKind: 'credit',
      paymentCreditDays: value.paymentCreditDays,
      paymentCountFrom: value.paymentCountFrom,
      paymentCountFromCustom: value.paymentCountFromCustom,
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
        <QuotationPaymentFieldSlot>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setKind('cash')}
            className={cn(
              'h-10 shrink-0 rounded-md border px-4 text-sm font-medium',
              kind === 'cash' ? 'border-primary bg-primary text-primary-foreground' : 'bg-background',
              disabled && 'pointer-events-none opacity-60',
            )}
          >
            เงินสด (Cash)
          </button>
        </QuotationPaymentFieldSlot>
        <QuotationPaymentFieldSlot>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setKind('credit')}
            className={cn(
              'h-10 shrink-0 rounded-md border px-4 text-sm font-medium',
              kind === 'credit' ? 'border-primary bg-primary text-primary-foreground' : 'bg-background',
              disabled && 'pointer-events-none opacity-60',
            )}
          >
            เครดิต (Credit)
          </button>
        </QuotationPaymentFieldSlot>

        {kind === 'credit' ? (
          <>
            <QuotationPaymentFieldSlot label="จำนวนวัน" className="w-[5.5rem] shrink-0">
              <Input
                type="number"
                min={1}
                step={1}
                className="h-10"
                disabled={disabled}
                value={value.paymentCreditDays ?? ''}
                placeholder="30"
                onChange={(e) => {
                  const raw = e.target.value;
                  onChange({
                    ...value,
                    paymentKind: 'credit',
                    paymentCreditDays: raw === '' ? undefined : Number(raw),
                  });
                }}
              />
            </QuotationPaymentFieldSlot>
            <QuotationPaymentFieldSlot label="นับจาก" className="w-[11rem] shrink-0">
              <Select
                disabled={disabled}
                value={value.paymentCountFrom || undefined}
                onValueChange={(v) =>
                  onChange({
                    ...value,
                    paymentKind: 'credit',
                    paymentCountFrom: v as QuotationCreditCountFrom,
                    paymentCountFromCustom: v === 'custom' ? value.paymentCountFromCustom : undefined,
                  })
                }
              >
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="นับจาก..." />
                </SelectTrigger>
                <SelectContent>
                  {QUOTATION_CREDIT_COUNT_FROM_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.th}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </QuotationPaymentFieldSlot>
          </>
        ) : null}

        {endSlot ? (
          <div className="ml-auto flex min-w-[14rem] max-w-[20rem] flex-1 basis-[14rem] justify-end">
            {endSlot}
          </div>
        ) : null}
      </div>

      {kind === 'credit' && value.paymentCountFrom === 'custom' ? (
        <div className="space-y-1">
          <Label className="text-[10px] text-muted-foreground">ระบุว่านับจากอะไร</Label>
          <Input
            disabled={disabled}
            value={value.paymentCountFromCustom || ''}
            placeholder="เช่น วันที่ลูกค้าตรวจรับงาน"
            onChange={(e) =>
              onChange({
                ...value,
                paymentKind: 'credit',
                paymentCountFrom: 'custom',
                paymentCountFromCustom: e.target.value,
              })
            }
          />
        </div>
      ) : null}

      <p className="text-[11px] text-muted-foreground">
        {printed ? `พิมพ์ในเอกสาร: ${printed}` : 'ยังไม่ระบุการจ่ายเงิน — เอกสารจะไม่เพิ่มบรรทัดนี้'}
      </p>
    </div>
  );
}
