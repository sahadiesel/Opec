import type { Assignment, Customer, MainContract, Position, PurchaseOrder } from '@/lib/types';
import { positionListPrimaryName } from '@/lib/position-display';
import { isMobUnassigned } from '@/lib/ops/mobilization-final-clearance';

export type WorkerMobHistoryLookups = {
  positions: Map<string, Position>;
  contracts: Map<string, MainContract>;
  purchaseOrders: Map<string, PurchaseOrder>;
  customers: Map<string, Customer>;
};

export type WorkerMobHistoryEvent = {
  key: string;
  at: number;
  rank: number;
  title: string;
  whenLabel: string;
  assignmentId: string;
  assignmentNo: string;
  contractLabel: string;
  positionLabel: string;
  poLabel: string;
  customerLabel: string;
  current: boolean;
};

function ymdMs(ymd: string | undefined): number {
  const d = String(ymd || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 0;
  const ms = Date.parse(`${d}T12:00:00+07:00`);
  return Number.isFinite(ms) ? ms : 0;
}

function positionLabel(positionId: string | undefined, positions: Map<string, Position>): string {
  const id = String(positionId || '').trim();
  if (!id) return '—';
  const pos = positions.get(id);
  if (!pos) return 'ยังไม่พบชื่อตำแหน่ง';
  const name = positionListPrimaryName(pos);
  if (name && name !== id) return name;
  const code = String(pos.positionCode || '').trim();
  return code || 'ยังไม่พบชื่อตำแหน่ง';
}

function contractLabel(assignment: Assignment, lookups: WorkerMobHistoryLookups): string {
  const contractId = String(assignment.contractId || lookups.purchaseOrders.get(assignment.poId)?.contractId || '').trim();
  const contract = contractId ? lookups.contracts.get(contractId) : undefined;
  const number = String(contract?.contractNumber || '').trim();
  const title = String(contract?.title || '').trim();
  if (number && title && title !== number) return `${number} · ${title}`;
  if (number) return number;
  if (title) return title;
  return '—';
}

function poLabel(assignment: Assignment, lookups: WorkerMobHistoryLookups): string {
  const po = lookups.purchaseOrders.get(assignment.poId);
  const code = String(po?.poCode || '').trim();
  return code || '—';
}

function customerLabel(assignment: Assignment, lookups: WorkerMobHistoryLookups): string {
  const name = String(lookups.customers.get(assignment.customerId)?.name || '').trim();
  return name || '—';
}

function assignmentNoLabel(assignment: Assignment): string {
  const no = String(assignment.assignmentNo || '').trim();
  return no || 'รายการมอบหมาย';
}

function isOpenAssignment(assignment: Assignment): boolean {
  if (isMobUnassigned(assignment)) return false;
  const status = String(assignment.deploymentStatus || '').toUpperCase();
  return status !== 'CLOSED' && status !== 'DEMOBILIZED';
}

function currentStatusTitle(assignment: Assignment): string {
  const ms = String(assignment.mobilizationStatus || '').toUpperCase();
  const ds = String(assignment.deploymentStatus || '').toUpperCase();
  if (ms === 'ACTIVE' || ds === 'ACTIVE') return 'ปฏิบัติงาน';
  if (ms === 'MOBILIZING' || ds === 'MOBILIZING') return 'กำลังเดินทาง';
  if (ms === 'READY_TO_MOBILIZE' || ds === 'READY_TO_MOB') return 'พร้อมเดินทาง';
  if ((assignment.mobCycleNumber || 1) > 1) return `รอ Mob รอบที่ ${assignment.mobCycleNumber}`;
  return 'รอ Mob';
}

function firstCyclePositionId(assignment: Assignment): string {
  const epochs = [...(assignment.laborCostEpochs || [])].sort((a, b) =>
    String(a.untilYmd || '').localeCompare(String(b.untilYmd || '')),
  );
  const fromEpoch = String(epochs[0]?.positionId || '').trim();
  if (fromEpoch) return fromEpoch;
  return String(assignment.positionId || '').trim();
}

function baseFields(
  assignment: Assignment,
  positionId: string,
  lookups: WorkerMobHistoryLookups,
): Pick<
  WorkerMobHistoryEvent,
  'assignmentId' | 'assignmentNo' | 'contractLabel' | 'positionLabel' | 'poLabel' | 'customerLabel'
> {
  return {
    assignmentId: assignment.id,
    assignmentNo: assignmentNoLabel(assignment),
    contractLabel: contractLabel(assignment, lookups),
    positionLabel: positionLabel(positionId, lookups.positions),
    poLabel: poLabel(assignment, lookups),
    customerLabel: customerLabel(assignment, lookups),
  };
}

/** ประวัติมอบหมาย / mob / demob ของลูกจ้างหนึ่งคน เรียงจากปัจจุบันลงไป */
export function buildWorkerMobHistory(
  assignments: Assignment[],
  lookups: WorkerMobHistoryLookups,
  currentAssignmentId: string,
): WorkerMobHistoryEvent[] {
  const events: WorkerMobHistoryEvent[] = [];

  for (const assignment of assignments) {
    const assignedAt = Number(assignment.createdAt) || ymdMs(assignment.assignedDate) || ymdMs(assignment.startDate);
    const assignPositionId = firstCyclePositionId(assignment);
    events.push({
      key: `${assignment.id}:assigned`,
      at: assignedAt,
      rank: 1,
      title: 'มอบหมายงาน',
      whenLabel: assignment.assignedDate || '',
      current: false,
      ...baseFields(assignment, assignPositionId, lookups),
    });

    const epochs = [...(assignment.laborCostEpochs || [])].sort((a, b) =>
      String(a.untilYmd || '').localeCompare(String(b.untilYmd || '')),
    );
    epochs.forEach((epoch, index) => {
      const until = String(epoch.untilYmd || '').trim().slice(0, 10);
      const at = Number(epoch.capturedAt) || ymdMs(until);
      events.push({
        key: `${assignment.id}:demob:${until || index}`,
        at,
        rank: 2,
        title: `จบงาน / Demob รอบที่ ${index + 1}`,
        whenLabel: until,
        current: false,
        ...baseFields(assignment, epoch.positionId || assignment.positionId, lookups),
      });
    });

    const endYmd = String(assignment.mobLocationEndDate || '').trim().slice(0, 10);
    const epochHasEnd = epochs.some((epoch) => String(epoch.untilYmd || '').trim().slice(0, 10) === endYmd);
    if (endYmd && !epochHasEnd) {
      events.push({
        key: `${assignment.id}:demob-end`,
        at: Number(assignment.mobLocationEndedAt) || ymdMs(endYmd),
        rank: 2,
        title: `จบงาน / Demob รอบที่ ${assignment.mobCycleNumber || 1}`,
        whenLabel: endYmd,
        current: false,
        ...baseFields(assignment, assignment.positionId, lookups),
      });
    }

    const workYmd = String(assignment.mobWorkingStartDate || '').trim().slice(0, 10);
    const mobYmd = String(assignment.mobStandbyDate || '').trim().slice(0, 10);
    if (workYmd || mobYmd) {
      const cycle = assignment.mobCycleNumber || 1;
      events.push({
        key: `${assignment.id}:mob`,
        at: Number(assignment.mobWorkingStartedAt) || Number(assignment.mobStandbyRecordedAt) || ymdMs(workYmd || mobYmd),
        rank: 2,
        title: workYmd ? `Mob / เริ่มงาน รอบที่ ${cycle}` : `Mob รอบที่ ${cycle}`,
        whenLabel: workYmd || mobYmd,
        current: false,
        ...baseFields(assignment, assignment.positionId, lookups),
      });
    }

    if (isMobUnassigned(assignment)) {
      events.push({
        key: `${assignment.id}:unassign`,
        at: Number(assignment.unassignedAt) || Number(assignment.updatedAt) || assignedAt,
        rank: 3,
        title: 'Unassign',
        whenLabel: '',
        current: false,
        ...baseFields(assignment, assignment.positionId, lookups),
      });
    } else if (isOpenAssignment(assignment)) {
      events.push({
        key: `${assignment.id}:current`,
        at: Number(assignment.updatedAt) || assignedAt,
        rank: 4,
        title: currentStatusTitle(assignment),
        whenLabel: '',
        current: assignment.id === currentAssignmentId,
        ...baseFields(assignment, assignment.positionId, lookups),
      });
    }
  }

  return events.sort((a, b) => b.at - a.at || b.rank - a.rank || a.key.localeCompare(b.key));
}
