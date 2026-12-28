import type { PositionToolRequirement } from './worker';
import type { WaveMonthTimesheetPhotoAttachment } from './misc';

/** Domain types: store (from master types.ts split). */

/** Store catalog categories — PPE แยกหน้าทะเบียน; อุปกรณ์ทั่วไปใช้ Workwear / Tool / Medical Supplies / General */
export const STORE_ITEM_CATEGORIES = ['PPE', 'Workwear', 'Tool', 'Medical Supplies', 'General'] as const;

export type StoreItemCatalogCategory = (typeof STORE_ITEM_CATEGORIES)[number];

export interface StoreItem {
  id: string;
  itemCode: string;
  /** ชื่อรายการหลัก (ไม่รวมขนาด/รุ่น) */
  itemName: string;
  /**
   * โครงสร้างคลังแบบหลัก–ย่อย: `header` = เมนชื่ออย่างเดียวไม่ถือสต็อกโดยตรง · `line` = รุ่น/ไซส์มีสต็อก · ไม่ระบุ = รายการเดี่ยวแบบเดิม
   */
  catalogGroupRole?: 'header' | 'line';
  /** รายการย่อยอ้างอิงเมนหลัก (`catalogGroupRole === 'line'`) */
  parentStoreItemId?: string;
  /** ขนาด/รุ่น เช่น Size M, 8\" — แยกจากชื่อเพื่อโควต้ารวมหลาย SKU */
  variantSpecification?: string;
  /** รหัสกลุ่มเดียวกันสำหรับโควต้าเบิกรวม (เช่น เสื้อ M กับ L ใช้คีย์เดียวกัน) */
  variantGroupKey?: string;
  /** คุณสมบัติ / ข้อกำหนดของผลิตภัณฑ์ — สเปกสินค้าที่บันทึกในทะเบียน */
  productSpecification?: string;
  category: string;
  unit: string;
  minimumStock: number;
  currentStock: number;
  isPPE: boolean;
  isTool: boolean;
  /** วัสดุสิ้นเปลือง — เบิกแล้วตัดสต็อก ไม่ติดตามรับคืน (ค่าเริ่มต้น = ต้องคืน) */
  isConsumable?: boolean;
  /** อุปกรณ์/PPE ชิ้นนี้ต้องมีใบเซอร์หรือทะเบียนรายชิ้น */
  requiresCertificate?: boolean;
  /** จำนวนวันก่อนหมดอายุที่เริ่มแจ้งเตือน — ค่าเริ่มต้น 7 */
  certificateWarningDays?: number;
  /** จุดติดต่อทดสอบหรือต่ออายุใบเซอร์ เมื่อใกล้หมดอายุหรือหมดอายุแล้ว */
  certificateRenewalNote?: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export type StoreItemUnitStatus = 'IN_STOCK' | 'ISSUED' | 'TESTING' | 'WRITTEN_OFF';

/** อุปกรณ์หรือ PPE รายชิ้นที่มีใบเซอร์/ทะเบียน (`store_item_units`) */
export interface StoreItemUnit {
  id: string;
  itemId: string;
  serialNo: string;
  status: StoreItemUnitStatus;
  testingInProgress?: boolean;
  testDate?: string;
  expiryDate?: string;
  warningDays?: number;
  certificate?: WaveMonthTimesheetPhotoAttachment | null;
  issuedWorkerId?: string;
  issuedAssignmentId?: string;
  issuedOfficeStaffId?: string;
  lastIssueSlipId?: string;
  createdAt: number;
  updatedAt: number;
}

/** รายการที่ถือเป็น PPE ในคลัง — ใช้แยกหน้าทะเบียน PPE กับอุปกรณ์ทั่วไป */
export function storeItemIsPpeCatalog(item: Pick<StoreItem, 'isPPE' | 'category'>): boolean {
  return item.isPPE === true || (item.category || '') === 'PPE';
}

export function storeItemIsConsumable(item: Pick<StoreItem, 'isConsumable'> | null | undefined): boolean {
  return item?.isConsumable === true;
}

export function storeItemRequiresCertificate(
  item: Pick<StoreItem, 'requiresCertificate'> | null | undefined,
): boolean {
  return item?.requiresCertificate === true;
}

export const DEFAULT_CERTIFICATE_WARNING_DAYS = 7;

/** ประเภทเบิกในตำแหน่งงาน — อิง `isConsumable` / `isTool` จากทะเบียนคลัง (ไม่ใช่หมวด Workwear = consumable) */
export function storeItemToPositionToolItemType(
  item: Pick<StoreItem, 'isTool' | 'isConsumable'>,
): PositionToolRequirement['itemType'] {
  if (storeItemIsConsumable(item)) return 'consumable';
  if (item.isTool) return 'tool';
  return 'equipment';
}

export function resolvePositionToolRequirementItemType(
  req: Pick<PositionToolRequirement, 'itemType' | 'storeItemId' | 'storeCategory'>,
  storeItems: StoreItem[] | undefined,
): PositionToolRequirement['itemType'] {
  const linked = req.storeItemId ? storeItems?.find((s) => s.id === req.storeItemId) : undefined;
  if (linked) return storeItemToPositionToolItemType(linked);
  if (req.storeCategory === 'Tool') return 'tool';
  if (req.storeCategory === 'Workwear') return 'equipment';
  return req.itemType ?? 'equipment';
}

export function positionToolItemTypeLabel(type: PositionToolRequirement['itemType']): string {
  switch (type) {
    case 'consumable':
      return 'วัสดุสิ้นเปลือง';
    case 'tool':
      return 'เครื่องมือ';
    default:
      return 'อุปกรณ์';
  }
}

export function formatStoreItemLabel(item: Pick<StoreItem, 'itemName' | 'variantSpecification'>): string {
  const name = (item.itemName || '').trim();
  const spec = (item.variantSpecification || '').trim();
  if (!name && spec) return spec;
  return spec ? `${name} — ${spec}` : name;
}

export interface StoreTransaction {
  id: string;
  itemId: string;
  transactionType: TransactionType;
  quantity: number;
  workerId?: string;
  /** Office staff borrow (no field assignment) */
  officeStaffId?: string;
  issueType?: 'field' | 'office';
  assignmentId?: string;
  waveId?: string;
  transactionDate: string;
  referenceType?: string;
  referenceId?: string;
  notes?: string;
  createdAt: number;
  createdBy: string;
}

export type TransactionType = 'RECEIVE' | 'ISSUE' | 'RETURN' | 'WRITEOFF' | 'DAMAGED' | 'LOST';

/** ใบรับสินค้าเข้าคลัง (`store_receipts`) */
export interface StoreReceipt {
  id: string;
  receiveNo: string;
  receiveDate: string;
  vendorId?: string;
  referencePurchaseId?: string | null;
  notes?: string;
  totalAmount?: number;
  amountBeforeTax?: number;
  vatAmount?: number;
  vatTreatment?: string | null;
  createdAt?: number;
  createdBy?: string;
  createdByUid?: string;
}

/** บรรทัดในใบรับสินค้าเข้า (`store_receipts/{id}/items`) */
export interface StoreReceiptLine {
  id: string;
  itemId: string;
  quantity: number;
  unitCost: number;
  amount: number;
  purchaseLineId?: string | null;
  poDescription?: string | null;
  itemCode?: string;
  itemName?: string;
  unit?: string;
  variantSpecification?: string;
}

export type StoreWriteOffReason =
  | 'DAMAGED'
  | 'EXPIRED'
  | 'LOST'
  | 'STOCK_ADJUSTMENT'
  | 'DISPOSAL'
  | 'OTHER';

/** ใบตัดของออกจากคลัง (`store_writeoffs`) */
export interface StoreWriteOff {
  id: string;
  writeoffNo: string;
  writeoffDate: string;
  reason?: StoreWriteOffReason | string;
  reasonNote?: string;
  performedBy?: string;
  createdAt?: number;
  createdBy?: string;
  createdByUid?: string;
}

/** บรรทัดในใบตัดของออก (`store_writeoffs/{id}/items`) */
export interface StoreWriteOffLine {
  id: string;
  itemId: string;
  quantity: number;
  itemCode?: string;
  itemName?: string;
  unit?: string;
  variantSpecification?: string;
}

