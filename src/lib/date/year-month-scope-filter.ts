/** กรองปี + เดือน สำหรับหน้าบัญชี (หัก ณ ที่จ่าย / ปกส. ฯลฯ) */

export const MONTH_SCOPE_LAST_2 = 'LAST_2';
export const MONTH_SCOPE_LAST_3 = 'LAST_3';
/** ทุกเดือนในปีที่เลือก */
export const MONTH_SCOPE_ALL = 'ALL';
/** ทุกปี (ไม่จำกัดปี ค.ศ.) */
export const YEAR_SCOPE_ALL = 'ALL';

export type YearScopeValue = number | typeof YEAR_SCOPE_ALL;

export type MonthScopeLookback = typeof MONTH_SCOPE_LAST_2 | typeof MONTH_SCOPE_LAST_3;

/** ค่าช่องเลือกเดือน: ALL | LAST_2 | LAST_3 | '01'..'12' */
export type MonthScopeValue = typeof MONTH_SCOPE_ALL | MonthScopeLookback | string;

const TH_MONTH_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
] as const;

export function isMonthScopeAll(v: string): boolean {
  return v === MONTH_SCOPE_ALL;
}

export function isYearScopeAll(yearScope: YearScopeValue): boolean {
  return yearScope === YEAR_SCOPE_ALL;
}

export function yearScopeToSelectValue(yearScope: YearScopeValue): string {
  return isYearScopeAll(yearScope) ? YEAR_SCOPE_ALL : String(yearScope);
}

export function parseYearScopeFromSelect(value: string): YearScopeValue {
  if (value === YEAR_SCOPE_ALL) return YEAR_SCOPE_ALL;
  const y = Number(value);
  return Number.isFinite(y) ? y : currentYearCe();
}

export function isMonthScopeLookback(v: string): v is MonthScopeLookback {
  return v === MONTH_SCOPE_LAST_2 || v === MONTH_SCOPE_LAST_3;
}

export function currentYearCe(asOf: Date = new Date()): number {
  return asOf.getFullYear();
}

/** เดือนปัจจุบันแบบ '01'..'12' */
export function currentMonthMm(asOf: Date = new Date()): string {
  return String(asOf.getMonth() + 1).padStart(2, '0');
}

export function yearCeToBe(yearCe: number): number {
  return yearCe + 543;
}

/** ตัวเลือกเดือน: ทุกเดือน · 2/3 เดือนย้อนหลัง · ม.ค.–ธ.ค. */
export const MONTH_SCOPE_SELECT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: MONTH_SCOPE_ALL, label: 'ทุกเดือน' },
  { value: MONTH_SCOPE_LAST_2, label: '2 เดือนย้อนหลัง' },
  { value: MONTH_SCOPE_LAST_3, label: '3 เดือนย้อนหลัง' },
  ...TH_MONTH_SHORT.map((label, i) => ({
    value: String(i + 1).padStart(2, '0'),
    label,
  })),
];

/**
 * ชุด YYYY-MM ที่ตรงกับตัวกรอง
 * - ALL: ม.ค.–ธ.ค. ของปีที่เลือก
 * - LAST_2 / LAST_3: นับจากวันปัจจุบันรวมเดือนนี้ (เช่น ก.ค. → LAST_2 = มิ.ย.+ก.ค.)
 * - '01'..'12': เดือนนั้นในปีที่เลือก (ค.ศ.)
 */
export function resolveYearMonthScopeSet(
  yearCe: number,
  monthScope: string,
  asOf: Date = new Date(),
): Set<string> {
  if (isMonthScopeAll(monthScope)) {
    const set = new Set<string>();
    for (let m = 1; m <= 12; m += 1) {
      set.add(`${yearCe}-${String(m).padStart(2, '0')}`);
    }
    return set;
  }
  if (isMonthScopeLookback(monthScope)) {
    const count = monthScope === MONTH_SCOPE_LAST_2 ? 2 : 3;
    const set = new Set<string>();
    for (let i = 0; i < count; i += 1) {
      const d = new Date(asOf.getFullYear(), asOf.getMonth() - i, 1);
      set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return set;
  }
  const mm = /^\d{2}$/.test(monthScope) && Number(monthScope) >= 1 && Number(monthScope) <= 12
    ? monthScope
    : currentMonthMm(asOf);
  return new Set([`${yearCe}-${mm}`]);
}

export function ymMatchesYearMonthScope(
  ym: string | null | undefined,
  yearCe: YearScopeValue,
  monthScope: string,
  asOf?: Date,
): boolean {
  if (!ym) return false;
  const key = String(ym).trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(key)) return false;
  if (isYearScopeAll(yearCe)) {
    if (isMonthScopeAll(monthScope)) return true;
    if (isMonthScopeLookback(monthScope)) {
      return resolveYearMonthScopeSet(currentYearCe(asOf), monthScope, asOf).has(key);
    }
    const mm =
      /^\d{2}$/.test(monthScope) && Number(monthScope) >= 1 && Number(monthScope) <= 12
        ? monthScope
        : null;
    if (mm) return key.slice(5, 7) === mm;
    return true;
  }
  return resolveYearMonthScopeSet(Number(yearCe), monthScope, asOf).has(key);
}

/** รายการปี ค.ศ. สำหรับ dropdown — รวมปีปัจจุบันและปีจากข้อมูล */
export function buildYearCeOptions(
  ymKeys: Iterable<string>,
  asOf: Date = new Date(),
): number[] {
  const set = new Set<number>([currentYearCe(asOf)]);
  for (const ym of ymKeys) {
    const y = Number(String(ym).slice(0, 4));
    if (Number.isFinite(y) && y >= 2000 && y <= 2100) set.add(y);
  }
  return Array.from(set).sort((a, b) => b - a);
}

export function describeYearMonthScopeFilter(yearCe: YearScopeValue, monthScope: string): string {
  if (isYearScopeAll(yearCe)) {
    if (isMonthScopeAll(monthScope)) return 'ทุกเดือน ทุกปี';
    if (monthScope === MONTH_SCOPE_LAST_2) return '2 เดือนย้อนหลัง (ทุกปี)';
    if (monthScope === MONTH_SCOPE_LAST_3) return '3 เดือนย้อนหลัง (ทุกปี)';
    const mi = Number(monthScope);
    if (Number.isFinite(mi) && mi >= 1 && mi <= 12) {
      return `${TH_MONTH_SHORT[mi - 1]} ทุกปี`;
    }
    return 'ทุกปี';
  }
  if (isMonthScopeAll(monthScope)) return `ทุกเดือน พ.ศ. ${yearCeToBe(Number(yearCe))}`;
  if (monthScope === MONTH_SCOPE_LAST_2) return '2 เดือนย้อนหลัง (รวมเดือนปัจจุบัน)';
  if (monthScope === MONTH_SCOPE_LAST_3) return '3 เดือนย้อนหลัง (รวมเดือนปัจจุบัน)';
  const mi = Number(monthScope);
  if (Number.isFinite(mi) && mi >= 1 && mi <= 12) {
    return `${TH_MONTH_SHORT[mi - 1]} พ.ศ. ${yearCeToBe(Number(yearCe))}`;
  }
  return `ปี พ.ศ. ${yearCeToBe(Number(yearCe))}`;
}
