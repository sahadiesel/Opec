'use client';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StoreItemBarcodePreview } from '@/components/store/store-item-barcode-preview';
import {
  STORE_ITEM_CERTIFICATE_ACCEPT,
  validateStoreItemCertificateFile,
} from '@/lib/storage/store-item-certificate';
import { printStoreItemUnitBarcodes } from '@/lib/store/store-item-unit-barcode-print';
import {
  collectDraftSerials,
  nextStoreItemUnitSerial,
} from '@/lib/store/store-item-unit-serial';
import {
  emptyStoreItemUnitDraft,
  type StoreItemUnitDraft,
} from '@/lib/store/store-item-units';
import { useToast } from '@/hooks/use-toast';

type Props = {
  drafts: StoreItemUnitDraft[];
  onChange: (drafts: StoreItemUnitDraft[]) => void;
  expectedCount: number;
  warningDaysDefault: number;
  disabled?: boolean;
  itemCode?: string;
  itemName?: string;
  reservedSerials?: string[];
};

export function StoreItemUnitEditor({
  drafts,
  onChange,
  expectedCount,
  warningDaysDefault,
  disabled,
  itemCode,
  itemName,
  reservedSerials = [],
}: Props) {
  const { toast } = useToast();
  const rows = drafts.length === expectedCount
    ? drafts
    : Array.from({ length: Math.max(0, expectedCount) }, (_, index) => drafts[index] ?? emptyStoreItemUnitDraft(warningDaysDefault));

  const update = (index: number, patch: Partial<StoreItemUnitDraft>) => {
    const next = rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row));
    onChange(next);
  };

  const reservedForGenerate = (exceptIndex?: number) => [
    ...reservedSerials,
    ...collectDraftSerials(rows.filter((_, index) => index !== exceptIndex)),
  ];

  const issueCode = (index: number) => {
    const serialNo = nextStoreItemUnitSerial(itemCode || 'UNIT', reservedForGenerate(index));
    update(index, { serialNo });
  };

  const issueEmptyCodes = () => {
    const next = [...rows];
    const reserved = [...reservedSerials, ...collectDraftSerials(next)];
    for (let i = 0; i < next.length; i++) {
      if (next[i].serialNo.trim()) continue;
      const serialNo = nextStoreItemUnitSerial(itemCode || 'UNIT', reserved);
      next[i] = { ...next[i], serialNo };
      reserved.push(serialNo);
    }
    onChange(next);
  };

  const printLabels = async (indexes?: number[]) => {
    const labels = (indexes ?? rows.map((_, index) => index))
      .map((index) => rows[index])
      .filter((row) => row?.serialNo.trim())
      .map((row) => ({
        serialNo: row.serialNo.trim(),
        itemCode,
        itemName,
      }));
    if (labels.length === 0) {
      toast({ variant: 'destructive', title: 'ยังไม่มีรหัสให้พิมพ์', description: 'กดออกรหัสก่อน แล้วจึงพิมพ์บาร์โค้ด' });
      return;
    }
    const ok = await printStoreItemUnitBarcodes(labels);
    if (!ok) {
      toast({
        variant: 'destructive',
        title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
        description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
      });
    }
  };

  if (expectedCount <= 0) {
    return (
      <p className="text-xs text-muted-foreground">
        ยังไม่มีของในคลัง — เมื่อรับเข้า ให้ลงรหัสและแนบใบเซอร์ทีละชิ้น
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        ต้องลงรหัสและใบเซอร์ครบ {expectedCount} ชิ้น ถ้ายังไม่มีเอกสาร ให้ติ๊กกำลังจัดทำการทดสอบ ชิ้นนั้นจะเบิกไม่ได้
        กดออกรหัสเพื่อให้ระบบสร้างรหัส แล้วพิมพ์บาร์โค้ดติดที่อุปกรณ์
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={issueEmptyCodes}>
          ออกรหัสที่ยังว่าง
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void printLabels()}>
          พิมพ์บาร์โค้ดทั้งหมด
        </Button>
      </div>
      {rows.map((row, index) => (
        <div key={row.id || `draft-${index}`} className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">ชิ้นที่ {index + 1}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>รหัสอุปกรณ์</Label>
              <div className="flex gap-2">
                <Input
                  value={row.serialNo}
                  disabled={disabled}
                  className="font-mono"
                  onChange={(e) => update(index, { serialNo: e.target.value })}
                  placeholder="เลขรหัสรายชิ้น"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0"
                  disabled={disabled}
                  onClick={() => issueCode(index)}
                >
                  ออกรหัส
                </Button>
              </div>
              {row.serialNo.trim() ? <StoreItemBarcodePreview serialNo={row.serialNo.trim()} /> : null}
              {row.serialNo.trim() ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 px-2"
                  disabled={disabled}
                  onClick={() => void printLabels([index])}
                >
                  พิมพ์บาร์โค้ด
                </Button>
              ) : null}
            </div>
            <div className="space-y-1">
              <Label>แจ้งเตือนก่อนหมดอายุ (วัน)</Label>
              <Input
                type="number"
                min={0}
                value={row.warningDays}
                disabled={disabled}
                onChange={(e) => update(index, { warningDays: Math.max(0, parseInt(e.target.value, 10) || 0) })}
              />
            </div>
            <div className="space-y-1">
              <Label>วันทดสอบ</Label>
              <Input
                type="date"
                value={row.testDate}
                disabled={disabled}
                onChange={(e) => update(index, { testDate: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>วันหมดอายุ</Label>
              <Input
                type="date"
                value={row.expiryDate}
                disabled={disabled}
                onChange={(e) => update(index, { expiryDate: e.target.value })}
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={row.testingInProgress}
              disabled={disabled}
              onCheckedChange={(checked) => update(index, { testingInProgress: checked === true })}
            />
            กำลังจัดทำการทดสอบ
          </label>
          <div className="space-y-1">
            <Label>ใบเซอร์ / ทะเบียน</Label>
            <Input
              type="file"
              accept={STORE_ITEM_CERTIFICATE_ACCEPT}
              disabled={disabled}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const invalid = validateStoreItemCertificateFile(file);
                if (invalid) {
                  e.target.value = '';
                  return;
                }
                update(index, { pendingFile: file });
              }}
            />
            {row.pendingFile ? (
              <p className="text-xs text-muted-foreground">ไฟล์ใหม่: {row.pendingFile.name}</p>
            ) : row.certificate?.downloadUrl ? (
              <a href={row.certificate.downloadUrl} target="_blank" rel="noreferrer" className="text-xs text-primary underline">
                {row.certificate.fileName || 'เปิดใบเซอร์'}
              </a>
            ) : (
              <p className="text-xs text-muted-foreground">ยังไม่มีไฟล์แนบ</p>
            )}
          </div>
        </div>
      ))}
      {rows.length !== expectedCount ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(rows)}>
          ปรับจำนวนชิ้นให้ตรงสต็อก
        </Button>
      ) : null}
    </div>
  );
}
