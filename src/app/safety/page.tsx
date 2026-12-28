'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { SafetyShell } from '@/components/safety/safety-shell';
import { SafetyBackButton } from '@/components/safety/safety-back-button';
import { useAppUser } from '@/hooks/use-app-user';
import { canApproveSafetyIncident } from '@/lib/safety/access';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCollection, useDoc, useFirestore, useMemoFirebase } from '@/firebase';
import { collection, doc, query, where } from 'firebase/firestore';
import type { Assignment, Customer, DailyTimesheet, DrugTestPanelConfig, MainContract, SafetyHourReset, SafetyIncident } from '@/lib/types';
import { DRUG_TEST_PANEL_DOC_PATH, resolveDrugTestValidityDays } from '@/lib/drug-test-panel';
import { boardingPersonStatus } from '@/lib/safety/boarding-check-status';
import { resolveVitalThresholds } from '@/lib/safety/vital-thresholds';
import { useWorkersDrugTests } from '@/lib/safety/use-workers-drug-tests';
import { hoursAfterReset, hoursByContract, latestResetYmd } from '@/lib/safety/hours';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';

const OPEN_MOB = new Set(['READY_TO_MOB', 'MOBILIZING', 'ACTIVE']);
const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export default function SafetyDashboardPage() {
  const firestore = useFirestore();
  const { currentUser } = useAppUser();
  const today = thailandTodayYmd();
  const [year, setYear] = useState(today.slice(0, 4));
  const [month, setMonth] = useState(today.slice(5, 7));

  const mobQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'mobilizations'), where('workMode', '==', 'OFFSHORE')) : null),
    [firestore],
  );
  const { data: mobs } = useCollection<Assignment>(mobQuery as never);

  const tsQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'daily_timesheets'), where('workMode', '==', 'OFFSHORE')) : null),
    [firestore],
  );
  const { data: timesheets } = useCollection<DailyTimesheet>(tsQuery as never);

  const resetQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'safety_hour_resets') : null),
    [firestore],
  );
  const { data: resets } = useCollection<SafetyHourReset>(resetQuery as never);

  const incidentQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'safety_incidents') : null),
    [firestore],
  );
  const { data: incidents } = useCollection<SafetyIncident>(incidentQuery as never);

  const contractQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'main_contracts') : null),
    [firestore],
  );
  const { data: contracts } = useCollection<MainContract>(contractQuery as never);

  const customerQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'customers') : null),
    [firestore],
  );
  const { data: customers } = useCollection<Customer>(customerQuery as never);

  const panelRef = useMemoFirebase(
    () => (firestore ? doc(firestore, DRUG_TEST_PANEL_DOC_PATH[0], DRUG_TEST_PANEL_DOC_PATH[1]) : null),
    [firestore],
  );
  const { data: panel } = useDoc<DrugTestPanelConfig>(panelRef as never);

  const resetYmd = latestResetYmd(resets ?? []);
  const rows = timesheets ?? [];
  const totalHours = hoursAfterReset(rows, resetYmd);
  const monthScope = month === 'all' ? year : `${year}-${month}`;
  const monthHours = hoursAfterReset(rows, resetYmd, { month: monthScope });
  const byContract = hoursByContract(rows, resetYmd);
  const yearOptions = useMemo(() => {
    const years = new Set<string>([today.slice(0, 4), year]);
    for (const ts of rows) {
      const y = String(ts.date || '').slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [rows, today, year]);
  const contractMeta = useMemo(() => {
    const customerName = new Map<string, string>();
    for (const c of customers ?? []) customerName.set(c.id, c.name || c.customerCode || c.id);
    const map = new Map<string, { contractNumber: string; customerName: string }>();
    for (const c of contracts ?? []) {
      map.set(c.id, {
        contractNumber: c.contractNumber || c.id,
        customerName: customerName.get(c.customerId) || '',
      });
    }
    return map;
  }, [contracts, customers]);

  const openMobs = (mobs ?? []).filter((m) => OPEN_MOB.has(m.deploymentStatus));
  const testsByWorker = useWorkersDrugTests(firestore, openMobs.map((m) => m.workerId));
  const validityDays = resolveDrugTestValidityDays(panel?.validityDays);
  const vitalThresholds = resolveVitalThresholds(panel);
  const pendingPeople = openMobs.filter((m) => {
    const status = boardingPersonStatus({
      assignmentId: m.id,
      cycle: m.mobCycleNumber || 1,
      tests: testsByWorker[m.workerId] ?? [],
      validityDays,
      vitalThresholds,
    });
    return status !== 'passed';
  });
  const pendingApprovals = (incidents ?? []).filter((i) => i.status === 'PENDING_APPROVAL');

  return (
    <SafetyShell>
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <SafetyBackButton href="/" />
            <h1 className="text-2xl font-bold text-primary">แดชบอร์ดเซฟตี้</h1>
            <p className="text-sm text-muted-foreground">ตรวจก่อนขึ้นเรือ รายงานอุบัติเหตุ และชั่วโมงที่ไม่มีอุบัติเหตุร้ายแรง</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm"><Link href="/safety/boarding">ตรวจก่อนขึ้นเรือ</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/safety/incidents">รายงานอุบัติเหตุ</Link></Button>
            {canApproveSafetyIncident(currentUser) ? (
              <Button asChild variant="outline" size="sm"><Link href="/safety/approvals">อนุมัติอุบัติเหตุ</Link></Button>
            ) : null}
            <Button asChild variant="outline" size="sm"><Link href="/safety/panel">ตั้งแผงงานเซฟตี้</Link></Button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">ปี</Label>
            <Select value={year} onValueChange={setYear}>
              <SelectTrigger className="h-9 w-[118px]" aria-label="กรองปี">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={y}>พ.ศ. {Number(y) + 543}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">เดือน</Label>
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger className="h-9 w-[140px]" aria-label="กรองเดือน">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกเดือน</SelectItem>
                {THAI_MONTHS.map((name, index) => {
                  const mm = String(index + 1).padStart(2, '0');
                  return <SelectItem key={mm} value={mm}>{name}</SelectItem>;
                })}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <Card className="flex h-full flex-col">
            <CardHeader className="pb-2"><CardTitle className="text-sm">ชั่วโมงรวมที่ไม่มีอุบัติเหตุร้ายแรง</CardTitle></CardHeader>
            <CardContent className="mt-auto text-2xl font-bold">{totalHours.toLocaleString('th-TH')} ชม.</CardContent>
          </Card>
          <Card className="flex h-full flex-col">
            <CardHeader className="pb-2"><CardTitle className="text-sm">รายเดือน</CardTitle></CardHeader>
            <CardContent className="mt-auto text-2xl font-bold">{monthHours.toLocaleString('th-TH')} ชม.</CardContent>
          </Card>
          <Card className="flex h-full flex-col">
            <CardHeader className="pb-2"><CardTitle className="text-sm">รอตรวจก่อนขึ้นเรือ</CardTitle></CardHeader>
            <CardContent className="mt-auto text-2xl font-bold">{pendingPeople.length} คน</CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle className="text-base">ชั่วโมงแยกตามสัญญาลูกค้า</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {byContract.length === 0 ? <p className="text-muted-foreground">ยังไม่มีชั่วโมงหลังรีเซ็ตครั้งล่าสุด</p> : null}
            {byContract.map((row) => {
              const meta = contractMeta.get(row.contractId);
              return (
                <div key={row.contractId} className="flex items-center justify-between gap-3 border-b py-1">
                  <span className="shrink-0">{meta?.contractNumber || row.contractId}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{meta?.customerName || '—'}</span>
                  <span className="shrink-0 font-semibold">{row.hours.toLocaleString('th-TH')} ชม.</span>
                </div>
              );
            })}
            {resetYmd ? <p className="text-xs text-muted-foreground">นับหลังวันรีเซ็ต {resetYmd}</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">คนที่ยังตรวจไม่ผ่านในรอบขึ้นเรือนี้</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {pendingPeople.length === 0 ? <p className="text-muted-foreground">ไม่มีรายการค้าง</p> : null}
            {pendingPeople.map((m) => (
              <div key={m.id} className="flex justify-between gap-2 border-b py-1">
                <span>{m.workerName || m.workerId} · {m.projectName}</span>
                <Link className="text-primary underline" href={`/safety/boarding?assignment=${m.id}`}>บันทึกตรวจ</Link>
              </div>
            ))}
          </CardContent>
        </Card>

        {pendingApprovals.length > 0 ? (
          <Card>
            <CardHeader><CardTitle className="text-base">อุบัติเหตุร้ายแรงรอผู้จัดการอนุมัติ</CardTitle></CardHeader>
            <CardContent className="text-sm">{pendingApprovals.length} รายการ · <Link className="underline" href="/safety/approvals">เปิดหน้าอนุมัติ</Link></CardContent>
          </Card>
        ) : null}
      </div>
    </SafetyShell>
  );
}
