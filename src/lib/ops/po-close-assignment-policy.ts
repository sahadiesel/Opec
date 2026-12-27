import type { Assignment } from '@/lib/types';
import {
  assignmentCountsTowardQuota,
  assignmentHasUnassignedAtSet,
} from '@/lib/ops/po-fulfillment-read-model';

function normalizeDeployment(status: unknown): string {
  if (status === undefined || status === null) return '';
  try {
    return String(status).trim().normalize('NFKC').toUpperCase();
  } catch {
    return String(status).trim().toUpperCase();
  }
}

/**
 * ยังปฏิบัติงานบน PO — ห้ามปิด PO
 * (รอ mob / จบงานรอ remob ไม่บล็อก)
 */
export function assignmentBlocksPurchaseOrderClose(
  a: Pick<Assignment, 'deploymentStatus' | 'unassignedAt'>,
): boolean {
  if (assignmentHasUnassignedAtSet(a)) return false;
  if (!assignmentCountsTowardQuota(a)) return false;
  const ds = normalizeDeployment(a.deploymentStatus);
  return ds === 'ACTIVE' || ds === 'MOBILIZING';
}

export function listAssignmentsBlockingPurchaseOrderClose(
  assignments: readonly Assignment[] | null | undefined,
  poId: string,
): Assignment[] {
  const pid = poId.trim();
  if (!pid) return [];
  return (assignments ?? []).filter(
    (a) => a.poId === pid && assignmentBlocksPurchaseOrderClose(a),
  );
}

/** รอ mobilization — ต้อง Unassign ทีละคนที่หน้า PO ก่อนปิดได้ */
export function assignmentWaitingMobBeforePoClose(
  a: Pick<Assignment, 'deploymentStatus' | 'unassignedAt' | 'poId'>,
): boolean {
  if (assignmentHasUnassignedAtSet(a)) return false;
  if (!assignmentCountsTowardQuota(a)) return false;
  if (assignmentBlocksPurchaseOrderClose(a)) return false;
  return true;
}

export function listAssignmentsWaitingMobBeforePurchaseOrderClose(
  assignments: readonly Assignment[] | null | undefined,
  poId: string,
): Assignment[] {
  const pid = poId.trim();
  if (!pid) return [];
  return (assignments ?? []).filter(
    (a) => a.poId === pid && assignmentWaitingMobBeforePoClose(a),
  );
}

export function purchaseOrderContractCloseBlocked(
  assignments: readonly Assignment[] | null | undefined,
  poId: string,
): boolean {
  return (
    listAssignmentsBlockingPurchaseOrderClose(assignments, poId).length > 0 ||
    listAssignmentsWaitingMobBeforePurchaseOrderClose(assignments, poId).length > 0
  );
}

export function assignmentDeploymentStatusLabelTh(
  status: Assignment['deploymentStatus'] | string | undefined,
): string {
  const ds = normalizeDeployment(status);
  if (ds === 'ACTIVE') return 'กำลังปฏิบัติงาน';
  if (ds === 'MOBILIZING') return 'กำลัง Mobilize';
  if (ds === 'DEMOBILIZED') return 'รอ mobilization (หลังจบรอบ)';
  if (ds === 'DRAFT') return 'รอ mobilization';
  if (ds === 'READY_TO_MOB') return 'พร้อม Mob';
  if (ds === 'READINESS_CHECK') return 'ตรวจความพร้อม';
  return status ? String(status) : '—';
}

export function buildMobilizationUnassignPatch(
  nowMs: number,
  actorUserId: string,
): Record<string, unknown> {
  return {
    deploymentStatus: 'CLOSED',
    mobilizationStatus: 'DEMOBILIZED',
    unassignedAt: nowMs,
    unassignedByUserId: actorUserId,
    updatedAt: nowMs,
  };
}