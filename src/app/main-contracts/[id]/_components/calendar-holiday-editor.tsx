'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Plus, Trash2 } from 'lucide-react';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import {
  formatYmdLocalThaiBE,
  normalizeStoredYmdToGregorian,
  thaiWeekdayNameFromYmd,
  timestampToHtmlDateValue,
} from '@/lib/date-thai';
import type { CalendarHolidayEntry } from '@/lib/contract-position-rate-extras';

function gregorianYearFromHolidayDate(date: string): number | null {
  const ymd = normalizeStoredYmdToGregorian(date) || String(date || '').trim().slice(0, 10);
  const y = Number(ymd.slice(0, 4));
  return Number.isFinite(y) && y >= 1900 && y < 2400 ? y : null;
}

function currentGregorianYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 4),
  );
}

export function CalendarHolidayEditor({
  title,
  disabled,
  holidays,
  setHolidays,
}: {
  title: string;
  disabled?: boolean;
  holidays: CalendarHolidayEntry[];
  setHolidays: React.Dispatch<React.SetStateAction<CalendarHolidayEntry[]>>;
}) {
  const [pickTs, setPickTs] = useState<number | null>(null);
  const [rowLabel, setRowLabel] = useState('');
  const [yearFilter, setYearFilter] = useState<number>(() => currentGregorianYear());

  /** เรียงจากต้นปี → ปลายปี (วันที่แบบ yyyy-MM-dd); วันเดียวกันเรียงตามชื่อ */
  const sortedHolidays = useMemo(
    () =>
      [...holidays].sort(
        (a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label, 'th'),
      ),
    [holidays],
  );

  const yearOptions = useMemo(() => {
    const years = new Set<number>();
    for (const h of holidays) {
      const y = gregorianYearFromHolidayDate(h.date);
      if (y != null) years.add(y);
    }
    years.add(currentGregorianYear());
    years.add(yearFilter);
    return [...years].sort((a, b) => b - a);
  }, [holidays, yearFilter]);

  useEffect(() => {
    if (yearOptions.includes(yearFilter)) return;
    setYearFilter(yearOptions[0] ?? currentGregorianYear());
  }, [yearOptions, yearFilter]);

  const visibleHolidays = useMemo(
    () =>
      sortedHolidays.filter((h) => gregorianYearFromHolidayDate(h.date) === yearFilter),
    [sortedHolidays, yearFilter],
  );

  const removeHoliday = (h: CalendarHolidayEntry) => {
    setHolidays((prev) => {
      const idx = prev.findIndex((x) => x.date === h.date && x.label === h.label);
      if (idx < 0) return prev;
      return [...prev.slice(0, idx), ...prev.slice(idx + 1)];
    });
  };

  const addRow = () => {
    if (disabled || pickTs == null || !rowLabel.trim()) return;
    const date = normalizeStoredYmdToGregorian(timestampToHtmlDateValue(pickTs));
    if (!date) return;
    const row = { date, label: rowLabel.trim() };
    setHolidays((prev) =>
      [...prev, row].sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label, 'th')),
    );
    const addedYear = gregorianYearFromHolidayDate(date);
    if (addedYear != null) setYearFilter(addedYear);
    setPickTs(null);
    setRowLabel('');
  };

  return (
    <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">{title}</p>
        <div className="flex items-center gap-2">
          <Label htmlFor="calendar-holiday-year-filter" className="text-[10px] text-muted-foreground whitespace-nowrap">
            ปีที่แสดง
          </Label>
          <Select
            value={String(yearFilter)}
            onValueChange={(v) => setYearFilter(Number(v))}
          >
            <SelectTrigger id="calendar-holiday-year-filter" className="h-8 w-[7.5rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {yearOptions.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  พ.ศ. {y + 543}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="grid gap-1">
          <Label className="text-[10px] text-muted-foreground">เลือกวันที่จากปฏิทิน</Label>
          <DatePickerThaiBE
            value={pickTs ?? undefined}
            onChange={(ms) => setPickTs(ms)}
            disabled={disabled}
            placeholder="เลือกวันที่"
          />
        </div>
        <div className="grid gap-1">
          <Label className="text-[10px] text-muted-foreground">ชื่อวันหยุด / เหตุการณ์</Label>
          <Input
            disabled={disabled}
            value={rowLabel}
            onChange={(e) => setRowLabel(e.target.value)}
            placeholder="เช่น วันขึ้นปีใหม่"
          />
        </div>
        <Button type="button" variant="secondary" size="sm" className="h-9" disabled={disabled} onClick={addRow}>
          <Plus className="h-4 w-4 mr-1" /> เพิ่ม
        </Button>
      </div>
      {sortedHolidays.length > 0 ? (
        visibleHolidays.length > 0 ? (
          <ul className="space-y-1 text-xs border-t pt-2">
            {visibleHolidays.map((h, i) => {
              const weekday = thaiWeekdayNameFromYmd(h.date);
              return (
                <li
                  key={`${h.date}|${h.label}|${i}`}
                  className="flex items-center justify-between gap-2 rounded bg-background px-2 py-1"
                >
                  <span>
                    <span className="text-primary">
                      {weekday ? `${weekday} ` : ''}
                      <span className="font-mono">{formatYmdLocalThaiBE(h.date, h.date)}</span>
                    </span>
                    <span className="text-muted-foreground"> - {h.label}</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 text-destructive"
                    disabled={disabled}
                    onClick={() => removeHoliday(h)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[11px] text-muted-foreground border-t pt-2">
            ไม่มีวันหยุดในปี พ.ศ. {yearFilter + 543} — เลือกปีอื่น หรือเพิ่มวันที่ใหม่
          </p>
        )
      ) : null}
    </div>
  );
}
