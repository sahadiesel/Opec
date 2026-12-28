import { escapeHtmlDoc, openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import { code128Svg } from '@/lib/store/code128';

export type StoreItemUnitBarcodeLabel = {
  serialNo: string;
  itemName?: string;
  itemCode?: string;
};

export function buildStoreItemUnitBarcodePrintHtml(labels: StoreItemUnitBarcodeLabel[]): string {
  const cards = labels
    .filter((label) => label.serialNo.trim())
    .map((label) => {
      const serial = label.serialNo.trim();
      const svg = code128Svg(serial, { height: 52, moduleWidth: 1.5 });
      return `<article class="label">
        <div class="name">${escapeHtmlDoc(label.itemName || '')}</div>
        <div class="code">${escapeHtmlDoc(label.itemCode || '')}</div>
        <div class="barcode">${svg || `<div class="fallback">${escapeHtmlDoc(serial)}</div>`}</div>
        <div class="serial">${escapeHtmlDoc(serial)}</div>
      </article>`;
    })
    .join('');

  return `<style>
    .sheet { display: flex; flex-wrap: wrap; gap: 8px; }
    .label {
      width: 62mm;
      min-height: 32mm;
      border: 1px dashed #999;
      padding: 4mm 3mm;
      box-sizing: border-box;
      page-break-inside: avoid;
      text-align: center;
      font-family: Tahoma, sans-serif;
    }
    .name { font-size: 11px; font-weight: 700; line-height: 1.2; }
    .code { font-size: 10px; color: #444; margin-top: 1mm; }
    .barcode { margin-top: 2mm; }
    .barcode svg { max-width: 100%; height: 16mm; }
    .serial { font-family: Consolas, monospace; font-size: 12px; font-weight: 700; margin-top: 1mm; letter-spacing: 0.04em; }
    .fallback { font-family: Consolas, monospace; font-size: 14px; }
    @media print { .label { border-color: #ccc; } }
  </style>
  <div class="sheet">${cards}</div>`;
}

export async function printStoreItemUnitBarcodes(labels: StoreItemUnitBarcodeLabel[]): Promise<boolean> {
  const printable = labels.filter((label) => label.serialNo.trim());
  if (printable.length === 0) return false;
  return openStandardPrintWindow({
    windowTitle: 'พิมพ์บาร์โค้ดอุปกรณ์',
    suggestedFileName: 'store-unit-barcodes',
    bodyInnerHtml: buildStoreItemUnitBarcodePrintHtml(printable),
    htmlLang: 'th',
  });
}
