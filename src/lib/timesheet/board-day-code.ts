/**
 * รหัสช่องบนตารางลงเวลา — ให้ตรงกับขั้นในหน้า Mobilization และบรรทัดใบแจ้งหนี้
 * Premob = PM · Brief = BF · Mob = MO · Demob = DM · Standby = SB
 *
 * Premob ยังเก็บเป็น standby_day (คิดเงินแบบ SB) แต่ต้องแยกจาก Standby ธรรมดา
 */

export const PREMOB_BOARD_EVENT = 'premob_day';

export function isPremobStandbyTimesheet(
  ts: { eventType?: string; remark?: string; mobBoardCode?: string } | null | undefined,
): boolean {
  if (!ts || String(ts.eventType || '') !== 'standby_day') return false;
  if (ts.mobBoardCode === 'SB') return false;
  if (ts.mobBoardCode === 'PM') return true;
  return /pre-?mob/i.test(String(ts.remark || ''));
}

/** ค่าใน dropdown → eventType ที่บันทึกจริง */
export function storedEventFromBoardSelection(value: string): string {
  return value === PREMOB_BOARD_EVENT ? 'standby_day' : value;
}

/** eventType ที่บันทึก → ค่าใน dropdown */
export function boardSelectionFromTimesheet(
  ts: { eventType?: string; remark?: string; mobBoardCode?: string } | null | undefined,
): string {
  if (!ts?.eventType) return 'work_day';
  if (isPremobStandbyTimesheet(ts)) return PREMOB_BOARD_EVENT;
  return ts.eventType;
}
