'use client';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export const PAYROLL_MONTH_FILTER_LATEST2 = 'latest2';

export function PayrollYearMonthFilter({
  years,
  year,
  month,
  onYearChange,
  onMonthChange,
}: {
  years: string[];
  /** `all` หรือ ค.ศ. */
  year: string;
  /** `latest2` | `all` | `01`–`12` */
  month: string;
  onYearChange: (value: string) => void;
  onMonthChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">ปี</Label>
        <Select value={year} onValueChange={onYearChange}>
          <SelectTrigger className="h-9 w-[118px]" aria-label="กรองปี">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">ทุกปี</SelectItem>
            {years.map((y) => (
              <SelectItem key={y} value={y}>
                {Number(y) + 543}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">เดือน</Label>
        <Select value={month} onValueChange={onMonthChange}>
          <SelectTrigger className="h-9 w-[168px]" aria-label="กรองเดือน">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={PAYROLL_MONTH_FILTER_LATEST2}>2 เดือนล่าสุด</SelectItem>
            <SelectItem value="all">ทุกเดือน</SelectItem>
            {THAI_MONTHS.map((name, index) => {
              const mm = String(index + 1).padStart(2, '0');
              return (
                <SelectItem key={mm} value={mm}>
                  {name}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
