'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ArrowLeft,
  CalendarDays,
  Info,
  Landmark,
  Percent,
  Scale,
  ShieldCheck,
  ClipboardList,
  Download,
  History,
  Save,
  Loader2,
  Plus,
  Printer,
  Trash2,
  Coins,
} from 'lucide-react';
import {
  cloneDefaultPitBands,
  calculateAnnualPITFromProgressiveBands,
  calculateThaiAnnualPIT,
  normalizePitBands,
  pitBandsToReferenceRows,
  rechainPitBandsFromTops,
  type PitProgressiveBand,
} from '@/lib/hr/pit-thailand';
import { isHRStaff } from '@/lib/permissions';
import { PayrollScopeTag } from '@/components/hr/payroll-scope-tag';
import { useRouter } from 'next/navigation';
import { useCollection, useFirestore, useMemoFirebase } from '@/firebase';
import { collection, doc, getDoc, limit, query, setDoc, where } from 'firebase/firestore';
import { HR_CONFIGURATION_COLLECTION, HR_OFFICE_LEAVE_ENTITLEMENTS_DOC_ID } from '@/lib/attendance/constants';
import type { OfficeLeaveEntitlementsDoc } from '@/lib/attendance/types';
import { loadPayrollPoliciesFromFirestore } from '@/lib/payroll/d8/policy-loader';
import { socialSecurityFromPolicy } from '@/lib/payroll/d8/deductions-from-policy';
import { resolvePayrollPoliciesForDate } from '@/lib/payroll/d8/policies';
import {
  HR_STATUTORY_POLICY_MONTHLY_WORK_ID,
  HR_STATUTORY_POLICY_SSO_ID,
  HR_STATUTORY_POLICY_TAX_OFFICE_ID,
  HR_WORKER_GLOBAL_LABOR_POLICY_ID,
  HR_OFFICE_ONSHORE_LABOR_POLICY_ID,
  HR_LUMP_SUM_WORKER_LABOR_POLICY_ID,
} from '@/lib/payroll/d8/hr-statutory-policy-ids';
import {
  normalizeLaborCostFieldModes,
  type WorkerGlobalLaborCostMultipliers,
  workerGlobalLaborContextFromPolicy,
} from '@/lib/payroll/worker-global-labor-policy';
import type { WeeklyRestPattern } from '@/lib/contract-position-rate-extras';
import {
  resolveRatePolicyFieldMode,
  type RatePolicyApplyMode,
  type RatePolicyFieldKey,
  type RatePolicyFieldModes,
} from '@/lib/commercial/rate-policy-apply';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  lumpSumLaborContextFromPolicy,
  lumpSumWithholdingRatePercentFromPolicy,
} from '@/lib/payroll/lump-sum-worker';
import {
  DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT,
  officeOnshoreLaborContextFromPolicy,
  type OfficeOnshoreLaborContext,
} from '@/lib/payroll/office-onshore-labor-policy';
import { WEEKLY_REST_OPTIONS } from '@/lib/contract-position-rate-extras';
import { CalendarHolidayEditor } from '@/app/main-contracts/[id]/_components/calendar-holiday-editor';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DEFAULT_MONTHLY_WORK_NORM,
  DEFAULT_OFFICE_LATE_PENALTY_BANDS,
  absenceLatePayrollRates,
  monthlyWorkNormFromUnknownConfig,
  validateMonthlyWorkNormForSave,
  type MonthlyWorkNormPolicyConfig,
  type OfficeLatePenaltyBand,
} from '@/lib/hr/monthly-work-norm-policy';
import {
  MonthlyWorkNormAbsenceDemo,
  MonthlyWorkNormPolicyFields,
} from '@/components/hr/monthly-work-norm-policy-fields';
import type { PayrollPolicyRecord } from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { otDecimalHoursFromDurationHm } from '@/lib/attendance/overtime-time';
import {
  computeOfficePayForHoursAndMultiplier,
  officeHourlyRateFromMonthlySalary,
} from '@/lib/payroll/office-overtime-pay';
import { useAppUser } from '@/hooks/use-app-user';
import { canEditHrStatutoryPayrollSettings } from '@/lib/permission-core';
import {
  DEFAULT_ANNUAL_PERSONAL_ALLOWANCE,
  monthlyEmployeePITWithholding,
  projectedAnnualGrossFromMonthly,
} from '@/lib/payroll/employee-payroll-deductions';
import {
  DEFAULT_EMPLOYEE_ASSISTANCE_FUND_MONTHLY_CEILING_BAHT,
  DEFAULT_EMPLOYEE_ASSISTANCE_FUND_RATE_PERCENT,
} from '@/lib/payroll/employee-assistance-fund';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Label } from '@/components/ui/label';
import { escapeHtmlDoc, openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import { formatDateTimeThaiBE } from '@/lib/date-thai';
import {
  diffHrSettingsSnapshots,
  flattenHrSettingsSnapshot,
  HR_SETTINGS_CHANGE_LOG_KIND,
  hrSettingsSnapshotFromPolicyDocs,
  persistHrSettingsChangeLog,
  type HrSettingsChangeLogDoc,
} from '@/lib/hr/hr-settings-change-log';

const NO_PERM = 'คุณไม่มีสิทธ์ในการทำรายการ';

/** รูปแบบเดียวกับกฎตัวคูณฝั่งขายบนหน้าสัญญาหลัก */
const LABOR_OT_MULT_FIELDS: readonly { key: keyof WorkerGlobalLaborCostMultipliers; label: string }[] = [
  { key: 'otAfterShift', label: 'OT' },
  { key: 'holiday', label: 'Holiday' },
  { key: 'publicHoliday', label: 'Public Holiday' },
  { key: 'sunday', label: 'Sunday' },
  { key: 'sundayOt', label: 'Sunday OT' },
];

const LABOR_EVENT_MULT_FIELDS: readonly { key: keyof WorkerGlobalLaborCostMultipliers; label: string }[] = [
  { key: 'standby', label: 'Standby' },
  { key: 'brief', label: 'Brief' },
  { key: 'preMob', label: 'Pre-Mob' },
  { key: 'mobilization', label: 'Mob' },
  { key: 'demobilization', label: 'Demob' },
];

const DURATION_HM_EXACT = /^\d{2}:\d{2}$/;

function maskDurationHmInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

function normalizeDurationHm(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (!digits) return '00:00';
  const padded = digits.length <= 2 ? `${digits.padStart(2, '0')}00` : digits.padEnd(4, '0');
  const hours = Number(padded.slice(0, 2));
  const minutes = Math.min(59, Number(padded.slice(2, 4)));
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function CompactLaborMultInput({
  value,
  onChange,
  disabled,
  max,
  step = '0.1',
}: {
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
  max?: number;
  step?: string;
}) {
  return (
    <Input
      type="number"
      step={step}
      min={0}
      max={max}
      disabled={disabled}
      className="font-mono h-8 w-full min-w-0 px-1.5 text-right tabular-nums"
      value={value}
      onChange={(e) => onChange(Number(e.target.value) || 0)}
    />
  );
}

function LaborFieldModeToggle({
  value,
  disabled,
  onChange,
}: {
  value: RatePolicyApplyMode;
  disabled?: boolean;
  onChange: (mode: RatePolicyApplyMode) => void;
}) {
  const opts: { mode: RatePolicyApplyMode; mark: string; title: string }[] = [
    { mode: 'multiply', mark: '×', title: 'ตัวคูณ' },
    { mode: 'add', mark: '+', title: 'บวกเพิ่ม' },
    { mode: 'fixed', mark: 'F', title: 'ค่าคงที่' },
  ];
  return (
    <div className="inline-flex rounded border bg-background p-0.5 gap-0.5">
      {opts.map((o) => (
        <button
          key={o.mode}
          type="button"
          title={o.title}
          disabled={disabled}
          onClick={() => onChange(o.mode)}
          className={cn(
            'h-5 min-w-[1.35rem] rounded px-1 text-[10px] font-bold leading-none',
            value === o.mode
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-muted',
            disabled && 'opacity-50 cursor-not-allowed',
          )}
        >
          {o.mark}
        </button>
      ))}
    </div>
  );
}

function LaborMultiplierFieldList({
  fields,
  cost,
  fieldModes,
  disabled,
  onChange,
  onChangeMode,
  columns = 5,
}: {
  fields: readonly { key: keyof WorkerGlobalLaborCostMultipliers; label: string }[];
  cost: WorkerGlobalLaborCostMultipliers;
  fieldModes?: RatePolicyFieldModes | null;
  disabled?: boolean;
  onChange: (key: keyof WorkerGlobalLaborCostMultipliers, value: number) => void;
  onChangeMode?: (key: RatePolicyFieldKey, mode: RatePolicyApplyMode) => void;
  columns?: 4 | 5;
}) {
  const gridClass = columns === 4 ? 'grid-cols-4' : 'grid-cols-5';
  const modes = normalizeLaborCostFieldModes(fieldModes, 'multiply');
  return (
    <div className={`grid ${gridClass} gap-x-3 gap-y-2`}>
      {fields.map((f) => {
        const fieldKey = f.key as RatePolicyFieldKey;
        const mode = resolveRatePolicyFieldMode(modes, fieldKey, 'multiply');
        return (
          <div key={f.key} className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Label className="min-w-0 cursor-default truncate text-[10px] text-muted-foreground font-normal leading-tight">
                    {f.label}
                  </Label>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs font-medium">
                  {f.label}
                </TooltipContent>
              </Tooltip>
              {onChangeMode ? (
                <LaborFieldModeToggle
                  value={mode}
                  disabled={disabled}
                  onChange={(m) => onChangeMode(fieldKey, m)}
                />
              ) : null}
            </div>
            <CompactLaborMultInput
              value={cost[f.key]}
              disabled={disabled}
              step={mode === 'multiply' ? '0.1' : '1'}
              onChange={(n) => onChange(f.key, n)}
            />
          </div>
        );
      })}
    </div>
  );
}

function LaborModeLegend() {
  return (
    <div className="rounded-md border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground space-y-1">
      <p className="font-medium text-foreground">โหมดแต่ละช่อง (เหมือนสัญญาหลัก)</p>
      <p>
        <span className="font-semibold text-foreground">(×)</span> ตัวคูณ — เช่น 2,000 × 1.5
      </p>
      <p>
        <span className="font-semibold text-foreground">(+)</span> บวกเพิ่ม (บาท) — เช่น 2,000 + 200
      </p>
      <p>
        <span className="font-semibold text-foreground">(F)</span> ค่าคงที่ — ใช้ตัวเลขในช่องตรง ๆ
      </p>
    </div>
  );
}

function LaborWeeklyRestSelect({
  value,
  disabled,
  onChange,
}: {
  value: WeeklyRestPattern;
  disabled?: boolean;
  onChange: (v: WeeklyRestPattern) => void;
}) {
  return (
    <Select disabled={disabled} value={value} onValueChange={(v) => onChange(v as WeeklyRestPattern)}>
      <SelectTrigger className="h-8 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {WEEKLY_REST_OPTIONS.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const fmtBahtTh = (n: number, minFrac = 0, maxFrac = 2) =>
  n.toLocaleString('th-TH', { minimumFractionDigits: minFrac, maximumFractionDigits: maxFrac });

type PitRefRow = { rangeLabel: string; rateLabel: string; formulaNote: string };

function buildPitSettingsDemoPrintHtml(p: {
  generatedAt: string;
  ssoRate: number;
  ssoCeiling: number;
  annualAllowance: number;
  demoMonthlyGross: number;
  calc: {
    monthlySSO: number;
    monthlyPitBase: number;
    annualGrossFromWage: number;
    annualPitGross: number;
    netAnnual: number;
    annualTax: number;
    monthlyPit: number;
  };
  pitRows: PitRefRow[];
}): string {
  const c = p.calc;
  const bandRows = p.pitRows
    .map(
      (r) =>
        `<tr><td>${escapeHtmlDoc(r.rangeLabel)}</td><td style="text-align:center;white-space:nowrap">${escapeHtmlDoc(r.rateLabel)}</td></tr>`,
    )
    .join('');

  return `<div class="sd-page pit-print-wrap">
<style>
  .pit-print-wrap{ font-size:8.5pt; line-height:1.2; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .pit-print-wrap .p-hd{ display:flex; justify-content:space-between; align-items:flex-start; gap:8px; padding-bottom:4px; border-bottom:2px solid #0d9488; margin-bottom:4px; }
  .pit-print-wrap .p-cname{ font-weight:800; font-size:12pt; margin:0; color:#171717; }
  .pit-print-wrap .p-sub{ font-size:8pt; color:#404040; margin:2px 0 0 0; line-height:1.2; }
  .pit-print-wrap .p-ttl{ margin:0; font-size:12pt; font-weight:800; color:#0d9488; text-align:right; line-height:1.2; }
  .pit-print-wrap .p-when{ font-size:8pt; color:#525252; margin:0 0 4px 0; }
  .pit-print-wrap .p-h2{ font-size:9.5pt; font-weight:700; margin:5px 0 2px 0; color:#0d9488; line-height:1.2; }
  .pit-print-wrap table.p-tbl{ width:100%; border-collapse:collapse; margin:2px 0 4px 0; }
  .pit-print-wrap .p-tbl th,.pit-print-wrap .p-tbl td{ border:1px solid #d4d4d8; padding:1px 4px; vertical-align:top; }
  .pit-print-wrap .p-tbl thead th{ background:#f4f4f5; font-weight:700; font-size:8pt; padding:2px 4px; }
  .pit-print-wrap .p-tbl tbody th{ text-align:left; font-weight:600; font-size:8pt; background:#fafafa; width:52%; }
  .pit-print-wrap .p-tbl .p-td-num{ text-align:right; font-variant-numeric:tabular-nums; font-size:8pt; }
  .pit-print-wrap .p-res{ page-break-inside:avoid; break-inside:avoid; margin:5px 0; padding:5px 8px; border:1px solid #d4d4d8; border-radius:3px; background:#f0fdfa; }
  .pit-print-wrap .p-res-lb{ display:block; font-size:8.5pt; font-weight:700; color:#0f766e; margin-bottom:2px; }
  .pit-print-wrap .p-res-amt{ font-size:15pt; font-weight:800; font-variant-numeric:tabular-nums; color:#0d9488; }
  .pit-print-wrap .p-foot{ font-size:7.5pt; color:#525252; margin:4px 0 0 0; line-height:1.2; }
  @page{ size:A4; margin:6mm; }
  /* บีบขอบหน้า ลดจาก sd default เพื่อให้พอดี 1 หน้า */
  body{ padding:4mm 7mm 8mm 7mm !important; }
</style>
  <div class="p-hd">
    <div>
      <p class="p-cname">OPEC</p>
      <p class="p-sub">ตัวอย่างการคำนวณ — หน้า HR ตั้งค่า (ไม่ใช่เอกสารราชการ)</p>
    </div>
    <div style="min-width:0;max-width:45%;text-align:right">
      <h1 class="p-ttl">ภาษี ภงด.1 รายเดือน (ตัวอย่าง)</h1>
    </div>
  </div>
  <p class="p-when">ออกเมื่อ ${escapeHtmlDoc(p.generatedAt)}</p>
  <h2 class="p-h2">นโยบายที่อ้างอิง (ค่าในหน้านี้)</h2>
  <table class="p-tbl">
    <tbody>
      <tr><th>อัตราประกันสังคม (ลูกจ้าง)</th><td class="p-td-num">${escapeHtmlDoc(String(p.ssoRate))} %</td></tr>
      <tr><th>เพดานค่าจ้าง ปสง. ต่อเดือน</th><td class="p-td-num">${fmtBahtTh(p.ssoCeiling, 0, 0)} บาท</td></tr>
      <tr><th>ลดหย่อนรายปี (ส่วนตัว)</th><td class="p-td-num">${fmtBahtTh(p.annualAllowance)} บาท</td></tr>
    </tbody>
  </table>
  <h2 class="p-h2">ตารางขั้นบันไดภาษี (ช่วง / อัตรา)</h2>
  <table class="p-tbl">
    <thead><tr><th>ช่วงเงินได้สุทธิ (บาท)</th><th>อัตรา</th></tr></thead>
    <tbody>${bandRows}</tbody>
  </table>
  <h2 class="p-h2">กรณีตัวอย่าง</h2>
  <table class="p-tbl">
    <tbody>
      <tr><th>ฐานเงินได้รายเดือน (ก่อน ปสง.)</th><td class="p-td-num">${fmtBahtTh(p.demoMonthlyGross)} บาท</td></tr>
      <tr><th>ประกันสังคม ต่อเดือน</th><td class="p-td-num">${fmtBahtTh(c.monthlySSO)} บาท</td></tr>
      <tr><th>ฐาน ภงด.1 ต่อเดือน (หลังหัก ปสง.)</th><td class="p-td-num">${fmtBahtTh(c.monthlyPitBase)} บาท</td></tr>
      <tr><th>รายได้รวม/ปี (เดือน × 12, ก่อน ปสง.)</th><td class="p-td-num">${fmtBahtTh(c.annualGrossFromWage)} บาท</td></tr>
      <tr><th>ฐานภาษีรวม/ปี (ฐาน ภงด./เดือน × 12)</th><td class="p-td-num">${fmtBahtTh(c.annualPitGross)} บาท</td></tr>
      <tr><th>เงินได้สุทธิรายปี (หลังลดหย่อน)</th><td class="p-td-num">${fmtBahtTh(c.netAnnual)} บาท</td></tr>
      <tr><th>ภาษีรายปี (ขั้นบันได)</th><td class="p-td-num">${fmtBahtTh(c.annualTax)} บาท</td></tr>
    </tbody>
  </table>
  <div class="p-res">
    <span class="p-res-lb">ภาษีหัก ณ ที่จ่าย ภงด.1 ต่อเดือน (นำส่ง)</span>
    <span class="p-res-amt">${fmtBahtTh(c.monthlyPit, 2, 2)} บาท</span>
  </div>
  <p class="p-foot">หมายเหตุ: payroll D8 (office/worker) ใช้ฐานเดียวกับกล่องนี้ — หักประกันสังคมฝั่งลูกจ้างจาก gross รายเดือนก่อนนำไป ×12</p>
</div>`;
}

export default function HrSettingsPage() {
  const router = useRouter();
  const firestore = useFirestore();
  const { toast } = useToast();
  const { currentUser, isLoading: userLoading } = useAppUser();

  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [noPermOpen, setNoPermOpen] = useState(false);

  const [ssoRate, setSsoRate] = useState(5);
  const [ssoCeiling, setSsoCeiling] = useState(15_000);
  const [assistanceFundRate, setAssistanceFundRate] = useState(DEFAULT_EMPLOYEE_ASSISTANCE_FUND_RATE_PERCENT);
  const [assistanceFundCeiling, setAssistanceFundCeiling] = useState(
    DEFAULT_EMPLOYEE_ASSISTANCE_FUND_MONTHLY_CEILING_BAHT,
  );
  const [annualAllowance, setAnnualAllowance] = useState(DEFAULT_ANNUAL_PERSONAL_ALLOWANCE);
  const [pitBands, setPitBands] = useState<PitProgressiveBand[]>(() => cloneDefaultPitBands());
  /** ฐานรายได้รายเดือนสำหรับกล่องทดสอบ ภงด.1 (ไม่บันทึกแยก — สะท้อนสูตร payroll) */
  const [demoMonthlyGross, setDemoMonthlyGross] = useState(50_000);
  const [demoWageSalary, setDemoWageSalary] = useState(15_000);
  const [demoWageMultiplier, setDemoWageMultiplier] = useState('1.5');
  const [demoWageDurationHm, setDemoWageDurationHm] = useState('00:30');

  const [workDaysPerMonth, setWorkDaysPerMonth] = useState(DEFAULT_MONTHLY_WORK_NORM.standardWorkingDaysPerMonth);
  const [normalWorkHoursPerDay, setNormalWorkHoursPerDay] = useState(
    DEFAULT_MONTHLY_WORK_NORM.normalWorkingHoursPerDay
  );
  const [breakHoursPerDay, setBreakHoursPerDay] = useState(DEFAULT_MONTHLY_WORK_NORM.breakHoursPerDay);
  const [workStartTime, setWorkStartTime] = useState(DEFAULT_MONTHLY_WORK_NORM.workStartTime);
  const [breakStartTime, setBreakStartTime] = useState(
    DEFAULT_MONTHLY_WORK_NORM.breakStartTime ?? '12:00',
  );
  const [lateGraceMinutes, setLateGraceMinutes] = useState(
    DEFAULT_MONTHLY_WORK_NORM.lateGraceMinutes ?? 0,
  );
  const [latePenaltyBands, setLatePenaltyBands] = useState<OfficeLatePenaltyBand[]>(() =>
    DEFAULT_OFFICE_LATE_PENALTY_BANDS.map((b) => ({ ...b })),
  );
  /** เงินเดือนสมมุติเพื่อแสดงตัวอย่างหักรายวัน/รายนาที (ไม่บันทึก) */
  const [absenceDemoSalary, setAbsenceDemoSalary] = useState(26000);

  const [officeOnshoreDraft, setOfficeOnshoreDraft] = useState<OfficeOnshoreLaborContext>(() => ({
    ...DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT,
    workerCost: { ...DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT.workerCost },
    calendarHolidays: [],
  }));

  /** โควตาวันลาพนักงานออฟฟิศ (ใช้เมื่อมีเมนูจัดการวันลา) — เก็บที่ hr_configuration */
  const [officeLeavePersonal, setOfficeLeavePersonal] = useState(0);
  const [officeLeaveSick, setOfficeLeaveSick] = useState(0);
  const [officeLeaveAnnual, setOfficeLeaveAnnual] = useState(0);

  const canViewPage = currentUser && isHRStaff(currentUser);
  const canEdit = canEditHrStatutoryPayrollSettings(currentUser);

  const changeLogsQuery = useMemoFirebase(() => {
    if (!firestore || !canViewPage) return null;
    return query(
      collection(firestore, HR_CONFIGURATION_COLLECTION),
      where('kind', '==', HR_SETTINGS_CHANGE_LOG_KIND),
      limit(100),
    );
  }, [firestore, canViewPage]);
  const { data: changeLogDocs, isLoading: changeLogsLoading } = useCollection<HrSettingsChangeLogDoc>(
    changeLogsQuery as any,
  );
  const changeLogs = useMemo(
    () =>
      [...(changeLogDocs ?? [])].sort((a, b) => (b.eventAt || 0) - (a.eventAt || 0)),
    [changeLogDocs],
  );

  const asOf = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const load = useCallback(async () => {
    if (!firestore) {
      setLoading(false);
      return;
    }
    setLoadError(null);
    setLoading(true);
    try {
      const policies = await loadPayrollPoliciesFromFirestore(firestore);
      const resolved = resolvePayrollPoliciesForDate(asOf, policies, 'office');
      const sso = resolved.sso;
      const tax = resolved.tax;
      if (sso?.config) {
        const r = Number(sso.config.employeeRatePercent);
        const c = Number(sso.config.monthlyCeilingBaht);
        if (Number.isFinite(r) && r >= 0 && r <= 100) setSsoRate(r);
        if (Number.isFinite(c) && c > 0) setSsoCeiling(c);
        const fr = Number(sso.config.employeeAssistanceFundRatePercent);
        const fc = Number(sso.config.employeeAssistanceFundMonthlyCeilingBaht);
        setAssistanceFundRate(Number.isFinite(fr) && fr >= 0 && fr <= 100 ? fr : DEFAULT_EMPLOYEE_ASSISTANCE_FUND_RATE_PERCENT);
        setAssistanceFundCeiling(
          Number.isFinite(fc) && fc > 0 ? fc : DEFAULT_EMPLOYEE_ASSISTANCE_FUND_MONTHLY_CEILING_BAHT,
        );
      }
      if (tax?.config && String(tax.config.mode) === 'th_pit_monthly_annualized') {
        const a = Number(tax.config.annualPersonalAllowance);
        if (Number.isFinite(a) && a >= 0) setAnnualAllowance(a);
        const nb = normalizePitBands(tax.config.pitProgressiveBands);
        if (nb && nb.length) setPitBands(rechainPitBandsFromTops(nb));
        else setPitBands(cloneDefaultPitBands());
      }
      const mw = resolved.monthlyWorkNorm;
      if (mw?.config) {
        const cfg = monthlyWorkNormFromUnknownConfig(mw.config as Record<string, unknown>);
        setWorkDaysPerMonth(cfg.standardWorkingDaysPerMonth);
        setNormalWorkHoursPerDay(cfg.normalWorkingHoursPerDay);
        setBreakHoursPerDay(cfg.breakHoursPerDay);
        setWorkStartTime(cfg.workStartTime);
        setBreakStartTime(cfg.breakStartTime ?? '12:00');
        setLateGraceMinutes(cfg.lateGraceMinutes ?? 0);
        setLatePenaltyBands(
          (cfg.latePenaltyBands ?? DEFAULT_OFFICE_LATE_PENALTY_BANDS).map((b) => ({ ...b })),
        );
      }
      const ooRec = policies.find((p) => p.id === HR_OFFICE_ONSHORE_LABOR_POLICY_ID);
      if (ooRec) {
        setOfficeOnshoreDraft(officeOnshoreLaborContextFromPolicy(ooRec));
      } else {
        const mwCfg = mw?.config
          ? monthlyWorkNormFromUnknownConfig(mw.config as Record<string, unknown>)
          : DEFAULT_MONTHLY_WORK_NORM;
        setOfficeOnshoreDraft({
          ...DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT,
          weeklyRestPattern: DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT.weeklyRestPattern,
          calendarHolidays: [],
          office: {
            holidayNormal: mwCfg.officeHolidayNormalWorkMultiplier ?? 1,
            weekdayOt: mwCfg.officeWeekdayOvertimeMultiplier ?? 1.5,
            holidayOt: mwCfg.officeHolidayOvertimeMultiplier ?? 1.5,
          },
          workerCost: { ...DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT.workerCost },
        });
      }
      const leaveRef = doc(firestore, HR_CONFIGURATION_COLLECTION, HR_OFFICE_LEAVE_ENTITLEMENTS_DOC_ID);
      const leaveSnap = await getDoc(leaveRef);
      if (leaveSnap.exists()) {
        const ld = leaveSnap.data() as Partial<OfficeLeaveEntitlementsDoc>;
        const p = Number(ld.personalDaysPerYear);
        const s = Number(ld.sickDaysPerYear);
        const a = Number(ld.annualVacationDaysPerYear);
        if (Number.isFinite(p) && p >= 0) setOfficeLeavePersonal(Math.round(p));
        if (Number.isFinite(s) && s >= 0) setOfficeLeaveSick(Math.round(s));
        if (Number.isFinite(a) && a >= 0) setOfficeLeaveAnnual(Math.round(a));
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'โหลดไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [firestore, asOf]);

  useEffect(() => {
    load();
  }, [load]);

  const pitRows = useMemo(() => pitBandsToReferenceRows(pitBands), [pitBands]);

  const pitDemoCalc = useMemo(() => {
    const m = Math.max(0, Number(demoMonthlyGross) || 0);
    const allow = Math.max(0, Number(annualAllowance) || 0);
    const ssoPolicy: PayrollPolicyRecord = {
      id: HR_STATUTORY_POLICY_SSO_ID,
      kind: 'sso',
      name: 'hr-settings-preview',
      effectiveFrom: '2000-01-01',
      effectiveTo: null,
      status: 'active',
      appliesTo: 'all',
      config: { employeeRatePercent: ssoRate, monthlyCeilingBaht: ssoCeiling },
    };
    const monthlySSO = socialSecurityFromPolicy(m, ssoPolicy);
    /** ฐานรายเดือนก่อน × 12 สำหรับ ภงด.1 (หลังลบ ปสง. ฝ่ายลูกจ้าง) */
    const monthlyPitBase = Math.max(0, m - monthlySSO);
    const annualGrossFromWage = projectedAnnualGrossFromMonthly(m);
    const annualPitGross = projectedAnnualGrossFromMonthly(monthlyPitBase);
    const netAnnual = Math.max(0, annualPitGross - allow);
    const annualTax = pitBands.length
      ? calculateAnnualPITFromProgressiveBands(netAnnual, pitBands)
      : calculateThaiAnnualPIT(netAnnual);
    const monthlyPit = monthlyEmployeePITWithholding({
      monthlyTaxableGross: monthlyPitBase,
      annualDeductions: allow,
      pitProgressiveBands: pitBands,
    });
    return {
      monthlySSO,
      monthlyPitBase,
      annualGrossFromWage,
      annualPitGross,
      netAnnual,
      annualTax,
      monthlyPit,
    };
  }, [demoMonthlyGross, annualAllowance, pitBands, ssoRate, ssoCeiling]);

  const wageDemoCalc = useMemo(() => {
    const norm: MonthlyWorkNormPolicyConfig = {
      ...DEFAULT_MONTHLY_WORK_NORM,
      standardWorkingDaysPerMonth: workDaysPerMonth,
      normalWorkingHoursPerDay: normalWorkHoursPerDay,
    };
    const hours = DURATION_HM_EXACT.test(demoWageDurationHm)
      ? otDecimalHoursFromDurationHm(demoWageDurationHm)
      : null;
    const mult = Number(demoWageMultiplier);
    const rates = officeHourlyRateFromMonthlySalary(demoWageSalary, norm);
    if (hours === null || !Number.isFinite(mult)) {
      return {
        ...rates,
        hours: null as number | null,
        multiplier: mult,
        amount: null as number | null,
        valid: false,
      };
    }
    const breakdown = computeOfficePayForHoursAndMultiplier(demoWageSalary, norm, hours, mult);
    return {
      ...rates,
      hours,
      multiplier: mult,
      amount: breakdown.amount,
      valid: true,
    };
  }, [
    demoWageSalary,
    demoWageMultiplier,
    demoWageDurationHm,
    workDaysPerMonth,
    normalWorkHoursPerDay,
  ]);

  const handlePrintPitDemo = useCallback(async () => {
    const body = buildPitSettingsDemoPrintHtml({
      generatedAt: new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }),
      ssoRate,
      ssoCeiling,
      annualAllowance,
      demoMonthlyGross: Math.max(0, Number(demoMonthlyGross) || 0),
      calc: pitDemoCalc,
      pitRows: pitRows as PitRefRow[],
    });
    if (!(await openStandardPrintWindow({ windowTitle: 'ตัวอย่าง ภงด.1 รายเดือน', bodyInnerHtml: body, htmlLang: 'th' }))) {
      toast({
        variant: 'destructive',
        title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
        description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
      });
    }
  }, [ssoRate, ssoCeiling, annualAllowance, demoMonthlyGross, pitDemoCalc, pitRows, toast]);

  const handleSave = async () => {
    if (!canEdit) {
      setNoPermOpen(true);
      return;
    }
    if (!firestore || !currentUser) {
      toast({ variant: 'destructive', title: 'ยังไม่พร้อมบันทึก' });
      return;
    }
    const bandsOk = normalizePitBands(pitBands);
    if (!bandsOk) {
      toast({
        variant: 'destructive',
        title: 'ข้อมูลขั้นภาษีไม่ถูกต้อง',
        description: 'ตรวจสอบช่วงเงิน (from < to) และอัตรา 0–100',
      });
      return;
    }
    const rate = Number(ssoRate);
    const ceiling = Number(ssoCeiling);
    const allowance = Number(annualAllowance);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      toast({ variant: 'destructive', title: 'อัตราประกันสังคมไม่ถูกต้อง' });
      return;
    }
    if (!Number.isFinite(ceiling) || ceiling <= 0) {
      toast({ variant: 'destructive', title: 'เพดานประกันสังคมไม่ถูกต้อง' });
      return;
    }
    const fundRate = Number(assistanceFundRate);
    const fundCeiling = Number(assistanceFundCeiling);
    if (!Number.isFinite(fundRate) || fundRate < 0 || fundRate > 100) {
      toast({ variant: 'destructive', title: 'อัตรากองทุนสงเคราะห์ลูกจ้างไม่ถูกต้อง' });
      return;
    }
    if (!Number.isFinite(fundCeiling) || fundCeiling <= 0) {
      toast({ variant: 'destructive', title: 'เพดานกองทุนสงเคราะห์ลูกจ้างไม่ถูกต้อง' });
      return;
    }
    if (!Number.isFinite(allowance) || allowance < 0) {
      toast({ variant: 'destructive', title: 'ลดหย่อนรายปีไม่ถูกต้อง' });
      return;
    }

    const monthlyWorkCfg: MonthlyWorkNormPolicyConfig = {
      standardWorkingDaysPerMonth: Math.round(Number(workDaysPerMonth)),
      normalWorkingHoursPerDay: Number(normalWorkHoursPerDay),
      breakHoursPerDay: Number(breakHoursPerDay),
      workStartTime: workStartTime.trim(),
      breakStartTime: breakStartTime?.trim() || undefined,
      lateGraceMinutes: Math.max(0, Math.round(Number(lateGraceMinutes) || 0)),
      latePenaltyBands,
      officeHolidayNormalWorkMultiplier: Math.max(
        0.5,
        Math.min(10, Number(officeOnshoreDraft.office.holidayNormal) || 1),
      ),
      officeWeekdayOvertimeMultiplier: Math.max(
        0.5,
        Math.min(10, Number(officeOnshoreDraft.office.weekdayOt) || 1.5),
      ),
      officeHolidayOvertimeMultiplier: Math.max(
        0.5,
        Math.min(10, Number(officeOnshoreDraft.office.holidayOt) || 1.5),
      ),
      officeOvertimeHourMultiplier: Math.max(
        0.5,
        Math.min(10, Number(officeOnshoreDraft.office.weekdayOt) || 1.5),
      ),
      officeHolidayHourMultiplier: Math.max(
        0.5,
        Math.min(10, Number(officeOnshoreDraft.office.holidayNormal) || 1),
      ),
    };
    const mwErr = validateMonthlyWorkNormForSave(monthlyWorkCfg);
    if (mwErr) {
      toast({ variant: 'destructive', title: mwErr });
      return;
    }

    setSaving(true);
    const now = Date.now();
    try {
      const ssoRef = doc(firestore, 'payroll_policies', HR_STATUTORY_POLICY_SSO_ID);
      const taxRef = doc(firestore, 'payroll_policies', HR_STATUTORY_POLICY_TAX_OFFICE_ID);
      const mwRef = doc(firestore, 'payroll_policies', HR_STATUTORY_POLICY_MONTHLY_WORK_ID);
      const wlRef = doc(firestore, 'payroll_policies', HR_WORKER_GLOBAL_LABOR_POLICY_ID);
      const ooRef = doc(firestore, 'payroll_policies', HR_OFFICE_ONSHORE_LABOR_POLICY_ID);
      const lsRef = doc(firestore, 'payroll_policies', HR_LUMP_SUM_WORKER_LABOR_POLICY_ID);
      const leaveRef = doc(firestore, HR_CONFIGURATION_COLLECTION, HR_OFFICE_LEAVE_ENTITLEMENTS_DOC_ID);
      /** อ่าน policy ลูกจ้าง Offshore / เหมาเดิมเพื่อ snapshot ประวัติเท่านั้น — ไม่บันทึกจากหน้านี้แล้ว (ย้ายไปสัญญาหลัก) */
      const [ssoPrev, taxPrev, mwPrev, wlPrev, ooPrev, lsPrev, leavePrev] = await Promise.all([
        getDoc(ssoRef),
        getDoc(taxRef),
        getDoc(mwRef),
        getDoc(wlRef),
        getDoc(ooRef),
        getDoc(lsRef),
        getDoc(leaveRef),
      ]);
      const legacyWorkerLaborCtx = workerGlobalLaborContextFromPolicy(
        wlPrev.exists()
          ? ({ id: wlPrev.id, ...(wlPrev.data() as object) } as import('@/lib/types').PayrollPolicyRecord)
          : null,
      );
      const legacyLumpCtx = lumpSumLaborContextFromPolicy(
        lsPrev.exists()
          ? ({ id: lsPrev.id, ...(lsPrev.data() as object) } as import('@/lib/types').PayrollPolicyRecord)
          : null,
      );
      const legacyLumpWht = lumpSumWithholdingRatePercentFromPolicy(
        lsPrev.exists()
          ? ({ id: lsPrev.id, ...(lsPrev.data() as object) } as import('@/lib/types').PayrollPolicyRecord)
          : null,
      );
      const ssoCreated =
        ssoPrev.exists() && typeof ssoPrev.data()?.createdAt === 'number'
          ? (ssoPrev.data()!.createdAt as number)
          : now;
      const taxCreated =
        taxPrev.exists() && typeof taxPrev.data()?.createdAt === 'number'
          ? (taxPrev.data()!.createdAt as number)
          : now;
      const mwCreated =
        mwPrev.exists() && typeof mwPrev.data()?.createdAt === 'number'
          ? (mwPrev.data()!.createdAt as number)
          : now;
      const ooCreated =
        ooPrev.exists() && typeof ooPrev.data()?.createdAt === 'number'
          ? (ooPrev.data()!.createdAt as number)
          : now;
      const ssoPolicy: PayrollPolicyRecord = {
        id: HR_STATUTORY_POLICY_SSO_ID,
        kind: 'sso',
        name: 'Thailand SSO employee (HR settings)',
        effectiveFrom: '2000-01-01',
        effectiveTo: null,
        status: 'active',
        appliesTo: 'all',
        config: {
          employeeRatePercent: rate,
          monthlyCeilingBaht: ceiling,
          employeeAssistanceFundRatePercent: fundRate,
          employeeAssistanceFundMonthlyCeilingBaht: fundCeiling,
        },
        updatedAt: now,
        createdAt: ssoCreated,
      };
      const taxPolicy: PayrollPolicyRecord = {
        id: HR_STATUTORY_POLICY_TAX_OFFICE_ID,
        kind: 'tax',
        name: 'Monthly PIT estimate TH — HR settings (Office & Worker)',
        effectiveFrom: '2000-01-01',
        effectiveTo: null,
        status: 'active',
        appliesTo: 'all',
        config: {
          mode: 'th_pit_monthly_annualized',
          annualPersonalAllowance: allowance,
          pitProgressiveBands: bandsOk,
        },
        updatedAt: now,
        createdAt: taxCreated,
      };

      const monthlyWorkPolicy: PayrollPolicyRecord = {
        id: HR_STATUTORY_POLICY_MONTHLY_WORK_ID,
        kind: 'monthly_work_norm',
        name: 'Monthly working-day norm — HR settings',
        effectiveFrom: '2000-01-01',
        effectiveTo: null,
        status: 'active',
        appliesTo: 'all',
        config: {
          standardWorkingDaysPerMonth: monthlyWorkCfg.standardWorkingDaysPerMonth,
          normalWorkingHoursPerDay: monthlyWorkCfg.normalWorkingHoursPerDay,
          breakHoursPerDay: monthlyWorkCfg.breakHoursPerDay,
          workStartTime: monthlyWorkCfg.workStartTime,
          breakStartTime: monthlyWorkCfg.breakStartTime ?? '12:00',
          lateGraceMinutes: monthlyWorkCfg.lateGraceMinutes ?? 0,
          latePenaltyBands: monthlyWorkCfg.latePenaltyBands ?? [],
          officeHolidayNormalWorkMultiplier: monthlyWorkCfg.officeHolidayNormalWorkMultiplier ?? 1,
          officeWeekdayOvertimeMultiplier: monthlyWorkCfg.officeWeekdayOvertimeMultiplier ?? 1.5,
          officeHolidayOvertimeMultiplier: monthlyWorkCfg.officeHolidayOvertimeMultiplier ?? 1.5,
          officeOvertimeHourMultiplier: monthlyWorkCfg.officeWeekdayOvertimeMultiplier ?? 1.5,
          officeHolidayHourMultiplier: monthlyWorkCfg.officeHolidayNormalWorkMultiplier ?? 1,
        },
        updatedAt: now,
        createdAt: mwCreated,
      };

      const officeOnshoreLaborPolicy: PayrollPolicyRecord = {
        id: HR_OFFICE_ONSHORE_LABOR_POLICY_ID,
        kind: 'office_onshore_labor',
        name: 'Office staff + onshore worker — shared holiday calendar & split multipliers (HR settings)',
        effectiveFrom: '2000-01-01',
        effectiveTo: null,
        status: 'active',
        appliesTo: 'all',
        config: {
          weeklyRestPattern: officeOnshoreDraft.weeklyRestPattern,
          calendarHolidays: officeOnshoreDraft.calendarHolidays,
          officeMultipliers: { ...officeOnshoreDraft.office },
          costMultipliers: { ...officeOnshoreDraft.workerCost },
          costFieldModes: normalizeLaborCostFieldModes(officeOnshoreDraft.costFieldModes, 'multiply'),
        },
        updatedAt: now,
        createdAt: ooCreated,
      };

      await setDoc(ssoRef, { ...ssoPolicy }, { merge: true });
      await setDoc(taxRef, { ...taxPolicy }, { merge: true });
      await setDoc(mwRef, { ...monthlyWorkPolicy }, { merge: true });
      await setDoc(ooRef, { ...officeOnshoreLaborPolicy }, { merge: true });

      const leavePayload: OfficeLeaveEntitlementsDoc = {
        personalDaysPerYear: Math.max(0, Math.round(Number(officeLeavePersonal) || 0)),
        sickDaysPerYear: Math.max(0, Math.round(Number(officeLeaveSick) || 0)),
        annualVacationDaysPerYear: Math.max(0, Math.round(Number(officeLeaveAnnual) || 0)),
        updatedAt: now,
        updatedByUid: currentUser.id,
      };
      await setDoc(leaveRef, leavePayload, { merge: true });

      const beforeSnap = flattenHrSettingsSnapshot(
        hrSettingsSnapshotFromPolicyDocs({
          ssoData: ssoPrev.exists() ? (ssoPrev.data() as Record<string, unknown>) : null,
          taxData: taxPrev.exists() ? (taxPrev.data() as Record<string, unknown>) : null,
          monthlyWorkData: mwPrev.exists() ? (mwPrev.data() as Record<string, unknown>) : null,
          workerLaborData: wlPrev.exists() ? (wlPrev.data() as Record<string, unknown>) : null,
          officeOnshoreLaborData: ooPrev.exists() ? (ooPrev.data() as Record<string, unknown>) : null,
          lumpSumLaborData: lsPrev.exists() ? (lsPrev.data() as Record<string, unknown>) : null,
          leaveData: leavePrev.exists() ? (leavePrev.data() as Record<string, unknown>) : null,
        }),
      );
      const afterSnap = flattenHrSettingsSnapshot({
        ssoRate: rate,
        ssoCeiling: ceiling,
        assistanceFundRate: fundRate,
        assistanceFundCeiling: fundCeiling,
        annualAllowance: allowance,
        pitBands: bandsOk,
        monthlyWork: monthlyWorkCfg,
        leavePersonal: leavePayload.personalDaysPerYear,
        leaveSick: leavePayload.sickDaysPerYear,
        leaveAnnual: leavePayload.annualVacationDaysPerYear,
        /** ไม่แก้จาก HR แล้ว — คงค่าเดิมใน snapshot เพื่อไม่สร้าง diff หลอก */
        workerLabor: legacyWorkerLaborCtx,
        officeOnshoreLabor: officeOnshoreDraft,
        lumpSumLabor: legacyLumpCtx,
        lumpSumWhtRatePercent: legacyLumpWht,
      });
      const settingChanges = diffHrSettingsSnapshots(beforeSnap, afterSnap);
      try {
        await persistHrSettingsChangeLog({
          firestore,
          user: currentUser,
          changes: settingChanges,
        });
      } catch (logErr) {
        console.error('[hr-settings] change log write failed', logErr);
      }

      toast({
        title: 'บันทึกตั้งค่าแล้ว',
        description:
          settingChanges.length > 0
            ? `บันทึกประวัติ ${settingChanges.length} รายการ โดย ${currentUser.displayName || currentUser.email}`
            : 'ภาษี ปสง. วันทำงานมาตรฐาน ตัวคูณ/ปฏิทินค่าจ้างลูกจ้าง และโควตาวันลาออฟฟิศ — ไม่มีการเปลี่ยนแปลงจากค่าเดิม',
      });
      await load();
    } catch (e: unknown) {
      const msg = e && typeof e === 'object' && 'code' in e && String((e as { code?: string }).code).includes('permission');
      if (msg) setNoPermOpen(true);
      else
        toast({
          variant: 'destructive',
          title: 'บันทึกไม่สำเร็จ',
          description: e instanceof Error ? e.message : 'ลองใหม่หรือติดต่อผู้ดูแลระบบ',
        });
    } finally {
      setSaving(false);
    }
  };

  const updateToBaht = (index: number, toBaht: number | null) => {
    setPitBands((prev) => {
      const next = prev.map((b) => ({ ...b }));
      if (!next[index]) return prev;
      next[index] = {
        ...next[index],
        toBaht: toBaht == null ? null : Math.round(toBaht),
      };
      return rechainPitBandsFromTops(next);
    });
  };

  const updateRatePercent = (index: number, ratePercent: number) => {
    setPitBands((prev) => {
      const next = prev.map((b) => ({ ...b }));
      if (!next[index]) return prev;
      next[index] = { ...next[index], ratePercent };
      return rechainPitBandsFromTops(next);
    });
  };

  const canAddPitBand = pitBands.length === 0 || pitBands[pitBands.length - 1]?.toBaht != null;

  const addBand = () => {
    if (!canAddPitBand) return;
    setPitBands((prev) => {
      const last = prev[prev.length - 1];
      const from = last ? (last.toBaht ?? last.fromBaht + 100_000) : 0;
      const extended = [...prev, { fromBaht: from, toBaht: null as number | null, ratePercent: 0 }];
      return rechainPitBandsFromTops(extended);
    });
  };

  const removeBand = (index: number) => {
    if (pitBands.length <= 1) return;
    setPitBands((prev) => rechainPitBandsFromTops(prev.filter((_, i) => i !== index)));
  };

  if (userLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground text-sm">กำลังโหลด...</div>
    );
  }

  if (!currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground text-sm">กรุณาเข้าสู่ระบบ</div>
    );
  }

  if (!canViewPage) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="max-w-lg mx-auto py-20 text-center space-y-4">
          <p className="text-muted-foreground">คุณไม่มีสิทธิ์เข้าถึงหน้านี้</p>
          <Button variant="outline" onClick={() => router.push('/ops')}>
            กลับหน้าหลัก
          </Button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto w-full max-w-7xl space-y-8 pb-16">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" asChild>
              <Link href="/hr/dashboard">
                <ArrowLeft className="h-5 w-5" />
              </Link>
            </Button>
            <div className="space-y-2 min-w-0">
              <PayrollScopeTag scope="both" />
              <h1 className="text-2xl font-bold tracking-tight">ตั้งค่า HR — ภาษีและประกันสังคม</h1>
              <p className="text-sm text-muted-foreground mt-1">
                ค่าที่บันทึกจะเขียนลง <code className="text-xs bg-muted px-1 rounded">payroll_policies</code> — ภาษีเงินได้หัก ณ ที่จ่าย (ภงด.)
                แบบรายเดือนและประกันสังคม (SSO) ใช้ชุดนี้ทั้ง Office และ Worker เมื่อรันงวด
              </p>
            </div>
          </div>
          {canEdit ? (
            <Button className="gap-2 shrink-0" onClick={handleSave} disabled={saving || loading}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              บันทึกลงระบบ
            </Button>
          ) : (
            <Badge variant="secondary">ดูอย่างเดียว</Badge>
          )}
        </div>

        {loadError && (
          <p className="text-sm text-destructive">{loadError}</p>
        )}
        {loading && (
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลดตั้งค่า…
          </div>
        )}

        <Card className="border-primary/20 bg-primary/5">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <ClipboardList className="h-5 w-5" /> เส้นทางสลิปและการจ่าย (สรุปการปฏิบัติ)
            </CardTitle>
            <CardDescription>
              ลูกจ้างและพนักงานต้องตรวจสอบสลิปได้ชัดเจน → HR Manager อนุมัติรอบจ่าย → ส่งตัวเลขให้บัญชีโอน/นำส่งต่อ
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed">
            <ol className="list-decimal pl-5 space-y-2">
              <li>
                <strong>ลูกจ้าง:</strong> ฐานจ่ายจาก timesheet × อัตรา — หัก SSO ตามเพดาน/เปอร์เซ็นต์ด้านล่าง (ภาษีมักไม่หักใน worker
                batch ตามนโยบายเดิม)
              </li>
              <li>
                <strong>พนักงานออฟฟิศ / ผู้บริหาร:</strong> ใช้เงินเดือนต่อคนจาก Office Staff — หักภาษีประมาณการ (ฐานเดือน × 12 −
                ลดหย่อนรายปี แล้วใช้ขั้นบันไดด้านล่าง ÷ 12) และหัก SSO ตามตั้งค่านี้
              </li>
            </ol>
            <Button variant="outline" size="sm" asChild>
              <Link href="/hr/dashboard">ไปแดชบอร์ด HR</Link>
            </Button>
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(18rem,1fr)] lg:items-start">
          <div className="space-y-6 min-w-0">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <ClipboardList className="h-5 w-5 text-primary" /> ตั้งค่าเวลางานออฟฟิศ
                </CardTitle>
                <CardDescription>
                  จำนวนวันทำงานต่อเดือนและเวลาทำงานปกติ (เก็บใน{' '}
                  <code className="text-xs bg-muted px-1 rounded">payroll_policies</code>)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6 text-sm">
                <MonthlyWorkNormPolicyFields
                  disabled={!canEdit || loading}
                  workDaysPerMonth={workDaysPerMonth}
                  onWorkDaysPerMonth={setWorkDaysPerMonth}
                  normalWorkHoursPerDay={normalWorkHoursPerDay}
                  onNormalWorkHoursPerDay={setNormalWorkHoursPerDay}
                  breakHoursPerDay={breakHoursPerDay}
                  onBreakHoursPerDay={setBreakHoursPerDay}
                  workStartTime={workStartTime}
                  onWorkStartTime={setWorkStartTime}
                  breakStartTime={breakStartTime}
                  onBreakStartTime={setBreakStartTime}
                  lateGraceMinutes={lateGraceMinutes}
                  onLateGraceMinutes={setLateGraceMinutes}
                  latePenaltyBands={latePenaltyBands}
                  onLatePenaltyBands={setLatePenaltyBands}
                  officeHolidayNormalWorkMultiplier={officeOnshoreDraft.office.holidayNormal}
                  onOfficeHolidayNormalWorkMultiplier={(v) =>
                    setOfficeOnshoreDraft((d) => ({ ...d, office: { ...d.office, holidayNormal: v } }))
                  }
                  officeWeekdayOvertimeMultiplier={officeOnshoreDraft.office.weekdayOt}
                  onOfficeWeekdayOvertimeMultiplier={(v) =>
                    setOfficeOnshoreDraft((d) => ({ ...d, office: { ...d.office, weekdayOt: v } }))
                  }
                  officeHolidayOvertimeMultiplier={officeOnshoreDraft.office.holidayOt}
                  onOfficeHolidayOvertimeMultiplier={(v) =>
                    setOfficeOnshoreDraft((d) => ({ ...d, office: { ...d.office, holidayOt: v } }))
                  }
                  absenceDemoSalary={absenceDemoSalary}
                  onAbsenceDemoSalary={setAbsenceDemoSalary}
                  hideAbsenceDemo
                  hideOfficeHolidayMultipliers
                  showThreePeriodRules
                  footerNote={
                    <>
                      บันทึกใน <code className="text-[11px] bg-muted px-1 rounded">payroll_policies</code> (kind=
                      <code>monthly_work_norm</code>) — เมื่อรัน payroll หักจากเวลาสแกน/ลาจะถูกหัก
                      <strong className="text-foreground">ก่อน</strong>คำนวณ ภงด.1 ส่วนประกันสังคมยังใช้ฐานเงินได้เต็มงวด
                    </>
                  }
                />
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Landmark className="h-5 w-5 text-primary" /> ประกันสังคม (ฝั่งลูกจ้าง)
                </CardTitle>
                <CardDescription>
                  ใช้กับทุก scope ที่คำนวณ SSO — ปรับตามประกาศ กสร. (เก็บใน{' '}
                  <code className="text-xs bg-muted px-1 rounded">payroll_policies</code>)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="rounded-lg border bg-muted/10 p-4 space-y-4">
                  <div className="grid gap-2">
                    <Label className="text-muted-foreground flex items-center gap-2">
                      <Percent className="h-4 w-4" /> อัตราหัก (ลูกจ้าง) %
                    </Label>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      disabled={!canEdit || loading}
                      value={ssoRate}
                      onChange={(e) => setSsoRate(Number(e.target.value))}
                      className="font-mono max-w-[200px]"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-muted-foreground">เพดานค่าจ้างคำนวณต่อเดือน (บาท)</Label>
                    <Input
                      type="number"
                      min={1}
                      step={100}
                      disabled={!canEdit || loading}
                      value={ssoCeiling}
                      onChange={(e) => setSsoCeiling(Number(e.target.value))}
                      className="font-mono max-w-[240px]"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground flex gap-2">
                    <Info className="h-4 w-4 shrink-0 mt-0.5" />
                    ไม่ต้องตั้งซ้ำรายคน — รัน payroll จะดึงจากนโยบาย SSO ที่บันทึกที่นี่
                  </p>
                </div>

                <Separator />

                <div className="rounded-lg border bg-muted/10 p-4 space-y-4">
                  <div>
                    <Label className="text-foreground font-medium">กองทุนสงเคราะห์ลูกจ้าง</Label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      กฎหมายใหม่ 0.25% ของค่าจ้าง (สูงสุดไม่เกิน ~43.73 บาท/เดือน จากฐาน 17,500) แต่ช่วงแรกตั้ง 0
                      เพราะยังไม่บังคับ
                    </p>
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-muted-foreground flex items-center gap-2">
                      <Percent className="h-4 w-4" /> อัตราหัก (ลูกจ้าง) %
                    </Label>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      disabled={!canEdit || loading}
                      value={assistanceFundRate}
                      onChange={(e) => setAssistanceFundRate(Number(e.target.value))}
                      className="font-mono max-w-[200px]"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-muted-foreground">เพดานค่าจ้างคำนวณต่อเดือน (บาท)</Label>
                    <Input
                      type="number"
                      min={1}
                      step={100}
                      disabled={!canEdit || loading}
                      value={assistanceFundCeiling}
                      onChange={(e) => setAssistanceFundCeiling(Number(e.target.value))}
                      className="font-mono max-w-[240px]"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground flex gap-2">
                    <Info className="h-4 w-4 shrink-0 mt-0.5" />
                    อัตรา 0% = ไม่หัก — เมื่อกฎหมายบังคับใช้จริง ปรับอัตรานี้แล้วรัน payroll งวดถัดไปจะหักอัตโนมัติ
                  </p>
                </div>
              </CardContent>
            </Card>

            <MonthlyWorkNormAbsenceDemo
              disabled={!canEdit || loading}
              workDaysPerMonth={workDaysPerMonth}
              absenceDemoSalary={absenceDemoSalary}
              onAbsenceDemoSalary={setAbsenceDemoSalary}
              absenceDemoRates={absenceLatePayrollRates(absenceDemoSalary, {
                standardWorkingDaysPerMonth: workDaysPerMonth,
                normalWorkingHoursPerDay: normalWorkHoursPerDay,
                breakHoursPerDay,
                workStartTime,
                breakStartTime,
                lateGraceMinutes,
                latePenaltyBands,
                officeHolidayNormalWorkMultiplier: officeOnshoreDraft.office.holidayNormal,
                officeWeekdayOvertimeMultiplier: officeOnshoreDraft.office.weekdayOt,
                officeHolidayOvertimeMultiplier: officeOnshoreDraft.office.holidayOt,
              })}
            />

            <Card>
              <CardHeader className="border-b bg-muted/20">
                <CardTitle className="text-base flex items-center gap-2">
                  <ClipboardList className="h-5 w-5 text-primary" />
                  การตั้งค่าสิทธิ์วันลา (พนักงานออฟฟิศ)
                </CardTitle>
                <CardDescription>
                  จำนวนวันต่อปีสำหรับลากิจ ลาป่วย และลาพักร้อน — ใช้เป็นฐานเมื่อเปิดเมนูจัดการวันลา
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 pt-4">
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-2 min-w-0">
                    <Label>วันลากิจ / ปี</Label>
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      disabled={loading || !canEdit}
                      value={officeLeavePersonal}
                      onChange={(e) => setOfficeLeavePersonal(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label>วันลาป่วย / ปี</Label>
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      disabled={loading || !canEdit}
                      value={officeLeaveSick}
                      onChange={(e) => setOfficeLeaveSick(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <Label>วันลาพักร้อน / ปี</Label>
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      disabled={loading || !canEdit}
                      value={officeLeaveAnnual}
                      onChange={(e) => setOfficeLeaveAnnual(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  เก็บใน Firestore ที่{' '}
                  <span className="font-mono">
                    {HR_CONFIGURATION_COLLECTION}/{HR_OFFICE_LEAVE_ENTITLEMENTS_DOC_ID}
                  </span>
                </p>
              </CardContent>
            </Card>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Card className="h-full">
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
              <div className="min-w-0">
                <CardTitle className="text-base flex items-center gap-2">
                  <Scale className="h-5 w-5 text-primary shrink-0" /> ทดสอบสูตรภาษี (ตัวอย่าง)
                </CardTitle>
                <CardDescription className="mt-1.5">
                  หักประกันสังคม (อัตรา/เพดานตามกล่อง ปสง. ด้านบน) จากฐานรายเดือนก่อน แล้ว (ฐาน ภงด. ต่อเดือน × 12) −
                  ลดหย่อนรายปี → ขั้นบันได → หาร 12 เป็น ภงด.1 ต่อเดือน
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-2 shrink-0 self-end sm:self-start"
                onClick={handlePrintPitDemo}
                disabled={loading}
              >
                <Printer className="h-4 w-4" />
                พิมพ์เอกสาร
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 items-end gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="flex min-h-8 items-end text-xs text-muted-foreground">ฐานเงินได้รายเดือน (บาท)</Label>
                <Input
                  type="number"
                  min={0}
                  step={100}
                  disabled={loading}
                  value={demoMonthlyGross}
                  onChange={(e) => setDemoMonthlyGross(Number(e.target.value))}
                  className="font-mono"
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="flex min-h-8 items-end text-xs text-muted-foreground">ลดหย่อนรายปี (บาท)</Label>
                <Input
                  type="number"
                  min={0}
                  step={1000}
                  disabled={!canEdit || loading}
                  value={annualAllowance}
                  onChange={(e) => setAnnualAllowance(Number(e.target.value))}
                  className="font-mono"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              ฐานรายเดือนใช้ประมาณการ ภงด.1 · ลดหย่อนรายปีเป็นค่าเดียวกับช่องบันทึกนโยบาย (เดือน × 12 − ลดหย่อน)
            </p>
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground space-y-1">
              <p>
                รายได้รวม/ปี (เดือน × 12, ก่อน ปสง.):{' '}
                <span className="font-mono text-foreground">
                  {pitDemoCalc.annualGrossFromWage.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท
                </span>
              </p>
              <p>
                ประกันสังคม ต่อเดือน:{' '}
                <span className="font-mono text-foreground">
                  {pitDemoCalc.monthlySSO.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท
                </span>
              </p>
              <p>
                ฐาน ภงด.1 ต่อเดือน (รายได้ − ปสง.):{' '}
                <span className="font-mono text-foreground">
                  {pitDemoCalc.monthlyPitBase.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท
                </span>
              </p>
              <p>
                ฐานภาษีรวม/ปี (ฐาน ภงด./เดือน × 12):{' '}
                <span className="font-mono text-foreground">
                  {pitDemoCalc.annualPitGross.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท
                </span>
              </p>
              <p>
                เงินได้สุทธิรายปี (หลังลดหย่อน):{' '}
                <span className="font-mono text-foreground">
                  {pitDemoCalc.netAnnual.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท
                </span>
              </p>
              <p>
                ภาษีรายปี (รวมจากขั้นบันได):{' '}
                <span className="font-mono text-foreground">
                  {pitDemoCalc.annualTax.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท
                </span>
              </p>
            </div>
            <p className="text-[11px] text-muted-foreground">
              หมายเหตุ: กล่องนี้เทียบ “ฐานหลังหัก ปสง. รายเดือน” ก่อน × 12 — เมื่อมีหักขาด/สาย/ลาก่อนภาษีในงวดจริง D8 จะใช้ฐานหลังหักยอดเหล่านั้นก่อนคิด ภงด.1 และ ปสง. (ตั้งค่าได้ในการ์ดเวลางานด้านบน)
            </p>
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">ภาษีหัก ณ ที่จ่าย ภงด.1 ต่อเดือน (นำส่ง)</p>
              <p className="text-3xl font-black text-primary tabular-nums">
                {pitDemoCalc.monthlyPit.toLocaleString('th-TH', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                บาท
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="h-full">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Coins className="h-5 w-5 text-primary shrink-0" /> ทดสอบคำนวณค่าแรง (ตัวอย่าง)
            </CardTitle>
            <CardDescription className="mt-1.5">
              สูตรเดียวกับสลิปพนักงานออฟฟิศ: อัตราชม. = (เงินเดือน ÷ วันทำงานมาตรฐาน/เดือน) ÷ ชม./วัน แล้ว ×
              ตัวคูณ × ชั่วโมง — ใช้ค่า «วัน/เดือน» และ «ชม./วัน» จากการ์ดเวลางานด้านบน
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 items-end gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="flex min-h-8 items-end text-xs text-muted-foreground">เงินเดือน (บาท)</Label>
                <Input
                  type="number"
                  min={0}
                  step={100}
                  disabled={loading}
                  value={demoWageSalary}
                  onChange={(e) => setDemoWageSalary(Math.max(0, Number(e.target.value) || 0))}
                  className="font-mono"
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="flex min-h-8 items-end text-xs text-muted-foreground">ตัวคูณ</Label>
                <Select
                  value={demoWageMultiplier}
                  onValueChange={setDemoWageMultiplier}
                  disabled={loading}
                >
                  <SelectTrigger className="font-mono h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">0</SelectItem>
                    <SelectItem value="1.5">1.5</SelectItem>
                    <SelectItem value="2">2</SelectItem>
                    <SelectItem value="3">3</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="flex min-h-8 items-end text-xs text-muted-foreground">ชั่วโมง (00:00)</Label>
                <Input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="00:00"
                  maxLength={5}
                  disabled={loading}
                  value={demoWageDurationHm}
                  onChange={(e) => setDemoWageDurationHm(maskDurationHmInput(e.target.value))}
                  onBlur={() => setDemoWageDurationHm((prev) => normalizeDurationHm(prev))}
                  className="font-mono"
                />
              </div>
            </div>
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground space-y-1">
              <p>
                อัตรารายวัน:{' '}
                <span className="font-mono text-foreground">
                  {wageDemoCalc.dailyRate.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                  บาท
                </span>
                <span className="text-[10px]"> (÷ {wageDemoCalc.standardDays} วัน)</span>
              </p>
              <p>
                อัตราชม.:{' '}
                <span className="font-mono text-foreground">
                  {wageDemoCalc.hourlyRate.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                  บาท
                </span>
                <span className="text-[10px]"> (÷ {wageDemoCalc.hoursPerDay} ชม./วัน)</span>
              </p>
              <p>
                ชั่วโมงที่ใช้:{' '}
                <span className="font-mono text-foreground">
                  {wageDemoCalc.valid && wageDemoCalc.hours != null
                    ? wageDemoCalc.hours.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
                    : '—'}
                </span>
              </p>
              <p className="font-mono text-[11px] text-foreground/90">
                = อัตราชม. × {demoWageMultiplier} × ชม.
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">ยอดค่าแรง (บาท)</p>
              <p className="text-3xl font-black text-primary tabular-nums">
                {wageDemoCalc.valid && wageDemoCalc.amount != null
                  ? wageDemoCalc.amount.toLocaleString('th-TH', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })
                  : '—'}{' '}
                บาท
              </p>
              {!wageDemoCalc.valid ? (
                <p className="text-[11px] text-destructive mt-1">กรอกเวลาเป็นรูปแบบ 00:00 เช่น 00:30 หรือ 01:15</p>
              ) : null}
            </div>
          </CardContent>
        </Card>
        </div>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5" /> อัตราภาษีเงินได้บุคคลธรรมดาแบบขั้นบันได
                </CardTitle>
                <CardDescription>
                  ฐานเงินได้สุทธิรายปี (หลังหักลดหย่อน) — ใช้กับพนักงานออฟฟิศและผู้บริหารเมื่อรัน payroll
                </CardDescription>
              </div>
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1"
                  onClick={addBand}
                  disabled={loading || !canAddPitBand}
                  title={!canAddPitBand ? 'กำหนดค่า "ถึง" ของขั้นสุดท้ายก่อน แล้วค่อยเพิ่มขั้นใหม่' : undefined}
                >
                  <Plus className="h-4 w-4" /> เพิ่มขั้น
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ช่วงเงินได้สุทธิ (บาท)</TableHead>
                  <TableHead>อัตรา (% ส่วนเกิน)</TableHead>
                  <TableHead className="min-w-[220px]">แก้ไข (เพดานขั้น / อัตรา)</TableHead>
                  {canEdit && <TableHead className="w-[60px]" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pitRows.map((row, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{row.rangeLabel}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{row.rateLabel}</Badge>
                    </TableCell>
                    <TableCell>
                      {canEdit ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-muted-foreground shrink-0">เพดาน (บาท)</span>
                          <Input
                            className="h-8 w-28 font-mono"
                            type="number"
                            min={(pitBands[i]?.fromBaht ?? 0) + 1}
                            step={1000}
                            placeholder={i === pitBands.length - 1 ? '∞' : undefined}
                            disabled={loading}
                            value={pitBands[i]?.toBaht ?? ''}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (v === '') {
                                if (i === pitBands.length - 1) updateToBaht(i, null);
                                return;
                              }
                              const n = Number(v);
                              if (!Number.isFinite(n)) return;
                              updateToBaht(i, n);
                            }}
                          />
                          <span className="text-muted-foreground shrink-0">อัตรา</span>
                          <Input
                            className="h-8 w-20 font-mono"
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            disabled={loading}
                            value={pitBands[i]?.ratePercent ?? 0}
                            onChange={(e) => updateRatePercent(i, Number(e.target.value))}
                          />
                          <span className="text-muted-foreground">%</span>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">{row.formulaNote}</span>
                      )}
                    </TableCell>
                    {canEdit && (
                      <TableCell>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="text-destructive h-8 w-8"
                          disabled={pitBands.length <= 1 || loading}
                          onClick={() => removeBand(i)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Separator />
            <p className="text-xs text-muted-foreground">
              แก้เฉพาะค่า <strong>ถึง (บาท)</strong> ของแต่ละขั้น — ขั้นถัดไปจะเริ่มที่เลขถัดจากเพดานนั้นอัตโนมัติ (เช่น เปลี่ยนเพดานเป็น 160,000
              แล้วช่วงถัดไปแสดง 160,001 – …) สูตรคำนวณ payroll ใช้แบบขั้นบันไดตามตารางนี้ ขั้นสุดท้ายเว้น &quot;ถึง&quot; ว่าง = ไม่มีเพดานบน
            </p>
          </CardContent>
        </Card>

        <Card className="border-sky-200/80">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-sky-700 shrink-0" />
              พนักงานออฟฟิศและลูกจ้างแบบ Onshore
            </CardTitle>
            <CardDescription>
              ปฏิทินวันหยุดร่วม · ตัวคูณพนักงานออฟฟิศ (A/B/C) แยกจากตัวคูณลูกจ้าง Onshore — ลูกจ้างบริษัท Offshore / แบบเหมากำหนดที่สัญญาหลัก
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 text-sm">
            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-foreground">ตัวคูณพนักงานออฟฟิศ</Label>
              <div className="grid gap-3 rounded-md border bg-sky-50/50 dark:bg-sky-950/20 px-3 py-3 sm:grid-cols-3">
                <div className="space-y-1 min-w-0">
                  <Label className="text-[10px] text-muted-foreground font-normal leading-tight">
                    A. ทำงานวันหยุด/อาทิตย์ (เวลาปกติ)
                  </Label>
                  <CompactLaborMultInput
                    value={officeOnshoreDraft.office.holidayNormal}
                    disabled={loading || !canEdit}
                    onChange={(n) =>
                      setOfficeOnshoreDraft((d) => ({ ...d, office: { ...d.office, holidayNormal: n } }))
                    }
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <Label className="text-[10px] text-muted-foreground font-normal leading-tight">
                    B. OT วันทำงานปกติ
                  </Label>
                  <CompactLaborMultInput
                    value={officeOnshoreDraft.office.weekdayOt}
                    disabled={loading || !canEdit}
                    onChange={(n) =>
                      setOfficeOnshoreDraft((d) => ({ ...d, office: { ...d.office, weekdayOt: n } }))
                    }
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <Label className="text-[10px] text-muted-foreground font-normal leading-tight">
                    C. OT วันหยุด/อาทิตย์
                  </Label>
                  <CompactLaborMultInput
                    value={officeOnshoreDraft.office.holidayOt}
                    disabled={loading || !canEdit}
                    onChange={(n) =>
                      setOfficeOnshoreDraft((d) => ({ ...d, office: { ...d.office, holidayOt: n } }))
                    }
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <Label className="text-[11px] font-semibold text-foreground">ตัวคูณลูกจ้าง Onshore</Label>
              <LaborModeLegend />
              <LaborMultiplierFieldList
                fields={LABOR_OT_MULT_FIELDS}
                cost={officeOnshoreDraft.workerCost}
                fieldModes={officeOnshoreDraft.costFieldModes}
                disabled={loading || !canEdit}
                columns={5}
                onChange={(key, value) =>
                  setOfficeOnshoreDraft((d) => ({ ...d, workerCost: { ...d.workerCost, [key]: value } }))
                }
                onChangeMode={(key, mode) =>
                  setOfficeOnshoreDraft((d) => ({
                    ...d,
                    costFieldModes: {
                      ...normalizeLaborCostFieldModes(d.costFieldModes, 'multiply'),
                      [key]: mode,
                    },
                  }))
                }
              />
              <LaborMultiplierFieldList
                fields={LABOR_EVENT_MULT_FIELDS}
                cost={officeOnshoreDraft.workerCost}
                fieldModes={officeOnshoreDraft.costFieldModes}
                disabled={loading || !canEdit}
                columns={5}
                onChange={(key, value) =>
                  setOfficeOnshoreDraft((d) => ({ ...d, workerCost: { ...d.workerCost, [key]: value } }))
                }
                onChangeMode={(key, mode) =>
                  setOfficeOnshoreDraft((d) => ({
                    ...d,
                    costFieldModes: {
                      ...normalizeLaborCostFieldModes(d.costFieldModes, 'multiply'),
                      [key]: mode,
                    },
                  }))
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold">รูปแบบวันหยุดประจำสัปดาห์ (ร่วม)</Label>
              <LaborWeeklyRestSelect
                disabled={loading || !canEdit}
                value={officeOnshoreDraft.weeklyRestPattern}
                onChange={(v) => setOfficeOnshoreDraft((d) => ({ ...d, weeklyRestPattern: v }))}
              />
            </div>

            <CalendarHolidayEditor
              title="วันหยุดในปฏิทิน (ร่วมออฟฟิศ + Onshore)"
              disabled={loading || !canEdit}
              holidays={officeOnshoreDraft.calendarHolidays}
              setHolidays={(fn) =>
                setOfficeOnshoreDraft((d) => ({
                  ...d,
                  calendarHolidays: typeof fn === 'function' ? fn(d.calendarHolidays) : d.calendarHolidays,
                }))
              }
            />
          </CardContent>
        </Card>

        <Card className="border-dashed border-primary/30 bg-primary/5">
          <CardContent className="py-4 text-sm">
            <p className="flex gap-2 items-start text-[12px] leading-relaxed text-muted-foreground">
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
              <span>
                ตัวคูณ / วันหยุดจ่ายค่าแรงลูกจ้างบริษัท Offshore และลูกจ้างแบบเหมา กำหนดที่{' '}
                <Link href="/main-contracts" className="font-medium text-primary underline underline-offset-2">
                  สัญญาหลัก
                </Link>{' '}
                —「ฝั่งลูกจ้าง (Payroll) เงินเดือน」และ「ฝั่งลูกจ้าง (payroll) แบบเหมาค่าแรง」+ ปฏิทินฝั่งต้นทุนในสัญญา ·
                การคำนวณสิ้นเดือนใช้ตารางของสัญญาที่ลูกจ้างทำงาน
              </span>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <History className="h-5 w-5" /> ประวัติการแก้ไขตั้งค่า
              </CardTitle>
              <CardDescription>
                บันทึกอัตโนมัติเมื่อกดบันทึก — ใครแก้ วันเวลา และฟิลด์ที่เปลี่ยน (ดูได้ที่ประวัติกิจกรรมระบบด้วย)
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2 shrink-0"
              disabled={!changeLogs?.length}
              onClick={() => {
                const rows = changeLogs ?? [];
                if (!rows.length) return;
                const header = ['วันเวลา', 'ผู้แก้ไข', 'บทบาท', 'รายการที่เปลี่ยน'];
                const body = rows.map((log) => {
                  const who = log.actorName || log.actorUserId || '';
                  const detail = (log.lines || []).join(' | ');
                  const cells = [formatDateTimeThaiBE(log.eventAt), who, log.actorRole || '', detail];
                  return cells.map((v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',');
                });
                const csv = [header.join(','), ...body].join('\n');
                const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'hr-settings-change-logs.csv';
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              <Download className="h-4 w-4" /> ดาวน์โหลด CSV
            </Button>
          </CardHeader>
          <CardContent>
            {changeLogsLoading ? (
              <p className="text-sm text-muted-foreground flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลดประวัติ…
              </p>
            ) : !changeLogs?.length ? (
              <p className="text-sm text-muted-foreground">ยังไม่มีประวัติการแก้ไข</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[180px]">วันเวลา</TableHead>
                    <TableHead className="w-[160px]">ผู้แก้ไข</TableHead>
                    <TableHead>สิ่งที่แก้ไข</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {changeLogs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="align-top text-xs whitespace-nowrap">
                        {formatDateTimeThaiBE(log.eventAt)}
                      </TableCell>
                      <TableCell className="align-top text-sm">
                        <div className="font-medium">{log.actorName || log.actorUserId}</div>
                        {log.actorRole ? (
                          <div className="text-[11px] text-muted-foreground">{log.actorRole}</div>
                        ) : null}
                      </TableCell>
                      <TableCell className="align-top text-xs">
                        <ul className="list-disc pl-4 space-y-0.5">
                          {(log.lines || []).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={noPermOpen} onOpenChange={setNoPermOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{NO_PERM}</AlertDialogTitle>
            <AlertDialogDescription className="sr-only">{NO_PERM}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction>ตกลง</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
