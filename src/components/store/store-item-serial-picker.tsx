'use client';

import { Checkbox } from '@/components/ui/checkbox';
import { StoreBarcodeScanInput } from '@/components/store/store-barcode-scan-input';
import type { StoreItemUnit } from '@/lib/types';
import { serialsMatch } from '@/lib/store/store-item-unit-serial';
import { storeItemUnitCanIssue, storeItemUnitIsTesting } from '@/lib/store/store-item-units';
import { useToast } from '@/hooks/use-toast';

type Props = {
  units: StoreItemUnit[];
  selectedIds: string[];
  quantity: number;
  mode: 'issue' | 'return' | 'writeoff';
  onChange: (ids: string[]) => void;
};

export function StoreItemSerialPicker({ units, selectedIds, quantity, mode, onChange }: Props) {
  const { toast } = useToast();

  const toggle = (unit: StoreItemUnit, checked: boolean) => {
    if (checked) {
      if (selectedIds.includes(unit.id)) return;
      if (selectedIds.length >= quantity) return;
      onChange([...selectedIds, unit.id]);
      return;
    }
    onChange(selectedIds.filter((id) => id !== unit.id));
  };

  const handleScan = (code: string) => {
    const unit = units.find((row) => serialsMatch(row.serialNo || '', code));
    if (!unit) {
      toast({ variant: 'destructive', title: 'ไม่พบรหัสนี้ในรายการ', description: code });
      return;
    }
    if (selectedIds.includes(unit.id)) {
      toast({ title: 'รหัสนี้เลือกไว้แล้ว', description: unit.serialNo });
      return;
    }
    if (mode === 'issue') {
      const check = storeItemUnitCanIssue(unit);
      if (!check.ok) {
        toast({ variant: 'destructive', title: 'เบิกชิ้นนี้ไม่ได้', description: check.reason });
        return;
      }
    }
    if (selectedIds.length >= quantity) {
      toast({
        variant: 'destructive',
        title: 'ครบจำนวนแล้ว',
        description: `เลือกได้ ${quantity} ชิ้น — เพิ่มจำนวนก่อนถ้าต้องการสแกนเพิ่ม`,
      });
      return;
    }
    onChange([...selectedIds, unit.id]);
    toast({ title: 'สแกนแล้ว', description: unit.serialNo });
  };

  if (units.length === 0) {
    return <p className="text-xs text-amber-800">ยังไม่มีรหัสอุปกรณ์ที่เลือกได้</p>;
  }

  return (
    <div className="space-y-2">
      <StoreBarcodeScanInput
        id={`serial-scan-${mode}-${units[0]?.itemId || 'item'}`}
        label="สแกนรหัสอุปกรณ์"
        placeholder="ยิงบาร์โค้ดที่ติดอุปกรณ์"
        onScan={handleScan}
      />
      <p className="text-[10px] font-bold uppercase text-muted-foreground">
        เลือกรหัสอุปกรณ์ {selectedIds.length}/{quantity}
      </p>
      <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
        {units.map((unit) => {
          const issueCheck = mode === 'issue' ? storeItemUnitCanIssue(unit) : { ok: true as const };
          const disabled = !issueCheck.ok || (!selectedIds.includes(unit.id) && selectedIds.length >= quantity);
          return (
            <label key={unit.id} className={`flex items-start gap-2 text-xs ${disabled && !selectedIds.includes(unit.id) ? 'opacity-60' : ''}`}>
              <Checkbox
                checked={selectedIds.includes(unit.id)}
                disabled={disabled && !selectedIds.includes(unit.id)}
                onCheckedChange={(checked) => toggle(unit, checked === true)}
              />
              <span>
                <span className="font-mono font-semibold">{unit.serialNo || 'ไม่มีรหัส'}</span>
                {storeItemUnitIsTesting(unit) ? ' · กำลังจัดทำการทดสอบ' : ''}
                {!issueCheck.ok ? ` · ${issueCheck.reason}` : ''}
                {unit.expiryDate ? ` · หมดอายุ ${unit.expiryDate}` : ''}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
