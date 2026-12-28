import type { SafetyIncident, WaveMonthTimesheetPhotoAttachment } from '@/lib/types';
import { formatDateTimeGregorian, formatDateTimeThaiBE, formatStoredDateGregorian, formatStoredDateThaiBE } from '@/lib/date-thai';
import type { PrintDocumentLocale } from '@/lib/documents/document-print-i18n';
import {
  safetyIncidentInjuryLabel,
  safetyIncidentKindLabel,
  safetyIncidentStatusLabel,
} from '@/lib/safety/incident-injury';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import {
  type CompanyProfilePrint,
  assembleStandardPrintPageHtml,
  buildStandardDocumentHeaderHtml,
  buildStandardSignFooterHtml,
  escapeHtmlDoc,
} from './standard-html-primitives';

const PHOTO_SLOTS = 6;

function recordedWhen(row: SafetyIncident, locale: PrintDocumentLocale): string {
  if (locale === 'en') {
    return formatDateTimeGregorian(row.recordedAt) || formatStoredDateGregorian(row.recordedDate || row.incidentDate);
  }
  const when = formatDateTimeThaiBE(row.recordedAt);
  return when || formatStoredDateThaiBE(row.recordedDate || row.incidentDate);
}

function storedDate(ymd: string | undefined, locale: PrintDocumentLocale): string {
  if (!ymd) return '—';
  return locale === 'en' ? formatStoredDateGregorian(ymd) : formatStoredDateThaiBE(ymd);
}

function imageAttachments(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): WaveMonthTimesheetPhotoAttachment[] {
  return (photos ?? []).filter((photo) => !isPdfAttachment(photo) && String(photo.downloadUrl || '').trim());
}

function pdfAttachments(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): WaveMonthTimesheetPhotoAttachment[] {
  return (photos ?? []).filter((photo) => isPdfAttachment(photo) && String(photo.downloadUrl || '').trim());
}

function reportHeader(
  company: CompanyProfilePrint | null | undefined,
  row: SafetyIncident,
  titleTh: string,
  titleEn: string,
  locale: PrintDocumentLocale,
): string {
  const en = locale === 'en';
  return buildStandardDocumentHeaderHtml({
    company,
    documentTitleTh: titleTh,
    documentTitleEn: titleEn,
    showLogo: true,
    metaRows: [
      { line: `${en ? 'Incident date' : 'วันที่เกิดเหตุ'}: ${storedDate(row.incidentDate, locale)}` },
      { line: `${en ? 'Recorded' : 'วันที่บันทึก'}: ${recordedWhen(row, locale)}` },
      { line: `${en ? 'Recorded by' : 'ผู้บันทึก'}: ${row.recordedByName || '—'}` },
    ],
    locale,
  });
}

function detailRows(row: SafetyIncident, locale: PrintDocumentLocale): string {
  const en = locale === 'en';
  const rows: Array<[string, string]> = [
    [en ? 'Employee' : 'ชื่อพนักงาน', row.workerName || (en ? 'Not specified' : 'ไม่ระบุคน')],
    [en ? 'Company' : 'ชื่อบริษัท', row.customerName || '—'],
    [en ? 'Project' : 'โครงการ', row.projectName || '—'],
    [en ? 'Injury level' : 'ระดับการบาดเจ็บ', safetyIncidentInjuryLabel(row, locale)],
    [en ? 'Type' : 'ประเภท', safetyIncidentKindLabel(row.kind, locale)],
    [en ? 'Status' : 'สถานะ', safetyIncidentStatusLabel(row.status, locale)],
    [en ? 'Investigation' : 'การสอบสวน', row.investigation || '—'],
    [en ? 'Cause' : 'สาเหตุ', row.cause || '—'],
    [en ? 'Corrective action' : 'มาตรการแก้ไข', row.correctiveAction || '—'],
    [en ? 'Corrective due date' : 'วันครบกำหนดแก้ไข', storedDate(row.correctiveDueYmd, locale)],
    [
      en ? 'Corrective status' : 'สถานะการแก้ไข',
      row.correctiveStatus === 'CLOSED' ? (en ? 'Closed' : 'ปิดแล้ว') : row.correctiveStatus === 'OPEN' ? (en ? 'Open' : 'ยังเปิด') : '—',
    ],
    [en ? 'Incident date' : 'วันที่เกิดเหตุ', storedDate(row.incidentDate, locale)],
    [en ? 'Recorded' : 'วันที่บันทึก', recordedWhen(row, locale)],
    [en ? 'Recorded by' : 'ผู้บันทึก', row.recordedByName || '—'],
  ];
  if (row.approvedByName) rows.push([en ? 'Approved by' : 'ผู้อนุมัติ', row.approvedByName]);
  if (row.rejectReason) rows.push([en ? 'Rejection reason' : 'เหตุผลที่ไม่อนุมัติ', row.rejectReason]);
  return `<table class="sd-table">
    <tbody>
      ${rows
        .map(
          ([label, value]) => `<tr><th style="width:34%;text-align:left">${escapeHtmlDoc(label)}</th><td>${escapeHtmlDoc(value)}</td></tr>`,
        )
        .join('')}
    </tbody>
  </table>
  <p class="sd-notes"><strong>${en ? 'Description' : 'รายละเอียด'}:</strong> ${escapeHtmlDoc(row.description || '—')}</p>`;
}

function photoPageHtml(
  company: CompanyProfilePrint | null | undefined,
  row: SafetyIncident,
  locale: PrintDocumentLocale,
): string {
  const en = locale === 'en';
  const images = imageAttachments(row.photos);
  if (images.length === 0) return '';
  const slots = Array.from({ length: PHOTO_SLOTS }, (_, index) => {
    const photo = images[index];
    const caption = photo
      ? `${en ? 'Photo' : 'รูปที่'} ${index + 1} · ${photo.fileName || (en ? 'Photo' : 'รูปประกอบ')}`
      : `${en ? 'Photo' : 'รูปที่'} ${index + 1}`;
    const body = photo
      ? `<img src="${escapeHtmlDoc(photo.downloadUrl)}" alt="${escapeHtmlDoc(caption)}" />`
      : `<div class="si-photo-empty">${en ? 'No photo' : 'ไม่มีรูป'}</div>`;
    return `<figure class="si-photo-slot">
      <div class="si-photo-frame">${body}</div>
      <figcaption>${escapeHtmlDoc(caption)}</figcaption>
    </figure>`;
  }).join('');

  return assembleStandardPrintPageHtml({
    printedAtMs: Date.now(),
    headerHtml: reportHeader(company, row, 'รูปประกอบรายงานอุบัติเหตุ', 'Incident Report Photos', locale),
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
    locale,
  });
}

async function renderPdfPages(url: string, locale: PrintDocumentLocale): Promise<string[]> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(locale === 'en' ? 'Could not open the attached document' : 'เปิดไฟล์เอกสารแนบไม่สำเร็จ');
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
      if (!ctx) throw new Error(locale === 'en' ? 'This browser cannot print attached documents' : 'เบราว์เซอร์นี้พิมพ์ไฟล์เอกสารแนบไม่ได้');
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
  locale: PrintDocumentLocale,
): Promise<string> {
  const pdfs = pdfAttachments(row.photos);
  if (pdfs.length === 0) return '';
  const chunks: string[] = [];
  for (const pdf of pdfs) {
    const pages = await renderPdfPages(pdf.downloadUrl, locale);
    pages.forEach((src, index) => {
      chunks.push(
        assembleStandardPrintPageHtml({
          printedAtMs: Date.now(),
          headerHtml: reportHeader(company, row, 'เอกสารแนบรายงานอุบัติเหตุ', 'Incident Report Attachment', locale),
          mainHtml: `<p class="sd-notes"><strong>${locale === 'en' ? 'Attachment' : 'ไฟล์แนบ'}:</strong> ${escapeHtmlDoc(pdf.fileName || (locale === 'en' ? 'Document' : 'ไฟล์เอกสาร'))} · ${locale === 'en' ? 'Page' : 'หน้า'} ${index + 1}/${pages.length}</p>
            <div style="border:1px solid #334155;padding:4px;text-align:center">
              <img src="${src}" alt="${escapeHtmlDoc(pdf.fileName || (locale === 'en' ? 'Document' : 'ไฟล์เอกสาร'))}" style="max-width:100%;max-height:220mm;object-fit:contain" />
            </div>`,
          footerHtml: '',
          locale,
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
  locale?: PrintDocumentLocale;
}): Promise<string> {
  const { company, incident } = params;
  const locale = params.locale ?? 'th';
  const en = locale === 'en';
  const report = assembleStandardPrintPageHtml({
    printedAtMs: params.printedAtMs ?? Date.now(),
    headerHtml: reportHeader(company, incident, 'รายงานอุบัติเหตุ', 'Incident Report', locale),
    mainHtml: detailRows(incident, locale),
    footerHtml: buildStandardSignFooterHtml({
      left: { roleLine: en ? 'Recorded by' : 'ผู้บันทึก', name: incident.recordedByName || '—' },
      right: { roleLine: en ? 'Reviewed by' : 'ผู้ตรวจสอบ', name: incident.approvedByName || '—' },
    }),
    locale,
  });
  const photos = photoPageHtml(company, incident, locale);
  const pdfs = await pdfPagesHtml(company, incident, locale);
  return `${report}${photos}${pdfs}`;
}

export function safetyIncidentHasImageAttachments(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): boolean {
  return imageAttachments(photos).length > 0;
}
