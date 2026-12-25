'use client';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { formatDateThaiBE, formatDateTimeSecondsThaiBE } from '@/lib/date-thai';
import { positionListPrimaryName } from '@/lib/position-display';
import type { Position } from '@/lib/types';

type ContractChangeLog = {
  id: string;
  actionType: string;
  changedFields?: string[];
  beforeSummary?: string;
  afterSummary?: string;
  actorUserId?: string;
  actorName?: string;
  actorRoleKey?: string;
  rateId?: string;
  positionId?: string;
  eventAt: number;
};

interface ContractLogsTabProps {
  changeLogs: ContractChangeLog[] | null;
  positions?: Position[] | null;
}

function formatValueByKey(key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return '-';
  if ((key === 'startDate' || key === 'endDate') && typeof value === 'number') {
    return formatDateThaiBE(value);
  }
  if ((key === 'sellRate' || key === 'sellRateOnshore' || key === 'sellRateOffshore' || key === 'costBaseline' || key === 'onshore' || key === 'offshore') && typeof value === 'number') {
    return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return String(value);
}

const fieldLabels: Record<string, string> = {
  title: 'ชื่อสัญญา',
  customerId: 'ลูกค้า',
  projectId: 'รหัสโครงการ',
  currency: 'สกุลเงิน',
  startDate: 'วันที่เริ่ม',
  endDate: 'วันที่สิ้นสุด',
  billingTerms: 'Billing Terms',
  billingMode: 'Billing Mode',
  tripBillMobDemobFee: 'ค่า MOB ในใบ Trip',
  paymentTerms: 'Payment Terms',
  vatPercent: 'VAT %',
  serviceAgreementNo: 'เลขที่สัญญาลูกค้า',
  notes: 'หมายเหตุ',
  rateMultiplierPolicySell: 'ตัวคูณ Billing',
  rateMultiplierPolicyCost: 'ตัวคูณ Payroll',
  rateMultiplierPolicySellApplyMode: 'โหมดตัวคูณ Billing (legacy)',
  rateMultiplierPolicyCostApplyMode: 'โหมดตัวคูณ Payroll (legacy)',
  rateMultiplierPolicySellFieldModes: 'โหมดรายช่อง Billing (×/+/F)',
  rateMultiplierPolicyCostFieldModes: 'โหมดรายช่อง Payroll (×/+/F)',
  rateMultiplierPolicy: 'กฎตัวคูณ',
  rateMatrix: 'ตารางราคา (matrix)',
  contractHolidaySchedule: 'ปฏิทินวันหยุด',
  mobDemobLocations: 'จุด Mob/Demob',
  holidays: 'วันหยุด',
  editedBy: 'ผู้แก้ไข',
  position: 'ตำแหน่งงาน',
  positionId: 'ตำแหน่งงาน',
  sellRate: 'ราคาขาย',
  sellRateOnshore: 'ราคาขาย Onshore',
  sellRateOffshore: 'ราคาขาย Offshore',
  costBaseline: 'ราคาต้นทุน',
  onshore: 'ต้นทุน Onshore',
  offshore: 'ต้นทุน Offshore',
  normalWorkHours: 'ชั่วโมงงานปกติ (legacy)',
  normalWorkHoursOnshore: 'ชม.ปกติ Onshore',
  normalWorkHoursOffshore: 'ชม.ปกติ Offshore',
  billingUnit: 'หน่วย',
  overtimeRuleKey: 'กฎ OT',
};

function positionName(positionId: string | undefined, positions: Position[] | null | undefined): string {
  const id = String(positionId || '').trim();
  if (!id) return 'ตำแหน่งงาน';
  const pos = (positions || []).find((p) => p.id === id);
  if (!pos) return 'ยังไม่พบชื่อตำแหน่ง';
  const name = positionListPrimaryName(pos);
  if (name && name !== id) return name;
  const code = String(pos.positionCode || '').trim();
  return code || 'ยังไม่พบชื่อตำแหน่ง';
}

function laborFieldFromKey(key: string): { positionId: string; field: 'onshore' | 'offshore' } | null {
  const match = key.match(/^laborCostBaselinesByPositionId\.([^.]+)\.(onshore|offshore)$/);
  if (!match) return null;
  return { positionId: match[1], field: match[2] as 'onshore' | 'offshore' };
}

function logPositionId(log: ContractChangeLog): string {
  if (log.positionId) return log.positionId;
  for (const key of log.changedFields || []) {
    const parsed = laborFieldFromKey(key);
    if (parsed) return parsed.positionId;
  }
  return '';
}

function formatChangedField(
  key: string,
  positions: Position[] | null | undefined,
  positionId?: string,
): string {
  const labor = laborFieldFromKey(key);
  if (labor) {
    return `${fieldLabels[labor.field]} · ${positionName(labor.positionId, positions)}`;
  }
  if ((key === 'onshore' || key === 'offshore') && positionId) {
    return `${fieldLabels[key]} · ${positionName(positionId, positions)}`;
  }
  if (fieldLabels[key]) return fieldLabels[key];
  if (/^[A-Za-z0-9_-]{16,}$/.test(key) || key.includes('.')) return 'รายการที่แก้ไข';
  return key;
}

function displaySummaryValue(
  key: string,
  value: unknown,
  positions: Position[] | null | undefined,
): string {
  if ((key === 'position' || key === 'positionId') && typeof value === 'string') {
    const hit = (positions || []).find((p) => p.id === value);
    if (hit) return positionName(hit.id, positions);
    if (/^[A-Za-z0-9_-]{16,}$/.test(value)) return 'ยังไม่พบชื่อตำแหน่ง';
  }
  return formatValueByKey(key, value);
}

function formatDiffSummary(raw: string | undefined, positions: Position[] | null | undefined) {
  if (!raw) return '-';
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rows = Object.entries(parsed).map(([key, value]) => {
      const label = fieldLabels[key] || key;
      const formattedValue =
        (key === 'startDate' || key === 'endDate') && typeof value === 'number'
          ? formatDateThaiBE(value)
          : displaySummaryValue(key, value, positions);
      return `${label}: ${formattedValue}`;
    });
    return rows.join('\n');
  } catch {
    return raw;
  }
}

function formatDiffPairs(
  beforeRaw: string | undefined,
  afterRaw: string | undefined,
  positions: Position[] | null | undefined,
) {
  if (!beforeRaw && !afterRaw) return '-';
  try {
    const beforeObj = beforeRaw ? (JSON.parse(beforeRaw) as Record<string, unknown>) : {};
    const afterObj = afterRaw ? (JSON.parse(afterRaw) as Record<string, unknown>) : {};
    const keys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]));
    const changedOnly = keys.filter((k) => JSON.stringify(beforeObj[k]) !== JSON.stringify(afterObj[k]));
    if (changedOnly.length === 0) return '-';
    return changedOnly
      .map((k) => `${fieldLabels[k] || k}: ${displaySummaryValue(k, beforeObj[k], positions)} -> ${displaySummaryValue(k, afterObj[k], positions)}`)
      .join('\n');
  } catch {
    if (afterRaw) return formatDiffSummary(afterRaw, positions);
    return beforeRaw || '-';
  }
}

function baselineNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function laborBaselineChanged(log: ContractChangeLog): boolean {
  const before = parseSummary(log.beforeSummary);
  const after = parseSummary(log.afterSummary);
  if (!log.beforeSummary && !log.afterSummary) return true;
  return (
    baselineNumber(before.onshore) !== baselineNumber(after.onshore) ||
    baselineNumber(before.offshore) !== baselineNumber(after.offshore)
  );
}

function sameLaborSnapshot(a: ContractChangeLog, b: ContractChangeLog): boolean {
  const aBefore = parseSummary(a.beforeSummary);
  const aAfter = parseSummary(a.afterSummary);
  const bBefore = parseSummary(b.beforeSummary);
  const bAfter = parseSummary(b.afterSummary);
  return (
    logPositionId(a) === logPositionId(b) &&
    baselineNumber(aBefore.onshore) === baselineNumber(bBefore.onshore) &&
    baselineNumber(aBefore.offshore) === baselineNumber(bBefore.offshore) &&
    baselineNumber(aAfter.onshore) === baselineNumber(bAfter.onshore) &&
    baselineNumber(aAfter.offshore) === baselineNumber(bAfter.offshore)
  );
}

function laborSides(log: ContractChangeLog): Set<string> {
  const sides = new Set<string>();
  for (const key of log.changedFields || []) {
    if (key === 'onshore' || key === 'offshore') sides.add(key);
    const parsed = laborFieldFromKey(key);
    if (parsed) sides.add(parsed.field);
  }
  return sides;
}

function parseSummary(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** รวมแถวต้นทุน Onshore/Offshore ที่บันทึกแยกกันในการกดครั้งเดียวกัน */
function groupLaborBaselineLogs(logs: ContractChangeLog[]): ContractChangeLog[] {
  const used = new Set<number>();
  const grouped: ContractChangeLog[] = [];
  for (let i = 0; i < logs.length; i += 1) {
    if (used.has(i)) continue;
    const log = logs[i];
    const sides = laborSides(log);
    if (log.actionType !== 'UPDATE_LABOR_BASELINE' || sides.size !== 1 || !logPositionId(log)) {
      grouped.push({ ...log, changedFields: [...(log.changedFields || [])] });
      continue;
    }
    let partner = -1;
    for (let j = i + 1; j < logs.length; j += 1) {
      if (used.has(j)) continue;
      const other = logs[j];
      if (Number(log.eventAt) - Number(other.eventAt) > 2000) break;
      const otherSides = laborSides(other);
      if (
        other.actionType === 'UPDATE_LABOR_BASELINE' &&
        otherSides.size === 1 &&
        [...sides][0] !== [...otherSides][0] &&
        logPositionId(log) === logPositionId(other) &&
        (log.actorUserId || '') === (other.actorUserId || '') &&
        Math.abs(Number(log.eventAt) - Number(other.eventAt)) <= 2000
      ) {
        partner = j;
        break;
      }
    }
    if (partner < 0) {
      grouped.push({ ...log, changedFields: [...(log.changedFields || [])] });
      continue;
    }
    used.add(partner);
    const newer = log;
    const older = logs[partner];
    const olderAfter = parseSummary(older.afterSummary);
    const newerAfter = parseSummary(newer.afterSummary);
    grouped.push({
      ...newer,
      positionId: logPositionId(newer) || logPositionId(older),
      changedFields: ['onshore', 'offshore'],
      eventAt: Math.max(Number(newer.eventAt) || 0, Number(older.eventAt) || 0),
      beforeSummary: older.beforeSummary || newer.beforeSummary,
      afterSummary: JSON.stringify({
        position: newerAfter.position || olderAfter.position,
        onshore: newerAfter.onshore ?? olderAfter.onshore,
        offshore: newerAfter.offshore ?? olderAfter.offshore,
      }),
    });
  }
  return grouped;
}

export function ContractLogsTab({ changeLogs, positions }: ContractLogsTabProps) {
  const rows = groupLaborBaselineLogs(changeLogs ?? []).filter((log, index, list) => {
    if (log.actionType !== 'UPDATE_LABOR_BASELINE') return true;
    if (!laborBaselineChanged(log)) return false;
    const newerSame = list.slice(0, index).find((other) => other.actionType === 'UPDATE_LABOR_BASELINE' && sameLaborSnapshot(other, log));
    return !newerSame;
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>ประวัติการแก้ไขสัญญา (Contract Change Logs)</CardTitle>
        <CardDescription>บันทึกการแก้ไขราคา/วันสัญญา/การอนุมัติ พร้อมผู้ดำเนินการและค่าก่อน-หลัง</CardDescription>
      </CardHeader>
      <CardContent>
        <Table className="table-fixed w-full">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[10.5rem]">เวลา</TableHead>
              <TableHead className="w-[9.5rem]">ผู้แก้ไข</TableHead>
              <TableHead className="w-[13.5rem]">ประเภท</TableHead>
              <TableHead className="min-w-[16rem]">ฟิลด์ที่เปลี่ยน</TableHead>
              <TableHead className="w-[16rem]">ก่อนแก้</TableHead>
              <TableHead className="w-[18rem]">หลังแก้</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((log) => (
              <TableRow key={log.id}>
                <TableCell className="text-xs whitespace-nowrap align-top">{formatDateTimeSecondsThaiBE(log.eventAt)}</TableCell>
                <TableCell className="text-sm font-medium align-top">
                  <div>{log.actorName || '-'}</div>
                  {log.actorRoleKey ? (
                    <div className="text-[10px] text-muted-foreground font-normal">{log.actorRoleKey}</div>
                  ) : null}
                </TableCell>
                <TableCell className="align-top overflow-hidden">
                  <Badge variant="outline" className="text-[10px] whitespace-nowrap">{log.actionType}</Badge>
                </TableCell>
                <TableCell className="text-xs align-top break-words">
                  {(log.changedFields || []).length > 0
                    ? (log.changedFields || []).map((key) => formatChangedField(key, positions, log.positionId)).join(', ')
                    : '-'}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground whitespace-pre-wrap align-top break-words">
                  {formatDiffPairs(log.beforeSummary, log.afterSummary, positions)}
                </TableCell>
                <TableCell className="text-xs whitespace-pre-wrap align-top break-words">
                  {formatDiffSummary(log.afterSummary, positions)}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-10 text-muted-foreground italic">
                  ยังไม่มีประวัติการแก้ไขสัญญา
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
