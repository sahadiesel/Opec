'use client';

import { useState } from 'react';
import { DatePickerThaiBE } from '@/components/date/date-picker-thai-be';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { htmlDateValueToTimestampMs, timestampToHtmlDateValue, formatDateTimeThaiBE, formatYmdLocalThaiBE } from '@/lib/date-thai';
import {
  COMPANY_EMPLOYMENT_END_REASONS,
  EMPLOYMENT_STILL_OPEN_MESSAGE,
  employmentKindLabelTh,
  employmentTenuresForWorker,
  formatEmploymentEndReasonDisplay,
  latestEmploymentStillOpen,
  type EmploymentEndReason,
  type EmploymentKind,
} from '@/lib/hr/employment-tenure';
import { employmentCycleHasEnded } from '@/lib/hr/registry-operable';
import type { Worker } from '@/lib/types';
import { useToast } from '@/hooks/use-toast';

export type NewEmploymentInput = {
  kind: EmploymentKind;
  startDate: string;
  endDate: string;
  readyToWork: boolean;
};

export type CloseEmploymentInput = {
  endDate: string;
  endReason: EmploymentEndReason;
  endReasonNote: string;
};

export function WorkerEmploymentPanel({
  worker,
  canEdit,
  saving,
  assignedNow,
  onAdd,
  onCloseEmployment,
  onSetReady,
}: {
  worker: Worker;
  canEdit: boolean;
  saving: boolean;
  assignedNow: boolean;
  onAdd: (input: NewEmploymentInput) => boolean;
  onCloseEmployment: (input: CloseEmploymentInput) => boolean;
  onSetReady: (readyToWork: boolean) => void;
}) {
  const { toast } = useToast();
  const rows = employmentTenuresForWorker(worker);
  const latest = rows[rows.length - 1];
  const stillOpen = latestEmploymentStillOpen(worker);
  const contractEnded = employmentCycleHasEnded(worker);
  const latestKind: EmploymentKind =
    latest?.payrollEngagementKind === 'LUMP_SUM' || worker.payrollEngagementKind === 'LUMP_SUM'
      ? latest?.payrollEngagementKind === 'COMPANY'
        ? 'COMPANY'
        : latest?.payrollEngagementKind === 'LUMP_SUM'
          ? 'LUMP_SUM'
          : worker.payrollEngagementKind === 'LUMP_SUM'
            ? 'LUMP_SUM'
            : 'COMPANY'
      : 'COMPANY';

  const [addOpen, setAddOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [kind, setKind] = useState<EmploymentKind>('COMPANY');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [readyToWork, setReadyToWork] = useState(true);
  const [closeEndDate, setCloseEndDate] = useState('');
  const [closeReason, setCloseReason] = useState<EmploymentEndReason | ''>('');
  const [closeNote, setCloseNote] = useState('');

  const openAdd = () => {
    if (stillOpen) {
      toast({
        variant: 'destructive',
        title: 'ยังเพิ่มการจ้างงานไม่ได้',
        description: EMPLOYMENT_STILL_OPEN_MESSAGE,
      });
      return;
    }
    setKind('COMPANY');
    setStartDate('');
    setEndDate('');
    setReadyToWork(true);
    setAddOpen(true);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold">รายการจ้างงาน</p>
          <p className="text-xs text-muted-foreground">
            ประเภท วันเริ่ม–สิ้นสุด และสถานะพร้อมทำงาน แสดงในแต่ละบรรทัด
          </p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            {latest && latestKind === 'COMPANY' && !latest.endDate ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setCloseEndDate('');
                  setCloseReason('');
                  setCloseNote('');
                  setCloseOpen(true);
                }}
              >
                สิ้นสุดการทำงาน
              </Button>
            ) : null}
            {latest && stillOpen ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => onSetReady(latest.readyToWork === false)}
              >
                {latest.readyToWork === false ? 'ตั้งพร้อมทำงาน' : 'ตั้งไม่พร้อมทำงาน'}
              </Button>
            ) : null}
            <Button type="button" size="sm" disabled={saving} onClick={openAdd}>
              เพิ่มการจ้างงาน
            </Button>
          </div>
        ) : null}
      </div>

      {contractEnded && assignedNow && latestKind === 'LUMP_SUM' ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          ลูกจ้างหมดสัญญา แต่ยังมอบหมายหรือลงทำงานอยู่ — มอบหมายงานใหม่ไม่ได้ และยังลงเวลาได้จนกว่าจะจบงาน demob และจ่ายค่าแรงเสร็จ
        </p>
      ) : null}

      <div className="overflow-hidden rounded-md border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">ครั้ง</TableHead>
              <TableHead>ประเภท</TableHead>
              <TableHead>เริ่มงาน</TableHead>
              <TableHead>สิ้นสุด</TableHead>
              <TableHead>สถานะ</TableHead>
              <TableHead>เหตุผล</TableHead>
              <TableHead className="hidden sm:table-cell">ผู้บันทึก</TableHead>
              <TableHead className="hidden md:table-cell">บันทึกเมื่อ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-sm text-muted-foreground">
                  ยังไม่มีรายการจ้างงาน
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row, index) => {
                const ready = row.readyToWork !== false;
                return (
                  <TableRow key={row.id || index}>
                    <TableCell className="font-mono text-xs">{index + 1}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {row.payrollEngagementKind ? employmentKindLabelTh(row.payrollEngagementKind) : '—'}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{formatYmdLocalThaiBE(row.startDate)}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {row.endDate ? formatYmdLocalThaiBE(row.endDate) : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        className={
                          ready
                            ? 'bg-green-700 text-[11px] text-white hover:bg-green-700'
                            : 'bg-amber-800 text-[11px] text-white hover:bg-amber-800'
                        }
                      >
                        {ready ? 'พร้อมทำงาน' : 'ไม่พร้อมทำงาน'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {formatEmploymentEndReasonDisplay(row.endReason, row.endReasonNote) || '—'}
                    </TableCell>
                    <TableCell className="hidden text-xs sm:table-cell">{row.recordedByName || '—'}</TableCell>
                    <TableCell className="hidden text-xs whitespace-nowrap md:table-cell">
                      {row.recordedAt ? formatDateTimeThaiBE(row.recordedAt) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>เพิ่มการจ้างงาน</DialogTitle>
            <DialogDescription>
              ลูกจ้างบริษัทระบุวันเริ่มงาน วันสิ้นสุดใส่เมื่อพ้นสภาพ ลูกจ้างเหมาระบุวันเริ่มและวันสิ้นสุดตามสัญญา
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>ประเภทลูกจ้าง</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as EmploymentKind)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="COMPANY">ลูกจ้างบริษัท</SelectItem>
                  <SelectItem value="LUMP_SUM">ลูกจ้างเหมา</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>วันเริ่มงาน</Label>
              <DatePickerThaiBE
                value={startDate ? htmlDateValueToTimestampMs(startDate) : undefined}
                onChange={(ms) => setStartDate(ms ? timestampToHtmlDateValue(ms) : '')}
              />
            </div>
            {kind === 'LUMP_SUM' ? (
              <div className="space-y-1.5">
                <Label>วันสิ้นสุดงานตามสัญญา</Label>
                <DatePickerThaiBE
                  value={endDate ? htmlDateValueToTimestampMs(endDate) : undefined}
                  onChange={(ms) => setEndDate(ms ? timestampToHtmlDateValue(ms) : '')}
                />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                ลูกจ้างบริษัทยังไม่ระบุวันสิ้นสุด แก้ทีหลังเมื่อลาออก ให้ออก หรือเหตุอื่น แล้วจึงออกจากระบบคำนวณและจ่ายเงิน
              </p>
            )}
            <div className="space-y-1.5">
              <Label>สถานะ</Label>
              <Select value={readyToWork ? 'ready' : 'not'} onValueChange={(v) => setReadyToWork(v === 'ready')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ready">พร้อมทำงาน</SelectItem>
                  <SelectItem value="not">ไม่พร้อมทำงาน</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
              ยกเลิก
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => {
                if (onAdd({ kind, startDate, endDate: kind === 'LUMP_SUM' ? endDate : '', readyToWork })) {
                  setAddOpen(false);
                }
              }}
            >
              บันทึกการจ้างงาน
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>สิ้นสุดการทำงาน</DialogTitle>
            <DialogDescription>
              ระบุวันพ้นสภาพและเหตุผล หลังวันสิ้นสุด ลูกจ้างบริษัทจะไม่อยู่ในระบบคำนวณและจ่ายเงิน
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>วันสิ้นสุดการทำงาน</Label>
              <DatePickerThaiBE
                value={closeEndDate ? htmlDateValueToTimestampMs(closeEndDate) : undefined}
                onChange={(ms) => setCloseEndDate(ms ? timestampToHtmlDateValue(ms) : '')}
              />
            </div>
            <div className="space-y-1.5">
              <Label>เหตุผล</Label>
              <Select value={closeReason || undefined} onValueChange={(v) => setCloseReason(v as EmploymentEndReason)}>
                <SelectTrigger>
                  <SelectValue placeholder="ลาออก / ให้ออก / อื่นๆ" />
                </SelectTrigger>
                <SelectContent>
                  {COMPANY_EMPLOYMENT_END_REASONS.map((o) => (
                    <SelectItem key={o.code} value={o.code}>
                      {o.labelTh}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {closeReason === 'OTHER' || closeReason === 'MEDICAL_UNABLE' ? (
              <div className="space-y-1.5">
                <Label>รายละเอียด</Label>
                <Textarea value={closeNote} onChange={(e) => setCloseNote(e.target.value)} />
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCloseOpen(false)}>
              ยกเลิก
            </Button>
            <Button
              type="button"
              disabled={saving || !closeReason}
              onClick={() => {
                if (!closeReason) return;
                if (onCloseEmployment({ endDate: closeEndDate, endReason: closeReason, endReasonNote: closeNote })) {
                  setCloseOpen(false);
                }
              }}
            >
              บันทึกวันสิ้นสุด
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
