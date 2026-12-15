/**
 * ชื่อประเภทวัน (event) ทั้งระบบ — แหล่งเดียว
 * ยกเลิกคำว่า Travel Day → ใช้「วันเดินทาง (Mob)」
 * `travel_day` เก็บใน schema เพื่อข้อมูลเก่า แต่ไม่เสนอในตัวเลือกสร้างใหม่
 */
import type { RateConditionEventType } from '@/lib/types';
import { PREMOB_BOARD_EVENT } from '@/lib/timesheet/board-day-code';

export const RATE_CONDITION_EVENT_LABELS: Record<RateConditionEventType, string> = {
  work_day: 'วันทำงานปกติ (Work Day)',
  off_day_worked: 'ทำงานวันหยุด (Off Day Worked)',
  public_holiday_worked: 'ทำงานวันหยุดนักขัตฤกษ์',
  /** @deprecated ใช้ mobilization_day — แสดงชื่อเดียวกับ Mob */
  travel_day: 'วันเดินทาง (Mob)',
  standby_day: 'Standby (SB)',
  mobilization_day: 'Mob (MO)',
  demobilization_day: 'Demob (DM)',
  brief_day: 'Brief (BF)',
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

/** ตัวเลือกลงเวลา Wave — รหัสเดียวกับตารางและใบแจ้งหนี้ */
export const TIMESHEET_WAVE_EVENT_OPTIONS: {
  label: string;
  value: RateConditionEventType | typeof PREMOB_BOARD_EVENT;
}[] = [
  { label: 'ทำงาน (W)', value: 'work_day' },
  { label: 'Premob (PM)', value: PREMOB_BOARD_EVENT },
  { label: 'Brief (BF)', value: 'brief_day' },
  { label: 'Mob (MO)', value: 'mobilization_day' },
  { label: 'Demob (DM)', value: 'demobilization_day' },
  { label: 'Standby (SB)', value: 'standby_day' },
  { label: 'ไม่จ่ายค่าแรง (Unpaid)', value: 'unpaid_leave' },
];
