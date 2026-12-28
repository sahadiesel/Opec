'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, BadgeCheck, Printer } from 'lucide-react';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccessDomain } from '@/lib/permission-core';
import { useCollection, useFirestore, useMemoFirebase, useUser } from '@/firebase';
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

export default function StoreCertificatesPage() {
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const canAccess = canAccessDomain(currentUser, 'store');

  const itemsQuery = useMemoFirebase(() => {
    if (!firestore || userLoading || isUserLoading || firebaseUser === null || !canAccess) return null;
    return collection(firestore, 'store_items');
  }, [firestore, userLoading, isUserLoading, firebaseUser, canAccess]);
  const unitsQuery = useMemoFirebase(() => {
    if (!firestore || userLoading || isUserLoading || firebaseUser === null || !canAccess) return null;
    return collection(firestore, 'store_item_units');
  }, [firestore, userLoading, isUserLoading, firebaseUser, canAccess]);
  const { data: items } = useCollection<StoreItem>(itemsQuery as never);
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
        return { unit, item, remaining, warningDays, tone };
      })
      .filter((row): row is NonNullable<typeof row> => row != null)
      .sort((a, b) => (a.remaining ?? 9999) - (b.remaining ?? 9999));
  }, [items, units, today]);

  if (userLoading || isUserLoading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">กำลังตรวจสอบสิทธิ์…</div>;
  }
  if (!currentUser || !canAccess) return null;

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/store">
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </Button>
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-primary">
              <BadgeCheck className="h-7 w-7" />
              ใบเซอร์ อุปกรณ์/PPE ใกล้หมดอายุ
            </h1>
            <p className="text-sm text-muted-foreground">
              แสดงอุปกรณ์ รหัสรายชิ้น วันหมดอายุ และเวลาที่เหลือ เหลือไม่เกินระยะแจ้งเตือนเป็นสีส้ม หมดอายุแล้วเป็นสีแดง
              จุดติดต่อทดสอบหรือต่ออายุดูจากคอลัมน์หมายเหตุ แล้วเปิดทะเบียนเพื่ออัปเดตใบเซอร์รายชิ้น
            </p>
            <p className="text-sm">
              <Link href="/store/ppe" className="font-semibold text-primary underline underline-offset-2">
                ทะเบียน PPE
              </Link>
              {' · '}
              <Link href="/store/items" className="font-semibold text-primary underline underline-offset-2">
                ทะเบียนอุปกรณ์
              </Link>
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">รายการใบเซอร์</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>อุปกรณ์</TableHead>
                  <TableHead>รหัสอุปกรณ์</TableHead>
                  <TableHead>วันหมดอายุ</TableHead>
                  <TableHead>ระยะเวลาที่เหลือ</TableHead>
                  <TableHead>ติดต่อทดสอบ / ต่ออายุ</TableHead>
                  <TableHead>สถานะ</TableHead>
                  <TableHead className="text-right">บาร์โค้ด</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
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
                    <TableCell>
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
                    <TableCell className="text-right">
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
      </div>
    </AppShell>
  );
}
