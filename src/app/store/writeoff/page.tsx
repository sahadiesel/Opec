'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { ArrowLeft, ChevronRight, Filter, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import { useFirestore, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { collection, orderBy, query } from 'firebase/firestore';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccessDomain } from '@/lib/permission-core';
import type { StoreWriteOff, User } from '@/lib/types';
import { formatDateTimeSecondsThaiBE, formatStoredDateThaiBE } from '@/lib/date-thai';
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
import { STORE_WRITEOFF_REASON_OPTIONS, storeWriteOffReasonLabel } from '@/lib/store/writeoff-reason';

function writeoffYearMonth(row: StoreWriteOff): string {
  const fromDate = (row.writeoffDate || '').trim().slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(fromDate)) return fromDate;
  if (!row.createdAt) return '';
  const d = new Date(row.createdAt);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function StoreWriteOffListPage() {
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { user: firebaseUser, isUserLoading } = useUser();
  const firestore = useFirestore();
  const canAccess = useMemo(() => canAccessDomain(currentUser, 'store'), [currentUser]);
  const [searchTerm, setSearchTerm] = useState('');
  const [yearFilterCe, setYearFilterCe] = useState(() => currentYearCe());
  const [monthScope, setMonthScope] = useState(() => currentMonthMm());
  const [reasonFilter, setReasonFilter] = useState('all');

  const writeoffsQuery = useMemoFirebase(() => {
    if (!firestore || userLoading || isUserLoading || !firebaseUser || !canAccess) return null;
    return query(collection(firestore, 'store_writeoffs'), orderBy('createdAt', 'desc'));
  }, [firestore, userLoading, isUserLoading, firebaseUser, canAccess]);
  const { data: writeoffs, isLoading } = useCollection<StoreWriteOff>(writeoffsQuery);

  const yearOptionsCe = useMemo(
    () => buildYearCeOptions((writeoffs || []).map((r) => writeoffYearMonth(r))),
    [writeoffs],
  );

  const rows = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (writeoffs || []).filter((r) => {
      if (!ymMatchesYearMonthScope(writeoffYearMonth(r), yearFilterCe, monthScope)) {
        return false;
      }
      if (reasonFilter !== 'all' && r.reason !== reasonFilter) return false;
      if (!term) return true;
      return (
        (r.writeoffNo || '').toLowerCase().includes(term) ||
        (r.createdBy || '').toLowerCase().includes(term) ||
        (r.performedBy || '').toLowerCase().includes(term) ||
        (r.reason || '').toLowerCase().includes(term) ||
        (r.reasonNote || '').toLowerCase().includes(term) ||
        storeWriteOffReasonLabel(r.reason).toLowerCase().includes(term)
      );
    });
  }, [writeoffs, searchTerm, yearFilterCe, monthScope, reasonFilter]);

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
              <Trash2 className="h-8 w-8 text-destructive" /> รายการตัดของออกจากคลัง
            </h1>
            <p className="text-muted-foreground text-lg">
              เปิดดูและพิมพ์ใบตัดของ พร้อมวันเวลาที่บันทึกและผู้บันทึก
            </p>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card p-4 rounded-lg border shadow-sm">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="ค้นหาเลขที่ใบตัดของ ผู้บันทึก หรือเหตุผล..."
                className="h-11 pl-9"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <YearMonthScopeSelects
              idPrefix="store-writeoffs"
              yearCe={yearFilterCe}
              monthScope={monthScope}
              yearOptionsCe={yearOptionsCe}
              onYearCeChange={setYearFilterCe}
              onMonthScopeChange={setMonthScope}
              yearTriggerClassName="h-11 w-[7.5rem]"
              monthTriggerClassName="h-11 w-[9.5rem]"
            />
            <div className="w-[210px]">
              <Select value={reasonFilter} onValueChange={setReasonFilter}>
                <SelectTrigger className="h-11 gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4" />
                    <SelectValue placeholder="ตัวกรองเหตุผล" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ทุกเหตุผล</SelectItem>
                  {STORE_WRITEOFF_REASON_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button className="h-11 gap-2 bg-primary px-6 text-base font-bold shadow-md" asChild>
            <Link href="/store/writeoff/new">
              <Plus className="h-5 w-5" /> สร้างใบตัดของใหม่ (New Write-off)
            </Link>
          </Button>
        </div>

        <Card className="border-none shadow-md">
          <CardHeader>
            <CardTitle className="text-lg">ใบตัดของออกจากคลัง</CardTitle>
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
                    <TableHead className="pl-6">เลขที่เอกสาร</TableHead>
                    <TableHead>วันที่ทำรายการ</TableHead>
                    <TableHead>วันเวลาที่บันทึก</TableHead>
                    <TableHead>ผู้บันทึก</TableHead>
                    <TableHead>เหตุผล</TableHead>
                    <TableHead>ผู้ดำเนินการ</TableHead>
                    <TableHead className="pr-6 text-right">เอกสาร</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="hover:bg-muted/30">
                      <TableCell className="pl-6 font-mono text-sm font-bold text-primary">
                        {r.writeoffNo || '—'}
                      </TableCell>
                      <TableCell>{r.writeoffDate ? formatStoredDateThaiBE(r.writeoffDate) : '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {r.createdAt ? formatDateTimeSecondsThaiBE(r.createdAt) : '—'}
                      </TableCell>
                      <TableCell>{r.createdBy?.trim() || '—'}</TableCell>
                      <TableCell>{storeWriteOffReasonLabel(r.reason)}</TableCell>
                      <TableCell>{r.performedBy?.trim() || '—'}</TableCell>
                      <TableCell className="pr-6 text-right">
                        <Button variant="ghost" size="sm" className="gap-1" asChild>
                          <Link href={`/store/writeoff/${r.id}`}>
                            ดูเอกสาร <ChevronRight className="h-4 w-4" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-16 text-center text-muted-foreground">
                        {searchTerm.trim() || reasonFilter !== 'all'
                          ? 'ไม่พบใบตัดของตามตัวกรอง'
                          : 'ยังไม่มีใบตัดของออกในช่วงที่เลือก'}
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
