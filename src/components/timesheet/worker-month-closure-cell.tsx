'use client';

import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { WorkerMonthClosureStatus, WorkerMonthTimesheetClosure } from '@/lib/types';
import {
  canReopenWorkerMonthClosureForEdit,
  isWorkerMonthClosureGridLocked,
  workerMonthClosureStatusLabelTh,
} from '@/lib/timesheet/worker-month-closure';
import { ChevronDown } from 'lucide-react';

function statusBadgeVariant(status: WorkerMonthClosureStatus | undefined): 'default' | 'secondary' | 'outline' | 'destructive' {
  switch (status) {
    case 'approved':
      return 'default';
    case 'pending_manager_review':
      return 'secondary';
    case 'deferred':
      return 'outline';
    case 'rejected':
      return 'destructive';
    default:
      return 'outline';
  }
}

/** สถานะปิดงวดรายคนใต้ชื่อเมื่อไม่ใช่ «เปิด» — ปิดงวด / ส่งบิลเลือกจากปุ่มด้านบนตาราง */
export function WorkerMonthClosureCell(props: {
  closure: WorkerMonthTimesheetClosure | undefined;
  canEdit: boolean;
  onMarkDeferred: () => void;
  onClearDeferred: () => void;
  /** ยกเลิกปิดงวดเพื่อกลับมาแก้ชม./OT (ยังไม่ล็อก payroll) */
  onReopenClosure?: () => void;
  busy?: boolean;
}) {
  const {
    closure,
    canEdit,
    onMarkDeferred,
    onClearDeferred,
    onReopenClosure,
    busy,
  } = props;
  const status = closure?.status;
  /**
   * สถานะเริ่มต้น «เปิด» ไม่ต้องมีปุ่มใต้ชื่อ — ปิดงวด / ส่งบิลเลือกจากปุ่มด้านบนตาราง
   * แสดงเฉพาะสถานะที่เปลี่ยนแล้ว (รอ timesheet, ปิดงวด, รอผู้จัดการ, อนุมัติ, ปฏิเสธ)
   */
  if (!status || status === 'open') return null;

  const locked = isWorkerMonthClosureGridLocked(status);
  const canReopen = canEdit && !!onReopenClosure && canReopenWorkerMonthClosureForEdit(status);
  const showMenu = canEdit && (!locked || canReopen || status === 'deferred');

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      {showMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={busy}
              className="inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium hover:bg-muted/60 disabled:opacity-50"
            >
              <Badge variant={statusBadgeVariant(status)} className="text-[10px] px-1.5 py-0">
                {workerMonthClosureStatusLabelTh(status)}
              </Badge>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="text-xs">
            {canReopen ? (
              <DropdownMenuItem onClick={onReopenClosure}>
                ยกเลิกปิดงวด — กลับมาแก้ไข
              </DropdownMenuItem>
            ) : null}
            {status === 'deferred' ? (
              <DropdownMenuItem onClick={onClearDeferred}>กลับเป็นพร้อมปิดงวด</DropdownMenuItem>
            ) : !locked ? (
              <DropdownMenuItem onClick={onMarkDeferred}>รอ timesheet</DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Badge variant={statusBadgeVariant(status)} className="text-[10px] px-1.5 py-0">
          {workerMonthClosureStatusLabelTh(status)}
        </Badge>
      )}
    </div>
  );
}

export function workerMonthClosureSummaryText(
  closures: WorkerMonthTimesheetClosure[],
  totalWorkers: number,
): string {
  const byStatus = (s: WorkerMonthClosureStatus) => closures.filter((c) => c.status === s).length;
  const approved = byStatus('approved');
  const pending = byStatus('pending_manager_review');
  const locked = byStatus('entry_locked');
  const deferred = byStatus('deferred');
  const openApprox = Math.max(0, totalWorkers - approved - pending - locked - deferred);

  return `${approved} อนุมัติ · ${pending} รอผู้จัดการ · ${locked} ปิดแล้ว · ${deferred} รอ timesheet · ~${openApprox} เปิด`;
}
