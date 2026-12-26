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
import type {
  Purchase,
  PurchaseRequestVatTreatment,
  StoreItem,
  StoreReceipt,
  StoreReceiptLine,
  User,
  Vendor,
} from '@/lib/types';
import { formatStoreItemLabel } from '@/lib/types';
import { computePurchaseTotalsFromLines, sumLineAmounts } from '@/lib/purchase/pr-totals';
import {
  formatDateTimeSecondsThaiBE,
  formatStoredDateThaiBE,
} from '@/lib/date-thai';
import { useToast } from '@/hooks/use-toast';
import { useDocumentPrintLocale } from '@/hooks/use-document-print-locale';
import { DocumentPrintLocaleToggle } from '@/components/documents/document-print-locale-toggle';
import {
  buildStoreReceiptPrintHtml,
  openStandardPrintWindow,
} from '@/lib/documents/standard-document-print';

function money(n: number | undefined): string {
  return `฿${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function StoreReceiptDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { currentUser, isLoading: userLoading } = useAppUser();
  const { isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const { printLocale, setPrintLocale } = useDocumentPrintLocale();
  const canAccess = useMemo(() => canAccessDomain(currentUser, 'store'), [currentUser]);

  const receiptRef = useMemoFirebase(
    () => (firestore && canAccess ? doc(firestore, 'store_receipts', id) : null),
    [firestore, canAccess, id],
  );
  const { data: receipt, isLoading } = useDoc<StoreReceipt>(receiptRef);

  const linesQuery = useMemoFirebase(
    () => (firestore && canAccess ? collection(firestore, 'store_receipts', id, 'items') : null),
    [firestore, canAccess, id],
  );
  const { data: lines } = useCollection<StoreReceiptLine>(linesQuery);

  const vendorRef = useMemoFirebase(
    () => (firestore && canAccess && receipt?.vendorId ? doc(firestore, 'vendors', receipt.vendorId) : null),
    [firestore, canAccess, receipt?.vendorId],
  );
  const { data: vendor } = useDoc<Vendor>(vendorRef);

  const purchaseRef = useMemoFirebase(
    () =>
      firestore && canAccess && receipt?.referencePurchaseId
        ? doc(firestore, 'purchases', receipt.referencePurchaseId)
        : null,
    [firestore, canAccess, receipt?.referencePurchaseId],
  );
  const { data: purchase } = useDoc<Purchase>(purchaseRef);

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
            itemName: line.itemName || line.poDescription || '—',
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

  const displayTotals = useMemo(() => {
    if (!receipt) {
      return { amountBeforeTax: 0, vatAmount: 0, totalAmount: 0 };
    }
    if (receipt.amountBeforeTax != null && receipt.vatAmount != null && receipt.totalAmount != null) {
      return {
        amountBeforeTax: receipt.amountBeforeTax,
        vatAmount: receipt.vatAmount,
        totalAmount: receipt.totalAmount,
      };
    }
    const lineSum = sumLineAmounts(
      (lines || []).map((l) => ({ amount: Number(l.amount ?? Number(l.quantity || 0) * Number(l.unitCost || 0)) })),
    );
    return computePurchaseTotalsFromLines(
      lineSum,
      (receipt.vatTreatment as PurchaseRequestVatTreatment | undefined) ?? 'EXCLUSIVE',
    );
  }, [receipt, lines]);

  const handlePrint = useCallback(async () => {
    if (!receipt) return;
    try {
      const body = buildStoreReceiptPrintHtml({
        company: companyProfile ?? undefined,
        receipt: { ...receipt, ...displayTotals },
        vendor: vendor ?? undefined,
        purchase: purchase ?? undefined,
        lines: displayLines,
        printedAtMs: Date.now(),
        locale: printLocale,
      });
      if (
        !(await openStandardPrintWindow({
          windowTitle: receipt.receiveNo || 'Goods Receipt',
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
  }, [receipt, displayTotals, companyProfile, vendor, purchase, displayLines, printLocale, toast]);

  if (userLoading || isUserLoading || isLoading) {
    return (
      <div className="flex min-h-[50vh] w-full items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }
  if (!currentUser || !canAccess) return null;
  if (!receipt) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <p className="p-8 text-center text-muted-foreground">ไม่พบใบรับสินค้าเข้านี้</p>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser as User} onLogout={() => {}}>
      <div className="mx-auto max-w-5xl space-y-6 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" asChild>
              <Link href="/store/receipts">
                <ArrowLeft className="h-5 w-5" />
              </Link>
            </Button>
            <div>
              <h1 className="text-2xl font-bold text-primary">ใบรับสินค้าเข้า</h1>
              <p className="font-mono text-sm text-muted-foreground">{receipt.receiveNo}</p>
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
            <CardTitle className="text-lg">ข้อมูลใบรับของ</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
            <div>
              <div className="text-muted-foreground">เลขที่ใบรับ</div>
              <div className="font-mono font-bold text-primary">{receipt.receiveNo || '—'}</div>
            </div>
            <div>
              <div className="text-muted-foreground">วันที่รับของ</div>
              <div className="font-medium">{receipt.receiveDate ? formatStoredDateThaiBE(receipt.receiveDate) : '—'}</div>
            </div>
            <div>
              <div className="text-muted-foreground">วันเวลาที่บันทึก</div>
              <div className="font-medium">
                {receipt.createdAt ? formatDateTimeSecondsThaiBE(receipt.createdAt) : '—'}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">ผู้บันทึกรับ</div>
              <div className="font-medium">{receipt.createdBy?.trim() || '—'}</div>
            </div>
            <div>
              <div className="text-muted-foreground">คู่ค้า</div>
              <div className="font-medium">{vendor?.vendorName || '—'}</div>
            </div>
            <div>
              <div className="text-muted-foreground">อ้างอิง PO</div>
              <div className="font-medium">
                {purchase?.purchaseNo ? (
                  <Link href={`/purchases/${purchase.id}`} className="text-primary underline">
                    {purchase.purchaseNo}
                  </Link>
                ) : (
                  '—'
                )}
              </div>
            </div>
            {receipt.notes?.trim() ? (
              <div className="sm:col-span-2 lg:col-span-3">
                <div className="text-muted-foreground">หมายเหตุ</div>
                <div className="whitespace-pre-wrap">{receipt.notes}</div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">รายการที่รับเข้า</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6 w-12">#</TableHead>
                  <TableHead>รหัส</TableHead>
                  <TableHead>รายการ</TableHead>
                  <TableHead className="text-right">จำนวน</TableHead>
                  <TableHead className="text-right">ราคา/หน่วย</TableHead>
                  <TableHead className="pr-6 text-right">รวม</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayLines.map((line, idx) => (
                  <TableRow key={line.id}>
                    <TableCell className="pl-6">{idx + 1}</TableCell>
                    <TableCell className="font-mono text-xs">{line.displayCode}</TableCell>
                    <TableCell>{line.displayName}</TableCell>
                    <TableCell className="text-right">
                      {Number(line.quantity || 0).toLocaleString()}
                      {line.displayUnit ? ` ${line.displayUnit}` : ''}
                    </TableCell>
                    <TableCell className="text-right font-mono">{money(line.unitCost)}</TableCell>
                    <TableCell className="pr-6 text-right font-mono">
                      {money(line.amount ?? Number(line.quantity || 0) * Number(line.unitCost || 0))}
                    </TableCell>
                  </TableRow>
                ))}
                {displayLines.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                      ไม่มีรายการในใบนี้
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-8 gap-y-2 p-6 text-sm">
            <div className="text-muted-foreground">ราคารวมก่อน</div>
            <div className="text-right font-mono font-semibold tabular-nums">{money(displayTotals.amountBeforeTax)}</div>
            <div className="text-muted-foreground">ยอดภาษี</div>
            <div className="text-right font-mono font-semibold tabular-nums">{money(displayTotals.vatAmount)}</div>
            <div className="font-medium">ยอดสุทธิรวมภาษี</div>
            <div className="text-right font-mono text-lg font-bold tabular-nums text-primary">
              {money(displayTotals.totalAmount)}
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
