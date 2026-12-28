'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { BadgeCheck, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCollection, useFirestore, useMemoFirebase } from '@/firebase';
import { collection } from 'firebase/firestore';
import type { StoreItem, StoreItemUnit } from '@/lib/types';
import { formatStoreItemLabel, storeItemRequiresCertificate } from '@/lib/types';
import { formatStoredDateThaiBE } from '@/lib/date-thai';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import {
  certificateWarningDaysOf,
  daysUntilYmd,
  storeItemUnitIsTesting,
} from '@/lib/store/store-item-units';
import { printStoreItemUnitBarcodes } from '@/lib/store/store-item-unit-barcode-print';
import { useToast } from '@/hooks/use-toast';

function remainingLabel(days: number | null): string {
  if (days == null) return 'ยังไม่มีวันหมดอายุ';
  if (days < 0) return `หมดอายุแล้ว ${Math.abs(days)} วัน`;
  if (days === 0) return 'หมดอายุวันนี้';
  return `เหลือ ${days} วัน`;
}

export function StoreCertificateExpiryPanel({
  items,
  enabled,
}: {
  items: StoreItem[] | null | undefined;
  enabled: boolean;
}) {
  const firestore = useFirestore();
  const { toast } = useToast();
  const unitsQuery = useMemoFirebase(() => {
    if (!firestore || !enabled) return null;
    return collection(firestore, 'store_item_units');
  }, [firestore, enabled]);
  const { data: units } = useCollection<StoreItemUnit>(unitsQuery as never);

  const today = thailandTodayYmd();
  const rows = useMemo(() => {
    const itemById = new Map((items ?? []).map((item) => [item.id, item]));
    return (units ?? [])
      .filter((unit) => unit.status !== 'WRITTEN_OFF')
      .map((unit) => {
        const item = itemById.get(unit.itemId);
        if (!item || !storeItemRequiresCertificate(item)) return null;
        const remaining = unit.expiryDate ? daysUntilYmd(unit.expiryDate, today) : null;
        const warningDays = certificateWarningDaysOf(item, unit);
        const tone =
          remaining != null && remaining < 0
            ? 'expired'
            : remaining != null && remaining <= warningDays
              ? 'soon'
              : 'ok';
        return { unit, item, remaining, tone };
      })
      .filter((row): row is NonNullable<typeof row> => row != null)
      .sort((a, b) => (a.remaining ?? 9999) - (b.remaining ?? 9999));
  }, [items, units, today]);

  const alertCount = rows.filter((row) => row.tone !== 'ok').length;

  return (
    <Card className="shadow-lg overflow-hidden border-none">
      <CardHeader className="bg-amber-50/50 border-b">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="text-lg flex items-center gap-2 text-amber-800">
              <BadgeCheck className="h-5 w-5" />
              ใบเซอร์ อุปกรณ์/PPE ใกล้หมดอายุ
            </CardTitle>
            <CardDescription>
              แสดงอุปกรณ์ รหัสรายชิ้น วันหมดอายุ และเวลาที่เหลือ เหลือไม่เกินระยะแจ้งเตือนเป็นสีส้ม หมดอายุแล้วเป็นสีแดง
              {alertCount > 0 ? ` · ต้องติดตาม ${alertCount} รายการ` : ''}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href="/store/certificates">เปิดหน้าเต็ม</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">อุปกรณ์</TableHead>
              <TableHead>รหัสอุปกรณ์</TableHead>
              <TableHead>วันหมดอายุ</TableHead>
              <TableHead>ระยะเวลาที่เหลือ</TableHead>
              <TableHead>ติดต่อทดสอบ / ต่ออายุ</TableHead>
              <TableHead>สถานะ</TableHead>
              <TableHead className="text-right pr-6">บาร์โค้ด</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-16 text-center text-muted-foreground italic">
                  ยังไม่มีรายการใบเซอร์ของอุปกรณ์หรือ PPE
                </TableCell>
              </TableRow>
            ) : null}
            {rows.map((row) => (
              <TableRow
                key={row.unit.id}
                className={
                  row.tone === 'expired'
                    ? 'bg-red-100 text-red-950'
                    : row.tone === 'soon'
                      ? 'bg-orange-100 text-orange-950'
                      : undefined
                }
              >
                <TableCell className="pl-6">
                  <div className="font-medium">{formatStoreItemLabel(row.item)}</div>
                  <div className="font-mono text-xs text-muted-foreground">{row.item.itemCode}</div>
                </TableCell>
                <TableCell className="font-mono">{row.unit.serialNo || '—'}</TableCell>
                <TableCell>{row.unit.expiryDate ? formatStoredDateThaiBE(row.unit.expiryDate) : '—'}</TableCell>
                <TableCell>{remainingLabel(row.remaining)}</TableCell>
                <TableCell className="max-w-[240px] text-sm">
                  {(row.item.certificateRenewalNote || '').trim() || '—'}
                </TableCell>
                <TableCell>
                  {storeItemUnitIsTesting(row.unit)
                    ? 'กำลังจัดทำการทดสอบ'
                    : row.unit.status === 'ISSUED'
                      ? 'เบิกออกแล้ว'
                      : 'อยู่ในคลัง'}
                </TableCell>
                <TableCell className="text-right pr-6">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1"
                    disabled={!row.unit.serialNo}
                    onClick={() => {
                      void printStoreItemUnitBarcodes([
                        {
                          serialNo: row.unit.serialNo,
                          itemCode: row.item.itemCode,
                          itemName: formatStoreItemLabel(row.item),
                        },
                      ]).then((ok) => {
                        if (!ok) {
                          toast({
                            variant: 'destructive',
                            title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
                            description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
                          });
                        }
                      });
                    }}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    พิมพ์
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
