import type { StoreWriteOff, StoreWriteOffLine } from '@/lib/types';
import { formatStoreItemLabel } from '@/lib/types';
import type { PrintDocumentLocale } from '@/lib/documents/document-print-i18n';
import { printT } from '@/lib/documents/document-print-i18n';
import { formatDateTimeSecondsThaiBE, formatStoredDateGregorian } from '@/lib/date-thai';
import { storeWriteOffReasonLabel } from '@/lib/store/writeoff-reason';
import {
  type CompanyProfilePrint,
  assembleStandardPrintPageHtml,
  buildStandardDocumentHeaderHtml,
  buildStandardSignFooterHtml,
  escapeHtmlDoc,
  formatDocumentNotesForPrint,
  formatIssueDateYmdForPrint,
} from './standard-html-primitives';

export type StoreWriteOffPrintLine = StoreWriteOffLine & {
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

/** ใบตัดของออกจากคลัง */
export function buildStoreWriteOffPrintHtml(params: {
  company: CompanyProfilePrint | null | undefined;
  writeoff: StoreWriteOff;
  lines: StoreWriteOffPrintLine[] | null | undefined;
  printedAtMs?: number;
  locale?: PrintDocumentLocale;
}): string {
  const { company, writeoff, lines, printedAtMs } = params;
  const L = params.locale ?? 'th';
  const loc = L === 'en' ? 'en-GB' : 'th-TH';
  const dateStr = formatIssueDateYmdForPrint(writeoff.writeoffDate, L);
  const recordedAtStr = recordedAtLabel(writeoff.createdAt, L);
  const reasonStr = storeWriteOffReasonLabel(writeoff.reason, L);
  const totalQty = (lines || []).reduce((s, l) => s + (Number(l.quantity) || 0), 0);

  const headerHtml = buildStandardDocumentHeaderHtml({
    company,
    documentTitleTh: 'ใบตัดของออกจากคลัง',
    documentTitleEn: 'Inventory Write-off',
    metaRows: [
      { line: `${printT(L, 'docNo')}: ${writeoff.writeoffNo || '—'}` },
      { line: `${L === 'en' ? 'Write-off date' : 'วันที่ทำรายการ'}: ${dateStr}` },
      { line: `${L === 'en' ? 'Recorded at' : 'วันเวลาที่บันทึก'}: ${recordedAtStr}` },
      { line: `${L === 'en' ? 'Recorded by' : 'ผู้บันทึก'}: ${writeoff.createdBy?.trim() || '—'}` },
      { line: `${L === 'en' ? 'Reason' : 'เหตุผล'}: ${reasonStr}` },
    ],
    locale: L,
  });

  const lineRows = (lines || [])
    .map((line, idx) => {
      const name =
        line.displayName ||
        formatStoreItemLabel({
          itemName: line.itemName || '—',
          variantSpecification: line.variantSpecification,
        });
      const code = line.displayCode || line.itemCode || '—';
      const qtyN = Number(line.quantity ?? 0);
      const unit = line.displayUnit || line.unit || '';
      return `<tr>
        <td class="sd-num">${idx + 1}</td>
        <td>${escapeHtmlDoc(code)} · ${escapeHtmlDoc(name)}</td>
        <td class="sd-right">${qtyN.toLocaleString(loc)}${unit ? ` ${escapeHtmlDoc(unit)}` : ''}</td>
      </tr>`;
    })
    .join('');

  const tableHtml = `<table class="sd-table">
    <thead>
      <tr>
        <th class="sd-num">${escapeHtmlDoc(printT(L, 'colNo'))}</th>
        <th>${escapeHtmlDoc(printT(L, 'description'))}</th>
        <th class="sd-right">${escapeHtmlDoc(printT(L, 'qty'))}</th>
      </tr>
    </thead>
    <tbody>
      ${lineRows || `<tr><td colspan="3" style="text-align:center;color:#737373">${escapeHtmlDoc(printT(L, 'noLines'))}</td></tr>`}
    </tbody>
  </table>`;

  const summaryHtml = `<p class="sd-notes"><strong>${escapeHtmlDoc(
    L === 'en' ? 'Total quantity' : 'รวมจำนวน',
  )}:</strong> ${totalQty.toLocaleString(loc)}</p>`;

  const performedHtml = `<p class="sd-notes"><strong>${escapeHtmlDoc(
    L === 'en' ? 'Performed by' : 'ผู้ดำเนินการ',
  )}:</strong> ${escapeHtmlDoc(writeoff.performedBy?.trim() || '—')}</p>`;

  const recordedBlock = `<p class="sd-notes"><strong>${escapeHtmlDoc(
    L === 'en' ? 'Recorded' : 'บันทึกตัดของ',
  )}:</strong> ${escapeHtmlDoc(recordedAtStr)} · ${escapeHtmlDoc(writeoff.createdBy?.trim() || '—')}</p>`;

  const notesBlock = writeoff.reasonNote?.trim()
    ? `<p class="sd-notes"><strong>${escapeHtmlDoc(printT(L, 'notes'))}:</strong> ${escapeHtmlDoc(formatDocumentNotesForPrint(writeoff.reasonNote))}</p>`
    : '';

  const footerHtml = buildStandardSignFooterHtml({
    left: {
      roleLine: L === 'en' ? 'Recorded by' : 'ผู้บันทึก',
      name: writeoff.createdBy?.trim() || '—',
    },
    right: {
      roleLine: L === 'en' ? 'Performed by' : 'ผู้ดำเนินการ',
      name: writeoff.performedBy?.trim() || '—',
    },
  });

  return assembleStandardPrintPageHtml({
    printedAtMs,
    headerHtml,
    mainHtml: `${tableHtml}${summaryHtml}${performedHtml}${recordedBlock}${notesBlock}`,
    footerHtml,
    locale: L,
    pageVariant: 'commercial',
  });
}
