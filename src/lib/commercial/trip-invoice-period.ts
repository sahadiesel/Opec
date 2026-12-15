import { coerceToGregorianYmd, formatStoredDateThaiBE } from '@/lib/date-thai';

/** ช่วงงวด Trip ที่ผู้ใช้แก้ได้ — ค่าเริ่มต้น M1 กลุ่มท้ายถึง D1 */

export type TripPeriodYmdRange = {
  startYmd: string;
  endYmd: string;
};

export type TripPeriodOverlapHit = {
  invoiceId: string;
  invoiceNo: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  /** ใบยืนยันแล้ว (ISSUED) — วันที่อยู่ในใบนี้ไม่ถูกวางบิลซ้ำ แต่ไม่กันทั้งใบ */
  collected: boolean;
};

export type TripPeriodEvaluation = {
  startYmd: string;
  endYmd: string;
  suggestedStart: string;
  suggestedEnd: string;
  lastD1: string;
  endAfterD1: boolean;
  overlaps: TripPeriodOverlapHit[];
  collectedOverlaps: TripPeriodOverlapHit[];
  billedOverlaps: TripPeriodOverlapHit[];
  blockMessage?: string;
  confirmMessages: string[];
};

export function isIsoYmd(value: string | undefined | null): value is string {
  return /^\d{4}-\d{2}-\d{2}$/.test(coerceToGregorianYmd(value) || String(value || '').slice(0, 10));
}

export function asIsoYmd(value: string | undefined | null): string {
  const coerced = coerceToGregorianYmd(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(coerced)) return coerced;
  const d = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
}

/** ตัด timestamp 0 / ปี 1970 / ปี พ.ศ. ที่เพี้ยน — ไม่ใช่วันวางบิลจริง */
export function isPlausibleBillingYmd(value: string | undefined | null): boolean {
  const d = asIsoYmd(value);
  if (!d) return false;
  const y = Number(d.slice(0, 4));
  return y >= 2018 && y <= 2100;
}

export function plausibleBillingYmd(value: string | undefined | null): string {
  return isPlausibleBillingYmd(value) ? asIsoYmd(value) : '';
}

export function nextCalendarDayYmd(ymd: string): string {
  const key = asIsoYmd(ymd) || ymd;
  const d = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function ymdRangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const as = asIsoYmd(aStart);
  const ae = asIsoYmd(aEnd);
  const bs = asIsoYmd(bStart);
  const be = asIsoYmd(bEnd);
  if (!as || !ae || !bs || !be) return false;
  return as <= be && bs <= ae;
}

/** วันแรกของกลุ่มวันที่ติดกันชุดท้าย — M1 30/9 กับ 2/10 ที่ไม่ติดกัน → 2/10 */
export function lastConsecutiveClusterStart(dates: readonly string[]): string {
  const uniq = [...new Set(dates.map(asIsoYmd).filter(Boolean))].sort();
  if (uniq.length === 0) return '';
  let clusterStart = uniq[uniq.length - 1]!;
  for (let i = uniq.length - 2; i >= 0; i -= 1) {
    const prev = uniq[i]!;
    if (nextCalendarDayYmd(prev) === clusterStart) clusterStart = prev;
    else break;
  }
  return clusterStart;
}

export function lastIsoYmd(dates: readonly string[]): string {
  const uniq = [...new Set(dates.map(asIsoYmd).filter(Boolean))].sort();
  return uniq[uniq.length - 1] || '';
}

export function firstIsoYmd(dates: readonly string[]): string {
  const uniq = [...new Set(dates.map(asIsoYmd).filter(Boolean))].sort();
  return uniq[0] || '';
}

export function suggestedTripWindowFromEventDates(input: {
  m1Dates: readonly string[];
  d1Dates: readonly string[];
  activityDates: readonly string[];
}): { suggestedStart: string; suggestedEnd: string; lastD1: string; firstM1: string } {
  const firstM1 = firstIsoYmd(input.m1Dates);
  const lastM1Cluster = lastConsecutiveClusterStart(input.m1Dates);
  const lastD1 = lastIsoYmd(input.d1Dates);
  const lastActivity = lastIsoYmd(input.activityDates);
  const firstActivity = firstIsoYmd(input.activityDates);
  const suggestedStart = lastM1Cluster || firstM1 || firstActivity;
  const suggestedEnd = lastD1 || lastActivity;
  return { suggestedStart, suggestedEnd, lastD1, firstM1 };
}

/**
 * รอบปัจจุบันของคนหนึ่ง คนละ demob ล่าสุด
 * วันเริ่ม = วันแรกหลัง demob รอบก่อน (premob / brief / mob) ไม่นับวัน demob รอบก่อน และไม่เลื่อนไปวัน mob
 * ตัวอย่าง: premob 5, brief 7, mob 8, demob 20 → 5–20
 * อีกคน demob รอบก่อนวันที่ 3 แล้ว premob 6, brief 7, mob 8, demob 25 → 6–25
 */
export function currentTripSpanFromDatedEvents(
  rows: readonly { date?: string | null; eventType?: string | null; auto?: boolean | null }[],
): TripPeriodYmdRange | null {
  const demobs = rows
    .filter((row) => String(row.eventType || '') === 'demobilization_day')
    .map((row) => asIsoYmd(row.date))
    .filter(Boolean)
    .sort();
  if (demobs.length === 0) return null;
  const endYmd = demobs[demobs.length - 1]!;
  const prevDemob = demobs.length > 1 ? demobs[demobs.length - 2]! : '';
  let startYmd = '';
  for (const row of rows) {
    if (row.auto) continue;
    const date = asIsoYmd(row.date);
    if (!date || date > endYmd || (prevDemob && date <= prevDemob)) continue;
    if (!startYmd || date < startYmd) startYmd = date;
  }
  if (!startYmd) startYmd = endYmd;
  return { startYmd, endYmd };
}

/**
 * ช่วงวางบิลของคนที่เลือกเท่านั้น
 * คนที่ 1 = 1–5, คนที่ 2 = 2–10, คนที่ 3 = 2–15, คนที่ 4 = 5–8
 * เลือก 1–4 → 1–15 · เลือก 2 กับ 4 → 2–10 · เลือก 1, 2, 4 → 1–10
 */
export function unionSelectedTripPeriod(
  ranges: readonly {
    startYmd?: string | null;
    endYmd?: string | null;
    tripStartYmd?: string | null;
    tripEndYmd?: string | null;
  }[],
): TripPeriodYmdRange | null {
  let startYmd = '';
  let endYmd = '';
  for (const range of ranges) {
    const start = asIsoYmd(range.startYmd || range.tripStartYmd);
    const end = asIsoYmd(range.endYmd || range.tripEndYmd);
    if (!start || !end || start > end) continue;
    if (!startYmd || start < startYmd) startYmd = start;
    if (!endYmd || end > endYmd) endYmd = end;
  }
  if (!startYmd || !endYmd) return null;
  return { startYmd, endYmd };
}

/**
 * คนเดียวที่ลงหลายสัญญา Trip ที่ demob แล้วและยังไม่วางบิล
 * เลือกสัญญาใดสัญญาหนึ่งแล้วรวมทุกสัญญาของคนนั้นในใบเดียวกัน
 * สัญญา A วันที่ 5–10 กับสัญญา B วันที่ 15–30 → ช่วงบิล 5–30 และค่า Mob/Premob ต่อสัญญา
 */
export function expandTripWorkerSelection<T extends { key: string; kind: string; workerId: string }>(
  rows: readonly T[],
  selectedKeys: ReadonlySet<string>,
): T[] {
  const workerIds = new Set(
    rows.filter((row) => row.kind === 'trip' && selectedKeys.has(row.key)).map((row) => row.workerId),
  );
  return rows.filter(
    (row) => selectedKeys.has(row.key) || (row.kind === 'trip' && workerIds.has(row.workerId)),
  );
}

/** ไม่ให้ช่วงที่ส่งมาตัดวันของคนที่เลือก — เลื่อนวันออกไปกว้างกว่าช่วงนั้นได้ */
export function widenPeriodToCoverSelectedTrips(
  requestedStart: string | null | undefined,
  requestedEnd: string | null | undefined,
  ranges: readonly {
    startYmd?: string | null;
    endYmd?: string | null;
    tripStartYmd?: string | null;
    tripEndYmd?: string | null;
  }[],
): TripPeriodYmdRange {
  const span = unionSelectedTripPeriod(ranges);
  const start = asIsoYmd(requestedStart);
  const end = asIsoYmd(requestedEnd);
  if (!span) return { startYmd: start, endYmd: end };
  return {
    startYmd: start && start < span.startYmd ? start : span.startYmd,
    endYmd: end && end > span.endYmd ? end : span.endYmd,
  };
}

/** รวมช่วงของแต่ละคน — คนที่ mob/demob คนละวันยังอยู่ในใบเดียวกันทั้งรอบของตัวเอง */
export function unionTripWindows(
  windows: readonly { suggestedStart: string; suggestedEnd: string; lastD1: string; firstM1: string }[],
): { suggestedStart: string; suggestedEnd: string; lastD1: string; firstM1: string } {
  let suggestedStart = '';
  let suggestedEnd = '';
  let lastD1 = '';
  let firstM1 = '';
  for (const window of windows) {
    if (window.suggestedStart && (!suggestedStart || window.suggestedStart < suggestedStart)) {
      suggestedStart = window.suggestedStart;
    }
    if (window.suggestedEnd && (!suggestedEnd || window.suggestedEnd > suggestedEnd)) {
      suggestedEnd = window.suggestedEnd;
    }
    if (window.lastD1 && (!lastD1 || window.lastD1 > lastD1)) lastD1 = window.lastD1;
    if (window.firstM1 && (!firstM1 || window.firstM1 < firstM1)) firstM1 = window.firstM1;
  }
  return { suggestedStart, suggestedEnd, lastD1, firstM1 };
}

export function tripInvoiceStatusIsCollected(status: string | undefined | null): boolean {
  return String(status || '').trim() === 'ISSUED';
}

export function evaluateTripPeriodSelection(input: {
  startYmd: string;
  endYmd: string;
  suggestedStart: string;
  suggestedEnd: string;
  lastD1: string;
  overlaps: readonly TripPeriodOverlapHit[];
}): TripPeriodEvaluation {
  const startYmd = asIsoYmd(input.startYmd);
  const endYmd = asIsoYmd(input.endYmd);
  const suggestedStart = asIsoYmd(input.suggestedStart);
  const suggestedEnd = asIsoYmd(input.suggestedEnd);
  const lastD1 = asIsoYmd(input.lastD1);
  const overlaps = [...input.overlaps];
  const collectedOverlaps = overlaps.filter((o) => o.collected);
  const billedOverlaps = overlaps.filter((o) => !o.collected);
  const endAfterD1 = Boolean(lastD1 && endYmd && endYmd > lastD1);

  const confirmMessages: string[] = [];
  let blockMessage: string | undefined;

  if (!isPlausibleBillingYmd(startYmd) || !isPlausibleBillingYmd(endYmd)) {
    blockMessage = 'เลือกวันเริ่มต้นและวันสิ้นสุดของงวด Trip';
  } else if (startYmd > endYmd) {
    blockMessage = 'วันเริ่มต้นต้องไม่หลังวันสิ้นสุด';
  }

  const overlapSample = (rows: readonly TripPeriodOverlapHit[]) =>
    rows
      .slice(0, 3)
      .map((o) => {
        const start = formatStoredDateThaiBE(o.periodStart, o.periodStart);
        const end = formatStoredDateThaiBE(o.periodEnd, o.periodEnd);
        return `${o.invoiceNo || o.invoiceId} (${start}–${end})`;
      })
      .join(', ');

  if (!blockMessage && collectedOverlaps.length > 0) {
    confirmMessages.push(
      `ช่วงวันที่ทับใบที่ยืนยันแล้ว (${overlapSample(collectedOverlaps)}) — วันที่อยู่ในใบเหล่านั้นจะไม่ถูกวางบิลซ้ำ`,
    );
  }
  if (!blockMessage && billedOverlaps.length > 0) {
    confirmMessages.push(
      `ช่วงวันที่ทับใบแจ้งหนี้ที่มีอยู่แล้ว (${overlapSample(billedOverlaps)}) — วันที่อยู่ในใบเหล่านั้นจะไม่ถูกวางบิลซ้ำ`,
    );
  }
  if (!blockMessage && endAfterD1) {
    confirmMessages.push(
      `วันสิ้นสุดเลย D1 (${lastD1}) — ระบบจะรวมวันหลังลงเรือในช่วงที่เลือก ถ้ามีใบงาน`,
    );
  }

  return {
    startYmd,
    endYmd,
    suggestedStart,
    suggestedEnd,
    lastD1,
    endAfterD1,
    overlaps,
    collectedOverlaps,
    billedOverlaps,
    blockMessage,
    confirmMessages,
  };
}

export function formatTripPeriodConfirmBody(evaluation: TripPeriodEvaluation): string {
  return evaluation.confirmMessages.join('\n');
}
