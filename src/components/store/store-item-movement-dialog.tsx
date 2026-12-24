'use client';

import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useFirestore } from '@/firebase';
import { formatTimeThaiBE, formatYmdLocalThaiBE } from '@/lib/date-thai';
import type {
  Assignment,
  OfficeStaff,
  StoreItem,
  StoreTransaction,
  TransactionType,
  Wave,
  Worker,
} from '@/lib/types';
import { formatStoreItemLabel } from '@/lib/types';

const OUT_TYPES = new Set<TransactionType>(['ISSUE', 'WRITEOFF', 'DAMAGED', 'LOST']);

const TYPE_LABEL: Record<TransactionType, string> = {
  RECEIVE: 'รับเข้า',
  ISSUE: 'จ่ายออก',
  RETURN: 'รับคืน',
  WRITEOFF: 'ตัดจำหน่าย',
  DAMAGED: 'ชำรุด',
  LOST: 'สูญหาย',
};

function chunkIds(ids: string[], size: number): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

async function readCollectionSafe<T extends { id: string }>(
  firestore: NonNullable<ReturnType<typeof useFirestore>>,
  name: string,
): Promise<T[]> {
  try {
    const snap = await getDocs(collection(firestore, name));
    return snap.docs.map((docSnap) => ({ ...(docSnap.data() as T), id: docSnap.id }));
  } catch {
    return [];
  }
}

function jobLabel(
  tx: StoreTransaction,
  assignments: Assignment[],
  waves: Wave[],
  workers: Worker[],
  officeStaff: OfficeStaff[],
): string {
  const officeId = (tx.officeStaffId || '').trim();
  if (officeId) {
    const staff = officeStaff.find((row) => row.id === officeId);
    const name = (staff?.fullName || '').trim();
    return name ? `พนักงานออฟฟิศ · ${name}` : 'พนักงานออฟฟิศ';
  }

  const assignment = tx.assignmentId ? assignments.find((row) => row.id === tx.assignmentId) : undefined;
  const wave = tx.waveId ? waves.find((row) => row.id === tx.waveId) : undefined;
  const worker = tx.workerId ? workers.find((row) => row.id === tx.workerId) : undefined;
  const workerName = worker ? `${worker.firstName || ''} ${worker.lastName || ''}`.trim() : '';
  const parts = [
    assignment?.projectName?.trim() || (tx.assignmentId ? 'งานภาคสนาม' : ''),
    wave?.waveCode?.trim() || '',
    workerName,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(' · ');
  if (tx.notes?.trim()) return tx.notes.trim();
  return '—';
}

export function StoreItemMovementDialog({
  open,
  title,
  itemIds,
  itemsById,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  itemIds: string[];
  itemsById: Record<string, StoreItem>;
  onOpenChange: (open: boolean) => void;
}) {
  const firestore = useFirestore();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<StoreTransaction[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [waves, setWaves] = useState<Wave[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [officeStaff, setOfficeStaff] = useState<OfficeStaff[]>([]);

  useEffect(() => {
    if (!open || !firestore || itemIds.length === 0) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const txSnaps = await Promise.all(
          chunkIds(itemIds, 30).map((chunk) =>
            getDocs(query(collection(firestore, 'store_transactions'), where('itemId', 'in', chunk))),
          ),
        );
        const [nextAssignments, nextWaves, nextWorkers, nextOfficeStaff] = await Promise.all([
          readCollectionSafe<Assignment>(firestore, 'mobilizations'),
          readCollectionSafe<Wave>(firestore, 'waves'),
          readCollectionSafe<Worker>(firestore, 'workers'),
          readCollectionSafe<OfficeStaff>(firestore, 'office_staff'),
        ]);
        if (cancelled) return;
        const nextRows = txSnaps
          .flatMap((snap) => snap.docs.map((docSnap) => ({ ...(docSnap.data() as StoreTransaction), id: docSnap.id })))
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        setRows(nextRows);
        setAssignments(nextAssignments);
        setWaves(nextWaves);
        setWorkers(nextWorkers);
        setOfficeStaff(nextOfficeStaff);
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, firestore, itemIds]);

  const showVariant = itemIds.length > 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-4xl overflow-hidden">
        <DialogHeader>
          <DialogTitle>ความเคลื่อนไหว · {title}</DialogTitle>
          <DialogDescription>รายการเข้า ออก วันที่ งานที่ใช้ และผู้บันทึก</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : error ? (
          <p className="py-8 text-center text-sm text-destructive">{error}</p>
        ) : (
          <div className="max-h-[60vh] overflow-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>วันที่</TableHead>
                  <TableHead>เข้า / ออก</TableHead>
                  {showVariant ? <TableHead>รายการ</TableHead> : null}
                  <TableHead className="text-right">จำนวน</TableHead>
                  <TableHead>ใช้กับงาน</TableHead>
                  <TableHead>ผู้บันทึก</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((tx) => {
                  const outgoing = OUT_TYPES.has(tx.transactionType);
                  const item = itemsById[tx.itemId];
                  return (
                    <TableRow key={tx.id}>
                      <TableCell className="whitespace-nowrap text-sm">
                        <div>{formatYmdLocalThaiBE(tx.transactionDate, tx.transactionDate || '—')}</div>
                        <div className="text-xs text-muted-foreground">{formatTimeThaiBE(tx.createdAt)}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={outgoing ? 'destructive' : 'default'}>
                          {TYPE_LABEL[tx.transactionType] || tx.transactionType}
                        </Badge>
                      </TableCell>
                      {showVariant ? (
                        <TableCell className="text-sm">{item ? formatStoreItemLabel(item) : tx.itemId}</TableCell>
                      ) : null}
                      <TableCell className={`text-right font-semibold ${outgoing ? 'text-red-600' : 'text-green-700'}`}>
                        {outgoing ? '-' : '+'}
                        {tx.quantity}
                      </TableCell>
                      <TableCell className="text-sm">{jobLabel(tx, assignments, waves, workers, officeStaff)}</TableCell>
                      <TableCell className="text-sm">{tx.createdBy || '—'}</TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={showVariant ? 6 : 5} className="py-10 text-center text-muted-foreground">
                      ยังไม่มีความเคลื่อนไหวของรายการนี้
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
