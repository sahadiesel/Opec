'use client';

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  Assignment,
  DailyTimesheet,
  MobCycleBillingReview,
  MobCycleBillingReviewStatus,
  PurchaseOrder,
  TripBillingBatch,
  TripBillingBatchStatus,
} from '@/lib/types';
import { buildMobCycleDocId } from '@/lib/ops/mob-cycle-ids';
import { sanitizeFirestorePayload } from '@/lib/utils';

const REVIEW_COLLECTION = 'mob_cycle_billing_reviews';
const BATCH_COLLECTION = 'trip_billing_batches';

function chunk<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** คีย์จัดกลุ่ม batch — คนที่ M1 วันเดียวกัน + PO + wave → invoice เดียว */
export function tripBillingBatchDocId(
  poId: string,
  waveId: string | undefined,
  tripAnchorStartDate: string,
): string {
  const w = (waveId || '_all').replace(/[^a-zA-Z0-9_-]/g, '_');
  const d = tripAnchorStartDate.replace(/[^0-9-]/g, '');
  return `${poId}__${w}__${d}`.slice(0, 150);
}

function yearMonthsBetween(startYmd: string, endYmd: string): string[] {
  const out = new Set<string>();
  const s = startYmd.slice(0, 7);
  const e = endYmd.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(s) || !/^\d{4}-\d{2}$/.test(e)) return s ? [s] : [];
  let [y, m] = s.split('-').map(Number);
  const [ey, em] = e.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.add(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return [...out];
}

function resolveMobCycleId(a: Assignment, cycleNumber?: number): string {
  const n = cycleNumber ?? a.mobCycleNumber ?? 1;
  if (cycleNumber == null) {
    const explicit = String(a.mobCycleId || '').trim();
    if (explicit) return explicit;
  }
  return buildMobCycleDocId(a.id, n);
}

function parseCycleNumberFromMobCycleId(mobCycleId: string): number | null {
  const m = String(mobCycleId || '').match(/_c(\d+)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

function deriveReviewStatus(
  tripEndDate: string | undefined,
  existing?: MobCycleBillingReviewStatus,
): MobCycleBillingReviewStatus {
  if (existing === 'invoiced' || existing === 'void') return existing;
  if (existing === 'approved') return 'approved';
  if (tripEndDate) return 'pending_billing';
  return 'open';
}

function deriveBatchStatus(
  reviews: MobCycleBillingReview[],
  existing?: TripBillingBatchStatus,
): TripBillingBatchStatus {
  if (existing === 'invoiced' || existing === 'void') return existing;
  if (existing === 'approved') return 'approved';
  if (existing === 'pending_manager') return 'pending_manager';

  const active = reviews.filter((r) => r.status !== 'void' && r.status !== 'invoiced');
  if (active.length === 0) return existing ?? 'draft';
  const allReady = active.every((r) => r.status === 'pending_billing' || r.status === 'approved');
  return allReady ? 'ready' : 'draft';
}

/** โหลด timesheet ทั้งหมดของ assignment — PO Daily Board มักไม่ใส่ mobCycleId */
async function loadTimesheetsForAssignment(
  db: Firestore,
  assignmentId: string,
): Promise<DailyTimesheet[]> {
  const snap = await getDocs(
    query(collection(db, 'daily_timesheets'), where('assignmentId', '==', assignmentId)),
  );
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as DailyTimesheet));
}

function isTripActivityTimesheet(ts: DailyTimesheet): boolean {
  const et = String(ts.eventType || '');
  return (
    et === 'mobilization_day' ||
    et === 'demobilization_day' ||
    et === 'work_day' ||
    et === 'standby_day' ||
    et === 'brief_day'
  );
}

/** รอบนี้มีแต่ standby — ไม่มี M1 / วันทำงาน / D1 (ใช้ปิดวางบิลได้โดยไม่รอ demob) */
export function isStandbyOnlyActivityTimesheets(timesheets: readonly DailyTimesheet[]): boolean {
  const activity = timesheets.filter(isTripActivityTimesheet);
  if (activity.length === 0) return false;
  return activity.every((t) => t.eventType === 'standby_day');
}

function lastStandbyDateYmd(timesheets: readonly DailyTimesheet[]): string | undefined {
  const days = timesheets
    .filter((t) => t.eventType === 'standby_day')
    .map((t) => String(t.date || '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return days.length ? days[days.length - 1] : undefined;
}

function listDemobDatesYmd(allTimesheets: DailyTimesheet[]): string[] {
  return allTimesheets
    .filter((t) => t.eventType === 'demobilization_day')
    .map((t) => String(t.date || '').slice(0, 10))
    .filter(Boolean)
    .sort();
}

function nextCalendarDayYmd(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * วันปิดรอบ mobilization — D1 ติดกันหลายวัน = trip เดียว (ใช้วันสุดท้ายของชุด)
 */
function listDemobCycleEndDates(allTimesheets: DailyTimesheet[]): string[] {
  const d1Dates = listDemobDatesYmd(allTimesheets);
  if (d1Dates.length === 0) return [];
  const ends: string[] = [];
  let groupLast = d1Dates[0]!;
  for (let i = 1; i < d1Dates.length; i += 1) {
    const curr = d1Dates[i]!;
    if (curr === nextCalendarDayYmd(groupLast)) {
      groupLast = curr;
    } else {
      ends.push(groupLast);
      groupLast = curr;
    }
  }
  ends.push(groupLast);
  return ends;
}

type MobCycleSegment = {
  cycleNumber: number;
  timesheets: DailyTimesheet[];
};

/**
 * แบ่งรอบ mobilization ตาม D1 เท่านั้น — M1 หลายวันติดกัน = trip เดียว
 * ไม่ใช้ mobCycleId บน timesheet (มัก tag ผิดเมื่อ M1 2 วัน)
 */
function deriveMobCycleSegments(allTimesheets: DailyTimesheet[]): MobCycleSegment[] {
  const activity = [...allTimesheets]
    .filter((t) => {
      const d = String(t.date || '').slice(0, 10);
      return d && isTripActivityTimesheet(t);
    })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  if (activity.length === 0) return [];

  const cycleEndDates = listDemobCycleEndDates(allTimesheets);
  if (cycleEndDates.length === 0) {
    return [{ cycleNumber: 1, timesheets: activity }];
  }

  const segments: MobCycleSegment[] = [];
  for (let ci = 0; ci < cycleEndDates.length; ci += 1) {
    const endDate = cycleEndDates[ci]!;
    const prevEnd = ci > 0 ? cycleEndDates[ci - 1]! : undefined;
    const seg = activity.filter((ts) => {
      const d = String(ts.date || '').slice(0, 10);
      if (!prevEnd) return d <= endDate;
      return d > prevEnd && d <= endDate;
    });
    if (seg.length > 0) segments.push({ cycleNumber: ci + 1, timesheets: seg });
  }

  const lastEnd = cycleEndDates[cycleEndDates.length - 1]!;
  const open = activity.filter((ts) => String(ts.date || '').slice(0, 10) > lastEnd);
  if (open.length > 0) {
    segments.push({ cycleNumber: cycleEndDates.length + 1, timesheets: open });
  }

  return segments;
}

/** แยก timesheet ตามรอบ mobilization — อิง D1 เป็นขอบเขตรอบ */
function filterTimesheetsForCycle(
  allTimesheets: DailyTimesheet[],
  _assignment: Assignment,
  cycleNumber: number,
): DailyTimesheet[] {
  const seg = deriveMobCycleSegments(allTimesheets).find((s) => s.cycleNumber === cycleNumber);
  return seg?.timesheets ?? [];
}

/**
 * Timesheet ในรอบ mobilization ตาม segment (D1 boundaries) — ใช้ trip billing ให้ตรงตารางรายเดือน
 * ไม่ดึงทั้ง assignment ตามช่วงวันที่ (กัน work_day auto เติมช่องว่างเกิน)
 */
export async function loadTimesheetsForMobCycleBilling(
  db: Firestore,
  review: MobCycleBillingReview,
  options?: { windowStartYmd?: string; windowEndYmd?: string },
): Promise<DailyTimesheet[]> {
  const assignmentId = String(review.assignmentId || '').trim();
  const all = assignmentId ? await loadTimesheetsForAssignment(db, assignmentId) : [];
  const cycleNum = parseCycleNumberFromMobCycleId(review.mobCycleId);
  const start = String(review.tripStartDate || '').slice(0, 10);
  const end = String(review.tripEndDate || review.tripStartDate || start).slice(0, 10);

  let segmented: DailyTimesheet[];
  if (cycleNum != null) {
    segmented = filterTimesheetsForCycle(
      all,
      { id: assignmentId } as Assignment,
      cycleNum,
    );
  } else {
    segmented = all.filter((t) => {
      const d = String(t.date || '').slice(0, 10);
      return d && d >= start && d <= end;
    });
  }

  const byId = new Map<string, DailyTimesheet>();
  for (const ts of segmented) byId.set(ts.id, ts);

  const taggedSnap = await getDocs(
    query(collection(db, 'daily_timesheets'), where('mobCycleId', '==', review.mobCycleId)),
  );
  for (const d of taggedSnap.docs) {
    if (!byId.has(d.id)) {
      byId.set(d.id, { id: d.id, ...(d.data() as object) } as DailyTimesheet);
    }
  }

  /**
   * ใบงาน PO Active มักไม่มี mobCycleId และอาจอยู่นอกรอบ D1 ที่ derive ผิด
   * — รวมวันในหน้าต่างวางบิลของ assignment นี้ด้วย (W/OT ตามตารางรายเดือน)
   */
  const windowStart = String(options?.windowStartYmd || start).slice(0, 10);
  const windowEnd = String(options?.windowEndYmd || end).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(windowStart) && /^\d{4}-\d{2}-\d{2}$/.test(windowEnd)) {
    for (const ts of all) {
      const d = String(ts.date || '').slice(0, 10);
      if (!d || d < windowStart || d > windowEnd) continue;
      if (!isTripActivityTimesheet(ts) && ts.readyForBilling !== true && ts.status !== 'LOCKED') {
        continue;
      }
      byId.set(ts.id, ts);
    }
    const poId = String(review.poId || '').trim();
    const workerId = String(review.workerId || '').trim();
    if (poId && workerId) {
      const poSnap = await getDocs(
        query(
          collection(db, 'daily_timesheets'),
          where('purchaseOrderId', '==', poId),
          where('date', '>=', windowStart),
          where('date', '<=', windowEnd),
        ),
      );
      for (const d of poSnap.docs) {
        if (byId.has(d.id)) continue;
        const ts = { id: d.id, ...(d.data() as object) } as DailyTimesheet;
        if (String(ts.workerId || '').trim() !== workerId) continue;
        if (!isTripActivityTimesheet(ts) && ts.readyForBilling !== true && ts.status !== 'LOCKED') continue;
        byId.set(d.id, ts);
      }
    }
  }

  return [...byId.values()];
}

function listCycleNumbersToSync(
  assignment: Assignment,
  allTimesheets: DailyTimesheet[],
  existingReviews: MobCycleBillingReview[],
): number[] {
  const cycles = new Set<number>();
  for (const seg of deriveMobCycleSegments(allTimesheets)) {
    cycles.add(seg.cycleNumber);
  }

  for (const r of existingReviews) {
    if (r.assignmentId !== assignment.id || r.status !== 'invoiced') continue;
    const fromReview = parseCycleNumberFromMobCycleId(r.mobCycleId);
    if (fromReview) cycles.add(fromReview);
  }

  if (cycles.size === 0 && allTimesheets.some(isTripActivityTimesheet)) cycles.add(1);

  return [...cycles].sort((a, b) => a - b);
}

function buildReviewFromTimesheets(
  assignment: Assignment,
  po: PurchaseOrder,
  mobCycleId: string,
  timesheets: DailyTimesheet[],
  existing: MobCycleBillingReview | undefined,
  now: number,
): MobCycleBillingReview | null {
  const mobDays = timesheets
    .filter((t) => t.eventType === 'mobilization_day')
    .map((t) => String(t.date || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  const demobDays = timesheets
    .filter((t) => t.eventType === 'demobilization_day')
    .map((t) => String(t.date || '').slice(0, 10))
    .filter(Boolean)
    .sort();

  let tripAnchorStartDate = mobDays[0] || '';

  // รอบที่ไม่มี M1 — ใช้วันทำงานแรก ไม่ใช้ standby รอ remob (จะดึงงวดไปวันก่อน M1)
  if (!tripAnchorStartDate) {
    tripAnchorStartDate =
      timesheets
        .filter((t) => t.eventType === 'work_day')
        .map((t) => String(t.date || '').slice(0, 10))
        .filter(Boolean)
        .sort()[0] || '';
  }
  if (!tripAnchorStartDate) {
    tripAnchorStartDate =
      timesheets
        .filter((t) => t.poActiveAutoDaily !== true)
        .map((t) => String(t.date || '').slice(0, 10))
        .filter(Boolean)
        .sort()[0] || '';
  }

  if (!tripAnchorStartDate) {
    tripAnchorStartDate =
      String(assignment.mobStandbyDate || '').slice(0, 10) ||
      String(assignment.mobWorkingStartDate || '').slice(0, 10) ||
      String(assignment.startDate || '').slice(0, 10);
  }
  if (!tripAnchorStartDate) return null;

  const tripStartDate = tripAnchorStartDate;
  let tripEndDate = demobDays.length ? demobDays[demobDays.length - 1] : undefined;
  if (
    !tripEndDate &&
    existing?.tripEndDate &&
    (existing.status === 'pending_billing' || existing.status === 'approved')
  ) {
    tripEndDate = String(existing.tripEndDate).slice(0, 10);
  }

  const standbyOnly = isStandbyOnlyActivityTimesheets(timesheets);
  const keepStandbyOnlyClose =
    !!existing?.standbyOnlyClosed &&
    standbyOnly &&
    demobDays.length === 0 &&
    !!String(existing.tripEndDate || '').trim();

  if (!tripEndDate && keepStandbyOnlyClose) {
    tripEndDate = String(existing!.tripEndDate).slice(0, 10);
  }

  const spansYearMonths =
    tripEndDate != null
      ? yearMonthsBetween(tripStartDate, tripEndDate)
      : yearMonthsBetween(tripStartDate, tripStartDate);

  const status = deriveReviewStatus(tripEndDate, existing?.status);
  const batchId = tripBillingBatchDocId(po.id, assignment.waveId, tripAnchorStartDate);

  const demobTs = timesheets.find((t) => t.eventType === 'demobilization_day');
  const positionId = String(assignment.positionId || '').trim();

  return sanitizeFirestorePayload({
    id: mobCycleId,
    mobCycleId,
    assignmentId: assignment.id,
    workerId: assignment.workerId,
    workerNameSnapshot: String(assignment.workerName || assignment.workerId),
    poId: po.id,
    contractId: po.contractId,
    customerId: po.customerId,
    waveId: assignment.waveId,
    ...(positionId ? { positionId } : {}),
    tripAnchorStartDate,
    tripStartDate,
    tripEndDate,
    spansYearMonths,
    status,
    tripBillingBatchId: batchId,
    demobilizationTimesheetId: demobTs?.id,
    standbyOnlyClosed: keepStandbyOnlyClose ? true : false,
    ...(keepStandbyOnlyClose
      ? {
          standbyOnlyClosedAt: existing?.standbyOnlyClosedAt,
          standbyOnlyClosedByName: existing?.standbyOnlyClosedByName,
        }
      : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }) as MobCycleBillingReview;
}

function assignmentAnchorYmd(assignment: Assignment): string {
  const raw = String(
    assignment.mobStandbyDate || assignment.mobWorkingStartDate || assignment.startDate || assignment.assignedDate || '',
  ).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function nextDifferentAssignmentStart(ordered: readonly Assignment[], index: number): string {
  const current = assignmentAnchorYmd(ordered[index]!);
  for (let i = index + 1; i < ordered.length; i += 1) {
    const start = assignmentAnchorYmd(ordered[i]!);
    if (start && start !== current) return start;
  }
  return '';
}

/**
 * วัน demob บนตารางเวลาของ PO อาจชี้ assignment เก่าที่ไม่มีแล้ว
 * รวมแถวของคนนี้เข้าใบมอบหมายที่ยังอยู่ เพื่อปิดรอบของคนนั้นได้โดยไม่ต้อง demob พร้อมคนอื่น
 */
export function timesheetsForAssignmentCycle(
  assignment: Assignment,
  sameWorkerAssignments: readonly Assignment[],
  assignmentSheets: readonly DailyTimesheet[],
  poWorkerSheets: readonly DailyTimesheet[],
): DailyTimesheet[] {
  const workerId = String(assignment.workerId || '').trim();
  const ordered = [...sameWorkerAssignments].sort(
    (a, b) => assignmentAnchorYmd(a).localeCompare(assignmentAnchorYmd(b)) || a.id.localeCompare(b.id),
  );
  const index = ordered.findIndex((row) => row.id === assignment.id);
  const start = assignmentAnchorYmd(assignment);
  const nextStart = index >= 0 ? nextDifferentAssignmentStart(ordered, index) : '';
  const liveIds = new Set(ordered.map((row) => row.id));
  const byId = new Map<string, DailyTimesheet>();
  for (const ts of assignmentSheets) {
    if (ts.id) byId.set(ts.id, ts);
  }
  for (const ts of poWorkerSheets) {
    if (!ts.id || byId.has(ts.id)) continue;
    if (workerId && String(ts.workerId || '').trim() !== workerId) continue;
    const linkedId = String(ts.assignmentId || '').trim();
    if (linkedId && liveIds.has(linkedId) && linkedId !== assignment.id) continue;
    const ymd = String(ts.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
    if (start && ymd < start && index !== 0) continue;
    if (nextStart && ymd >= nextStart) continue;
    byId.set(ts.id, ts);
  }
  return [...byId.values()];
}

async function loadPoTimesheetsForBillingSync(db: Firestore, poId: string): Promise<DailyTimesheet[]> {
  const snap = await getDocs(
    query(
      collection(db, 'daily_timesheets'),
      where('purchaseOrderId', '==', poId),
      where('date', '>=', '2020-01-01'),
      where('date', '<=', '2099-12-31'),
    ),
  );
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as DailyTimesheet));
}

async function relinkClaimedTimesheets(
  db: Firestore,
  assignmentId: string,
  sheets: readonly DailyTimesheet[],
): Promise<void> {
  const todo = sheets.filter((ts) => ts.id && String(ts.assignmentId || '').trim() !== assignmentId);
  if (todo.length === 0) return;
  const tsNow = Date.now();
  let batch = writeBatch(db);
  let n = 0;
  for (const ts of todo) {
    batch.update(doc(db, 'daily_timesheets', ts.id), { assignmentId, updatedAt: tsNow });
    n += 1;
    if (n >= 400) {
      await batch.commit();
      batch = writeBatch(db);
      n = 0;
    }
  }
  if (n > 0) await batch.commit();
}

/** ซิงก์ review ต่อ mobilization ใต้ PO — อ่านจาก timesheets + assignment */
export async function syncMobCycleBillingReviewsForPo(
  db: Firestore,
  po: PurchaseOrder,
): Promise<{ reviews: MobCycleBillingReview[]; batches: TripBillingBatch[] }> {
  const now = Date.now();
  const mobSnap = await getDocs(query(collection(db, 'mobilizations'), where('poId', '==', po.id)));

  const existingReviewSnaps = await getDocs(
    query(collection(db, REVIEW_COLLECTION), where('poId', '==', po.id)),
  );
  const existingByMob = new Map<string, MobCycleBillingReview>();
  const existingForPo: MobCycleBillingReview[] = [];
  for (const d of existingReviewSnaps.docs) {
    const review = { id: d.id, ...(d.data() as object) } as MobCycleBillingReview;
    existingByMob.set(d.id, review);
    existingForPo.push(review);
  }

  const reviews: MobCycleBillingReview[] = [];
  const poSheets = await loadPoTimesheetsForBillingSync(db, po.id);
  const assignments = mobSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as Assignment));
  const knownAssignmentIds = new Set(assignments.map((row) => row.id));
  for (const ts of poSheets) {
    const assignmentId = String(ts.assignmentId || '').trim();
    if (!assignmentId || knownAssignmentIds.has(assignmentId)) continue;
    knownAssignmentIds.add(assignmentId);
    const assignmentSnap = await getDoc(doc(db, 'mobilizations', assignmentId));
    if (!assignmentSnap.exists()) continue;
    assignments.push({ id: assignmentSnap.id, ...(assignmentSnap.data() as object) } as Assignment);
  }
  const assignmentsByWorker = new Map<string, Assignment[]>();
  for (const assignment of assignments) {
    const workerId = String(assignment.workerId || '').trim();
    const list = assignmentsByWorker.get(workerId) ?? [];
    list.push(assignment);
    assignmentsByWorker.set(workerId, list);
  }
  const poSheetsByWorker = new Map<string, DailyTimesheet[]>();
  for (const ts of poSheets) {
    const workerId = String(ts.workerId || '').trim();
    if (!workerId) continue;
    const list = poSheetsByWorker.get(workerId) ?? [];
    list.push(ts);
    poSheetsByWorker.set(workerId, list);
  }

  for (const assignment of assignments) {
    const workerId = String(assignment.workerId || '').trim();
    const ownRaw = await loadTimesheetsForAssignment(db, assignment.id);
    const ownSheets =
      String(assignment.poId || '') === po.id
        ? ownRaw
        : ownRaw.filter((ts) => {
            const sheetPo = String(ts.purchaseOrderId || '').trim();
            return !sheetPo || sheetPo === po.id;
          });
    const allTimesheets = timesheetsForAssignmentCycle(
      assignment,
      assignmentsByWorker.get(workerId) ?? [assignment],
      ownSheets,
      poSheetsByWorker.get(workerId) ?? [],
    );
    await relinkClaimedTimesheets(db, assignment.id, allTimesheets);
    const assignmentReviews = existingForPo.filter((r) => r.assignmentId === assignment.id);
    const cycleNumbers = listCycleNumbersToSync(assignment, allTimesheets, assignmentReviews);
    const syncedForAssignment = new Set<string>();

    for (const cycleNumber of cycleNumbers) {
      const mobCycleId = resolveMobCycleId(assignment, cycleNumber);
      const timesheets = filterTimesheetsForCycle(allTimesheets, assignment, cycleNumber);
      const existing = existingByMob.get(mobCycleId);
      const review = buildReviewFromTimesheets(
        assignment,
        po,
        mobCycleId,
        timesheets,
        existing,
        now,
      );
      if (!review) {
        if (existing?.status === 'invoiced') {
          reviews.push(existing);
          syncedForAssignment.add(existing.id);
        }
        continue;
      }
      await setDoc(
        doc(db, REVIEW_COLLECTION, review.id),
        sanitizeFirestorePayload(review as unknown as Record<string, unknown>),
        { merge: true },
      );
      syncedForAssignment.add(review.id);
      reviews.push(review);
    }

    for (const stale of assignmentReviews) {
      if (syncedForAssignment.has(stale.id)) continue;
      if (stale.status === 'invoiced' || stale.status === 'void') continue;
      const staleEnd = String(stale.tripEndDate || '').slice(0, 10);
      const staleSheets = poSheetsByWorker.get(String(stale.workerId || '').trim()) ?? [];
      const demobStillOnTimesheet = staleSheets.some(
        (ts) => ts.eventType === 'demobilization_day' && String(ts.date || '').slice(0, 10) === staleEnd,
      );
      if (
        demobStillOnTimesheet &&
        (stale.status === 'pending_billing' || stale.status === 'approved')
      ) {
        reviews.push(stale);
        continue;
      }
      await setDoc(
        doc(db, REVIEW_COLLECTION, stale.id),
        sanitizeFirestorePayload({ status: 'void' as const, updatedAt: now }),
        { merge: true },
      );
    }
  }

  const batches = await syncTripBillingBatchesForPo(db, po, reviews, now);
  return { reviews, batches };
}

/** คนเดียวในชุดวางบิล — เก็บรอบที่มี D1 / จบแล้วก่อน แล้วค่อยเลือกรอบที่ M1 เริ่มเร็วสุด */
function dedupeBatchMembersByWorker(
  members: MobCycleBillingReview[],
): MobCycleBillingReview[] {
  const byWorker = new Map<string, MobCycleBillingReview>();
  for (const m of members) {
    const wid = String(m.workerId || '').trim();
    if (!wid) continue;
    const prev = byWorker.get(wid);
    if (!prev) {
      byWorker.set(wid, m);
      continue;
    }
    const prevDone = !!prev.tripEndDate;
    const currDone = !!m.tripEndDate;
    if (currDone && !prevDone) {
      byWorker.set(wid, m);
      continue;
    }
    if (prevDone && !currDone) continue;
    if (m.tripAnchorStartDate < prev.tripAnchorStartDate) {
      byWorker.set(wid, m);
    }
  }
  return [...byWorker.values()];
}

async function syncTripBillingBatchesForPo(
  db: Firestore,
  po: PurchaseOrder,
  reviews: MobCycleBillingReview[],
  now: number,
): Promise<TripBillingBatch[]> {
  const byBatch = new Map<string, MobCycleBillingReview[]>();
  for (const r of reviews) {
    if (r.status === 'void') continue;
    const key = r.tripBillingBatchId || tripBillingBatchDocId(po.id, r.waveId, r.tripAnchorStartDate);
    const list = byBatch.get(key) ?? [];
    list.push(r);
    byBatch.set(key, list);
  }

  const existingBatchSnaps = await getDocs(
    query(collection(db, BATCH_COLLECTION), where('poId', '==', po.id)),
  );
  const existingById = new Map<string, TripBillingBatch>();
  for (const d of existingBatchSnaps.docs) {
    existingById.set(d.id, { id: d.id, ...(d.data() as object) } as TripBillingBatch);
  }

  const batches: TripBillingBatch[] = [];

  for (const [batchId, rawMembers] of byBatch) {
    const members = dedupeBatchMembersByWorker(rawMembers);
    const anchor = members.reduce(
      (min, m) => (m.tripAnchorStartDate < min ? m.tripAnchorStartDate : min),
      members[0]?.tripAnchorStartDate ?? '',
    );
    const waveId = members[0]?.waveId;
    const periodStart = members.reduce(
      (min, m) => (m.tripStartDate < min ? m.tripStartDate : min),
      members[0]?.tripStartDate ?? anchor,
    );
    const ended = members.filter((m) => m.tripEndDate);
    const periodEnd =
      ended.length > 0
        ? ended.reduce(
            (max, m) => ((m.tripEndDate ?? '') > max ? (m.tripEndDate as string) : max),
            ended[0]!.tripEndDate!,
          )
        : undefined;

    const existingRaw = existingById.get(batchId);
    let existing = existingRaw;
    if (existing?.status === 'invoiced') {
      const { isTripBatchCommercialInvoiceActive, releaseTripBillingBatchAfterInvoiceRemoved } =
        await import('@/lib/services/trip-billing-service');
      const stillActive = await isTripBatchCommercialInvoiceActive(db, existing);
      if (!stillActive) {
        await releaseTripBillingBatchAfterInvoiceRemoved(db, existing.id);
        existing = {
          ...existing,
          status: 'approved',
          sourceCommercialInvoiceId: undefined,
        };
      }
    }

    const status = deriveBatchStatus(members, existing?.status);

    const batch: TripBillingBatch = {
      id: batchId,
      poId: po.id,
      contractId: po.contractId,
      customerId: po.customerId,
      waveId,
      tripAnchorStartDate: anchor,
      memberMobCycleIds: members.map((m) => m.mobCycleId),
      memberWorkerIds: members.map((m) => m.workerId),
      memberWorkerNames: members.map((m) => m.workerNameSnapshot),
      periodStart,
      periodEnd,
      status,
      sourceCommercialInvoiceId:
        status === 'invoiced' ? existing?.sourceCommercialInvoiceId : undefined,
      submittedAt: existing?.submittedAt,
      reviewedAt: existing?.reviewedAt,
      reviewedByUserId: existing?.reviewedByUserId,
      reviewedByName: existing?.reviewedByName,
      notes: existing?.notes,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await setDoc(
      doc(db, BATCH_COLLECTION, batch.id),
      sanitizeFirestorePayload(batch as unknown as Record<string, unknown>),
      { merge: true },
    );
    batches.push(batch);
  }

  const activeBatchIds = new Set(batches.map((b) => b.id));
  for (const [id, existing] of existingById) {
    if (activeBatchIds.has(id)) continue;
    if (existing.status === 'invoiced' || existing.status === 'void') continue;
    await setDoc(
      doc(db, BATCH_COLLECTION, id),
      sanitizeFirestorePayload({ status: 'void' as const, updatedAt: now }),
      { merge: true },
    );
  }

  return batches;
}

/** โหลด batch ทั้งหมดของ PO (หลังซิงก์หรือ refresh) */
export async function loadTripBillingBatchesForPo(
  db: Firestore,
  poId: string,
): Promise<TripBillingBatch[]> {
  const snap = await getDocs(query(collection(db, BATCH_COLLECTION), where('poId', '==', poId)));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as object) } as TripBillingBatch))
    .sort((a, b) => b.tripAnchorStartDate.localeCompare(a.tripAnchorStartDate));
}

export async function loadMobCycleBillingReviewsForPo(
  db: Firestore,
  poId: string,
): Promise<MobCycleBillingReview[]> {
  const snap = await getDocs(query(collection(db, REVIEW_COLLECTION), where('poId', '==', poId)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as MobCycleBillingReview));
}

async function markAssignmentTimesheetsReadyForBilling(
  db: Firestore,
  review: MobCycleBillingReview,
  ts: number,
  seenIds: Set<string>,
): Promise<number> {
  const { writeBatch } = await import('firebase/firestore');
  const start = review.tripStartDate;
  const end = review.tripEndDate || review.tripStartDate;
  if (!review.assignmentId || !start) return 0;

  const snap = await getDocs(
    query(
      collection(db, 'daily_timesheets'),
      where('assignmentId', '==', review.assignmentId),
      where('date', '>=', start),
      where('date', '<=', end),
    ),
  );

  let updated = 0;
  let batch = writeBatch(db);
  let n = 0;
  for (const d of snap.docs) {
    if (seenIds.has(d.id)) continue;
    batch.update(d.ref, { readyForBilling: true, updatedAt: ts });
    seenIds.add(d.id);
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

/** ตั้ง readyForBilling ให้ timesheet ใน mob cycles (หลังอนุมัติ batch) */
export async function markTimesheetsReadyForBillingByMobCycles(
  db: Firestore,
  mobCycleIds: readonly string[],
): Promise<{ updated: number }> {
  const ids = [...new Set(mobCycleIds.map((x) => String(x).trim()).filter(Boolean))];
  if (ids.length === 0) return { updated: 0 };

  const { writeBatch } = await import('firebase/firestore');
  let updated = 0;
  const ts = Date.now();
  const seenIds = new Set<string>();

  for (const chunkIds of chunk(ids, 10)) {
    const snap = await getDocs(
      query(collection(db, 'daily_timesheets'), where('mobCycleId', 'in', chunkIds)),
    );
    let batch = writeBatch(db);
    let n = 0;
    for (const d of snap.docs) {
      if (seenIds.has(d.id)) continue;
      batch.update(d.ref, { readyForBilling: true, updatedAt: ts });
      seenIds.add(d.id);
      updated++;
      n++;
      if (n >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        n = 0;
      }
    }
    if (n > 0) await batch.commit();
  }

  for (const mobCycleId of ids) {
    const reviewSnap = await getDoc(doc(db, REVIEW_COLLECTION, mobCycleId));
    if (!reviewSnap.exists()) continue;
    const review = { id: reviewSnap.id, ...(reviewSnap.data() as object) } as MobCycleBillingReview;
    updated += await markAssignmentTimesheetsReadyForBilling(db, review, ts, seenIds);
  }

  return { updated };
}
