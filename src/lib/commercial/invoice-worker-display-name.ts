import type { Firestore } from 'firebase/firestore';
import { doc, getDoc } from 'firebase/firestore';
import type { Worker } from '@/lib/types';

/** ชื่อที่แสดงบนใบแจ้งหนี้ — อังกฤษก่อน แล้วไทย แล้วรหัสพนักงาน */
export function workerRegistryDisplayName(
  worker:
    | Pick<Worker, 'firstName' | 'lastName' | 'firstNameTh' | 'lastNameTh' | 'workerCode'>
    | null
    | undefined,
): string {
  if (!worker) return '';
  const en = `${worker.firstName || ''} ${worker.lastName || ''}`.replace(/\s+/g, ' ').trim();
  const th = `${worker.firstNameTh || ''} ${worker.lastNameTh || ''}`.replace(/\s+/g, ' ').trim();
  return en || th || String(worker.workerCode || '').trim();
}

/** รหัสเอกสาร Firestore ของพนักงาน — 20 ตัวอักษร */
const WORKER_DOC_ID = /[A-Za-z0-9]{20}/g;

export function workerIdsInInvoiceText(
  text: string | undefined,
  extraIds?: readonly string[],
): string[] {
  const ids = new Set<string>();
  for (const id of extraIds ?? []) {
    const trimmed = id.trim();
    if (trimmed) ids.add(trimmed);
  }
  for (const match of String(text || '').match(WORKER_DOC_ID) ?? []) ids.add(match);
  return [...ids];
}

export function replaceWorkerIdsWithDisplayNames(
  text: string | undefined,
  nameById: ReadonlyMap<string, string>,
): string {
  let out = String(text || '');
  if (!out || nameById.size === 0) return out;
  const ids = [...nameById.keys()].sort((a, b) => b.length - a.length);
  for (const id of ids) {
    const name = (nameById.get(id) || '').trim();
    if (!id || !name || name === id) continue;
    if (out.includes(id)) out = out.split(id).join(name);
  }
  return out;
}

export async function loadWorkerDisplayNames(
  db: Firestore,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const nameById = new Map<string, string>();
  await Promise.all(
    [...new Set(ids.map((id) => id.trim()).filter(Boolean))].map(async (workerId) => {
      try {
        const snap = await getDoc(doc(db, 'workers', workerId));
        if (!snap.exists()) return;
        const name = workerRegistryDisplayName(snap.data() as Worker);
        if (name && name !== workerId) nameById.set(workerId, name);
      } catch {
        /* อ่านทะเบียนไม่ได้ — คงข้อความเดิม */
      }
    }),
  );
  return nameById;
}

/** แทนรหัสพนักงานในหมายเหตุใบด้วยชื่อจากทะเบียน */
export async function resolveInvoiceNotesWorkerNames(
  db: Firestore,
  notes: string | undefined,
  coveredWorkerIds?: readonly string[],
): Promise<string | undefined> {
  if (!notes?.trim()) return notes;
  const ids = workerIdsInInvoiceText(notes, coveredWorkerIds);
  if (ids.length === 0) return notes;
  const names = await loadWorkerDisplayNames(db, ids);
  return replaceWorkerIdsWithDisplayNames(notes, names);
}
