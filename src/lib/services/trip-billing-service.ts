'use client';

import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { CommercialInvoice, DailyTimesheet, MobCycleBillingReview, TripBillingBatch, User } from '@/lib/types';
import {
  isStandbyOnlyActivityTimesheets,
  loadMobCycleBillingReviewsForPo,
  loadTimesheetsForMobCycleBilling,
  markTimesheetsReadyForBillingByMobCycles,
  syncMobCycleBillingReviewsForPo,
  tripBillingBatchDocId,
} from '@/lib/services/mob-cycle-billing-sync';
import { resolveBillingMode } from '@/lib/commercial/resolve-billing-mode';
import type { PurchaseOrder } from '@/lib/types';
import { buildMobCycleDocId } from '@/lib/ops/mob-cycle-ids';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { lastDayOfCalendarMonth } from '@/lib/timesheet/wave-month-utils';
import {
  coverageFromInvoiceDocs,
  listFinishedTripCandidates,
  shiftYearMonth,
} from '@/lib/timesheet/finished-trip-billing';

const BATCH_COLLECTION = 'trip_billing_batches';
const REVIEW_COLLECTION = 'mob_cycle_billing_reviews';

export async function syncTripBillingForPo(
  db: Firestore,
  po: PurchaseOrder,
): Promise<{ reviews: number; batches: number; billingMode: string }> {
  const mode = await resolveBillingMode(db, po);
  if (mode !== 'TRIP') {
    throw new Error(`PO นี้ใช้โหมดวางบิล "${mode}" — ต้องตั้ง billingMode = TRIP ที่สัญญาหรือ PO`);
  }
  const { reviews, batches } = await syncMobCycleBillingReviewsForPo(db, po);
  return { reviews: reviews.length, batches: batches.length, billingMode: mode };
}

/** อนุมัติชุดวางบิล — ตั้ง readyForBilling + อัปเดตสถานะ review/batch */
export async function approveTripBillingBatch(
  db: Firestore,
  batchId: string,
  actor: User,
): Promise<{ updatedTimesheets: number }> {
  const ref = doc(db, BATCH_COLLECTION, batchId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('ไม่พบชุดวางบิล');
  const batch = { id: snap.id, ...(snap.data() as object) } as TripBillingBatch;

  if (batch.status === 'invoiced') throw new Error('ชุดนี้ออก invoice แล้ว');
  if (batch.status === 'void') throw new Error('ชุดนี้ถูกยกเลิกแล้ว');
  if (batch.status === 'draft') {
    throw new Error(
      'ยังมีสมาชิกที่ยังไม่จบรอบ (D1) — รอ demob ครบ หรือถ้าเป็นรอบ standby อย่างเดียวกด «ปิดรอบ SB-only» ก่อน',
    );
  }

  const { updated } = await markTimesheetsReadyForBillingByMobCycles(db, batch.memberMobCycleIds);
  const now = Date.now();
  const actorName = actor.displayName || actor.email || actor.id;

  await updateDoc(ref, {
    status: 'approved',
    reviewedAt: now,
    reviewedByUserId: actor.id,
    reviewedByName: actorName,
    updatedAt: now,
  });

  for (const mobCycleId of batch.memberMobCycleIds) {
    await setDoc(
      doc(db, REVIEW_COLLECTION, mobCycleId),
      { status: 'approved', updatedAt: now },
      { merge: true },
    );
  }

  return { updatedTimesheets: updated };
}

function lastStandbyDateFromTimesheets(timesheets: readonly DailyTimesheet[]): string | undefined {
  const days = timesheets
    .filter((t) => t.eventType === 'standby_day')
    .map((t) => String(t.date || '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return days.length ? days[days.length - 1] : undefined;
}

/**
 * ปิดรอบ standby-only (ไม่มี M1/วันทำงาน/D1) — ตั้ง tripEndDate = วัน SB สุดท้าย
 * อัปเดตเป็น ready แล้วอนุมัติอัตโนมัติ เพื่อกดสร้างใบวางบิลได้ทันที (ไม่คิดค่า MOB ไป-กลับ)
 */
export async function finalizeStandbyOnlyTripBatch(
  db: Firestore,
  batchId: string,
  actor: User,
): Promise<{ closedMembers: number; periodEnd: string }> {
  const ref = doc(db, BATCH_COLLECTION, batchId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('ไม่พบชุดวางบิล');
  const batch = { id: snap.id, ...(snap.data() as object) } as TripBillingBatch;

  if (batch.status === 'invoiced') throw new Error('ชุดนี้ออก invoice แล้ว');
  if (batch.status === 'void') throw new Error('ชุดนี้ถูกยกเลิกแล้ว');
  if (batch.status === 'approved' || batch.status === 'ready') {
    throw new Error('ชุดนี้พร้อมวางบิลอยู่แล้ว — กดสร้างใบวางบิลได้เลย');
  }
  if (batch.status !== 'draft') {
    throw new Error(`สถานะชุดวางบิลคือ ${batch.status} — ปิดรอบ SB-only ไม่ได้`);
  }

  const memberIds = [...new Set((batch.memberMobCycleIds ?? []).map((x) => String(x).trim()).filter(Boolean))];
  if (memberIds.length === 0) throw new Error('ชุดวางบิลไม่มีสมาชิก');

  const now = Date.now();
  const actorName = actor.displayName || actor.email || actor.id;
  const closedReviews: MobCycleBillingReview[] = [];

  for (const mobCycleId of memberIds) {
    const reviewSnap = await getDoc(doc(db, REVIEW_COLLECTION, mobCycleId));
    if (!reviewSnap.exists()) {
      throw new Error(`ไม่พบรีวิวรอบ ${mobCycleId}`);
    }
    const existing = { id: reviewSnap.id, ...(reviewSnap.data() as object) } as MobCycleBillingReview;
    if (existing.status === 'invoiced' || existing.status === 'void') {
      throw new Error(`${existing.workerNameSnapshot}: สถานะ ${existing.status} — ปิดรอบ SB-only ไม่ได้`);
    }

    const timesheets = await loadTimesheetsForMobCycleBilling(db, existing);
    if (!isStandbyOnlyActivityTimesheets(timesheets)) {
      throw new Error(
        `${existing.workerNameSnapshot}: ไม่ใช่รอบ standby อย่างเดียว — มี M1 / วันทำงาน / D1 แล้ว ต้องรอ demob ตามปกติ`,
      );
    }

    const lastSb = lastStandbyDateFromTimesheets(timesheets);
    if (!lastSb) {
      throw new Error(`${existing.workerNameSnapshot}: ไม่พบวัน standby ที่จะใช้ปิดรอบ`);
    }

    const tripStart = String(existing.tripStartDate || existing.tripAnchorStartDate || lastSb).slice(0, 10);
    const patch: MobCycleBillingReview = {
      ...existing,
      tripEndDate: lastSb,
      spansYearMonths: undefined,
      status: 'pending_billing',
      standbyOnlyClosed: true,
      standbyOnlyClosedAt: now,
      standbyOnlyClosedByName: actorName,
      updatedAt: now,
    };

    // spansYearMonths — compute simple
    const months: string[] = [];
    {
      let [y, m] = tripStart.slice(0, 7).split('-').map(Number);
      const [ey, em] = lastSb.slice(0, 7).split('-').map(Number);
      while (y < ey || (y === ey && m <= em)) {
        months.push(`${y}-${String(m).padStart(2, '0')}`);
        m += 1;
        if (m > 12) {
          m = 1;
          y += 1;
        }
      }
    }
    patch.spansYearMonths = months;
    patch.tripStartDate = tripStart;

    await setDoc(
      doc(db, REVIEW_COLLECTION, mobCycleId),
      sanitizeFirestorePayload(patch as unknown as Record<string, unknown>),
      { merge: true },
    );
    closedReviews.push(patch);
  }

  const periodStart = closedReviews.reduce(
    (min, r) => (r.tripStartDate < min ? r.tripStartDate : min),
    closedReviews[0]!.tripStartDate,
  );
  const periodEnd = closedReviews.reduce(
    (max, r) => ((r.tripEndDate ?? '') > max ? (r.tripEndDate as string) : max),
    closedReviews[0]!.tripEndDate!,
  );

  await updateDoc(ref, {
    periodStart,
    periodEnd,
    status: 'ready',
    notes: [batch.notes, `ปิดรอบ SB-only โดย ${actorName}`].filter(Boolean).join(' · ').slice(0, 500),
    updatedAt: now,
  });

  // ปิดพร้อมวางบิลแล้ว — อนุมัติอัตโนมัติ เพื่อกดสร้างใบวางบิลได้ทันที
  await approveTripBillingBatch(db, batchId, actor);

  return { closedMembers: closedReviews.length, periodEnd };
}

/** ชุดวางบิลเป็นรอบ standby-only ที่ปิดแล้วทุกคน — ไม่ต้องคิดค่า MOB ไป-กลับ */
export async function isStandbyOnlyClosedTripBatch(
  db: Firestore,
  memberMobCycleIds: readonly string[],
): Promise<boolean> {
  const ids = [...new Set(memberMobCycleIds.map((x) => String(x).trim()).filter(Boolean))];
  if (ids.length === 0) return false;
  for (const id of ids) {
    const snap = await getDoc(doc(db, REVIEW_COLLECTION, id));
    if (!snap.exists()) return false;
    const r = snap.data() as MobCycleBillingReview;
    if (!r.standbyOnlyClosed) return false;
  }
  return true;
}

export async function markTripBatchInvoiced(
  db: Firestore,
  batchId: string,
  commercialInvoiceId: string,
): Promise<void> {
  const now = Date.now();
  const ref = doc(db, BATCH_COLLECTION, batchId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const batch = snap.data() as TripBillingBatch;

  await updateDoc(ref, {
    status: 'invoiced',
    sourceCommercialInvoiceId: commercialInvoiceId,
    updatedAt: now,
  });

  for (const mobCycleId of batch.memberMobCycleIds ?? []) {
    await setDoc(
      doc(db, REVIEW_COLLECTION, mobCycleId),
      { status: 'invoiced', updatedAt: now },
      { merge: true },
    );
  }
}

/** ใบแจ้งหนี้ trip batch ยังใช้งานได้ (มีเอกสารและไม่ VOID) */
export async function isTripBatchCommercialInvoiceActive(
  db: Firestore,
  batch: Pick<TripBillingBatch, 'id' | 'sourceCommercialInvoiceId'>,
): Promise<boolean> {
  if (batch.sourceCommercialInvoiceId) {
    const snap = await getDoc(
      doc(db, 'commercial_invoices', batch.sourceCommercialInvoiceId),
    );
    if (snap.exists()) {
      const inv = snap.data() as CommercialInvoice;
      if (inv.status !== 'VOID' && inv.status !== 'REVISED') return true;
    }
  }
  const q = query(
    collection(db, 'commercial_invoices'),
    where('sourceTripBillingBatchId', '==', batch.id),
  );
  const snap = await getDocs(q);
  for (const d of snap.docs) {
    const inv = d.data() as CommercialInvoice;
    if (inv.status !== 'VOID' && inv.status !== 'REVISED') return true;
  }
  return false;
}

/** ปลดทุกชุด Trip ที่ผูกใบนี้ — รวมใบหลาย PO ที่ไม่มี sourceTripBillingBatchId */
export async function releaseTripBatchesLinkedToCommercialInvoice(
  db: Firestore,
  invoice: Pick<CommercialInvoice, 'id' | 'sourceTripBillingBatchId' | 'memberMobCycleIds'>,
): Promise<void> {
  const ids = new Set<string>();
  const direct = String(invoice.sourceTripBillingBatchId || '').trim();
  if (direct) ids.add(direct);
  try {
    const snap = await getDocs(
      query(collection(db, BATCH_COLLECTION), where('sourceCommercialInvoiceId', '==', invoice.id)),
    );
    for (const d of snap.docs) ids.add(d.id);
  } catch {
    /* index อาจยังไม่มี */
  }
  const invoiceId = String(invoice.id || '').trim();
  const now = Date.now();
  for (const cycleId of invoice.memberMobCycleIds ?? []) {
    const id = String(cycleId || '').trim();
    if (!id) continue;
    const reviewSnap = await getDoc(doc(db, REVIEW_COLLECTION, id));
    if (!reviewSnap.exists()) continue;
    const review = reviewSnap.data() as MobCycleBillingReview;
    const bid = String(review.tripBillingBatchId || '').trim();
    if (bid) ids.add(bid);
    if (
      invoiceId &&
      review.status === 'invoiced' &&
      String(review.sourceCommercialInvoiceId || '') === invoiceId
    ) {
      await setDoc(
        doc(db, REVIEW_COLLECTION, id),
        { status: 'approved', sourceCommercialInvoiceId: deleteField(), updatedAt: now },
        { merge: true },
      );
    }
  }
  for (const batchId of ids) {
    await releaseTripBillingBatchAfterInvoiceRemoved(db, batchId);
  }
}

/**
 * คืนสถานะชุดวางบิลเมื่อใบแจ้งหนี้ถูกยกเลิก/ลบ — ให้สร้าง invoice ใหม่ได้
 */
export async function releaseTripBillingBatchAfterInvoiceRemoved(
  db: Firestore,
  batchId: string,
): Promise<void> {
  const ref = doc(db, BATCH_COLLECTION, batchId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const batch = { id: snap.id, ...(snap.data() as object) } as TripBillingBatch;
  if (batch.status !== 'invoiced') return;

  const now = Date.now();
  await updateDoc(ref, {
    status: 'approved',
    sourceCommercialInvoiceId: deleteField(),
    updatedAt: now,
  });

  for (const mobCycleId of batch.memberMobCycleIds ?? []) {
    await setDoc(
      doc(db, REVIEW_COLLECTION, mobCycleId),
      { status: 'approved', sourceCommercialInvoiceId: deleteField(), updatedAt: now },
      { merge: true },
    );
  }
}

/**
 * ออกใบให้บางคนในชุด — ปิดเฉพาะรอบของคนที่เลือก
 * ทั้งชุดเป็น invoiced เมื่อทุกคนในชุดออกใบแล้ว
 */
export async function markTripMembersInvoiced(
  db: Firestore,
  batchId: string,
  workerIds: readonly string[],
  commercialInvoiceId: string,
): Promise<void> {
  const invoiceId = commercialInvoiceId.trim();
  if (!invoiceId) return;
  const ref = doc(db, BATCH_COLLECTION, batchId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const batch = { id: snap.id, ...(snap.data() as object) } as TripBillingBatch;
  const selected = new Set(workerIds.map((id) => String(id || '').trim()).filter(Boolean));
  const now = Date.now();
  let pending = 0;
  for (const mobCycleId of batch.memberMobCycleIds ?? []) {
    const id = String(mobCycleId || '').trim();
    if (!id) continue;
    const reviewSnap = await getDoc(doc(db, REVIEW_COLLECTION, id));
    if (!reviewSnap.exists()) {
      pending++;
      continue;
    }
    const review = reviewSnap.data() as MobCycleBillingReview;
    if (selected.has(String(review.workerId || '').trim()) && review.status !== 'void') {
      await setDoc(
        doc(db, REVIEW_COLLECTION, id),
        { status: 'invoiced', sourceCommercialInvoiceId: invoiceId, updatedAt: now },
        { merge: true },
      );
      continue;
    }
    if (review.status !== 'invoiced' && review.status !== 'void') pending++;
  }
  if (pending === 0) {
    await updateDoc(ref, {
      status: 'invoiced',
      sourceCommercialInvoiceId: invoiceId,
      updatedAt: now,
    });
  }
}

async function markFinishedTripSheetsReadyForBilling(
  db: Firestore,
  poId: string,
  workerId: string,
  monthEnd: string,
): Promise<number> {
  const start = `${shiftYearMonth(monthEnd.slice(0, 7), -18)}-01`;
  const snap = await getDocs(
    query(
      collection(db, 'daily_timesheets'),
      where('purchaseOrderId', '==', poId),
      where('date', '>=', start),
      where('date', '<=', monthEnd),
    ),
  );
  const mine = snap.docs.filter((d) => String((d.data() as DailyTimesheet).workerId || '') === workerId);
  const demobs = mine
    .map((d) => d.data() as DailyTimesheet)
    .filter((t) => t.eventType === 'demobilization_day')
    .map((t) => String(t.date || '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= monthEnd)
    .sort();
  if (demobs.length === 0) return 0;
  const lastDemob = demobs[demobs.length - 1]!;
  const ts = Date.now();
  let batch = writeBatch(db);
  let n = 0;
  let updated = 0;
  for (const d of mine) {
    const row = d.data() as DailyTimesheet;
    const ymd = String(row.date || '').slice(0, 10);
    if (ymd > lastDemob) continue;
    if (row.readyForBilling === true) continue;
    batch.update(d.ref, { readyForBilling: true, updatedAt: ts });
    updated++;
    n++;
    if (n >= 400) {
      await batch.commit();
      batch = writeBatch(db);
      n = 0;
    }
  }
  if (n > 0) await batch.commit();
  return updated;
}

async function attachFinishedWorkerToTripBatch(
  db: Firestore,
  args: {
    batchId: string;
    po: PurchaseOrder;
    waveId?: string;
    anchor: string;
    cycleId: string;
    workerId: string;
    workerName: string;
    periodStart: string;
    periodEnd: string;
    now: number;
  },
): Promise<void> {
  const ref = doc(db, BATCH_COLLECTION, args.batchId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(
      ref,
      sanitizeFirestorePayload({
        id: args.batchId,
        poId: args.po.id,
        contractId: args.po.contractId,
        customerId: args.po.customerId,
        waveId: args.waveId,
        tripAnchorStartDate: args.anchor,
        memberMobCycleIds: [args.cycleId],
        memberWorkerIds: [args.workerId],
        memberWorkerNames: [args.workerName || args.workerId],
        periodStart: args.periodStart,
        periodEnd: args.periodEnd,
        status: 'ready' as const,
        createdAt: args.now,
        updatedAt: args.now,
      }),
    );
    return;
  }
  const batch = snap.data() as TripBillingBatch;
  const workerIds = [...(batch.memberWorkerIds ?? [])];
  const cycleIds = [...(batch.memberMobCycleIds ?? [])];
  const names = [...(batch.memberWorkerNames ?? [])];
  const at = workerIds.indexOf(args.workerId);
  if (at >= 0) {
    cycleIds[at] = args.cycleId;
    names[at] = args.workerName || names[at] || args.workerId;
  } else {
    workerIds.push(args.workerId);
    cycleIds.push(args.cycleId);
    names.push(args.workerName || args.workerId);
  }
  const starts = [batch.periodStart, args.periodStart].filter(Boolean).sort();
  const ends = [batch.periodEnd, args.periodEnd].filter(Boolean).sort();
  const periodStart = starts[0] || args.periodStart;
  const periodEnd = ends[ends.length - 1] || args.periodEnd;
  await setDoc(
    ref,
    sanitizeFirestorePayload({
      memberMobCycleIds: cycleIds,
      memberWorkerIds: workerIds,
      memberWorkerNames: names,
      periodStart,
      periodEnd,
      updatedAt: args.now,
    }),
    { merge: true },
  );
}

/**
 * คนที่ demob บนตารางเวลาแล้วต้องมีรอบวางบิลของตัวเอง แม้จะจบไม่พร้อมคนอื่นในชุด
 * ถ้ารอบถูกปิดไปแล้วแต่ยังมีวันที่ไม่อยู่ในใบ ให้เปิดกลับมาเป็นรอวางบิล
 */
export async function ensureFinishedTripBillingReviews(
  db: Firestore,
  po: PurchaseOrder,
  yearMonth: string,
  workerIds: readonly string[],
  options?: { alreadySynced?: boolean },
): Promise<void> {
  const ids = [...new Set(workerIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (ids.length === 0 || !/^\d{4}-\d{2}$/.test(yearMonth)) return;
  if (!options?.alreadySynced) {
    await syncMobCycleBillingReviewsForPo(db, po);
  }
  const monthEnd = lastDayOfCalendarMonth(yearMonth);
  const start = `${shiftYearMonth(yearMonth, -18)}-01`;
  const [sheetSnap, invSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'daily_timesheets'),
        where('purchaseOrderId', '==', po.id),
        where('date', '>=', start),
        where('date', '<=', monthEnd),
      ),
    ),
    getDocs(query(collection(db, 'commercial_invoices'), where('poId', '==', po.id))),
  ]);
  const sheets = sheetSnap.docs.map((d) => {
    const data = d.data() as DailyTimesheet;
    return {
      id: d.id,
      workerId: String(data.workerId || ''),
      workerName: data.workerNameSnapshot,
      poId: po.id,
      date: String(data.date || ''),
      eventType: data.eventType,
      assignmentId: String(data.assignmentId || '').trim(),
      waveId: String(data.waveId || '').trim(),
      positionId: String(data.positionId || '').trim(),
    };
  });
  const invoices = invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as CommercialInvoice));
  const wanted = new Set(ids);
  const candidates = listFinishedTripCandidates({
    monthYm: yearMonth,
    sheets,
    invoices: coverageFromInvoiceDocs(invoices),
  }).filter((row) => wanted.has(row.workerId) && row.unbilledDates.length > 0);
  if (candidates.length === 0) return;

  const reviews = await loadMobCycleBillingReviewsForPo(db, po.id);
  const now = Date.now();
  for (const candidate of candidates) {
    const demob = candidate.demobYmd;
    const review =
      reviews.find(
        (row) =>
          row.workerId === candidate.workerId &&
          row.status !== 'void' &&
          String(row.tripEndDate || '').slice(0, 10) === demob,
      ) ||
      reviews.find(
        (row) =>
          row.workerId === candidate.workerId &&
          (row.status === 'open' || row.status === 'pending_billing' || row.status === 'approved') &&
          !String(row.tripEndDate || '').trim(),
      );
    const workerSheets = sheets.filter((row) => row.workerId === candidate.workerId);
    const demobSheet = [...workerSheets]
      .reverse()
      .find((row) => row.eventType === 'demobilization_day' && row.date.slice(0, 10) === demob);
    const assignmentId = String(
      demobSheet?.assignmentId || workerSheets.find((row) => row.assignmentId)?.assignmentId || '',
    ).trim();
    const waveId = String(demobSheet?.waveId || review?.waveId || '').trim();
    const positionId = String(demobSheet?.positionId || review?.positionId || '').trim();
    const demobCount = workerSheets.filter(
      (row) => row.eventType === 'demobilization_day' && row.date.slice(0, 10) <= demob,
    ).length;
    const anchor = String(review?.tripAnchorStartDate || review?.tripStartDate || candidate.tripStartYmd).slice(0, 10);
    const batchId =
      String(review?.tripBillingBatchId || '').trim() || tripBillingBatchDocId(po.id, waveId || undefined, anchor);
    const generatedCycleId = (
      assignmentId
        ? buildMobCycleDocId(assignmentId, Math.max(1, demobCount))
        : `sheet_${po.id}_${candidate.workerId}_c${Math.max(1, demobCount)}`
    )
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 140);
    const reviewDocId = review?.id || generatedCycleId;
    const cycleId = reviewDocId;
    const end = String(review?.tripEndDate || '').slice(0, 10);
    const usable =
      !!review &&
      review.status !== 'invoiced' &&
      review.status !== 'open' &&
      !!String(review.tripBillingBatchId || '').trim() &&
      end === demob;
    if (!usable) {
      await setDoc(
        doc(db, REVIEW_COLLECTION, reviewDocId),
        sanitizeFirestorePayload({
          id: reviewDocId,
          mobCycleId: cycleId,
          ...(assignmentId ? { assignmentId } : {}),
          workerId: candidate.workerId,
          workerNameSnapshot: review?.workerNameSnapshot || candidate.workerName,
          poId: po.id,
          contractId: po.contractId,
          customerId: po.customerId,
          ...(waveId ? { waveId } : {}),
          ...(positionId ? { positionId } : {}),
          tripAnchorStartDate: anchor,
          tripStartDate: String(review?.tripStartDate || candidate.tripStartYmd).slice(0, 10),
          tripEndDate: end || demob,
          status: 'pending_billing' as const,
          tripBillingBatchId: batchId,
          updatedAt: now,
          ...(review ? {} : { createdAt: now }),
        }),
        { merge: true },
      );
      if (review?.sourceCommercialInvoiceId) {
        await setDoc(
          doc(db, REVIEW_COLLECTION, review.id),
          { sourceCommercialInvoiceId: deleteField(), updatedAt: now },
          { merge: true },
        );
      }
    }
    await attachFinishedWorkerToTripBatch(db, {
      batchId,
      po,
      waveId: waveId || undefined,
      anchor,
      cycleId,
      workerId: candidate.workerId,
      workerName: review?.workerNameSnapshot || candidate.workerName,
      periodStart: candidate.tripStartYmd,
      periodEnd: demob,
      now,
    });
  }
}

/**
 * ส่งคนที่ demob แล้วออกวางบิล โดยไม่รอคนอื่นในชุดเดียวกัน
 * ใช้ได้ทั้งเดือนที่ demob และเดือนถัดไปถ้ายังไม่ออกใบ
 */
export async function releaseFinishedTripWorkersForBilling(
  db: Firestore,
  po: PurchaseOrder,
  yearMonth: string,
  workerIds: string[],
  options?: { allowNone?: boolean },
): Promise<{ released: number }> {
  const allow = [...new Set(workerIds.map((id) => id.trim()).filter(Boolean))];
  if (allow.length === 0) throw new Error('ไม่ได้เลือกคนงาน');
  const monthEnd = lastDayOfCalendarMonth(yearMonth);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monthEnd)) throw new Error('เดือนไม่ถูกต้อง');

  await syncMobCycleBillingReviewsForPo(db, po);
  const reviews = await loadMobCycleBillingReviewsForPo(db, po.id);
  const now = Date.now();
  let released = 0;
  const cycleIds: string[] = [];

  for (const workerId of allow) {
    const finished = reviews.filter((r) => {
      if (r.workerId !== workerId || r.status === 'void' || r.status === 'invoiced') return false;
      const end = String(r.tripEndDate || '').slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(end) && end <= monthEnd;
    });
    for (const r of finished) {
      const cycleId = String(r.mobCycleId || r.id || '').trim();
      if (cycleId) cycleIds.push(cycleId);
      await setDoc(
        doc(db, REVIEW_COLLECTION, r.id),
        { status: 'approved', updatedAt: now },
        { merge: true },
      );
    }
    const flagged = await markFinishedTripSheetsReadyForBilling(db, po.id, workerId, monthEnd);
    if (finished.length > 0 || flagged > 0) released++;
  }

  if (cycleIds.length > 0) {
    await markTimesheetsReadyForBillingByMobCycles(db, cycleIds);
  }
  if (released === 0 && !options?.allowNone) {
    throw new Error('คนที่เลือกยังไม่ demob ในเดือนนี้ หรือออกบิลครบแล้ว');
  }
  return { released };
}
