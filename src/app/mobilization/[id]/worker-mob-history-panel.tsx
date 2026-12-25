'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { collection, doc, getDoc, getDocs, query, where, type Firestore } from 'firebase/firestore';
import { History } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { formatDateTimeThaiBE, formatYmdLocalThaiBE } from '@/lib/date-thai';
import type { Assignment, Customer, MainContract, Position, PurchaseOrder } from '@/lib/types';
import {
  buildWorkerMobHistory,
  type WorkerMobHistoryEvent,
  type WorkerMobHistoryLookups,
} from '@/lib/ops/worker-mob-history';

async function loadByIds<T extends { id: string }>(
  firestore: Firestore,
  collectionName: string,
  ids: string[],
): Promise<Map<string, T>> {
  const map = new Map<string, T>();
  await Promise.all(
    ids.map(async (id) => {
      const snap = await getDoc(doc(firestore, collectionName, id));
      if (!snap.exists()) return;
      map.set(snap.id, { ...(snap.data() as T), id: snap.id });
    }),
  );
  return map;
}

function whenText(event: WorkerMobHistoryEvent): string {
  if (event.whenLabel) return formatYmdLocalThaiBE(event.whenLabel);
  if (event.at > 0) return formatDateTimeThaiBE(event.at);
  return '—';
}

export function WorkerMobHistoryPanel(props: {
  firestore: Firestore;
  workerId: string;
  currentAssignment: Assignment;
}) {
  const { firestore, workerId, currentAssignment } = props;
  const [events, setEvents] = useState<WorkerMobHistoryEvent[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError('');
      try {
        const snap = await getDocs(query(collection(firestore, 'mobilizations'), where('workerId', '==', workerId)));
        const byId = new Map<string, Assignment>();
        snap.docs.forEach((d) => {
          byId.set(d.id, { ...(d.data() as Assignment), id: d.id });
        });
        byId.set(currentAssignment.id, currentAssignment);
        const assignments = [...byId.values()];

        const positionIds = new Set<string>();
        const contractIds = new Set<string>();
        const poIds = new Set<string>();
        const customerIds = new Set<string>();
        assignments.forEach((a) => {
          if (a.positionId) positionIds.add(a.positionId);
          (a.laborCostEpochs || []).forEach((epoch) => {
            if (epoch.positionId) positionIds.add(epoch.positionId);
          });
          if (a.contractId) contractIds.add(a.contractId);
          if (a.poId) poIds.add(a.poId);
          if (a.customerId) customerIds.add(a.customerId);
        });

        const [positions, purchaseOrders, customers] = await Promise.all([
          loadByIds<Position>(firestore, 'positions', [...positionIds]),
          loadByIds<PurchaseOrder>(firestore, 'purchase_orders', [...poIds]),
          loadByIds<Customer>(firestore, 'customers', [...customerIds]),
        ]);
        purchaseOrders.forEach((po) => {
          if (po.contractId) contractIds.add(po.contractId);
        });
        const contracts = await loadByIds<MainContract>(firestore, 'main_contracts', [...contractIds]);
        const lookups: WorkerMobHistoryLookups = { positions, contracts, purchaseOrders, customers };
        if (!cancelled) setEvents(buildWorkerMobHistory(assignments, lookups, currentAssignment.id));
      } catch (e) {
        if (!cancelled) {
          setEvents([]);
          setError(e instanceof Error ? e.message : 'โหลดประวัติไม่สำเร็จ');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [firestore, workerId, currentAssignment]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <History className="h-5 w-5" /> ประวัติ Mob / Demob ของลูกจ้าง
        </CardTitle>
        <CardDescription>เรียงจากรายการปัจจุบันลงไป แสดงสัญญาและตำแหน่งของแต่ละรอบ</CardDescription>
      </CardHeader>
      <CardContent>
        {events == null ? (
          <p className="text-sm text-muted-foreground">กำลังโหลดประวัติ…</p>
        ) : error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">ยังไม่มีประวัติการมอบหมายของลูกจ้างรายนี้</p>
        ) : (
          <div className="text-sm space-y-6">
            {events.map((event) => (
              <div key={event.key} className="flex gap-4 border-l-2 border-primary/20 pl-4 relative pb-2">
                <div className={`absolute -left-[9px] top-0 h-4 w-4 rounded-full ${event.current ? 'bg-primary' : 'bg-muted-foreground/40'}`} />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold">{event.title}</p>
                    {event.current ? <Badge variant="outline">รายการที่เปิดอยู่</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{whenText(event)}</p>
                  <p>สัญญา: {event.contractLabel}</p>
                  <p>ตำแหน่ง: {event.positionLabel}</p>
                  <p className="text-xs text-muted-foreground">
                    PO: {event.poLabel} · ลูกค้า: {event.customerLabel} · {event.assignmentNo}
                  </p>
                  {event.assignmentId !== currentAssignment.id ? (
                    <Link href={`/mobilization/${event.assignmentId}`} className="text-xs text-primary underline">
                      เปิดรายการมอบหมายนี้
                    </Link>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
