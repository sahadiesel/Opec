import type { DrugTestResult } from '@/lib/types';

export const DRUG_TEST_RESULT_OPTIONS: Array<{ value: DrugTestResult; label: string }> = [
  { value: 'none', label: '1. ไม่มีการตรวจสอบ' },
  { value: 'negative', label: '2. Negative' },
  { value: 'positive', label: '3. Positive' },
];

export function drugTestResultLabel(result: DrugTestResult | string | undefined): string {
  const option = DRUG_TEST_RESULT_OPTIONS.find((item) => item.value === result);
  return option?.label ?? '1. ไม่มีการตรวจสอบ';
}
