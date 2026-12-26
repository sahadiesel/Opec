import type { StoreWriteOffReason } from '@/lib/types';

export const STORE_WRITEOFF_REASON_OPTIONS: { value: StoreWriteOffReason; label: string }[] = [
  { value: 'DAMAGED', label: 'ชำรุด (DAMAGED)' },
  { value: 'EXPIRED', label: 'หมดอายุ (EXPIRED)' },
  { value: 'LOST', label: 'สูญหาย (LOST)' },
  { value: 'STOCK_ADJUSTMENT', label: 'ปรับปรุงยอด (ADJUSTMENT)' },
  { value: 'DISPOSAL', label: 'ทำลาย/ทิ้ง (DISPOSAL)' },
  { value: 'OTHER', label: 'อื่น ๆ (OTHER)' },
];

export function storeWriteOffReasonLabel(reason: string | undefined, locale: 'th' | 'en' = 'th'): string {
  const found = STORE_WRITEOFF_REASON_OPTIONS.find((o) => o.value === reason);
  if (found) return locale === 'en' ? found.value : found.label;
  return reason?.trim() || '—';
}
