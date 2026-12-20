'use client';

import { useEffect, useState } from 'react';
import { collection, onSnapshot, type Firestore } from 'firebase/firestore';
import type { WorkerDrugTest } from '@/lib/types';

/** ฟังผลตรวจของลูกจ้างหลายคนจากชุดเดียวกับทะเบียน `workers/{id}/drug_tests` */
export function useWorkersDrugTests(firestore: Firestore | null, workerIds: string[]) {
  const key = [...new Set(workerIds.filter(Boolean))].sort().join('|');
  const [byWorker, setByWorker] = useState<Record<string, WorkerDrugTest[]>>({});

  useEffect(() => {
    if (!firestore || !key) {
      setByWorker({});
      return;
    }
    const ids = key.split('|');
    const unsubs = ids.map((workerId) =>
      onSnapshot(collection(firestore, 'workers', workerId, 'drug_tests'), (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as WorkerDrugTest), id: d.id, workerId }));
        setByWorker((prev) => ({ ...prev, [workerId]: rows }));
      }),
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [firestore, key]);

  return byWorker;
}

export function drugTestPassesPreDeparture(test: WorkerDrugTest): boolean {
  if (test.conclusion === 'fail') return false;
  if (test.prohibitedResults?.some((r) => r.pass === false)) return false;
  if (test.conclusion === 'pass') return true;
  return test.result === 'negative';
}
