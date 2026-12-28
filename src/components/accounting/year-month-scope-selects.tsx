'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  MONTH_SCOPE_SELECT_OPTIONS,
  YEAR_SCOPE_ALL,
  isMonthScopeLookback,
  isYearScopeAll,
  parseYearScopeFromSelect,
  yearCeToBe,
  yearScopeToSelectValue,
  type YearScopeValue,
} from '@/lib/date/year-month-scope-filter';

type YearMonthScopeSelectsProps = {
  idPrefix: string;
  yearCe: YearScopeValue;
  monthScope: string;
  yearOptionsCe: number[];
  onYearCeChange: (yearCe: YearScopeValue) => void;
  onMonthScopeChange: (monthScope: string) => void;
  /** แสดงตัวเลือก «ทุกปี» (เช่น หน้าสัญญาหลัก) */
  allowAllYears?: boolean;
  yearTriggerClassName?: string;
  monthTriggerClassName?: string;
};

/** ช่องเลือกปี (พ.ศ.) + เดือน — ค่าเริ่มต้นใช้ปี/เดือนปัจจุบันจาก parent */
export function YearMonthScopeSelects({
  idPrefix,
  yearCe,
  monthScope,
  yearOptionsCe,
  onYearCeChange,
  onMonthScopeChange,
  allowAllYears = false,
  yearTriggerClassName,
  monthTriggerClassName,
}: YearMonthScopeSelectsProps) {
  const lookback = isMonthScopeLookback(monthScope);
  const yearNumeric: number | null = isYearScopeAll(yearCe) ? null : Number(yearCe);
  const years =
    yearNumeric != null && !yearOptionsCe.includes(yearNumeric)
      ? [yearNumeric, ...yearOptionsCe].sort((a, b) => b - a)
      : [...yearOptionsCe].sort((a, b) => b - a);

  return (
    <>
      <Select
        value={yearScopeToSelectValue(yearCe)}
        onValueChange={(v) => onYearCeChange(parseYearScopeFromSelect(v))}
        disabled={lookback}
      >
        <SelectTrigger
          id={`${idPrefix}-year`}
          className={cn('h-10 w-[min(100%,8.5rem)] shrink-0 bg-background', yearTriggerClassName)}
          aria-label="เลือกปี"
        >
          <SelectValue placeholder="เลือกปี" />
        </SelectTrigger>
        <SelectContent>
          {allowAllYears ? <SelectItem value={YEAR_SCOPE_ALL}>ทุกปี</SelectItem> : null}
          {years.map((y) => (
            <SelectItem key={y} value={String(y)}>
              พ.ศ. {yearCeToBe(y)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={monthScope} onValueChange={onMonthScopeChange}>
        <SelectTrigger
          id={`${idPrefix}-month`}
          className={cn('h-10 w-[min(100%,11rem)] shrink-0 bg-background', monthTriggerClassName)}
          aria-label="เลือกเดือน"
        >
          <SelectValue placeholder="เลือกเดือน" />
        </SelectTrigger>
        <SelectContent>
          {MONTH_SCOPE_SELECT_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
