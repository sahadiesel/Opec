'use client';

type PurchaseRequestTotalsSummaryProps = {
  amountBeforeTax: number;
  vatAmount: number;
  totalAmount: number;
};

function formatBaht(n: number): string {
  return `฿${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PurchaseRequestTotalsSummary({
  amountBeforeTax,
  vatAmount,
  totalAmount,
}: PurchaseRequestTotalsSummaryProps) {
  return (
    <div className="ml-auto w-full max-w-sm rounded-lg bg-muted/30 p-4 text-sm">
      <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-8 gap-y-2">
        <div className="text-muted-foreground">ราคารวมก่อน</div>
        <div className="min-w-[7.5rem] text-right font-mono font-semibold tabular-nums">
          {formatBaht(amountBeforeTax)}
        </div>
        <div className="text-muted-foreground">ยอดภาษี</div>
        <div className="min-w-[7.5rem] text-right font-mono font-semibold tabular-nums">
          {formatBaht(vatAmount)}
        </div>
        <div className="font-medium">ยอดสุทธิรวมภาษี</div>
        <div className="min-w-[7.5rem] text-right font-mono text-lg font-bold tabular-nums text-primary">
          {formatBaht(totalAmount)}
        </div>
      </div>
    </div>
  );
}
