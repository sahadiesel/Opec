import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import { normalizeStaffDateYmd } from '@/lib/payroll/office-staff-date-ymd';

export const EMPLOYMENT_END_REASONS = [
  { code: 'RESIGNED', labelTh: 'ลาออก' },
  { code: 'DISMISSED_DISCIPLINE', labelTh: 'ให้ออก' },
  { code: 'MEDICAL_UNABLE', labelTh: 'ป่วย/อุบัติเหตุไม่สามารถทำงานได้' },
  { code: 'CONTRACT_ENDED', labelTh: 'สิ้นสุดตามสัญญา' },
  { code: 'OTHER', labelTh: 'อื่นๆ' },
] as const;

export const COMPANY_EMPLOYMENT_END_REASONS = EMPLOYMENT_END_REASONS.filter(
  (o) => o.code !== 'CONTRACT_ENDED',
);

export type EmploymentEndReason = (typeof EMPLOYMENT_END_REASONS)[number]['code'];

export type EmploymentKind = 'COMPANY' | 'LUMP_SUM';

/** หนึ่งรอบเริ่มงาน–สิ้นสุดงาน เก็บไว้ไม่ให้รอบถัดไปเขียนทับ */
export interface EmploymentTenure {
  id: string;
  startDate: string;
  endDate?: string;
  endReason?: EmploymentEndReason;
  endReasonNote?: string;
  /** ประเภทของรอบนี้ — ลูกจ้างบริษัท หรือลูกจ้างเหมา */
  payrollEngagementKind?: EmploymentKind;
  /** พร้อมทำงาน / ไม่พร้อมทำงาน ของรอบนี้ */
  readyToWork?: boolean;
  recordedByUid: string;
  recordedByName: string;
  recordedAt: number;
}

export function isEmploymentEndReason(v: unknown): v is EmploymentEndReason {
  return (
    v === 'RESIGNED' ||
    v === 'DISMISSED_DISCIPLINE' ||
    v === 'MEDICAL_UNABLE' ||
    v === 'CONTRACT_ENDED' ||
    v === 'OTHER'
  );
}

export function employmentEndReasonLabelTh(code: EmploymentEndReason | string | undefined | null): string {
  const found = EMPLOYMENT_END_REASONS.find((o) => o.code === code);
  return found?.labelTh ?? '';
}

export function formatEmploymentEndReasonDisplay(
  code: EmploymentEndReason | string | undefined | null,
  note?: string | null,
): string {
  const base = employmentEndReasonLabelTh(code);
  const extra = (note || '').trim();
  if (!base) return extra;
  if (code === 'OTHER') return extra ? `อื่นๆ · ${extra}` : 'อื่นๆ';
  return extra ? `${base} · ${extra}` : base;
}

function ymd(value: unknown): string {
  return normalizeStaffDateYmd(value) || '';
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out = { ...obj };
  for (const key of Object.keys(out)) {
    if (out[key] === undefined) delete out[key];
  }
  return out;
}

function cleanTenures(list: EmploymentTenure[] | null | undefined): EmploymentTenure[] {
  if (!Array.isArray(list)) return [];
  return list.filter((t) => t && ymd(t.startDate));
}

/** รอบจากวันที่เดิมในทะเบียน ก่อนมีประวัติ */
export function seedEmploymentTenures(
  existing: EmploymentTenure[] | null | undefined,
  legacyStart: unknown,
  legacyEnd: unknown,
): EmploymentTenure[] {
  const stored = cleanTenures(existing);
  if (stored.length > 0) return stored;
  const startDate = ymd(legacyStart);
  if (!startDate) return [];
  const endDate = ymd(legacyEnd);
  return [
    {
      id: 'legacy',
      startDate,
      endDate: endDate || undefined,
      recordedByUid: '',
      recordedByName: 'ข้อมูลเดิม',
      recordedAt: 0,
    },
  ];
}

export type EmploymentTenureCommitResult =
  | {
      ok: true;
      skipped: boolean;
      tenures: EmploymentTenure[];
      startDate: string;
      employmentEndDate: string;
      endReason: EmploymentEndReason | '';
      endReasonNote: string;
      /** true เมื่อวันเริ่มอยู่หลังวันสิ้นสุดรอบก่อน — เปิดรอบใหม่โดยไม่ลบรอบเก่า */
      openedNewCycle: boolean;
    }
  | { ok: false; error: string };

export function commitEmploymentTenure(input: {
  existingTenures?: EmploymentTenure[] | null;
  legacyStart?: unknown;
  legacyEnd?: unknown;
  startDate: unknown;
  endDate: unknown;
  endReason?: EmploymentEndReason | '' | null;
  endReasonNote?: string | null;
  actor: { uid: string; name: string };
  now: number;
}): EmploymentTenureCommitResult {
  const startDate = ymd(input.startDate);
  const endDate = ymd(input.endDate);
  const reason = isEmploymentEndReason(input.endReason) ? input.endReason : '';
  const note = (input.endReasonNote || '').trim();
  const prior = seedEmploymentTenures(input.existingTenures, input.legacyStart, input.legacyEnd);

  if (!startDate && !endDate && prior.length === 0) {
    return {
      ok: true,
      skipped: true,
      tenures: [],
      startDate: '',
      employmentEndDate: '',
      endReason: '',
      endReasonNote: '',
      openedNewCycle: false,
    };
  }
  const latest = prior[prior.length - 1];
  const endUnchanged =
    Boolean(latest) && latest!.startDate === startDate && (latest!.endDate || '') === endDate;

  if (!startDate) return { ok: false, error: 'กรุณาระบุวันที่เริ่มงาน' };
  if (endDate && endDate < startDate) {
    return { ok: false, error: 'วันสิ้นสุดการทำงานต้องไม่ก่อนวันที่เริ่มงาน' };
  }
  if (endDate && !reason && !(endUnchanged && !latest?.endReason)) {
    return { ok: false, error: 'กรุณาระบุเหตุผลการสิ้นสุดการทำงาน' };
  }
  if (endDate && reason === 'OTHER' && !note) {
    return { ok: false, error: 'กรุณาระบุรายละเอียดเหตุผล เมื่อเลือก อื่นๆ' };
  }

  const actorName = input.actor.name.trim() || input.actor.uid || '—';
  const stamp = {
    recordedByUid: input.actor.uid,
    recordedByName: actorName,
    recordedAt: input.now,
  };
  const closedFields = endDate
    ? {
        endDate,
        ...(reason ? { endReason: reason, endReasonNote: note || undefined } : {}),
      }
    : { endDate: undefined, endReason: undefined, endReasonNote: undefined };

  const openedNewCycle = Boolean(latest?.endDate && startDate > latest.endDate);

  if (latest?.endDate && startDate <= latest.endDate) {
    const previous = prior.slice(0, -1);
    const previousEnd = previous[previous.length - 1]?.endDate;
    if (previousEnd && startDate <= previousEnd) {
      return { ok: false, error: 'วันเริ่มรอบนี้ต้องอยู่หลังวันสิ้นสุดรอบก่อน' };
    }
    const unchanged =
      latest.startDate === startDate &&
      (latest.endDate || '') === endDate &&
      (latest.endReason || '') === (endDate ? reason : '') &&
      (latest.endReasonNote || '') === (endDate ? note : '');
    const nextLatest = stripUndefined({
      ...latest,
      startDate,
      ...closedFields,
      ...(unchanged
        ? {
            recordedByUid: latest.recordedByUid,
            recordedByName: latest.recordedByName,
            recordedAt: latest.recordedAt,
          }
        : stamp),
    }) as EmploymentTenure;
    return {
      ok: true,
      skipped: false,
      tenures: [...previous, nextLatest],
      startDate,
      employmentEndDate: endDate,
      endReason: endDate ? reason : '',
      endReasonNote: endDate ? note : '',
      openedNewCycle: false,
    };
  }

  if (openedNewCycle && latest) {
    const next = stripUndefined({
      id: `tenure-${input.now}`,
      startDate,
      ...closedFields,
      ...stamp,
    }) as EmploymentTenure;
    return {
      ok: true,
      skipped: false,
      tenures: [...prior, next],
      startDate,
      employmentEndDate: endDate,
      endReason: endDate ? reason : '',
      endReasonNote: endDate ? note : '',
      openedNewCycle: true,
    };
  }

  const previous = latest ? prior.slice(0, -1) : [];
  const previousEnd = previous[previous.length - 1]?.endDate;
  if (previousEnd && startDate <= previousEnd) {
    return { ok: false, error: 'วันเริ่มรอบนี้ต้องอยู่หลังวันสิ้นสุดรอบก่อน' };
  }
  const base = latest ?? {
    id: `tenure-${input.now}`,
    startDate,
    recordedByUid: '',
    recordedByName: '',
    recordedAt: 0,
  };
  const unchanged =
    Boolean(latest) &&
    latest!.startDate === startDate &&
    (latest!.endDate || '') === endDate &&
    (latest!.endReason || '') === (endDate ? reason : '') &&
    (latest!.endReasonNote || '') === (endDate ? note : '') &&
    latest!.recordedAt > 0;
  const nextLatest = stripUndefined({
    ...base,
    startDate,
    ...closedFields,
    ...(unchanged
      ? {
          recordedByUid: latest!.recordedByUid,
          recordedByName: latest!.recordedByName,
          recordedAt: latest!.recordedAt,
        }
      : stamp),
  }) as EmploymentTenure;
  return {
    ok: true,
    skipped: false,
    tenures: [...previous, nextLatest],
    startDate,
    employmentEndDate: endDate,
    endReason: endDate ? reason : '',
    endReasonNote: endDate ? note : '',
    openedNewCycle: false,
  };
}

/**
 * สถานะทะเบียนออฟฟิศตามรอบจ้าง
 * — มีวันสิ้นสุดล่วงหน้า (ฝึกงาน/สัญญา) แล้วยัง ACTIVE จนถึงวันนั้นรวมวันสิ้นสุด
 * — เลยวันสิ้นสุดแล้วค่อย RESIGNED หรือ INACTIVE
 */
export function officeStatusForEmploymentTenure(
  endDate: string,
  endReason: EmploymentEndReason | '',
  currentStatus: 'ACTIVE' | 'INACTIVE' | 'RESIGNED' | undefined,
  todayYmd = thailandTodayYmd(),
): 'ACTIVE' | 'INACTIVE' | 'RESIGNED' {
  if (!endDate) {
    if (currentStatus === 'RESIGNED') return 'ACTIVE';
    return currentStatus || 'ACTIVE';
  }
  if (endDate >= todayYmd) return 'ACTIVE';
  if (endReason === 'RESIGNED') return 'RESIGNED';
  return 'INACTIVE';
}

export function employmentKindLabelTh(kind: EmploymentKind | string | undefined | null): string {
  return kind === 'LUMP_SUM' ? 'ลูกจ้างเหมา' : 'ลูกจ้างบริษัท';
}

export function employmentTenuresForWorker(worker: {
  startDate?: unknown;
  employmentEndDate?: unknown;
  employmentEndReason?: EmploymentEndReason | '' | null;
  employmentEndReasonNote?: string | null;
  employmentTenures?: EmploymentTenure[] | null;
  payrollEngagementKind?: EmploymentKind | null;
  readinessManualHold?: boolean;
}): EmploymentTenure[] {
  const seeded = seedEmploymentTenures(worker.employmentTenures, worker.startDate, worker.employmentEndDate);
  return seeded.map((row, index) => {
    const isLatest = index === seeded.length - 1;
    return {
      ...row,
      endReason: row.endReason || (isLatest && worker.employmentEndReason ? worker.employmentEndReason : undefined),
      endReasonNote: row.endReasonNote || (isLatest ? worker.employmentEndReasonNote || undefined : undefined),
      payrollEngagementKind:
        row.payrollEngagementKind === 'LUMP_SUM' || row.payrollEngagementKind === 'COMPANY'
          ? row.payrollEngagementKind
          : isLatest
            ? worker.payrollEngagementKind === 'LUMP_SUM'
              ? 'LUMP_SUM'
              : 'COMPANY'
            : undefined,
      readyToWork:
        typeof row.readyToWork === 'boolean'
          ? row.readyToWork
          : isLatest
            ? worker.readinessManualHold !== true &&
              !(normalizeStaffDateYmd(row.endDate) && normalizeStaffDateYmd(row.endDate)! < thailandTodayYmd())
            : undefined,
    };
  });
}

/** รอบล่าสุดยังไม่หมดสัญญา — วันสิ้นสุดเองยังนับว่าอยู่ในสัญญา */
export function latestEmploymentStillOpen(
  worker: Parameters<typeof employmentTenuresForWorker>[0],
  todayYmd = thailandTodayYmd(),
): boolean {
  const rows = employmentTenuresForWorker(worker);
  const latest = rows[rows.length - 1];
  if (!latest) return false;
  const end = ymd(latest.endDate);
  if (!end) return true;
  return end >= todayYmd;
}

export const EMPLOYMENT_STILL_OPEN_MESSAGE =
  'ลูกจ้างยังอยู่ในสัญญาเดิมยังสร้างใหม่ไม่ได้ ลูกจ้างรายนี้ต้องหมดสัญญาก่อน';

export function workerEmploymentBlocksNewAssignment(
  worker: Parameters<typeof employmentTenuresForWorker>[0],
  todayYmd = thailandTodayYmd(),
): string | null {
  const rows = employmentTenuresForWorker(worker);
  const latest = rows[rows.length - 1];
  if (!latest) return null;
  const start = ymd(latest.startDate);
  if (start && start > todayYmd) return 'ยังไม่ถึงวันเริ่มงานตามการจ้าง';
  const end = ymd(latest.endDate);
  if (end && end < todayYmd) return 'ลูกจ้างหมดสัญญาแล้ว ไม่สามารถมอบหมายงานใหม่ได้';
  if (latest.readyToWork === false) return 'ลูกจ้างไม่พร้อมทำงานตามการจ้างรอบล่าสุด';
  return null;
}

/**
 * วันลงเวลาที่ยังคำนวณและจ่ายได้
 * ลูกจ้างบริษัท: เฉพาะวันในช่วงเริ่ม–สิ้นสุด
 * ลูกจ้างเหมา: หลังวันสิ้นสุดสัญญายังจ่ายได้จนกว่างานและค่าแรงจะปิด
 */
export function workerTimesheetDatePayable(
  worker: Parameters<typeof employmentTenuresForWorker>[0] | null | undefined,
  dateYmd: string,
): boolean {
  if (!worker) return true;
  const day = ymd(dateYmd);
  if (!day) return true;
  const rows = employmentTenuresForWorker(worker);
  if (rows.length === 0) return true;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const start = ymd(row.startDate);
    const end = ymd(row.endDate);
    if (!start || day < start) continue;
    if (!end || day <= end) return true;
    const kind = row.payrollEngagementKind === 'LUMP_SUM' ? 'LUMP_SUM' : 'COMPANY';
    const nextStart = ymd(rows[i + 1]?.startDate);
    if (kind === 'LUMP_SUM' && (!nextStart || day < nextStart)) return true;
  }
  return false;
}

export type WorkerPayrollEngagementFields = Parameters<typeof employmentTenuresForWorker>[0];

/** ประเภทจ่ายค่าแรงของลูกจ้าง ณ วันนั้น (ตามรอบการจ้าง ไม่ใช่แค่ค่าในทะเบียนระดับบน) */
export function workerPayrollEngagementKindOnYmd(
  worker: WorkerPayrollEngagementFields,
  dateYmd: string,
): EmploymentKind {
  const day = ymd(dateYmd);
  const fallback: EmploymentKind = worker.payrollEngagementKind === 'LUMP_SUM' ? 'LUMP_SUM' : 'COMPANY';
  if (!day) return fallback;
  for (const row of employmentTenuresForWorker(worker)) {
    const start = ymd(row.startDate);
    const end = ymd(row.endDate);
    if (start && day < start) continue;
    if (end && day > end) continue;
    if (row.payrollEngagementKind === 'LUMP_SUM') return 'LUMP_SUM';
    if (row.payrollEngagementKind === 'COMPANY') return 'COMPANY';
    return fallback;
  }
  return fallback;
}

/** อยู่ในขอบเขตโต๊ะ payroll ลูกจ้างบริษัท (รายวัน/เวฟ) — ไม่รวมลูกจ้างเหมา */
export function isCompanyWorkerPayrollEngagementOnYmd(
  worker: WorkerPayrollEngagementFields,
  dateYmd: string,
): boolean {
  return workerPayrollEngagementKindOnYmd(worker, dateYmd) !== 'LUMP_SUM';
}
