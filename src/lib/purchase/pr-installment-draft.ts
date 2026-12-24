import type { PrPaymentMilestoneDraft } from '@/lib/types';
import { roundMoney2 } from '@/lib/ops/purchase-payment-milestones';

export function defaultPrInstallmentRows(): PrPaymentMilestoneDraft[] {
  return [
    { sequence: 1, label: 'งวดที่ 1', amount: 0 },
    { sequence: 2, label: 'งวดที่ 2', amount: 0 },
  ];
}

/** งวดสุดท้าย = ยอดสุทธิรวมภาษี หักยอดงวดก่อนหน้า — ยังไม่หัก ณ ที่จ่าย */
export function withAutoLastMilestoneAmount(
  milestones: PrPaymentMilestoneDraft[],
  totalAmount: number,
): PrPaymentMilestoneDraft[] {
  const sorted = milestones.slice().sort((a, b) => a.sequence - b.sequence);
  if (sorted.length === 0) return sorted;
  if (sorted.length === 1) {
    return [{ ...sorted[0], amount: roundMoney2(totalAmount) }];
  }
  const prior = roundMoney2(sorted.slice(0, -1).reduce((sum, row) => sum + Number(row.amount || 0), 0));
  const lastAmount = roundMoney2(Math.max(0, roundMoney2(totalAmount) - prior));
  return sorted.map((row, index) => (index === sorted.length - 1 ? { ...row, amount: lastAmount } : row));
}

export function resequencePrMilestones(milestones: PrPaymentMilestoneDraft[]): PrPaymentMilestoneDraft[] {
  return milestones.map((row, index) => ({ ...row, sequence: index + 1 }));
}
