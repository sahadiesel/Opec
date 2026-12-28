import type { SafetyIncident, WaveMonthTimesheetPhotoAttachment } from '@/lib/types';
import { formatDateTimeThaiBE, formatStoredDateThaiBE } from '@/lib/date-thai';
import { safetyIncidentInjuryLabel, safetyIncidentKindLabel } from '@/lib/safety/incident-injury';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import {
  type CompanyProfilePrint,
  assembleStandardPrintPageHtml,
  buildStandardDocumentHeaderHtml,
  buildStandardSignFooterHtml,
  escapeHtmlDoc,
} from './standard-html-primitives';

const PHOTO_SLOTS = 6;

function statusLabel(status: SafetyIncident['status']): string {
  if (status === 'PENDING_APPROVAL') return 'รออนุมัติ';
  if (status === 'APPROVED') return 'อนุมัติแล้ว';
  if (status === 'REJECTED') return 'ไม่อนุมัติ';
  return 'บันทึกแล้ว';
}

function recordedWhen(row: SafetyIncident): string {
  const when = formatDateTimeThaiBE(row.recordedAt);
  return when || formatStoredDateThaiBE(row.recordedDate || row.incidentDate);
}

function imageAttachments(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): WaveMonthTimesheetPhotoAttachment[] {
  return (photos ?? []).filter((photo) => !isPdfAttachment(photo) && String(photo.downloadUrl || '').trim());
}

function pdfAttachments(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): WaveMonthTimesheetPhotoAttachment[] {
  return (photos ?? []).filter((photo) => isPdfAttachment(photo) && String(photo.downloadUrl || '').trim());
}

function reportHeader(company: CompanyProfilePrint | null | undefined, row: SafetyIncident, title: string): string {
  return buildStandardDocumentHeaderHtml({
    company,
    documentTitleTh: title,
    documentTitleEn: 'Incident Report',
    showLogo: true,
    metaRows: [
      { line: `วันที่เกิดเหตุ: ${formatStoredDateThaiBE(row.incidentDate)}` },
      { line: `วันที่บันทึก: ${recordedWhen(row)}` },
      { line: `ผู้บันทึก: ${row.recordedByName || '—'}` },
    ],
    locale: 'th',
  });
}

function detailRows(row: SafetyIncident): string {
  const rows: Array<[string, string]> = [
    ['ชื่อพนักงาน', row.workerName || 'ไม่ระบุคน'],
    ['ชื่อบริษัท', row.customerName || '—'],
    ['โครงการ', row.projectName || '—'],
    ['ระดับการบาดเจ็บ', safetyIncidentInjuryLabel(row)],
    ['ประเภท', safetyIncidentKindLabel(row.kind)],
    ['สถานะ', statusLabel(row.status)],
    ['การสอบสวน', row.investigation || '—'],
    ['สาเหตุ', row.cause || '—'],
    ['มาตรการแก้ไข', row.correctiveAction || '—'],
    ['วันครบกำหนดแก้ไข', row.correctiveDueYmd ? formatStoredDateThaiBE(row.correctiveDueYmd) : '—'],
    ['สถานะการแก้ไข', row.correctiveStatus === 'CLOSED' ? 'ปิดแล้ว' : row.correctiveStatus === 'OPEN' ? 'ยังเปิด' : '—'],
    ['วันที่เกิดเหตุ', formatStoredDateThaiBE(row.incidentDate)],
    ['วันที่บันทึก', recordedWhen(row)],
    ['ผู้บันทึก', row.recordedByName || '—'],
  ];
  if (row.approvedByName) rows.push(['ผู้อนุมัติ', row.approvedByName]);
  if (row.rejectReason) rows.push(['เหตุผลที่ไม่อนุมัติ', row.rejectReason]);
  return `<table class="sd-table">
    <tbody>
      ${rows
        .map(
          ([label, value]) => `<tr><th style="width:34%;text-align:left">${escapeHtmlDoc(label)}</th><td>${escapeHtmlDoc(value)}</td></tr>`,
        )
        .join('')}
    </tbody>
  </table>
  <p class="sd-notes"><strong>รายละเอียด:</strong> ${escapeHtmlDoc(row.description || '—')}</p>`;
}

function photoPageHtml(company: CompanyProfilePrint | null | undefined, row: SafetyIncident): string {
  const images = imageAttachments(row.photos);
  if (images.length === 0) return '';
  const slots = Array.from({ length: PHOTO_SLOTS }, (_, index) => {
    const photo = images[index];
    const caption = photo
      ? `รูปที่ ${index + 1} · ${photo.fileName || 'รูปประกอบ'}`
      : `รูปที่ ${index + 1}`;
    const body = photo
      ? `<img src="${escapeHtmlDoc(photo.downloadUrl)}" alt="${escapeHtmlDoc(caption)}" />`
      : `<div class="si-photo-empty">ไม่มีรูป</div>`;
    return `<figure class="si-photo-slot">
      <div class="si-photo-frame">${body}</div>
      <figcaption>${escapeHtmlDoc(caption)}</figcaption>
    </figure>`;
  }).join('');

  return assembleStandardPrintPageHtml({
    printedAtMs: Date.now(),
    headerHtml: reportHeader(company, row, 'รูปประกอบรายงานอุบัติเหตุ'),
    mainHtml: `<style>
      .si-photo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
      .si-photo-slot { margin: 0; break-inside: avoid; }
      .si-photo-frame { height: 52mm; border: 1px solid #334155; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #fff; }
      .si-photo-frame img { max-width: 100%; max-height: 52mm; object-fit: contain; }
      .si-photo-empty { color: #64748b; font-size: 10pt; }
      .si-photo-slot figcaption { margin-top: 3px; font-size: 9pt; min-height: 8mm; }
    </style>
    <div class="si-photo-grid">${slots}</div>`,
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
  row: SafetyIncident,
): Promise<string> {
  const pdfs = pdfAttachments(row.photos);
  if (pdfs.length === 0) return '';
  const chunks: string[] = [];
  for (const pdf of pdfs) {
    const pages = await renderPdfPages(pdf.downloadUrl);
    pages.forEach((src, index) => {
      chunks.push(
        assembleStandardPrintPageHtml({
          printedAtMs: Date.now(),
          headerHtml: reportHeader(company, row, 'เอกสารแนบรายงานอุบัติเหตุ'),
          mainHtml: `<p class="sd-notes"><strong>ไฟล์แนบ:</strong> ${escapeHtmlDoc(pdf.fileName || 'PDF')} · หน้า ${index + 1}/${pages.length}</p>
            <div style="border:1px solid #334155;padding:4px;text-align:center">
              <img src="${src}" alt="${escapeHtmlDoc(pdf.fileName || 'PDF')}" style="max-width:100%;max-height:220mm;object-fit:contain" />
            </div>`,
          footerHtml: '',
          locale: 'th',
        }),
      );
    });
  }
  return chunks.join('');
}

/** รายงานอุบัติเหตุหัวบริษัท — หน้ารูป 6 ช่องเมื่อมีรูป และแนบหน้า PDF เมื่อมีไฟล์ PDF */
export async function buildSafetyIncidentPrintHtml(params: {
  company: CompanyProfilePrint | null | undefined;
  incident: SafetyIncident;
  printedAtMs?: number;
}): Promise<string> {
  const { company, incident } = params;
  const report = assembleStandardPrintPageHtml({
    printedAtMs: params.printedAtMs ?? Date.now(),
    headerHtml: reportHeader(company, incident, 'รายงานอุบัติเหตุ'),
    mainHtml: detailRows(incident),
    footerHtml: buildStandardSignFooterHtml({
      left: { roleLine: 'ผู้บันทึก', name: incident.recordedByName || '—' },
      right: { roleLine: 'ผู้ตรวจสอบ', name: incident.approvedByName || '—' },
    }),
    locale: 'th',
  });
  const photos = photoPageHtml(company, incident);
  const pdfs = await pdfPagesHtml(company, incident);
  return `${report}${photos}${pdfs}`;
}

export function safetyIncidentHasImageAttachments(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): boolean {
  return imageAttachments(photos).length > 0;
}
