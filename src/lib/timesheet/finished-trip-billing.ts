import { lastDayOfCalendarMonth } from '@/lib/timesheet/wave-month-utils';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YM = /^\d{4}-\d{2}$/;

const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export type TripBillingSheet = {
  id?: string;
  workerId: string;
  workerName?: string;
  poId: string;
  date: string;
  eventType?: string;
  readyForBilling?: boolean;
};

export type TripInvoiceCoverage = {
  workerId?: string;
  workerName?: string;
  periodStart: string;
  periodEnd: string;
  /** มีค่า = ใบนี้ระบุใบงานที่วางบิลแล้วทีละแถว วันที่ไม่อยู่ในชุดนี้ยังไม่ถือว่าวางบิล */
  timesheetIds?: string[];
};

export type FinishedTripCandidate = {
  workerId: string;
  workerName: string;
  poId: string;
  demobYmd: string;
  tripStartYmd: string;
  unbilledDates: string[];
  billedDateCount: number;
};

/** เลื่อนเดือนปฏิทิน เช่น 2026-12 ย้อน 2 เดือน = 2026-10 */
export function shiftYearMonth(ym: string, deltaMonths: number): string {
  const [ys, ms] = ym.split('-');
  let y = Number(ys);
  let m = Number(ms);
  if (!y || !m || m < 1 || m > 12) return ym;
  m += deltaMonths;
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function normalizePersonName(value: string | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** วันนี้อยู่ในใบแจ้งหนี้ที่ยังไม่ยกเลิกแล้วหรือยัง — ไม่ใช้ธง readyForBilling เป็นตัวตัดสิน */
export function timesheetAlreadyBilled(
  sheet: { id?: string; workerId?: string; workerName?: string; date: string },
  invoices: readonly TripInvoiceCoverage[],
): boolean {
  const sheetId = String(sheet.id || '').trim();
  const sheetName = normalizePersonName(sheet.workerName);
  if (sheetId) {
    for (const inv of invoices) {
      if ((inv.timesheetIds ?? []).includes(sheetId)) return true;
    }
  }
  for (const inv of invoices) {
    if ((inv.timesheetIds ?? []).length > 0) continue;
    const start = inv.periodStart.slice(0, 10);
    const end = inv.periodEnd.slice(0, 10);
    if (!YMD.test(start) || !YMD.test(end) || sheet.date < start || sheet.date > end) continue;
    if (inv.workerId && inv.workerId === sheet.workerId) return true;
    const invName = normalizePersonName(inv.workerName);
    if (invName && sheetName && invName === sheetName) return true;
  }
  return false;
}

/**
 * คนที่ demob แล้วภายในเดือนที่เปิด และยังมีวันในช่วงรอบที่ไม่มีใบแจ้งหนี้ครอบ
 * วันที่อยู่ในใบแล้วไม่นับเป็นค้าง แม้ธง readyForBilling จะยังไม่ติด
 * คนที่ยังไม่ demob ไม่ขึ้น
 */
export function listFinishedTripCandidates(args: {
  monthYm: string;
  sheets: readonly TripBillingSheet[];
  invoices: readonly TripInvoiceCoverage[];
}): FinishedTripCandidate[] {
  const monthEnd = lastDayOfCalendarMonth(args.monthYm);
  if (!YMD.test(monthEnd)) return [];

  const byKey = new Map<string, TripBillingSheet[]>();
  for (const raw of args.sheets) {
    const workerId = String(raw.workerId || '').trim();
    const poId = String(raw.poId || '').trim();
    const date = String(raw.date || '').slice(0, 10);
    if (!workerId || !poId || !YMD.test(date) || date > monthEnd) continue;
    const key = `${poId}|${workerId}`;
    const list = byKey.get(key) ?? [];
    list.push({
      id: raw.id,
      workerId,
      workerName: raw.workerName,
      poId,
      date,
      eventType: raw.eventType,
      readyForBilling: raw.readyForBilling,
    });
    byKey.set(key, list);
  }

  const out: FinishedTripCandidate[] = [];
  for (const [, rows] of byKey) {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const demobs = rows.filter((r) => r.eventType === 'demobilization_day').map((r) => r.date);
    if (demobs.length === 0) continue;

    const openCycles: Array<{ demobYmd: string; tripStartYmd: string; unbilledDates: string[] }> = [];
    for (let i = 0; i < demobs.length; i++) {
      const demobYmd = demobs[i]!;
      const prevDemob = i > 0 ? demobs[i - 1]! : '';
      const tripRows = rows.filter((r) => r.date <= demobYmd && (!prevDemob || r.date > prevDemob));
      const tripStartYmd = tripRows[0]?.date || demobYmd;
      const unbilledDates = tripRows.filter((r) => !timesheetAlreadyBilled(r, args.invoices)).map((r) => r.date);
      if (unbilledDates.length === 0) continue;
      openCycles.push({ demobYmd, tripStartYmd, unbilledDates });
    }
    if (openCycles.length === 0) continue;

    const latest = openCycles[openCycles.length - 1]!;
    const unbilledDates = [...new Set(openCycles.flatMap((c) => c.unbilledDates))].sort();
    const billedDateCount = openCycles.reduce((sum, cycle) => {
      const tripRows = rows.filter((r) => r.date >= cycle.tripStartYmd && r.date <= cycle.demobYmd);
      return sum + tripRows.filter((r) => timesheetAlreadyBilled(r, args.invoices)).length;
    }, 0);
    const named = [...rows].reverse().find((r) => String(r.workerName || '').trim());
    out.push({
      workerId: rows[0]!.workerId,
      workerName: String(named?.workerName || '').trim() || rows[0]!.workerId,
      poId: rows[0]!.poId,
      demobYmd: latest.demobYmd,
      tripStartYmd: latest.tripStartYmd,
      unbilledDates,
      billedDateCount,
    });
  }

  out.sort((a, b) => a.workerName.localeCompare(b.workerName, 'th', { sensitivity: 'base' }));
  return out;
}

export function finishedTripPickNote(
  candidate: Pick<FinishedTripCandidate, 'demobYmd' | 'unbilledDates' | 'billedDateCount'>,
): string {
  const monthIdx = Number(candidate.demobYmd.slice(5, 7)) - 1;
  const day = Number(candidate.demobYmd.slice(8, 10));
  const when = `${day} ${THAI_MONTHS_SHORT[monthIdx] || ''}`.trim();
  if ((candidate.billedDateCount ?? 0) > 0) {
    return `demob ${when} · วางบิลแล้ว · ค้าง ${candidate.unbilledDates.length} วัน`;
  }
  return `demob ${when} · ยังไม่วางบิล ${candidate.unbilledDates.length} วัน`;
}

export type TripCoverageInvoice = {
  status?: string;
  supersededByInvoiceId?: string;
  periodStart?: string;
  periodEnd?: string;
  coveredWorkerIds?: string[];
  memberMobCycleIds?: string[];
  memberWorkerNames?: string[];
};

export function coverageFromInvoiceDocs(
  invoices: readonly (TripCoverageInvoice & {
    lines?: Array<{ workerId?: string; workerName?: string; timesheetIds?: string[] }>;
  })[],
): TripInvoiceCoverage[] {
  const coverage: TripInvoiceCoverage[] = [];
  for (const inv of invoices) {
    if (!invoiceStillBillable(inv)) continue;
    const periodStart = String(inv.periodStart || '').slice(0, 10);
    const periodEnd = String(inv.periodEnd || '').slice(0, 10);
    if (!YMD.test(periodStart) || !YMD.test(periodEnd)) continue;
    const timesheetIds = [
      ...new Set(
        (inv.lines ?? []).flatMap((line) =>
          (line.timesheetIds ?? []).map((id) => String(id || '').trim()).filter(Boolean),
        ),
      ),
    ];
    if (timesheetIds.length > 0) {
      coverage.push({ periodStart, periodEnd, timesheetIds });
      continue;
    }
    const workerIds = new Set<string>();
    for (const workerId of inv.coveredWorkerIds ?? []) {
      const id = String(workerId || '').trim();
      if (id) workerIds.add(id);
    }
    for (const line of inv.lines ?? []) {
      const id = String(line.workerId || '').trim();
      if (id) workerIds.add(id);
    }
    for (const workerId of workerIds) coverage.push({ workerId, periodStart, periodEnd });
    if (workerIds.size === 0) {
      for (const name of inv.memberWorkerNames ?? []) {
        const workerName = String(name || '').trim();
        if (workerName) coverage.push({ workerName, periodStart, periodEnd });
      }
    }
  }
  return coverage;
}

function invoiceStillBillable(inv: TripCoverageInvoice): boolean {
  const status = String(inv.status || '');
  if (!status || status === 'VOID' || status === 'REVISED') return false;
  if (String(inv.supersededByInvoiceId || '').trim()) return false;
  return status === 'DRAFT' || status === 'PENDING_CUSTOMER' || status === 'ISSUED';
}

/**
 * รอบนี้มีใบแจ้งหนี้แล้ว (รวมฉบับร่าง) เมื่อช่วงวันของรอบทับใบของคนนี้
 * หรือใบระบุ mob cycle เดียวกัน — คนละรอบของคนเดียวกันไม่ถูกตัดตามไปด้วย
 */
export function tripWindowAlreadyInvoiced(
  trip: { workerId?: string; workerName?: string; mobCycleId?: string; tripStartDate?: string; tripEndDate?: string },
  invoices: readonly TripCoverageInvoice[],
): boolean {
  const workerId = String(trip.workerId || '').trim();
  const workerName = normalizePersonName(trip.workerName);
  const cycleId = String(trip.mobCycleId || '').trim();
  const tripStart = String(trip.tripStartDate || '').slice(0, 10);
  const tripEnd = String(trip.tripEndDate || trip.tripStartDate || '').slice(0, 10);
  for (const inv of invoices) {
    if (!invoiceStillBillable(inv)) continue;
    if (cycleId && (inv.memberMobCycleIds ?? []).some((id) => String(id || '').trim() === cycleId)) return true;
    const start = String(inv.periodStart || '').slice(0, 10);
    const end = String(inv.periodEnd || '').slice(0, 10);
    if (!YMD.test(tripStart) || !YMD.test(tripEnd) || !YMD.test(start) || !YMD.test(end)) continue;
    if (tripStart > end || start > tripEnd) continue;
    const coveredIds = (inv.coveredWorkerIds ?? []).map((id) => String(id || '').trim()).filter(Boolean);
    if (coveredIds.length > 0) {
      if (workerId && coveredIds.includes(workerId)) return true;
      continue;
    }
    if (workerName && (inv.memberWorkerNames ?? []).some((name) => normalizePersonName(name) === workerName)) {
      return true;
    }
  }
  return false;
}

/** รอบที่ demob แล้ว และยังไม่ออกใบ — เลือกวางบิลได้ตั้งแต่เดือนที่ demob เป็นต้นไป */
export function finishedTripBillableInMonth(
  review: { status?: string; tripEndDate?: string },
  yearMonth: string,
): boolean {
  const status = String(review.status || '');
  if (!status || status === 'void' || status === 'invoiced' || status === 'open') return false;
  const end = String(review.tripEndDate || '').slice(0, 7);
  return YM.test(yearMonth) && YM.test(end) && end <= yearMonth;
}
