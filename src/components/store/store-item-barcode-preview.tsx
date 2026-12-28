'use client';

import { code128Svg } from '@/lib/store/code128';

export function StoreItemBarcodePreview({ serialNo }: { serialNo: string }) {
  const svg = code128Svg(serialNo, { height: 36, moduleWidth: 1.3 });
  if (!svg) return null;
  return (
    <div
      className="overflow-x-auto rounded border bg-white px-2 py-1"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
