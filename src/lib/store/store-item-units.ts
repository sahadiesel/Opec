import type { StoreItem, StoreItemUnit } from '@/lib/types';
import { DEFAULT_CERTIFICATE_WARNING_DAYS, storeItemRequiresCertificate } from '@/lib/types';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';

export type StoreItemUnitDraft = {
  id?: string;
  serialNo: string;
  testingInProgress: boolean;
  testDate: string;
  expiryDate: string;
  warningDays: number;
  certificate: StoreItemUnit['certificate'];
  pendingFile?: File | null;
};

export function emptyStoreItemUnitDraft(warningDays = DEFAULT_CERTIFICATE_WARNING_DAYS): StoreItemUnitDraft {
  return {
    serialNo: '',
    testingInProgress: false,
    testDate: '',
    expiryDate: '',
    warningDays,
    certificate: null,
    pendingFile: null,
  };
}

export function storeItemUnitDraftFromUnit(unit: StoreItemUnit): StoreItemUnitDraft {
  return {
    id: unit.id,
    serialNo: unit.serialNo || '',
    testingInProgress: unit.testingInProgress === true || unit.status === 'TESTING',
    testDate: unit.testDate || '',
    expiryDate: unit.expiryDate || '',
    warningDays: unit.warningDays || DEFAULT_CERTIFICATE_WARNING_DAYS,
    certificate: unit.certificate ?? null,
    pendingFile: null,
  };
}

export function certificateWarningDaysOf(
  item: Pick<StoreItem, 'certificateWarningDays'> | null | undefined,
  unit?: Pick<StoreItemUnit, 'warningDays'> | null,
): number {
  const fromUnit = Number(unit?.warningDays);
  if (Number.isFinite(fromUnit) && fromUnit >= 0) return Math.floor(fromUnit);
  const fromItem = Number(item?.certificateWarningDays);
  if (Number.isFinite(fromItem) && fromItem >= 0) return Math.floor(fromItem);
  return DEFAULT_CERTIFICATE_WARNING_DAYS;
}

export function daysUntilYmd(expiryYmd: string, todayYmd = thailandTodayYmd()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) return null;
  const expiry = Date.UTC(Number(expiryYmd.slice(0, 4)), Number(expiryYmd.slice(5, 7)) - 1, Number(expiryYmd.slice(8, 10)));
  const today = Date.UTC(Number(todayYmd.slice(0, 4)), Number(todayYmd.slice(5, 7)) - 1, Number(todayYmd.slice(8, 10)));
  return Math.round((expiry - today) / 86_400_000);
}

export function storeItemUnitIsTesting(unit: Pick<StoreItemUnit, 'status' | 'testingInProgress'>): boolean {
  return unit.status === 'TESTING' || unit.testingInProgress === true;
}

export function storeItemUnitCanIssue(
  unit: StoreItemUnit,
  todayYmd = thailandTodayYmd(),
): { ok: true } | { ok: false; reason: string } {
  if (unit.status !== 'IN_STOCK' && unit.status !== 'TESTING') {
    return { ok: false, reason: 'ชิ้นนี้ไม่อยู่ในคลัง' };
  }
  if (storeItemUnitIsTesting(unit)) {
    return { ok: false, reason: 'กำลังจัดทำการทดสอบ ยังเบิกไม่ได้' };
  }
  if (!unit.certificate?.downloadUrl) {
    return { ok: false, reason: 'ยังไม่มีใบเซอร์แนบ' };
  }
  if (!unit.serialNo.trim()) {
    return { ok: false, reason: 'ยังไม่มีรหัสอุปกรณ์' };
  }
  const remaining = unit.expiryDate ? daysUntilYmd(unit.expiryDate, todayYmd) : null;
  if (remaining != null && remaining < 0) {
    return { ok: false, reason: 'ใบเซอร์หมดอายุแล้ว' };
  }
  return { ok: true };
}

export function validateStoreItemUnitDraft(draft: StoreItemUnitDraft, index: number): string | null {
  const label = `ชิ้นที่ ${index + 1}`;
  if (!draft.serialNo.trim()) return `${label}: ใส่รหัสอุปกรณ์`;
  if (draft.testingInProgress) return null;
  if (!draft.certificate && !draft.pendingFile) return `${label}: แนบใบเซอร์ หรือติ๊กว่ากำลังจัดทำการทดสอบ`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.testDate)) return `${label}: ใส่วันทดสอบ`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.expiryDate)) return `${label}: ใส่วันหมดอายุ`;
  if (!Number.isFinite(draft.warningDays) || draft.warningDays < 0) return `${label}: ใส่ระยะเวลาแจ้งเตือนก่อนหมดอายุ`;
  return null;
}

export function validateStoreItemUnitDrafts(
  drafts: StoreItemUnitDraft[],
  expectedCount: number,
  reservedSerials?: Iterable<string>,
): string | null {
  if (drafts.length !== expectedCount) {
    return `ต้องลงรหัสและใบเซอร์ครบ ${expectedCount} ชิ้น`;
  }
  const seen = new Set<string>();
  const reserved = new Set(
    [...(reservedSerials ?? [])].map((serial) => serial.trim().toLowerCase()).filter(Boolean),
  );
  for (let i = 0; i < drafts.length; i++) {
    const error = validateStoreItemUnitDraft(drafts[i], i);
    if (error) return error;
    const serial = drafts[i].serialNo.trim().toLowerCase();
    if (seen.has(serial) || reserved.has(serial)) return `รหัสอุปกรณ์ซ้ำ: ${drafts[i].serialNo.trim()}`;
    seen.add(serial);
  }
  return null;
}

export function warehouseUnitsForItem(units: StoreItemUnit[] | undefined, itemId: string): StoreItemUnit[] {
  return (units ?? []).filter(
    (unit) => unit.itemId === itemId && (unit.status === 'IN_STOCK' || unit.status === 'TESTING'),
  );
}

export function issuableUnitsForItem(units: StoreItemUnit[] | undefined, itemId: string): StoreItemUnit[] {
  return warehouseUnitsForItem(units, itemId).filter((unit) => storeItemUnitCanIssue(unit).ok);
}

export function issuedUnitsForHolder(
  units: StoreItemUnit[] | undefined,
  itemId: string,
  holder: { workerId?: string; assignmentId?: string; officeStaffId?: string },
): StoreItemUnit[] {
  return (units ?? []).filter((unit) => {
    if (unit.itemId !== itemId || unit.status !== 'ISSUED') return false;
    if (holder.officeStaffId) return unit.issuedOfficeStaffId === holder.officeStaffId;
    if (holder.assignmentId) return unit.issuedAssignmentId === holder.assignmentId;
    if (holder.workerId) return unit.issuedWorkerId === holder.workerId;
    return false;
  });
}

export function itemNeedsCertificateUnits(item: Pick<StoreItem, 'requiresCertificate'> | null | undefined): boolean {
  return storeItemRequiresCertificate(item);
}
