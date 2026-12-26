import type { Purchase, StoreReceipt, StoreReceiptLine, Vendor } from '@/lib/types';
import { formatStoreItemLabel } from '@/lib/types';
import { amountToThaiBahtText } from '@/lib/documents/thai-baht-text';
import { amountToEnglishBahtText } from '@/lib/documents/english-baht-text';
import type { PrintDocumentLocale } from '@/lib/documents/document-print-i18n';
import { printT } from '@/lib/documents/document-print-i18n';
import {
  formatDateTimeSecondsThaiBE,
  formatStoredDateGregorian,
} from '@/lib/date-thai';
import {
  type CompanyProfilePrint,
  assembleStandardPrintPageHtml,
  buildStandardDocumentHeaderHtml,
  buildStandardPartyBoxHtml,
  buildStandardSignFooterHtml,
  buildStandardTotalsBlockHtml,
  escapeHtmlDoc,
  formatDocumentNotesForPrint,
  formatIssueDateYmdForPrint,
} from './standard-html-primitives';

export type StoreReceiptPrintLine = StoreReceiptLine & {
  displayName?: string;
  displayCode?: string;
  displayUnit?: string;
};

function recordedAtLabel(createdAt: number | undefined, locale: PrintDocumentLocale): string {
  if (!createdAt) return '—';
  if (locale === 'en') {
    const d = new Date(createdAt);
    if (Number.isNaN(d.getTime())) return '—';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${formatStoredDateGregorian(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    )} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  return formatDateTimeSecondsThaiBE(createdAt) || '—';
}

/** ใบรับสินค้าเข้าคลัง */
export function buildStoreReceiptPrintHtml(params: {
  company: CompanyProfilePrint | null | undefined;
  receipt: StoreReceipt;
  vendor: Vendor | null | undefined;
  purchase: Purchase | null | undefined;
  lines: StoreReceiptPrintLine[] | null | undefined;
  printedAtMs?: number;
  locale?: PrintDocumentLocale;
}): string {
  const { company, receipt, vendor, purchase, lines, printedAtMs } = params;
  const L = params.locale ?? 'th';
  const loc = L === 'en' ? 'en-GB' : 'th-TH';
  const receiveDateStr = formatIssueDateYmdForPrint(receipt.receiveDate, L);
  const recordedAtStr = recordedAtLabel(receipt.createdAt, L);
  const amountBeforeTaxN = Number(receipt.amountBeforeTax ?? 0);
  const vatAmountN = Number(receipt.vatAmount ?? 0);
  const totalAmountN = Number(receipt.totalAmount ?? 0);

  const headerHtml = buildStandardDocumentHeaderHtml({
    company,
    documentTitleTh: 'ใบรับสินค้าเข้า',
    documentTitleEn: 'Goods Receipt',
    metaRows: [
      { line: `${printT(L, 'docNo')}: ${receipt.receiveNo || '—'}` },
      { line: `${L === 'en' ? 'Receive date' : 'วันที่รับของ'}: ${receiveDateStr}` },
      { line: `${L === 'en' ? 'Recorded at' : 'วันเวลาที่บันทึก'}: ${recordedAtStr}` },
      { line: `${L === 'en' ? 'Recorded by' : 'ผู้บันทึกรับ'}: ${receipt.createdBy?.trim() || '—'}` },
      ...(purchase?.purchaseNo
        ? [{ line: `${L === 'en' ? 'PO reference' : 'อ้างอิง PO'}: ${purchase.purchaseNo}` }]
        : []),
    ],
    locale: L,
  });

  const partyHtml = buildStandardPartyBoxHtml({
    boxLabel: printT(L, 'vendorInfo'),
    partyName: vendor?.vendorName || '—',
    detailLines: [
      ...(vendor?.address ? [vendor.address] : []),
      ...(vendor?.phone ? [`${printT(L, 'tel')} ${vendor.phone}`] : []),
      ...(vendor?.taxId ? [`${printT(L, 'taxId')} ${vendor.taxId}`] : []),
    ],
  });

  const lineRows = (lines || [])
    .map((line, idx) => {
      const name =
        line.displayName ||
        formatStoreItemLabel({
          itemName: line.itemName || line.poDescription || '—',
          variantSpecification: line.variantSpecification,
        });
      const code = line.displayCode || line.itemCode || '—';
      const qtyN = Number(line.quantity ?? 0);
      const upN = Number(line.unitCost ?? 0);
      const amN = Number(line.amount ?? qtyN * upN);
      const unit = line.displayUnit || line.unit || '';
      return `<tr>
        <td class="sd-num">${idx + 1}</td>
        <td>${escapeHtmlDoc(code)} · ${escapeHtmlDoc(name)}</td>
        <td class="sd-right">${qtyN.toLocaleString(loc)}${unit ? ` ${escapeHtmlDoc(unit)}` : ''}</td>
        <td class="sd-right">${upN.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        <td class="sd-right">${amN.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>`;
    })
    .join('');

  const tableHtml = `<table class="sd-table">
    <thead>
      <tr>
        <th class="sd-num">${escapeHtmlDoc(printT(L, 'colNo'))}</th>
        <th>${escapeHtmlDoc(printT(L, 'description'))}</th>
        <th class="sd-right">${escapeHtmlDoc(printT(L, 'qty'))}</th>
        <th class="sd-right">${escapeHtmlDoc(printT(L, 'unitPrice'))}</th>
        <th class="sd-right">${escapeHtmlDoc(printT(L, 'amount'))}</th>
      </tr>
    </thead>
    <tbody>
      ${lineRows || `<tr><td colspan="5" style="text-align:center;color:#737373">${escapeHtmlDoc(printT(L, 'noLines'))}</td></tr>`}
    </tbody>
  </table>`;

  const totalsHtml = buildStandardTotalsBlockHtml({
    rows: [
      {
        label: printT(L, 'subtotal'),
        value: amountBeforeTaxN.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      },
      {
        label: L === 'en' ? `${printT(L, 'vat')} 7%` : 'ภาษีมูลค่าเพิ่ม 7%',
        value: vatAmountN.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      },
      {
        label: printT(L, 'grandTotal'),
        value: `฿ ${totalAmountN.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        grand: true,
      },
    ],
    amountInWords: L === 'en' ? amountToEnglishBahtText(totalAmountN) : amountToThaiBahtText(totalAmountN),
  });

  const notesBlock = receipt.notes?.trim()
    ? `<p class="sd-notes"><strong>${escapeHtmlDoc(printT(L, 'notes'))}:</strong> ${escapeHtmlDoc(formatDocumentNotesForPrint(receipt.notes))}</p>`
    : '';

  const recordedBlock = `<p class="sd-notes"><strong>${escapeHtmlDoc(
    L === 'en' ? 'Recorded' : 'บันทึกรับของ',
  )}:</strong> ${escapeHtmlDoc(recordedAtStr)} · ${escapeHtmlDoc(receipt.createdBy?.trim() || '—')}</p>`;

  const footerHtml = buildStandardSignFooterHtml({
    left: {
      roleLine: L === 'en' ? 'Received / recorded by' : 'ผู้บันทึกรับของ',
      name: receipt.createdBy?.trim() || '—',
    },
    right: {
      roleLine: L === 'en' ? 'Checked by' : 'ผู้ตรวจสอบ',
      name: '—',
    },
  });

  return assembleStandardPrintPageHtml({
    printedAtMs,
    headerHtml,
    mainHtml: `${partyHtml}${tableHtml}${totalsHtml}${recordedBlock}${notesBlock}`,
    footerHtml,
    locale: L,
    pageVariant: 'commercial',
  });
}
