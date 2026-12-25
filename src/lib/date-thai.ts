/**
 * ระบบวันที่มาตรฐานไทยสำหรับ UI และเอกสารในประเทศไทย
 * - แสดงเป็น dd/mm/yyyy โดยปีเป็น พ.ศ. (ค.ศ. + 543 สำหรับวันที่เก็บแบบ Gregorian)
 * - ค่าที่เก็บใน Firestore/สตริง ISO ยังใช้รูปแบบเดิมได้ — ใช้ฟังก์ชันนี้เฉพาะตอนแสดงผล
 */

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * ปี พ.ศ. ที่ถูกเก็บผิดเป็น ค.ศ. ใน yyyy-mm-dd (≥ 2400)
 * บางเบราว์เซอร์ไทยเขียนค่าจาก input type=date เป็นปี พ.ศ. แล้ว UI บวก 543 อีกครั้ง → ปี 31xx
 */
const BE_YEAR_STORED_AS_CE_THRESHOLD = 2400;

function isDateOnlyString(s: string): boolean {
  const t = s.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) || /^\d{1,2}[./]\d{1,2}[./]\d{4}$/.test(t);
}

function toDate(input: Date | number | string): Date | null {
  if (input == null || input === '') return null;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input;
  if (typeof input === 'number') {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(input).trim();
  if (!s) return null;
  if (isDateOnlyString(s) || (/^\d{4}-\d{2}-\d{2}/.test(s) && !s.includes('T') && !s.includes(' '))) {
    const ms = htmlDateValueToTimestampMs(s);
    return ms != null ? new Date(ms) : null;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** แปลง timestamp / ISO / Date → dd/mm/yyyy (พ.ศ.) */
export function formatDateThaiBE(input: Date | number | string | null | undefined): string {
  const d = toDate(input as Date | number | string);
  if (!d) return '';
  const day = d.getDate();
  const month = d.getMonth() + 1;
  const yearBE = d.getFullYear() + 543;
  return `${pad2(day)}/${pad2(month)}/${yearBE}`;
}

export function formatOptionalDateThaiBE(
  input: Date | number | string | null | undefined,
  empty: string = '—'
): string {
  const s = formatDateThaiBE(input);
  return s === '' ? empty : s;
}

/** ช่วงวันที่สำหรับตาราง เช่น 23/03/2569 - 23/03/2570 */
export function formatDateRangeThaiBE(
  start: Date | number | string | null | undefined,
  end: Date | number | string | null | undefined,
  empty: string = '—'
): string {
  const a = formatDateThaiBE(start);
  const b = formatDateThaiBE(end);
  if (!a && !b) return empty;
  if (!a) return b;
  if (!b) return a;
  return `${a} - ${b}`;
}

/** วันเวลา (นาที) สำหรับ log — dd/mm/yyyy พ.ศ. HH:mm */
export function formatDateTimeThaiBE(input: Date | number | string | null | undefined): string {
  const d = toDate(input as Date | number | string);
  if (!d) return '';
  return `${formatDateThaiBE(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** วันเวลาพร้อมวินาที — dd/mm/yyyy พ.ศ. HH:mm:ss */
export function formatDateTimeSecondsThaiBE(input: Date | number | string | null | undefined): string {
  const d = toDate(input as Date | number | string);
  if (!d) return '';
  return `${formatDateThaiBE(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** เวลาเท่านั้น — HH:mm (local) ให้สอดคล้องกับ formatDateTimeThaiBE */
export function formatTimeThaiBE(input: Date | number | string | null | undefined): string {
  const d = toDate(input as Date | number | string);
  if (!d) return '';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** สำหรับผูก `<input type="date" />` (ค่าเป็น yyyy-mm-dd ตามมาตรฐาน HTML) */
export function timestampToHtmlDateValue(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  let y = d.getFullYear();
  while (y >= BE_YEAR_STORED_AS_CE_THRESHOLD) y -= 543;
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
}

/**
 * แปลงสตริงวันที่แบบ yyyy-mm-dd (local) ที่เก็บใน Firestore/HTML date input
 * → dd/mm/yyyy (พ.ศ.) สำหรับแสดงใน UI
 */
export function formatYmdLocalThaiBE(ymd: string | null | undefined, empty: string = '—'): string {
  const ms = htmlDateValueToTimestampMs(ymd?.trim() || '');
  if (ms == null) return empty;
  return formatDateThaiBE(ms);
}

/** ชื่อวันในสัปดาห์ภาษาไทย (อาทิตย์…เสาร์) จาก yyyy-MM-dd local */
const THAI_WEEKDAY_NAMES = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์'] as const;

export function thaiWeekdayNameFromYmd(ymd: string | null | undefined): string {
  const ms = htmlDateValueToTimestampMs(ymd?.trim() || '');
  if (ms == null) return '';
  return THAI_WEEKDAY_NAMES[new Date(ms).getDay()] ?? '';
}

/** เช่น จันทร์ 15/06/2569 */
export function formatYmdLocalThaiBEWithWeekday(
  ymd: string | null | undefined,
  empty: string = '—',
): string {
  const datePart = formatYmdLocalThaiBE(ymd, '');
  if (!datePart) return empty;
  const dayName = thaiWeekdayNameFromYmd(ymd);
  return dayName ? `${dayName} ${datePart}` : datePart;
}

/** ช่วงวันที่เก็บเป็น yyyy-mm-dd (local) → dd/mm พ.ศ. - dd/mm พ.ศ. */
export function formatYmdRangeThaiBE(
  start: string | null | undefined,
  end: string | null | undefined,
  empty: string = '—',
): string {
  const a = htmlDateValueToTimestampMs(start?.trim() || '');
  const b = htmlDateValueToTimestampMs(end?.trim() || '');
  return formatDateRangeThaiBE(
    a != null ? a : undefined,
    b != null ? b : undefined,
    empty,
  );
}

function formatPartForStoredDisplay(input: Date | number | string | null | undefined): string {
  if (input == null || input === '') return '';
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return formatYmdLocalThaiBE(input, '');
  }
  return formatDateThaiBE(input as Date | number | string);
}

/**
 * แสดงวันที่ที่เก็บเป็น yyyy-mm-dd (local), timestamp (ms), Date, หรือ ISO string → dd/mm/yyyy พ.ศ.
 */
export function formatStoredDateThaiBE(
  input: Date | number | string | null | undefined,
  empty: string = '—',
): string {
  const p = formatPartForStoredDisplay(input);
  return p === '' ? empty : p;
}

/** ช่วงวันที่สำหรับข้อมูลที่อาจเป็น yyyy-mm-dd หรือ timestamp */
export function formatStoredDateRangeThaiBE(
  start: Date | number | string | null | undefined,
  end: Date | number | string | null | undefined,
  empty: string = '—',
): string {
  const a = formatPartForStoredDisplay(start);
  const b = formatPartForStoredDisplay(end);
  if (!a && !b) return empty;
  if (!a) return b;
  if (!b) return a;
  return `${a} - ${b}`;
}

/** แปลง yyyy-mm-dd ที่อาจเป็นปี พ.ศ. ให้เป็น ค.ศ. สำหรับเก็บ/คำนวณ */
export function normalizeStoredYmdToGregorian(ymd: string | null | undefined): string {
  const t = (ymd || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return t;
  let y = Number(m[1]);
  if (!Number.isFinite(y)) return t;
  while (y >= BE_YEAR_STORED_AS_CE_THRESHOLD) {
    y -= 543;
  }
  return `${y}-${m[2]}-${m[3]}`;
}

/**
 * ดึง YYYY-MM-DD ค.ศ. จากค่าที่เก็บในระบบ (yyyy-mm-dd, ISO datetime, dd/mm/yyyy พ.ศ. หรือ ค.ศ.)
 * ใช้จับวันหยุด HR Settings กับวันที่ timesheet โดยไม่ต้องแก้โค้ดทุกเดือน
 */
export function coerceToGregorianYmd(input: string | null | undefined): string {
  const t = String(input ?? '').trim();
  if (!t) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return normalizeStoredYmdToGregorian(`${iso[1]}-${iso[2]}-${iso[3]}`);
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(t);
  if (!dmy) return '';
  const dd = dmy[1].padStart(2, '0');
  const mm = dmy[2].padStart(2, '0');
  return normalizeStoredYmdToGregorian(`${dmy[3]}-${mm}-${dd}`);
}

export function gregorianYmdsEqual(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const x = coerceToGregorianYmd(a);
  const y = coerceToGregorianYmd(b);
  return Boolean(x) && x === y;
}

/** แปลง yyyy-mm-dd (local) → timestamp เที่ยงวัน — ใช้กับ DatePickerThaiBE โดยเก็บสตริงเดิมใน Firestore */
export function htmlDateValueToTimestampMs(iso: string | null | undefined): number | undefined {
  if (iso == null || iso === '') return undefined;
  const normalized =
    coerceToGregorianYmd(iso) || normalizeStoredYmdToGregorian(String(iso).trim().slice(0, 10));
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d, 12, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? undefined : dt.getTime();
}

/** เที่ยงวัน local จากวันที่ที่เก็บในระบบ — ใช้แทน `parseISO('yyyy-mm-dd')` ที่ตีความเป็น UTC */
export function localNoonDateFromStoredYmd(input: string | null | undefined): Date {
  const ms = htmlDateValueToTimestampMs(input);
  return ms != null ? new Date(ms) : new Date(NaN);
}

/** YYYY-MM ที่อาจเป็นปี พ.ศ. → ค.ศ. */
export function normalizeStoredYmToGregorian(ym: string | null | undefined): string {
  const t = (ym || '').trim();
  const m = /^(\d{4})-(\d{2})$/.exec(t);
  if (!m) return t;
  let y = Number(m[1]);
  if (!Number.isFinite(y)) return t;
  while (y >= BE_YEAR_STORED_AS_CE_THRESHOLD) y -= 543;
  return `${y}-${m[2]}`;
}

/** dd/mm/yyyy (ค.ศ.) — สำหรับเอกสารพิมพ์ภาษาอังกฤษ */
export function formatStoredDateGregorian(
  input: Date | number | string | null | undefined,
  empty: string = '—',
): string {
  const d = toDate(input as Date | number | string);
  if (!d) return empty;
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function formatStoredDateRangeGregorian(
  start: Date | number | string | null | undefined,
  end: Date | number | string | null | undefined,
  empty: string = '—',
): string {
  const a = formatStoredDateGregorian(start, '');
  const b = formatStoredDateGregorian(end, '');
  if (a === '' && b === '') return empty;
  if (a === '') return b;
  if (b === '') return a;
  return `${a} – ${b}`;
}

/** วันที่+เวลา ค.ศ. สำหรับสแตมป์พิมพ์เอกสาร EN */
export function formatDateTimeGregorian(input: Date | number | string | null | undefined): string {
  const d = toDate(input as Date | number | string);
  if (!d) return '';
  return `${formatStoredDateGregorian(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const PAYROLL_YM = /^(\d{4})-(\d{2})$/;

/**
 * งวดเงินเดือนเก็บเป็น YYYY-MM → ชื่อเดือนอังกฤษแบบย่อ (Jan…Dec)
 * สำหรับคอลัมน์ "ประจำเดือน" ใน office payroll
 */
export function formatPayrollYearMonthEnAbbrev(ym: string | null | undefined, empty: string = '—'): string {
  const s = normalizeStoredYmToGregorian(ym);
  const m = PAYROLL_YM.exec(s);
  if (!m) return empty;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isFinite(y) || mo < 1 || mo > 12) return empty;
  const d = new Date(y, mo - 1, 1, 12, 0, 0, 0);
  return d.toLocaleDateString('en-US', { month: 'short' });
}

/** งวดเงินเดือน YYYY-MM → ชื่อเดือนไทย + ปี พ.ศ. เช่น พฤษภาคม 2569 */
export function formatPayrollYearMonthThaiBE(ym: string | null | undefined, empty: string = '—'): string {
  const s = normalizeStoredYmToGregorian(ym);
  const m = PAYROLL_YM.exec(s);
  if (!m) return empty;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isFinite(y) || mo < 1 || mo > 12) return empty;
  const d = new Date(y, mo - 1, 1, 12, 0, 0, 0);
  const monthTh = d.toLocaleDateString('th-TH', { month: 'long' });
  return `${monthTh} ${y + 543}`;
}

/** งวดเงินเดือน YYYY-MM → เดือน/ปี พ.ศ. ตัวเลข เช่น 07/2569 (ไม่มีวัน) */
export function formatPayrollYearMonthMmYyyyThaiBE(ym: string | null | undefined, empty: string = '—'): string {
  const s = normalizeStoredYmToGregorian(ym);
  const m = PAYROLL_YM.exec(s);
  if (!m) return empty;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isFinite(y) || mo < 1 || mo > 12) return empty;
  return `${pad2(mo)}/${y + 543}`;
}

/** ช่วงงวด office payroll บนสลิป/เอกสาร — dd/mm/yyyy พ.ศ. และชื่อเดือนงวด */
export function formatOfficePayrollRunPeriodLabelThaiBE(
  run: { payrollPeriodStart?: string; payrollPeriodEnd?: string; payrollMonth?: string },
  empty: string = '—',
): string {
  const range = formatYmdRangeThaiBE(run.payrollPeriodStart, run.payrollPeriodEnd, '');
  const monthLabel = formatPayrollYearMonthThaiBE(run.payrollMonth, '');
  if (range && monthLabel && monthLabel !== '—') return `${range} (${monthLabel})`;
  if (range) return range;
  if (monthLabel && monthLabel !== '—') return monthLabel;
  return empty;
}

/** แปลงค่าวันที่จาก Firestore (ms, วินาที, yyyy-mm-dd, Timestamp) → timestamp ms */
export function coerceStoredDateToMs(input: unknown): number | undefined {
  if (input == null || input === '') return undefined;
  if (typeof input === 'number' && Number.isFinite(input)) {
    if (input > 0 && input < 1e12) return input * 1000;
    return input;
  }
  if (typeof input === 'string') {
    const t = input.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(t) && !t.includes('T')) return htmlDateValueToTimestampMs(t);
    const parsed = Date.parse(t);
    if (Number.isFinite(parsed)) return parsed;
    return undefined;
  }
  if (typeof input === 'object' && input !== null) {
    const ts = input as { toMillis?: () => number; seconds?: number };
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  }
  return undefined;
}

/** วันหมดอายุผ่านแล้ว — นับครบถึงสิ้นวัน (local) */
export function isStoredExpiryPast(input: unknown, now = Date.now()): boolean {
  const ms = coerceStoredDateToMs(input);
  if (ms == null || ms <= 0) return false;
  const end = new Date(ms);
  end.setHours(23, 59, 59, 999);
  return end.getTime() < now;
}

/** สถานะที่แสดงจริง — ถ้าวันหมดอายุผ่านแล้ว ไม่แสดง valid แม้ฟิลด์ status ใน DB ยังเป็น valid */
export function effectiveWorkerCredentialStatus(
  status: string | undefined,
  expiryDate: unknown,
  now = Date.now(),
  hasExpiry = true,
): 'valid' | 'expired' | 'revoked' | undefined {
  const s = (status || '').trim().toLowerCase();
  if (s === 'revoked') return 'revoked';
  if (hasExpiry === false) return 'valid';
  if (isStoredExpiryPast(expiryDate, now)) return 'expired';
  if (s === 'valid') return 'valid';
  if (s === 'expired') return 'expired';
  return undefined;
}

/** สถานะแสดงในตารางเอกสาร/ใบเซอร์ — เอกสาร (DOCUMENT) ไม่มีฟิลด์ status ใช้วันหมดอายุแทน */
export function effectiveCredentialRowStatus(
  kind: 'certificate' | 'document',
  status: string | undefined,
  expiryDate: unknown,
  now = Date.now(),
  hasExpiry = true,
): 'valid' | 'expired' | 'revoked' | undefined {
  if (kind === 'certificate') {
    return effectiveWorkerCredentialStatus(status, expiryDate, now, hasExpiry);
  }
  if (hasExpiry === false) return 'valid';
  const ms = coerceStoredDateToMs(expiryDate);
  if (ms == null || ms <= 0) return undefined;
  return isStoredExpiryPast(expiryDate, now) ? 'expired' : 'valid';
}
