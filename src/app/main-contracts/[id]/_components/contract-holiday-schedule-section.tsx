'use client';

import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CalendarHolidayEditor } from './calendar-holiday-editor';
import type { WeeklyRestPattern, CalendarHolidayEntry } from '@/lib/contract-position-rate-extras';
import { WEEKLY_REST_OPTIONS } from '@/lib/contract-position-rate-extras';

interface ContractHolidayScheduleSectionProps {
  disabled: boolean;
  canViewCostFields: boolean;
  /** false = ซ่อนฝั่ง payroll */
  showPayrollSide?: boolean;
  sellWeeklyPattern: WeeklyRestPattern;
  setSellWeeklyPattern: (v: WeeklyRestPattern) => void;
  costWeeklyPattern: WeeklyRestPattern;
  setCostWeeklyPattern: (v: WeeklyRestPattern) => void;
  sellCalendarHolidays: CalendarHolidayEntry[];
  setSellCalendarHolidays: React.Dispatch<React.SetStateAction<CalendarHolidayEntry[]>>;
  costCalendarHolidays: CalendarHolidayEntry[];
  setCostCalendarHolidays: React.Dispatch<React.SetStateAction<CalendarHolidayEntry[]>>;
  /** ดึงปฏิทิน+รูปแบบวันหยุดประจำสัปดาห์จาก HR Settings มาใส่ฝั่งนั้น */
  onImportFromHrSettings?: (side: 'sell' | 'cost') => void | Promise<void>;
  importFromHrBusySide?: 'sell' | 'cost' | null;
}

function ImportHrButton({
  disabled,
  busy,
  onClick,
}: {
  disabled: boolean;
  busy: boolean;
  onClick?: () => void;
}) {
  if (!onClick) return null;
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className="h-8 w-full sm:w-auto shrink-0 text-[11px] gap-1.5"
      disabled={disabled || busy}
      title={disabled ? 'ต้องเปิดโหมดแก้ไขก่อน จึงดึงวันหยุดได้' : undefined}
      onClick={() => void onClick()}
    >
      <Download className="h-3.5 w-3.5" />
      {busy ? 'กำลังดึง…' : 'ดึงค่าจากวันหยุดใน HR Setting'}
    </Button>
  );
}

function HolidaySidePanel({
  title,
  titleClassName,
  panelClassName,
  disabled,
  busy,
  onImport,
  weeklyPattern,
  setWeeklyPattern,
  holidays,
  setHolidays,
}: {
  title: string;
  titleClassName: string;
  panelClassName: string;
  disabled: boolean;
  busy: boolean;
  onImport?: () => void;
  weeklyPattern: WeeklyRestPattern;
  setWeeklyPattern: (v: WeeklyRestPattern) => void;
  holidays: CalendarHolidayEntry[];
  setHolidays: React.Dispatch<React.SetStateAction<CalendarHolidayEntry[]>>;
}) {
  return (
    <div className={`space-y-3 rounded-lg border p-4 min-w-0 ${panelClassName}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h4 className={`text-sm font-bold ${titleClassName}`}>{title}</h4>
        <ImportHrButton disabled={disabled} busy={busy} onClick={onImport} />
      </div>
      <div className="grid gap-2">
        <Label className="text-xs">รูปแบบวันหยุดประจำสัปดาห์</Label>
        <Select
          disabled={disabled}
          value={weeklyPattern}
          onValueChange={(v) => setWeeklyPattern(v as WeeklyRestPattern)}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WEEKLY_REST_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <CalendarHolidayEditor
        title="วันหยุดเพิ่มเติม (เลือกจากปฏิทิน)"
        disabled={disabled}
        holidays={holidays}
        setHolidays={setHolidays}
      />
    </div>
  );
}

export function ContractHolidayScheduleSection({
  disabled,
  canViewCostFields,
  showPayrollSide = true,
  sellWeeklyPattern,
  setSellWeeklyPattern,
  costWeeklyPattern,
  setCostWeeklyPattern,
  sellCalendarHolidays,
  setSellCalendarHolidays,
  costCalendarHolidays,
  setCostCalendarHolidays,
  onImportFromHrSettings,
  importFromHrBusySide = null,
}: ContractHolidayScheduleSectionProps) {
  const showCost = canViewCostFields && showPayrollSide;

  return (
    <div className="space-y-3 rounded-lg border border-dashed border-primary/30 bg-muted/10 p-4">
      <div>
        <Label className="text-base font-semibold">วันหยุด / วันพิเศษ (ใช้ร่วมทุกตำแหน่งในสัญญานี้)</Label>
        <p className="text-xs text-muted-foreground mt-1">
          {showCost
            ? 'แยกปฏิทินคนละชุด — วางบิลลูกค้าใช้ฝั่ง Billing · จ่ายลูกจ้างใช้ฝั่ง Payroll ไม่ดึงข้ามฝั่ง'
            : 'ฝั่งวางบิลตั้งที่สัญญานี้'}
        </p>
      </div>

      <div className={`grid gap-4 ${showCost ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
        <HolidaySidePanel
          title="ฝั่งขาย / วางบิล (Billing)"
          titleClassName="text-primary"
          panelClassName="border-primary/20 bg-primary/5"
          disabled={disabled}
          busy={importFromHrBusySide === 'sell'}
          onImport={onImportFromHrSettings ? () => void onImportFromHrSettings('sell') : undefined}
          weeklyPattern={sellWeeklyPattern}
          setWeeklyPattern={setSellWeeklyPattern}
          holidays={sellCalendarHolidays}
          setHolidays={setSellCalendarHolidays}
        />

        {showCost ? (
          <HolidaySidePanel
            title="ฝั่งต้นทุน / Payroll"
            titleClassName="text-amber-900"
            panelClassName="border-amber-200/80 bg-amber-50/40"
            disabled={disabled}
            busy={importFromHrBusySide === 'cost'}
            onImport={onImportFromHrSettings ? () => void onImportFromHrSettings('cost') : undefined}
            weeklyPattern={costWeeklyPattern}
            setWeeklyPattern={setCostWeeklyPattern}
            holidays={costCalendarHolidays}
            setHolidays={setCostCalendarHolidays}
          />
        ) : null}
      </div>
    </div>
  );
}
