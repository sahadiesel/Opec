import type { DailyTimesheet, SafetyHourReset } from '@/lib/types';

function isOffshoreWorkMode(mode: string | undefined): boolean {
  return String(mode || '').toUpperCase() === 'OFFSHORE';
}

export function timesheetWorkedHours(ts: Pick<DailyTimesheet, 'normalHours' | 'ot15Hours' | 'ot20Hours' | 'ot30Hours' | 'holidayHours'>): number {
  return (
    (Number(ts.normalHours) || 0) +
    (Number(ts.ot15Hours) || 0) +
    (Number(ts.ot20Hours) || 0) +
    (Number(ts.ot30Hours) || 0) +
    (Number(ts.holidayHours) || 0)
  );
}

export function latestResetYmd(resets: SafetyHourReset[]): string | null {
  if (resets.length === 0) return null;
  return [...resets].sort((a, b) => b.resetAt - a.resetAt)[0]?.resetYmd || null;
}

export function hoursAfterReset(
  rows: DailyTimesheet[],
  resetYmd: string | null,
  opts?: { month?: string; contractId?: string },
): number {
  let sum = 0;
  for (const ts of rows) {
    if (!isOffshoreWorkMode(ts.workMode)) continue;
    const day = String(ts.date || '').slice(0, 10);
    if (!day) continue;
    if (resetYmd && day <= resetYmd) continue;
    if (opts?.month && !day.startsWith(opts.month)) continue;
    if (opts?.contractId && ts.contractId !== opts.contractId) continue;
    sum += timesheetWorkedHours(ts);
  }
  return Math.round(sum * 100) / 100;
}

export function hoursByContract(
  rows: DailyTimesheet[],
  resetYmd: string | null,
): Array<{ contractId: string; hours: number }> {
  const map = new Map<string, number>();
  for (const ts of rows) {
    if (!isOffshoreWorkMode(ts.workMode)) continue;
    const day = String(ts.date || '').slice(0, 10);
    if (!day || (resetYmd && day <= resetYmd)) continue;
    const id = ts.contractId || 'ไม่ระบุสัญญา';
    map.set(id, (map.get(id) || 0) + timesheetWorkedHours(ts));
  }
  return [...map.entries()]
    .map(([contractId, hours]) => ({ contractId, hours: Math.round(hours * 100) / 100 }))
    .sort((a, b) => b.hours - a.hours);
}
