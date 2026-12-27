import type { WaveMonthTimesheetPhotoAttachment, WorkerDrugTest } from '@/lib/types';
import { formatDateTimeThaiBE, formatStoredDateThaiBE } from '@/lib/date-thai';
import { displayLocation, kitResultsForDisplay, listWorkerDrugTestAttachments } from '@/lib/drug-test-panel';
import { drugTestResultLabel } from '@/lib/safety/drug-test-result-label';
import { checklistResultLabel, isMedicineChecklistItem } from '@/lib/safety/boarding-checklist';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import {
  type CompanyProfilePrint,
  assembleStandardPrintPageHtml,
  buildStandardDocumentHeaderHtml,
  buildStandardSignFooterHtml,
  escapeHtmlDoc,
} from './standard-html-primitives';

const PHOTO_SLOTS = 6;

function testYmd(test: WorkerDrugTest): string {
  const ms = Number(test.testDate || test.recordedAt || test.createdAt || 0);
  if (!ms) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

function recordedWhen(row: WorkerDrugTest): string {
  return formatDateTimeThaiBE(row.recordedAt || row.createdAt) || '—';
}

function passed(row: WorkerDrugTest): boolean {
  return !(row.conclusion === 'fail' || row.result === 'positive');
}

function imageAttachments(photos: WaveMonthTimesheetPhotoAttachment[]): WaveMonthTimesheetPhotoAttachment[] {
  return photos.filter((photo) => !isPdfAttachment(photo) && String(photo.downloadUrl || '').trim());
}

function pdfAttachments(photos: WaveMonthTimesheetPhotoAttachment[]): WaveMonthTimesheetPhotoAttachment[] {
  return photos.filter((photo) => isPdfAttachment(photo) && String(photo.downloadUrl || '').trim());
}

function reportHeader(
  company: CompanyProfilePrint | null | undefined,
  row: WorkerDrugTest,
  title: string,
  workerName: string,
): string {
  return buildStandardDocumentHeaderHtml({
    company,
    documentTitleTh: title,
    documentTitleEn: 'Pre-departure Check',
    showLogo: true,
    metaRows: [
      { line: `ชื่อ: ${workerName}` },
      { line: `วันที่ตรวจ: ${formatStoredDateThaiBE(testYmd(row))}` },
      { line: `วันที่บันทึก: ${recordedWhen(row)}` },
      { line: `ผู้บันทึก: ${row.recordedByName || '—'}` },
    ],
    locale: 'th',
  }).replace(
    escapeHtmlDoc(title),
    escapeHtmlDoc(title).replace('ก่อนเดินทาง', '<br>ก่อนเดินทาง'),
  );
}

function detailHtml(row: WorkerDrugTest, workerName: string): string {
  const rows: Array<[string, string]> = [
    ['ชื่อพนักงาน', workerName],
    ['โครงการ', row.projectName || '—'],
    ['รอบขึ้นเรือ', row.mobCycleNumber ? String(row.mobCycleNumber) : '—'],
    ['วันที่ตรวจ', formatStoredDateThaiBE(testYmd(row))],
    ['สถานที่ตรวจ', displayLocation(row)],
    ['อุณหภูมิ', row.bodyTemperatureC != null ? `${row.bodyTemperatureC} °C` : '—'],
    ['ความดัน', `${row.bloodPressureSystolic ?? '—'} / ${row.bloodPressureDiastolic ?? '—'}`],
    ['แอลกอฮอล์', row.alcoholMgPercent != null ? `${row.alcoholMgPercent} mg%` : '—'],
    ['ผลสรุป', passed(row) ? 'ผ่าน' : 'ไม่ผ่าน'],
    ['วันที่บันทึก', recordedWhen(row)],
    ['ผู้บันทึก', row.recordedByName || '—'],
  ];
  const kits = kitResultsForDisplay(row)
    .map(
      (kit) =>
        `<tr><td>${escapeHtmlDoc(kit.substanceLabelSnapshot || kit.substanceKey)}</td><td>${escapeHtmlDoc(drugTestResultLabel(kit.result))}</td></tr>`,
    )
    .join('');
  const prohibited = (row.prohibitedResults ?? [])
    .map((item) => {
      const result = checklistResultLabel(item);
      const note = (item.note || '').trim();
      return `<tr>
        <td>${escapeHtmlDoc(isMedicineChecklistItem(item) ? result : item.pass ? '✓' : '')}</td>
        <td>${escapeHtmlDoc(item.label)}</td>
        <td>${escapeHtmlDoc(item.details?.trim() || '—')}</td>
        <td>${escapeHtmlDoc(note || '—')}</td>
      </tr>`;
    })
    .join('');
  return `<table class="sd-table"><tbody>
    ${rows.map(([label, value]) => `<tr><th style="width:34%;text-align:left">${escapeHtmlDoc(label)}</th><td>${escapeHtmlDoc(value)}</td></tr>`).join('')}
  </tbody></table>
  <p class="sd-notes"><strong>ชุดตรวจสารเสพติด</strong></p>
  <table class="sd-table"><thead><tr><th>รายการ</th><th>ผล</th></tr></thead><tbody>${kits || '<tr><td colspan="2">—</td></tr>'}</tbody></table>
  ${prohibited ? `<p class="sd-notes"><strong>รายการเช็คลิส</strong></p>
  <table class="sd-table"><thead><tr><th>ติ๊ก</th><th>ชื่อ</th><th>รายละเอียด</th><th>บันทึกเพิ่ม</th></tr></thead><tbody>${prohibited}</tbody></table>` : ''}
  ${row.note?.trim() ? `<p class="sd-notes"><strong>หมายเหตุ:</strong> ${escapeHtmlDoc(row.note.trim())}</p>` : ''}`;
}

function photoPageHtml(
  company: CompanyProfilePrint | null | undefined,
  row: WorkerDrugTest,
  workerName: string,
): string {
  const images = imageAttachments(listWorkerDrugTestAttachments(row));
  if (images.length === 0) return '';
  const slots = Array.from({ length: PHOTO_SLOTS }, (_, index) => {
    const photo = images[index];
    const caption = photo ? `รูปที่ ${index + 1} · ${photo.fileName || 'รูปประกอบ'}` : `รูปที่ ${index + 1}`;
    const body = photo
      ? `<img src="${escapeHtmlDoc(photo.downloadUrl)}" alt="${escapeHtmlDoc(caption)}" />`
      : `<div class="si-photo-empty">ไม่มีรูป</div>`;
    return `<figure class="si-photo-slot"><div class="si-photo-frame">${body}</div><figcaption>${escapeHtmlDoc(caption)}</figcaption></figure>`;
  }).join('');
  return assembleStandardPrintPageHtml({
    printedAtMs: Date.now(),
    headerHtml: reportHeader(company, row, 'รูปประกอบผลตรวจก่อนเดินทาง', workerName),
    mainHtml: `<style>
      .si-photo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
      .si-photo-slot { margin: 0; break-inside: avoid; }
      .si-photo-frame { height: 52mm; border: 1px solid #334155; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #fff; }
      .si-photo-frame img { max-width: 100%; max-height: 52mm; object-fit: contain; }
      .si-photo-empty { color: #64748b; font-size: 10pt; }
      .si-photo-slot figcaption { margin-top: 3px; font-size: 9pt; min-height: 8mm; }
    </style><div class="si-photo-grid">${slots}</div>`,
    footerHtml: '',
    locale: 'th',
  });
}

async function renderPdfPages(url: string): Promise<string[]> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('เปิดไฟล์ PDF แนบไม่สำเร็จ');
  const data = new Uint8Array(await response.arrayBuffer());
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  try {
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const viewport = page.getViewport({ scale: 1.4 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('ไม่รองรับการพิมพ์ไฟล์ PDF ในเบราว์เซอร์นี้');
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      pages.push(canvas.toDataURL('image/jpeg', 0.82));
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

async function pdfPagesHtml(
  company: CompanyProfilePrint | null | undefined,
  row: WorkerDrugTest,
  workerName: string,
): Promise<string> {
  const pdfs = pdfAttachments(listWorkerDrugTestAttachments(row));
  const chunks: string[] = [];
  for (const pdf of pdfs) {
    const pages = await renderPdfPages(pdf.downloadUrl);
    pages.forEach((src, index) => {
      chunks.push(
        assembleStandardPrintPageHtml({
          printedAtMs: Date.now(),
          headerHtml: reportHeader(company, row, 'เอกสารแนบผลตรวจก่อนเดินทาง', workerName),
          mainHtml: `<p class="sd-notes"><strong>ไฟล์แนบ:</strong> ${escapeHtmlDoc(pdf.fileName || 'PDF')} · หน้า ${index + 1}/${pages.length}</p>
            <div style="border:1px solid #334155;padding:4px;text-align:center">
              <img src="${src}" alt="" style="max-width:100%;max-height:220mm;object-fit:contain" />
            </div>`,
          footerHtml: '',
          locale: 'th',
        }),
      );
    });
  }
  return chunks.join('');
}

export async function buildSafetyBoardingPrintHtml(params: {
  company: CompanyProfilePrint | null | undefined;
  test: WorkerDrugTest;
  workerName: string;
}): Promise<string> {
  const { company, test, workerName } = params;
  const report = assembleStandardPrintPageHtml({
    printedAtMs: Date.now(),
    headerHtml: reportHeader(company, test, 'บันทึกตรวจความพร้อมก่อนเดินทาง', workerName),
    mainHtml: detailHtml(test, workerName),
    footerHtml: buildStandardSignFooterHtml({
      left: { roleLine: 'ผู้บันทึก', name: test.recordedByName || '—' },
      right: { roleLine: 'ผู้ตรวจสอบ', name: '—' },
    }),
    locale: 'th',
  });
  return `${report}${photoPageHtml(company, test, workerName)}${await pdfPagesHtml(company, test, workerName)}`;
}
