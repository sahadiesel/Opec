/**
 * ข้อกำหนดภาษีบนใบเสนอราคา → ใช้ตอนคำนวณ VAT ใบแจ้งหนี้
 * (แก้ไขบนใบแจ้งหนี้ได้ภายหลัง)
 */

export type QuotationTaxTerms = 'VAT_7' | 'VAT_0' | 'TAX_EXEMPT';

export const QUOTATION_TAX_TERMS_OPTIONS: ReadonlyArray<{
  value: QuotationTaxTerms;
  label: string;
  shortLabel: string;
}> = [
  { value: 'VAT_7', label: 'มีภาษีมูลค่าเพิ่ม 7%', shortLabel: 'VAT 7%' },
  { value: 'VAT_0', label: 'ภาษี 0%', shortLabel: 'VAT 0%' },
  { value: 'TAX_EXEMPT', label: 'สินค้ายกเว้นภาษี', shortLabel: 'ยกเว้นภาษี' },
];

export function isQuotationTaxTerms(v: unknown): v is QuotationTaxTerms {
  return v === 'VAT_7' || v === 'VAT_0' || v === 'TAX_EXEMPT';
}

export function normalizeQuotationTaxTerms(
  v: unknown,
  fallbackTaxPercent?: number | null,
): QuotationTaxTerms {
  if (isQuotationTaxTerms(v)) return v;
  const p = Number(fallbackTaxPercent);
  if (Number.isFinite(p) && p <= 0.0001) return 'VAT_0';
  return 'VAT_7';
}

/** อัตรา % ที่ใช้คำนวณ VAT จากข้อกำหนดภาษี */
export function taxPercentFromTaxTerms(terms: QuotationTaxTerms): number {
  if (terms === 'VAT_7') return 7;
  return 0;
}

export function quotationTaxTermsLabel(terms: QuotationTaxTerms | null | undefined): string {
  const found = QUOTATION_TAX_TERMS_OPTIONS.find((o) => o.value === terms);
  return found?.label || 'มีภาษีมูลค่าเพิ่ม 7%';
}

export function isTaxExemptTerms(terms: QuotationTaxTerms | null | undefined): boolean {
  return terms === 'TAX_EXEMPT';
}

/**
 * คำนวณ VAT จากยอดก่อนภาษี — รองรับอัตรา 0 (อย่าใช้ `|| 7` เพราะ 0 จะถูกบังคับเป็น 7)
 */
export function computeVatFromTaxPercent(
  amountBeforeTax: number,
  taxPercent: number,
): { taxPercent: number; taxAmount: number; grandTotal: number } {
  const abt = Math.round((Number(amountBeforeTax) || 0) * 100) / 100;
  const pct = Number.isFinite(Number(taxPercent)) ? Math.max(0, Number(taxPercent)) : 7;
  const taxAmount = Math.round(((abt * pct) / 100) * 100) / 100;
  return {
    taxPercent: pct,
    taxAmount,
    grandTotal: Math.round((abt + taxAmount) * 100) / 100,
  };
}
