'use client';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { formatDateThaiBE, formatDateTimeThaiBE } from '@/lib/date-thai';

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
}

function formatValueByKey(key: string, value: any) {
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

function formatDiffSummary(raw?: string) {
  if (!raw) return '-';
  try {
    const parsed = JSON.parse(raw) as Record<string, any>;
    const rows = Object.entries(parsed).map(([key, value]) => {
      const label = fieldLabels[key] || key;
      const formattedValue =
        (key === 'startDate' || key === 'endDate') && typeof value === 'number'
          ? formatDateThaiBE(value)
          : String(value ?? '-');
      return `${label}: ${formattedValue}`;
    });
    return rows.join('\n');
  } catch {
    return raw;
  }
}

function formatDiffPairs(beforeRaw?: string, afterRaw?: string) {
  if (!beforeRaw && !afterRaw) return '-';
  try {
    const beforeObj = beforeRaw ? (JSON.parse(beforeRaw) as Record<string, any>) : {};
    const afterObj = afterRaw ? (JSON.parse(afterRaw) as Record<string, any>) : {};
    const keys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]));
    const changedOnly = keys.filter((k) => JSON.stringify(beforeObj[k]) !== JSON.stringify(afterObj[k]));
    if (changedOnly.length === 0) return '-';
    return changedOnly
      .map((k) => `${fieldLabels[k] || k}: ${formatValueByKey(k, beforeObj[k])} -> ${formatValueByKey(k, afterObj[k])}`)
      .join('\n');
  } catch {
    return `${beforeRaw || '-'} -> ${afterRaw || '-'}`;
  }
}

export function ContractLogsTab({ changeLogs }: ContractLogsTabProps) {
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
              <TableHead className="w-[8.5rem]">เวลา</TableHead>
              <TableHead className="w-[9.5rem]">ผู้แก้ไข</TableHead>
              <TableHead className="w-[13.5rem]">ประเภท</TableHead>
              <TableHead className="min-w-[16rem]">ฟิลด์ที่เปลี่ยน</TableHead>
              <TableHead className="w-[16rem]">ก่อนแก้</TableHead>
              <TableHead className="w-[18rem]">หลังแก้</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {changeLogs?.map((log) => (
              <TableRow key={log.id}>
                <TableCell className="text-xs whitespace-nowrap align-top">{formatDateTimeThaiBE(log.eventAt)}</TableCell>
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
                    ? (log.changedFields || []).map((key) => fieldLabels[key] || key).join(', ')
                    : '-'}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground whitespace-pre-wrap align-top break-words">
                  {formatDiffPairs(log.beforeSummary, log.afterSummary)}
                </TableCell>
                <TableCell className="text-xs whitespace-pre-wrap align-top break-words">
                  {formatDiffSummary(log.afterSummary)}
                </TableCell>
              </TableRow>
            ))}
            {!changeLogs?.length && (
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
