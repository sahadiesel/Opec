'use client';

import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { StoreItemUnitEditor } from '@/components/store/store-item-unit-editor';
import { DEFAULT_CERTIFICATE_WARNING_DAYS } from '@/lib/types';
import type { StoreItemUnitDraft } from '@/lib/store/store-item-units';

type Props = {
  checked: boolean;
  warningDays: number;
  renewalNote: string;
  onCheckedChange: (checked: boolean) => void;
  onWarningDaysChange: (days: number) => void;
  onRenewalNoteChange: (note: string) => void;
  showUnitEditor?: boolean;
  unitDrafts?: StoreItemUnitDraft[];
  onUnitDraftsChange?: (drafts: StoreItemUnitDraft[]) => void;
  expectedCount?: number;
  headerHint?: boolean;
  itemCode?: string;
  itemName?: string;
  reservedSerials?: string[];
};

export function StoreItemCertificateFields({
  checked,
  warningDays,
  renewalNote,
  onCheckedChange,
  onWarningDaysChange,
  onRenewalNoteChange,
  showUnitEditor = false,
  unitDrafts = [],
  onUnitDraftsChange,
  expectedCount = 0,
  headerHint = false,
  itemCode,
  itemName,
  reservedSerials,
}: Props) {
  return (
    <div className="col-span-2 space-y-3 rounded-md border p-3">
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} />
        มีใบเซอร์/ทะเบียน
      </label>
      {checked ? (
        <>
          {headerHint ? (
            <p className="text-xs text-muted-foreground">
              รายการหลักใช้กำหนดว่าต้องมีใบเซอร์ — รหัสรายชิ้น วันหมดอายุ และไฟล์ใบเซอร์ ลงที่แต่ละรุ่นย่อยหรือตอนรับของเข้า
            </p>
          ) : null}
          <div className="grid gap-2 max-w-xs">
            <Label>แจ้งเตือนก่อนหมดอายุ (วัน)</Label>
            <Input
              type="number"
              min={0}
              value={warningDays}
              onChange={(e) => onWarningDaysChange(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
          </div>
          <div className="grid gap-2">
            <Label>หมายเหตุติดต่อทดสอบ / ต่ออายุ</Label>
            <Textarea
              rows={3}
              className="min-h-[4.5rem] resize-y"
              placeholder="เช่น ส่งทดสอบที่บริษัท ABC โทร 02-xxx-xxxx หรือต่ออายุที่หน่วยงานผู้ออกใบเซอร์"
              value={renewalNote}
              onChange={(e) => onRenewalNoteChange(e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              ใส่ชื่อหน่วยงาน เบอร์โทร หรือวิธีส่งของไปทดสอบ/ต่ออายุ เมื่อใบเซอร์ใกล้หมดหรือหมดอายุแล้ว
            </p>
          </div>
          {showUnitEditor && onUnitDraftsChange ? (
            <StoreItemUnitEditor
              drafts={unitDrafts}
              onChange={onUnitDraftsChange}
              expectedCount={expectedCount}
              warningDaysDefault={warningDays || DEFAULT_CERTIFICATE_WARNING_DAYS}
              itemCode={itemCode}
              itemName={itemName}
              reservedSerials={reservedSerials}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
