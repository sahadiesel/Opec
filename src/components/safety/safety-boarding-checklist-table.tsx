'use client';

import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { SafetyMedicineStatus, SafetyProhibitedItem } from '@/lib/types';
import { isMedicineChecklistItem, medicineStatusOf } from '@/lib/safety/boarding-checklist';

export function SafetyBoardingChecklistTable({
  items,
  pass,
  notes,
  medicineStatus,
  readOnly = false,
  onPassChange,
  onNoteChange,
  onMedicineStatusChange,
}: {
  items: SafetyProhibitedItem[];
  pass: Record<string, boolean>;
  notes: Record<string, string>;
  medicineStatus: Record<string, SafetyMedicineStatus>;
  readOnly?: boolean;
  onPassChange?: (itemId: string, pass: boolean) => void;
  onNoteChange?: (itemId: string, note: string) => void;
  onMedicineStatusChange?: (itemId: string, status: SafetyMedicineStatus) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="h-[2.4rem] w-[9.5rem] px-3 py-2">ติ๊กเมื่อไม่พบ</TableHead>
            <TableHead className="h-[2.4rem] min-w-[10rem] px-3 py-2">ชื่อ</TableHead>
            <TableHead className="h-[2.4rem] min-w-[14rem] px-3 py-2">รายละเอียด</TableHead>
            <TableHead className="h-[2.4rem] min-w-[12rem] px-3 py-2">บันทึกเพิ่ม</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const medicine = isMedicineChecklistItem(item);
            const status = medicineStatusOf(item.id, medicineStatus);
            const noteEnabled = !medicine || status === 'declared';
            return (
              <TableRow key={item.id}>
                <TableCell className="px-3 py-[0.8rem] align-middle">
                  {medicine ? (
                    <select
                      className="h-8 w-full rounded-md border bg-background px-2 text-sm"
                      value={status}
                      disabled={readOnly}
                      onChange={(e) => onMedicineStatusChange?.(item.id, e.target.value as SafetyMedicineStatus)}
                    >
                      <option value="none">ไม่มี</option>
                      <option value="declared">สำแดงแล้ว</option>
                    </select>
                  ) : (
                    <Checkbox
                      checked={pass[item.id] === true}
                      disabled={readOnly}
                      onCheckedChange={(value) => onPassChange?.(item.id, value === true)}
                      aria-label={`${item.label} ไม่พบ`}
                    />
                  )}
                </TableCell>
                {medicine && status === 'declared' ? (
                  <TableCell colSpan={3} className="px-3 py-[0.8rem] align-middle">
                    <Input
                      className="h-8"
                      value={notes[item.id] || ''}
                      disabled={readOnly}
                      onChange={(e) => onNoteChange?.(item.id, e.target.value)}
                      placeholder="รายละเอียดยา"
                    />
                  </TableCell>
                ) : (
                  <>
                    <TableCell className="px-3 py-[0.8rem] align-middle font-medium">{item.label}</TableCell>
                    <TableCell className="px-3 py-[0.8rem] align-middle text-muted-foreground">{item.details?.trim() || '—'}</TableCell>
                    <TableCell className="px-3 py-[0.8rem] align-middle">
                      {noteEnabled ? (
                        <Input
                          className="h-8"
                          value={notes[item.id] || ''}
                          disabled={readOnly}
                          onChange={(e) => onNoteChange?.(item.id, e.target.value)}
                          placeholder="บันทึกเพิ่ม"
                        />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
