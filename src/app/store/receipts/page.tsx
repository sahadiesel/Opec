'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { ArrowLeft, ChevronRight, Filter, Loader2, PackagePlus, Plus, Search } from 'lucide-react';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { collection, orderBy, query } from 'firebase/firestore';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccessDomain } from '@/lib/permission-core';
import type { Purchase, StoreReceipt, User, Vendor } from '@/lib/types';
import {
  formatDateTimeSecondsThaiBE,
  formatStoredDateThaiBE,
} from '@/lib/date-thai';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  buildYearCeOptions,
  currentMonthMm,
  currentYearCe,
  ymMatchesYearMonthScope,
} from '@/lib/date/year-month-scope-filter';
import { YearMonthScopeSelects } from '@/components/accounting/year-month-scope-selects';

type ReceiptPoFilter = 'all' | 'with_po' | 'without_po';

function money(n: number | undefined): string {
  return `฿${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function receiptYearMonth(r: StoreReceipt): string {
  const fromDate = (r.receiveDate || '').trim().slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(fromDate)) return fromDate;
  if (!r.createdAt) return '';
  const d = new Date(r.createdAt);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function StoreReceiptsListPage() {
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const canAccess = useMemo(() => canAccessDomain(currentUser, 'store'), [currentUser]);
  const [searchTerm, setSearchTerm] = useState('');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [poFilter, setPoFilter] = useState<ReceiptPoFilter>('all');

  const receiptsQuery = useMemoFirebase(() => {
    if (!firestore || userLoading || isUserLoading || !firebaseUser || !canAccess) return null;
    return query(collection(firestore, 'store_receipts'), orderBy('createdAt', 'desc'));
  }, [firestore, userLoading, isUserLoading, firebaseUser, canAccess]);
  const { data: receipts, isLoading } = useCollection<StoreReceipt>(receiptsQuery);

  const vendorsQuery = useMemoFirebase(
    () => (firestore && canAccess ? collection(firestore, 'vendors') : null),
    [firestore, canAccess],
  );
  const { data: vendors } = useCollection<Vendor>(vendorsQuery);

  const purchasesQuery = useMemoFirebase(
    () => (firestore && canAccess ? collection(firestore, 'purchases') : null),
    [firestore, canAccess],
  );
  const { data: purchases } = useCollection<Purchase>(purchasesQuery);

  const yearOptionsCe = useMemo(
    () => buildYearCeOptions((receipts || []).map((r) => receiptYearMonth(r))),
    [receipts],
  );

  const rows = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (receipts || []).filter((r) => {
      if (!ymMatchesYearMonthScope(receiptYearMonth(r), yearFilterCe, monthScope)) {
        return false;
      }
      const hasPo = Boolean((r.referencePurchaseId || '').trim());
      if (poFilter === 'with_po' && !hasPo) return false;
      if (poFilter === 'without_po' && hasPo) return false;
      if (!term) return true;
      const vendor = vendors?.find((v) => v.id === r.vendorId);
      const po = purchases?.find((p) => p.id === r.referencePurchaseId);
      return (
        (r.receiveNo || '').toLowerCase().includes(term) ||
        (r.createdBy || '').toLowerCase().includes(term) ||
        (vendor?.vendorName || '').toLowerCase().includes(term) ||
        (po?.purchaseNo || '').toLowerCase().includes(term) ||
        (r.notes || '').toLowerCase().includes(term)
      );
    });
  }, [receipts, vendors, purchases, searchTerm, yearFilterCe, monthScope, poFilter]);

  if (userLoading || isUserLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground text-sm">
        กำลังตรวจสอบสิทธิ์…
      </div>
    );
  }
  if (!currentUser || !canAccess) return null;

  return (
    <AppShell user={currentUser as User} onLogout={() => {}}>
      <div className="mx-auto max-w-[1600px] space-y-6">
        <div className="flex items-start gap-3">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/store">
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </Button>
          <div className="flex flex-col gap-1">
            <h1 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-primary">
              <PackagePlus className="h-8 w-8" /> รายการรับสินค้าเข้า
            </h1>
            <p className="text-muted-foreground text-lg">
              เปิดดูและพิมพ์ใบรับของ พร้อมวันเวลาที่บันทึกและผู้บันทึกรับ
            </p>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card p-4 rounded-lg border shadow-sm">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="ค้นหาเลขที่ใบรับ คู่ค้า หรือ PO..."
                className="h-11 pl-9"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <YearMonthScopeSelects
              idPrefix="store-receipts"
              yearCe={yearFilterCe}
              monthScope={monthScope}
              yearOptionsCe={yearOptionsCe}
              onYearCeChange={setYearFilterCe}
              onMonthScopeChange={setMonthScope}
              yearTriggerClassName="h-11 w-[7.5rem]"
              monthTriggerClassName="h-11 w-[9.5rem]"
            />
            <div className="w-[210px]">
              <Select value={poFilter} onValueChange={(v) => setPoFilter(v as ReceiptPoFilter)}>
                <SelectTrigger className="h-11 gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4" />
                    <SelectValue placeholder="ตัวกรอง" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ทุกประเภท</SelectItem>
                  <SelectItem value="with_po">มีอ้างอิง PO</SelectItem>
                  <SelectItem value="without_po">ไม่มีอ้างอิง PO</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button className="h-11 gap-2 bg-primary px-6 text-base font-bold shadow-md" asChild>
            <Link href="/store/receive">
              <Plus className="h-5 w-5" /> สร้างใบรับของใหม่ (New Receipt)
            </Link>
          </Button>
        </div>

        <Card className="border-none shadow-md">
          <CardHeader>
            <CardTitle className="text-lg">ใบรับสินค้าเข้า</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" /> กำลังโหลด…
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">เลขที่ใบรับ</TableHead>
                    <TableHead>วันที่รับของ</TableHead>
                    <TableHead>วันเวลาที่บันทึก</TableHead>
                    <TableHead>ผู้บันทึกรับ</TableHead>
                    <TableHead>คู่ค้า</TableHead>
                    <TableHead>อ้างอิง PO</TableHead>
                    <TableHead className="text-right">ยอดสุทธิ</TableHead>
                    <TableHead className="pr-6 text-right">เอกสาร</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const vendor = vendors?.find((v) => v.id === r.vendorId);
                    const po = purchases?.find((p) => p.id === r.referencePurchaseId);
                    return (
                      <TableRow key={r.id} className="hover:bg-muted/30">
                        <TableCell className="pl-6 font-mono text-sm font-bold text-primary">
                          {r.receiveNo || '—'}
                        </TableCell>
                        <TableCell>{r.receiveDate ? formatStoredDateThaiBE(r.receiveDate) : '—'}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          {r.createdAt ? formatDateTimeSecondsThaiBE(r.createdAt) : '—'}
                        </TableCell>
                        <TableCell>{r.createdBy?.trim() || '—'}</TableCell>
                        <TableCell>{vendor?.vendorName || '—'}</TableCell>
                        <TableCell className="font-mono text-xs">{po?.purchaseNo || '—'}</TableCell>
                        <TableCell className="text-right font-mono">{money(r.totalAmount)}</TableCell>
                        <TableCell className="pr-6 text-right">
                          <Button variant="ghost" size="sm" className="gap-1" asChild>
                            <Link href={`/store/receipts/${r.id}`}>
                              ดูเอกสาร <ChevronRight className="h-4 w-4" />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-16 text-center text-muted-foreground">
                        {searchTerm.trim() || poFilter !== 'all'
                          ? 'ไม่พบใบรับของตามตัวกรอง'
                          : 'ยังไม่มีใบรับสินค้าเข้าในช่วงที่เลือก'}
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
