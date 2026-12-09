import { parseYearMonthFromWorkerPayrollPeriodId } from '@/lib/timesheet/po-month-timesheet-bridge';

/** งวดของ batch เป็น yyyy-MM — จากรหัสงวด แล้วจึงวันเริ่มงวด แล้วจึงวันที่สร้าง */
export function payrollBatchYearMonth(
  batch: { payrollPeriodId?: string | null; createdAt?: number | null },
  period?: { startDate?: string | null } | null,
): string {
  const fromId = parseYearMonthFromWorkerPayrollPeriodId(String(batch.payrollPeriodId || ''));
  if (fromId) return fromId;
  const start = String(period?.startDate || '').trim();
  if (/^\d{4}-\d{2}/.test(start)) return start.slice(0, 7);
  const created = Number(batch.createdAt);
  if (Number.isFinite(created) && created > 0) {
    const d = new Date(created);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
  }
  return '';
}

/** เดือน = latest2 คือสองเดือนล่าสุดที่มีในรายการ (ไม่ข้ามไปเดือนว่าง) */
export function filterRowsByPayrollYearMonth<T>(
  rows: readonly T[],
  yearMonthOf: (row: T) => string,
  year: string,
  month: string,
): T[] {
  const inYear = (ym: string) => year === 'all' || ym.startsWith(`${year}-`);
  let latestTwo: Set<string> | null = null;
  if (month === 'latest2') {
    const pool = rows.map(yearMonthOf).filter((ym) => ym && inYear(ym));
    latestTwo = new Set([...new Set(pool)].sort().reverse().slice(0, 2));
  }
  return rows.filter((row) => {
    const ym = yearMonthOf(row);
    if (!ym) return false;
    if (!inYear(ym)) return false;
    if (month === 'latest2') return latestTwo?.has(ym) ?? false;
    if (month === 'all') return true;
    return ym.slice(5, 7) === month;
  });
}

export function payrollYearOptionsFromYearMonths(yearMonths: readonly string[]): string[] {
  return [...new Set(yearMonths.map((ym) => ym.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort(
    (a, b) => b.localeCompare(a),
  );
}
