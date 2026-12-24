'use client';

import { useMemo } from 'react';
import type { BillingNoteLine, CommercialInvoiceLine } from '@/lib/types';
import type { PrintDocumentLocale } from '@/lib/documents/document-print-i18n';
import { stripCommercialLinePoPrefix, translateCommercialLineDescriptionToEn } from '@/lib/documents/commercial-line-description-en';
import { presentDocumentLineUnit } from '@/lib/documents/line-unit';
import {
  invoiceLineSequenceNumberFromDisplayOrder,
  sortBillingNoteLinesForDisplay,
  sortCommercialInvoiceLinesForDisplay,
} from '@/lib/documents/standard-document-print';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function TaxInvoiceLinesTable({
  lines,
  commercialLines,
  documentLocale = 'th',
  numberLocale,
  columnHeaders,
  emptyLabel,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  currency: _currency,
}: {
  lines: BillingNoteLine[] | null | undefined;
  /** ลำดับ/ข้อความเดียวกับใบเรียกเก็บ (ลูกค้า approve) — ถ้ามีจะแสดงแทนรายการใบวางบิล */
  commercialLines?: CommercialInvoiceLine[] | null;
  /** ภาษาตัวอย่างบนหน้าจอ — EN + รายการจากใบเรียกเก็บ ให้คำอธิบายตรงกับตอนพิมพ์ (`translateCommercialLineDescriptionToEn`) */
  documentLocale?: PrintDocumentLocale;
  numberLocale: string;
  columnHeaders: {
    no: string;
    description: string;
    qty: string;
    unit: string;
    unitPrice: string;
    amount: string;
  };
  emptyLabel: string;
  currency: string;
}) {
  const sortedBilling = useMemo(() => sortBillingNoteLinesForDisplay(lines), [lines]);
  const useCommercial = (commercialLines?.length ?? 0) > 0;
  const sortedCommercial = useMemo(
    () => sortCommercialInvoiceLinesForDisplay(commercialLines),
    [commercialLines],
  );
  const rows: Array<{ key: string; lineNo: number; desc: string; unit: string; q: number; up: number; am: number }> = useMemo(() => {
    if (useCommercial) {
      return sortedCommercial.map((line, idx) => {
        const rawDesc = stripCommercialLinePoPrefix(line.description || '—');
        const presented = presentDocumentLineUnit({ description: rawDesc, unit: line.unit });
        const withWorker = line.workerName ? `${presented.description} (${line.workerName})` : presented.description;
        const desc =
          documentLocale === 'en' ? translateCommercialLineDescriptionToEn(withWorker) : withWorker;
        return {
          key: line.id || `c-${idx}`,
          lineNo: invoiceLineSequenceNumberFromDisplayOrder(line.displayOrder, idx),
          desc,
          unit: presented.unit,
          q: Number(line.quantity),
          up: Number(line.unitPrice),
          am: Number(line.amount ?? line.quantity * line.unitPrice),
        };
      });
    }
    return sortedBilling.map((line, idx) => {
      const presented = presentDocumentLineUnit({ description: line.description || '—', unit: line.unit });
      return {
        key: line.id,
        lineNo: invoiceLineSequenceNumberFromDisplayOrder(line.displayOrder, idx),
        desc: presented.description,
        unit: presented.unit,
        q: Number(line.quantity),
        up: Number(line.unitPrice),
        am: Number(line.amount),
      };
    });
  }, [useCommercial, sortedCommercial, sortedBilling, documentLocale]);

  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10 text-center font-semibold">{columnHeaders.no}</TableHead>
            <TableHead className="font-semibold min-w-[12rem]">{columnHeaders.description}</TableHead>
            <TableHead className="text-right font-semibold w-20">{columnHeaders.qty}</TableHead>
            <TableHead className="text-right font-semibold w-24">{columnHeaders.unit}</TableHead>
            <TableHead className="text-right font-semibold w-24">{columnHeaders.unitPrice}</TableHead>
            <TableHead className="text-right font-semibold w-28">{columnHeaders.amount}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} className="text-center text-muted-foreground text-sm py-6">
                {emptyLabel}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell className="text-center tabular-nums text-muted-foreground">{row.lineNo}</TableCell>
                <TableCell>{row.desc}</TableCell>
                <TableCell className="text-right tabular-nums">{row.q.toLocaleString(numberLocale)}</TableCell>
                <TableCell className="text-right">{row.unit}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.up.toLocaleString(numberLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </TableCell>
                <TableCell className="text-right tabular-nums font-medium">
                  {row.am.toLocaleString(numberLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
