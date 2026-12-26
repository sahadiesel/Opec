import type { Assignment, OfficeStaff, StoreItem, StoreTransaction, Wave, Worker } from '@/lib/types';
import { formatStoreItemLabel } from '@/lib/types';
import { formatTimeThaiBE, formatYmdLocalThaiBE } from '@/lib/date-thai';
import { escapeHtmlDoc } from '@/lib/documents/standard-document-print';

export type LedgerPrintContext = {
  items: StoreItem[] | null | undefined;
  workers: Worker[] | null | undefined;
  assignments: Assignment[] | null | undefined;
  waves: Wave[] | null | undefined;
  officeStaffList: OfficeStaff[] | null | undefined;
};

export type LedgerPrintFilterSummary = {
  yearFilter: string;
  monthFilter: string;
  itemSearch: string;
  holderLabel: string;
  typeFilter: string;
  categoryFilter: string;
};

export const LEDGER_YEAR_FILTER_ALL = 'ALL';
export const LEDGER_MONTH_FILTER_ALL = 'ALL';

const LEDGER_TH_MONTH_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
] as const;

export const LEDGER_MONTH_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: LEDGER_MONTH_FILTER_ALL, label: 'ทุกเดือน' },
  ...LEDGER_TH_MONTH_FULL.map((label, i) => ({
    value: String(i + 1).padStart(2, '0'),
    label,
  })),
];

const TYPE_LABELS: Record<string, string> = {
  RECEIVE: 'รับเข้า (RECEIVE)',
  ISSUE: 'เบิก (ISSUE)',
  RETURN: 'รับคืน (RETURN)',
  WRITEOFF: 'ตัดยอด (WRITEOFF)',
  DAMAGED: 'ชำรุด (DAMAGED)',
  LOST: 'สูญหาย (LOST)',
};

function requesterLabel(tx: StoreTransaction, ctx: LedgerPrintContext): string {
  const oid = (tx.officeStaffId || '').trim();
  if (oid) {
    const st = ctx.officeStaffList?.find((o) => o.id === oid);
    return (st?.fullName || '').trim() || oid;
  }
  const wid = (tx.workerId || '').trim();
  if (wid) {
    const w = ctx.workers?.find((x) => x.id === wid);
    return `${w?.firstName || ''} ${w?.lastName || ''}`.trim() || wid;
  }
  return '';
}

function detailLines(tx: StoreTransaction, ctx: LedgerPrintContext): string {
  const parts: string[] = [];
  const requester = requesterLabel(tx, ctx);
  if (requester) parts.push(requester);

  const oid = (tx.officeStaffId || '').trim();
  if (oid) {
    parts.push('พนักงานออฟฟิศ');
  } else {
    const asgn = ctx.assignments?.find((a) => a.id === tx.assignmentId);
    if (asgn?.projectName) parts.push(asgn.projectName);
    const wave = ctx.waves?.find((w) => w.id === tx.waveId);
    if (wave?.waveCode) parts.push(wave.waveCode);
  }

  if (tx.notes?.trim()) {
    parts.push(tx.notes.replace(/\s+/g, ' ').trim().slice(0, 100));
  }
  return parts.filter(Boolean).join(' · ');
}

function quantityDisplay(tx: StoreTransaction, unit: string): string {
  const outflow = tx.transactionType === 'ISSUE' || tx.transactionType === 'WRITEOFF';
  const sign = outflow ? '-' : '+';
  return `${sign}${tx.quantity} ${unit}`.trim();
}

export function ledgerBangkokYyyyMmNow(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
}

export function formatLedgerMonthLabel(yyyyMm: string): string {
  const parts = yyyyMm.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  if (!y || !m) return yyyyMm;
  return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
}

export function ledgerMonthSelectOptions(countBack = 36): { value: string; label: string }[] {
  const now = ledgerBangkokYyyyMmNow();
  const parts = now.split('-').map(Number);
  let y = parts[0] ?? new Date().getFullYear();
  let m = parts[1] ?? 1;
  const out: { value: string; label: string }[] = [];
  for (let i = 0; i <= countBack; i++) {
    const value = `${y}-${String(m).padStart(2, '0')}`;
    out.push({ value, label: formatLedgerMonthLabel(value) });
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export function ledgerTransactionYearMonth(tx: StoreTransaction): string {
  const ymd = (tx.transactionDate || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd.slice(0, 7);
  if (tx.createdAt) {
    return new Date(tx.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
  }
  return '';
}

export function storeTransactionInLedgerMonth(tx: StoreTransaction, yyyyMm: string): boolean {
  return ledgerTransactionYearMonth(tx) === yyyyMm;
}

export function storeTransactionMatchesLedgerYearMonth(
  tx: StoreTransaction,
  yearFilter: string,
  monthFilter: string,
): boolean {
  if (yearFilter === LEDGER_YEAR_FILTER_ALL && monthFilter === LEDGER_MONTH_FILTER_ALL) return true;
  const ym = ledgerTransactionYearMonth(tx);
  if (!/^\d{4}-\d{2}$/.test(ym)) return false;
  const year = ym.slice(0, 4);
  const month = ym.slice(5, 7);
  if (yearFilter !== LEDGER_YEAR_FILTER_ALL && year !== yearFilter) return false;
  if (monthFilter !== LEDGER_MONTH_FILTER_ALL && month !== monthFilter) return false;
  return true;
}

export function describeLedgerYearFilter(yearFilter: string): string {
  if (yearFilter === LEDGER_YEAR_FILTER_ALL) return 'ทุกปี';
  const yearCe = Number(yearFilter);
  if (!Number.isFinite(yearCe)) return yearFilter;
  return `พ.ศ. ${yearCe + 543}`;
}

export function describeLedgerMonthFilter(monthFilter: string): string {
  if (monthFilter === LEDGER_MONTH_FILTER_ALL) return 'ทุกเดือน';
  const idx = Number(monthFilter) - 1;
  return LEDGER_TH_MONTH_FULL[idx] || monthFilter;
}

export function describeLedgerPrintFilters(f: LedgerPrintFilterSummary): string[] {
  const lines: string[] = [];
  lines.push(`ปี: ${describeLedgerYearFilter(f.yearFilter)}`);
  lines.push(`เดือน: ${describeLedgerMonthFilter(f.monthFilter)}`);
  if (f.itemSearch.trim()) lines.push(`อุปกรณ์: "${f.itemSearch.trim()}"`);
  if (f.holderLabel.trim()) lines.push(`ผู้เบิก/ผู้ถือครอง: ${f.holderLabel.trim()}`);
  if (f.typeFilter !== 'ALL') {
    lines.push(`ประเภท: ${TYPE_LABELS[f.typeFilter] ?? f.typeFilter}`);
  }
  if (f.categoryFilter !== 'ALL') lines.push(`หมวดหมู่: ${f.categoryFilter}`);
  return lines;
}

const IL_PRINT_STYLES = `
  @page { size: A4 landscape; margin: 8mm; }
  .il-wrap {
    font-family: Sarabun, sans-serif;
    font-size: 10pt;
    color: #111;
    width: 100%;
    max-width: 100%;
  }
  .il-head-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 6px;
  }
  .il-head-left { flex: 1 1 58%; min-width: 0; }
  .il-head-right {
    flex: 0 1 42%;
    margin: 0;
    font-size: 9pt;
    color: #555;
    text-align: right;
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }
  .il-title { font-size: 16pt; font-weight: 800; margin: 0; color: #0f3d5c; }
  .il-scope { font-weight: 700; margin: 0; }
  .il-filters { margin: 0 0 8px; padding-left: 18px; font-size: 9pt; color: #333; }
  .il-table {
    width: 100%;
    max-width: 100%;
    border-collapse: collapse;
    font-size: 9pt;
    table-layout: fixed;
  }
  .il-table th, .il-table td {
    border: 1px solid #ccc;
    padding: 5px 6px;
    vertical-align: top;
    word-wrap: break-word;
    overflow-wrap: anywhere;
    line-height: 1.25;
  }
  .il-table th { background: #f3f4f6; font-weight: 700; text-align: left; }
  .il-num { text-align: center; font-weight: 700; white-space: nowrap; }
  .il-sub { font-size: 8pt; color: #666; }
  .il-empty { text-align: center; padding: 24px; color: #666; font-style: italic; }
  .il-foot { margin-top: 4px; font-size: 8pt; color: #666; }
  @media print {
    .il-wrap { overflow: visible !important; }
    .il-title { font-size: 14pt; }
    .il-table { font-size: 8.5pt; }
    .sd-list-report.il-wrap .il-table th,
    .sd-list-report.il-wrap .il-table td {
      padding: 5px 6px;
      line-height: 1.38;
    }
    .il-sub { font-size: 7.5pt; }
    .il-foot {
      page-break-before: auto !important;
      break-before: auto !important;
    }
  }
`;

function buildIlFilterBlock(filterLines: string[]): {
  filterBlock: string;
  periodLine?: string;
  scopeRightNote?: string;
} {
  const periodLine = filterLines.find((l) => l.startsWith('เดือน:'));
  const otherFilterLines = filterLines.filter((l) => !l.startsWith('เดือน:'));
  const filterBlock =
    otherFilterLines.length > 0
      ? `<ul class="il-filters">${otherFilterLines.map((l) => `<li>${escapeHtmlDoc(l)}</li>`).join('')}</ul>`
      : '';
  const scopeRightNote =
    !periodLine && filterLines.length === 0 ? 'ไม่มีตัวกรอง — แสดงทุกรายการในชุดข้อมูล' : undefined;
  return { filterBlock, periodLine, scopeRightNote };
}

function buildIlHeader(params: {
  scopeTitle: string;
  rowCount: number;
  generatedAt: string;
  printedBy?: string;
  periodLine?: string;
  scopeRightNote?: string;
  filterBlock: string;
}): string {
  const printedMeta = `พิมพ์เมื่อ ${escapeHtmlDoc(params.generatedAt)}${params.printedBy ? ` · โดย ${escapeHtmlDoc(params.printedBy)}` : ''}`;
  const scopeRight = params.periodLine ?? params.scopeRightNote;
  return `
  <div class="il-head-row">
    <h1 class="il-title il-head-left">ประวัติการเคลื่อนไหวสินค้า (Inventory Ledger)</h1>
    <p class="il-head-right">${printedMeta}</p>
  </div>
  <div class="il-head-row">
    <p class="il-scope il-head-left">${escapeHtmlDoc(params.scopeTitle)} — ${params.rowCount} รายการ</p>
    ${scopeRight ? `<p class="il-head-right">${escapeHtmlDoc(scopeRight)}</p>` : '<span class="il-head-right" aria-hidden="true"></span>'}
  </div>
  ${params.filterBlock}`;
}

export function buildInventoryLedgerPrintHtml(params: {
  rows: StoreTransaction[];
  ctx: LedgerPrintContext;
  scopeTitle: string;
  filterLines: string[];
  generatedAt: string;
  printedBy?: string;
}): string {
  const { rows, ctx, scopeTitle, filterLines, generatedAt, printedBy } = params;

  const { filterBlock, periodLine, scopeRightNote } = buildIlFilterBlock(filterLines);

  const tableRows =
    rows.length === 0
      ? '<tr><td colspan="7" class="il-empty">ไม่มีรายการ</td></tr>'
      : rows
          .map((tx) => {
            const item = ctx.items?.find((i) => i.id === tx.itemId);
            const itemLabel = item ? formatStoreItemLabel(item) : 'Unknown Item';
            const itemCode = item?.itemCode || 'N/A';
            const unit = item?.unit || '';
            const dateStr = formatYmdLocalThaiBE(tx.transactionDate, tx.transactionDate || '—');
            const timeStr = formatTimeThaiBE(tx.createdAt);
            const typeLabel = TYPE_LABELS[tx.transactionType] ?? tx.transactionType;
            const refType = tx.referenceType || 'Direct';
            const refId = tx.referenceId?.substring(0, 12) || '—';

            return `<tr>
              <td>${escapeHtmlDoc(dateStr)} <span class="il-sub">${escapeHtmlDoc(timeStr)}</span></td>
              <td>${escapeHtmlDoc(typeLabel)}</td>
              <td><strong>${escapeHtmlDoc(itemLabel)}</strong> <span class="il-sub">(${escapeHtmlDoc(itemCode)})</span></td>
              <td class="il-num">${escapeHtmlDoc(quantityDisplay(tx, unit))}</td>
              <td>${escapeHtmlDoc(refType)} <span class="il-sub">${escapeHtmlDoc(refId)}</span></td>
              <td>${escapeHtmlDoc(detailLines(tx, ctx) || '—')}</td>
              <td>${escapeHtmlDoc(tx.createdBy || '—')}</td>
            </tr>`;
          })
          .join('');

  return `
<style>${IL_PRINT_STYLES}</style>
<div class="sd-list-report il-wrap">
  ${buildIlHeader({
    scopeTitle,
    rowCount: rows.length,
    generatedAt,
    printedBy,
    periodLine,
    scopeRightNote,
    filterBlock,
  })}
  <table class="il-table">
    <colgroup>
      <col style="width:12%" />
      <col style="width:13%" />
      <col style="width:18%" />
      <col style="width:8%" />
      <col style="width:12%" />
      <col style="width:25%" />
      <col style="width:12%" />
    </colgroup>
    <thead>
      <tr>
        <th>วันที่ / เวลา</th>
        <th>ประเภท</th>
        <th>อุปกรณ์</th>
        <th>จำนวน</th>
        <th>อ้างอิง</th>
        <th>ผู้เบิก / รายละเอียด</th>
        <th>ผู้บันทึก</th>
      </tr>
    </thead>
    <tbody>${tableRows}</tbody>
  </table>
  <p class="il-foot">OPEC OpsFlow — สมุดบัญชีสินค้าคลัง (ข้อมูลจากระบบ ไม่รวมรายการที่เกินขีดจำกัดการดึงข้อมูลล่าสุด)</p>
</div>`;
}
