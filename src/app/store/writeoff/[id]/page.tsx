'use client';

import { use, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { useFirestore, useCollection, useDoc, useMemoFirebase, useUser } from '@/firebase';
import { collection, doc } from 'firebase/firestore';
import { useAppUser } from '@/hooks/use-app-user';
import { canAccessDomain } from '@/lib/permission-core';
import type { StoreItem, StoreWriteOff, StoreWriteOffLine, User } from '@/lib/types';
import { formatStoreItemLabel } from '@/lib/types';
import { formatDateTimeSecondsThaiBE, formatStoredDateThaiBE } from '@/lib/date-thai';
import { useToast } from '@/hooks/use-toast';
import { useDocumentPrintLocale } from '@/hooks/use-document-print-locale';
import { DocumentPrintLocaleToggle } from '@/components/documents/document-print-locale-toggle';
import { buildStoreWriteOffPrintHtml, openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import { storeWriteOffReasonLabel } from '@/lib/store/writeoff-reason';

export default function StoreWriteOffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const { printLocale, setPrintLocale } = useDocumentPrintLocale();
  const canAccess = useMemo(() => canAccessDomain(currentUser, 'store'), [currentUser]);

  const writeoffRef = useMemoFirebase(
    () => (firestore && canAccess ? doc(firestore, 'store_writeoffs', id) : null),
    [firestore, canAccess, id],
  );
  const { data: writeoff, isLoading } = useDoc<StoreWriteOff>(writeoffRef);

  const linesQuery = useMemoFirebase(
    () => (firestore && canAccess ? collection(firestore, 'store_writeoffs', id, 'items') : null),
    [firestore, canAccess, id],
  );
  const { data: lines } = useCollection<StoreWriteOffLine>(linesQuery);

  const itemsQuery = useMemoFirebase(
    () => (firestore && canAccess ? collection(firestore, 'store_items') : null),
    [firestore, canAccess],
  );
  const { data: storeItems } = useCollection<StoreItem>(itemsQuery);

  const companyRef = useMemoFirebase(
    () => (firestore && canAccess ? doc(firestore, 'system', 'company_profile') : null),
    [firestore, canAccess],
  );
  const { data: companyProfile } = useDoc<{
    companyNameTh?: string;
    companyNameEn?: string;
    taxId?: string;
    phone?: string;
    email?: string;
    addressLine1?: string;
    addressLine2?: string;
  }>(companyRef);

  const displayLines = useMemo(() => {
    return (lines || []).map((line) => {
      const item = storeItems?.find((s) => s.id === line.itemId);
      const displayName = item
        ? formatStoreItemLabel(item)
        : formatStoreItemLabel({
            itemName: line.itemName || '—',
            variantSpecification: line.variantSpecification,
          });
      return {
        ...line,
        displayName,
        displayCode: item?.itemCode || line.itemCode || '—',
        displayUnit: item?.unit || line.unit || '',
      };
    });
  }, [lines, storeItems]);

  const handlePrint = useCallback(async () => {
    if (!writeoff) return;
    try {
      const body = buildStoreWriteOffPrintHtml({
        company: companyProfile ?? undefined,
        writeoff,
        lines: displayLines,
        printedAtMs: Date.now(),
        locale: printLocale,
      });
      if (
        !(await openStandardPrintWindow({
          windowTitle: writeoff.writeoffNo || 'Write-off',
          bodyInnerHtml: body,
          htmlLang: printLocale,
        }))
      ) {
        toast({
          variant: 'destructive',
          title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
          description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
        });
      }
    } catch (e) {
      console.error(e);
      toast({
        variant: 'destructive',
        title: 'พิมพ์ไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'เกิดข้อผิดพลาดขณะประกอบเอกสาร',
      });
    }
  }, [writeoff, companyProfile, displayLines, printLocale, toast]);

  if (userLoading || isUserLoading || isLoading) {
    return (
      <div className="flex min-h-[50vh] w-full items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }
  if (!currentUser || !canAccess) return null;
  if (!writeoff) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <p className="p-8 text-center text-muted-foreground">ไม่พบใบตัดของออกนี้</p>
      </AppShell>
    );
  }

  const totalQty = displayLines.reduce((s, l) => s + (Number(l.quantity) || 0), 0);

  return (
    <AppShell user={currentUser as User} onLogout={() => {}}>
      <div className="mx-auto max-w-5xl space-y-6 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" asChild>
              <Link href="/store/writeoff">
                <ArrowLeft className="h-5 w-5" />
              </Link>
            </Button>
            <div>
              <h1 className="text-2xl font-bold text-primary">ใบตัดของออกจากคลัง</h1>
              <p className="font-mono text-sm text-muted-foreground">{writeoff.writeoffNo}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DocumentPrintLocaleToggle printLocale={printLocale} setPrintLocale={setPrintLocale} showLabel />
            <Button className="gap-2 font-bold" onClick={() => void handlePrint()}>
              <Printer className="h-4 w-4" /> พิมพ์เอกสาร
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">ข้อมูลใบตัดของ</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
            <div>
              <div className="text-muted-foreground">เลขที่เอกสาร</div>
              <div className="font-mono font-bold text-primary">{writeoff.writeoffNo || '—'}</div>
            </div>
            <div>
              <div className="text-muted-foreground">วันที่ทำรายการ</div>
              <div className="font-medium">
                {writeoff.writeoffDate ? formatStoredDateThaiBE(writeoff.writeoffDate) : '—'}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">วันเวลาที่บันทึก</div>
              <div className="font-medium">
                {writeoff.createdAt ? formatDateTimeSecondsThaiBE(writeoff.createdAt) : '—'}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">ผู้บันทึก</div>
              <div className="font-medium">{writeoff.createdBy?.trim() || '—'}</div>
            </div>
            <div>
              <div className="text-muted-foreground">เหตุผล</div>
              <div className="font-medium">{storeWriteOffReasonLabel(writeoff.reason)}</div>
            </div>
            <div>
              <div className="text-muted-foreground">ผู้ดำเนินการ</div>
              <div className="font-medium">{writeoff.performedBy?.trim() || '—'}</div>
            </div>
            {writeoff.reasonNote?.trim() ? (
              <div className="sm:col-span-2 lg:col-span-3">
                <div className="text-muted-foreground">หมายเหตุ</div>
                <div className="whitespace-pre-wrap">{writeoff.reasonNote}</div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">รายการที่ตัดออก</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6 w-12">#</TableHead>
                  <TableHead>รหัส</TableHead>
                  <TableHead>รายการ</TableHead>
                  <TableHead className="pr-6 text-right">จำนวน</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayLines.map((line, idx) => (
                  <TableRow key={line.id}>
                    <TableCell className="pl-6">{idx + 1}</TableCell>
                    <TableCell className="font-mono text-xs">{line.displayCode}</TableCell>
                    <TableCell>{line.displayName}</TableCell>
                    <TableCell className="pr-6 text-right">
                      {Number(line.quantity || 0).toLocaleString()}
                      {line.displayUnit ? ` ${line.displayUnit}` : ''}
                    </TableCell>
                  </TableRow>
                ))}
                {displayLines.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-12 text-center text-muted-foreground">
                      ไม่มีรายการในใบนี้
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex justify-end p-6 text-sm">
            <div className="text-right">
              <div className="text-muted-foreground">รวมจำนวนที่ตัดออก</div>
              <div className="font-mono text-lg font-bold text-primary">{totalQty.toLocaleString()} ชิ้น</div>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
