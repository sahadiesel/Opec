/**
 * ชื่อประเภทวัน (event) ทั้งระบบ — แหล่งเดียว
 * ยกเลิกคำว่า Travel Day → ใช้「วันเดินทาง (Mob)」
 * `travel_day` เก็บใน schema เพื่อข้อมูลเก่า แต่ไม่เสนอในตัวเลือกสร้างใหม่
 */
import type { RateConditionEventType } from '@/lib/types';

export const RATE_CONDITION_EVENT_LABELS: Record<RateConditionEventType, string> = {
  work_day: 'วันทำงานปกติ (Work Day)',
  off_day_worked: 'ทำงานวันหยุด (Off Day Worked)',
  public_holiday_worked: 'ทำงานวันหยุดนักขัตฤกษ์',
  /** @deprecated ใช้ mobilization_day — แสดงชื่อเดียวกับ Mob */
  travel_day: 'วันเดินทาง (Mob)',
  standby_day: 'วันแสตนบาย (Standby)',
  mobilization_day: 'วันเดินทาง (Mob)',
  demobilization_day: 'วันเดินทางกลับ (Demob)',
  brief_day: 'วัน Brief',
  training_day: 'วันอบรม (Training)',
  sick_leave_paid: 'ลาป่วย (Paid Sick Leave)',
  vacation_paid: 'ลาพักร้อน (Paid Vacation)',
  unpaid_leave: 'ลาไม่รับค่าจ้าง (Unpaid)',
  night_shift: 'กะกลางคืน (Night Shift)',
  half_day: 'ครึ่งวัน (Half Day)',
  early_return: 'กลับก่อนกำหนด (Early Return)',
  client_cancellation: 'ลูกค้ายกเลิกงาน',
  replacement_day: 'วันเปลี่ยนตัวคนงาน',
  other: 'อื่น ๆ (Other)',
};

/** ประเภทที่เลิกเสนอใน dropdown สร้างใหม่ (ข้อมูลเก่ายังอ่านได้) */
export const DEPRECATED_RATE_CONDITION_EVENT_TYPES: readonly RateConditionEventType[] = [
  'travel_day',
] as const;

export function rateConditionEventLabel(eventType: string | undefined | null): string {
  if (!eventType) return '—';
  return (
    RATE_CONDITION_EVENT_LABELS[eventType as RateConditionEventType] ||
    String(eventType)
  );
}

/** ตัวเลือก dropdown ทั่วไป — ไม่รวม travel_day */
export function rateConditionEventSelectOptions(
  include?: readonly RateConditionEventType[],
): { label: string; value: RateConditionEventType }[] {
  const keys = (include?.length
    ? include
    : (Object.keys(RATE_CONDITION_EVENT_LABELS) as RateConditionEventType[])
  ).filter((k) => !DEPRECATED_RATE_CONDITION_EVENT_TYPES.includes(k));
  return keys.map((value) => ({
    value,
    label: RATE_CONDITION_EVENT_LABELS[value],
  }));
}

/** ตัวเลือกลงเวลา Wave (ชุดสั้น) — ไม่มี Travel Day · Mob = วันเดินทาง (Mob) */
export const TIMESHEET_WAVE_EVENT_OPTIONS: {
  label: string;
  value: RateConditionEventType;
}[] = [
  { label: 'วันทำงาน (Work)', value: 'work_day' },
  { label: 'สแตนด์บาย (Standby)', value: 'standby_day' },
  { label: RATE_CONDITION_EVENT_LABELS.mobilization_day, value: 'mobilization_day' },
  { label: RATE_CONDITION_EVENT_LABELS.demobilization_day, value: 'demobilization_day' },
  { label: 'ไม่จ่ายค่าแรง (Unpaid)', value: 'unpaid_leave' },
];
