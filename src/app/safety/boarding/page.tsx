'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { SafetyShell } from '@/components/safety/safety-shell';
import { useAppUser } from '@/hooks/use-app-user';
import { useToast } from '@/hooks/use-toast';
import { useCollection, useDoc, useFirestore, useFirebaseApp, useMemoFirebase } from '@/firebase';
import { addDoc, collection, deleteDoc, doc, query, where } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import type {
  Assignment,
  DrugTestPanelConfig,
  DrugTestResult,
  DrugTestScreeningConclusion,
  SafetyBoardingCheck,
  Worker,
  WorkerDrugTest,
  WaveMonthTimesheetPhotoAttachment,
} from '@/lib/types';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DRUG_TEST_PANEL_DOC_PATH, displayLocation, kitResultsForDisplay, listWorkerDrugTestAttachments, sortDrugTestsNewestFirst } from '@/lib/drug-test-panel';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import { formatYmdLocalThaiBE, htmlDateValueToTimestampMs } from '@/lib/date-thai';
import { MAX_WORKER_DRUG_TEST_ATTACHMENTS, uploadWorkerDrugTestPhoto } from '@/lib/storage/worker-drug-test-photos';
import { deleteSafetyPersonPhotos } from '@/lib/storage/safety-photos';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { canDeleteSafetyRecord } from '@/lib/safety/access';
import { drugTestPassesPreDeparture, useWorkersDrugTests } from '@/lib/safety/use-workers-drug-tests';
import { SafetyBackButton } from '@/components/safety/safety-back-button';
import { SafetyAdminDeleteButton } from '@/components/safety/safety-admin-delete-button';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';

const OPEN_MOB = new Set(['READY_TO_MOB', 'MOBILIZING', 'ACTIVE']);
const PAGE_LIST_LIMIT = 10;

function parseOptionalNumber(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function testYmd(test: WorkerDrugTest): string {
  const ms = Number(test.testDate || test.recordedAt || test.createdAt || 0);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function looksLikeDocId(value: string | undefined, workerId: string | undefined): boolean {
  const text = String(value || '').trim();
  if (!text) return true;
  if (workerId && text === workerId) return true;
  return /^[A-Za-z0-9]{16,}$/.test(text) && !/\s/.test(text);
}

function ListPager({
  page,
  totalPages,
  onPage,
}: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, totalPages);
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-8 w-8"
        disabled={page <= 1}
        aria-label="หน้าก่อน"
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <Button
          key={n}
          type="button"
          variant={n === page ? 'default' : 'outline'}
          size="sm"
          className="h-8 min-w-8 px-2"
          onClick={() => onPage(n)}
        >
          {n}
        </Button>
      ))}
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-8 w-8"
        disabled={page >= pages}
        aria-label="หน้าถัดไป"
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
}

function workerFullName(worker: Worker | undefined): string {
  if (!worker) return '';
  const th = `${worker.firstNameTh || ''} ${worker.lastNameTh || ''}`.trim();
  if (th) return th;
  return `${worker.firstName || ''} ${worker.lastName || ''}`.trim();
}

function BoardingInner() {
  const searchParams = useSearchParams();
  const presetAssignmentId = searchParams.get('assignment') || '';
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const { currentUser } = useAppUser();
  const { toast } = useToast();

  const mobQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'mobilizations'), where('workMode', '==', 'OFFSHORE')) : null),
    [firestore],
  );
  const { data: mobs } = useCollection<Assignment>(mobQuery as never);

  const legacyQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'safety_boarding_checks') : null),
    [firestore],
  );
  const { data: legacyChecks } = useCollection<SafetyBoardingCheck>(legacyQuery as never);

  const panelRef = useMemoFirebase(
    () => (firestore ? doc(firestore, DRUG_TEST_PANEL_DOC_PATH[0], DRUG_TEST_PANEL_DOC_PATH[1]) : null),
    [firestore],
  );
  const { data: panel } = useDoc<DrugTestPanelConfig>(panelRef as never);

  const workerQuery = useMemoFirebase(
    () => (firestore ? collection(firestore, 'workers') : null),
    [firestore],
  );
  const { data: workers } = useCollection<Worker>(workerQuery as never);

  const people = useMemo(
    () => (mobs ?? []).filter((m) => OPEN_MOB.has(m.deploymentStatus)),
    [mobs],
  );
  const testsByWorker = useWorkersDrugTests(firestore, people.map((m) => m.workerId));
  const [selectedId, setSelectedId] = useState(presetAssignmentId);
  const selected = people.find((m) => m.id === selectedId) || people.find((m) => m.id === presetAssignmentId) || null;

  const prohibited = panel?.prohibitedItems ?? [];
  const substances = (panel?.substances ?? []).filter((s) => s?.id && (s.label || '').trim());
  const [itemPass, setItemPass] = useState<Record<string, boolean>>({});
  const [kitResult, setKitResult] = useState<Record<string, DrugTestResult>>({});
  const [bodyTemp, setBodyTemp] = useState('');
  const [bpSys, setBpSys] = useState('');
  const [bpDia, setBpDia] = useState('');
  const [alcohol, setAlcohol] = useState('');
  const [conclusion, setConclusion] = useState<DrugTestScreeningConclusion>('pass');
  const [checkDate, setCheckDate] = useState(thailandTodayYmd());
  const [locationType, setLocationType] = useState<'OPEC' | 'OTHER'>('OPEC');
  const [locationOther, setLocationOther] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [nameFilter, setNameFilter] = useState('');
  const [detail, setDetail] = useState<WorkerDrugTest | null>(null);
  const [peoplePage, setPeoplePage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);

  const selectedTests = selected ? sortDrugTestsNewestFirst(testsByWorker[selected.workerId] ?? []) : [];
  const history = selected
    ? selectedTests
    : people.flatMap((m) => sortDrugTestsNewestFirst(testsByWorker[m.workerId] ?? [])).sort((a, b) => {
        const ta = Number(a.recordedAt || a.createdAt || a.testDate || 0);
        const tb = Number(b.recordedAt || b.createdAt || b.testDate || 0);
        return tb - ta;
      });

  const cycle = selected?.mobCycleNumber || 1;
  const cyclePassed = (m: Assignment) => {
    const cyc = m.mobCycleNumber || 1;
    const tests = testsByWorker[m.workerId] ?? [];
    if (tests.some((t) => t.assignmentId === m.id && (t.mobCycleNumber || 1) === cyc && drugTestPassesPreDeparture(t))) return true;
    if (tests.some((t) => !t.assignmentId && drugTestPassesPreDeparture(t))) return true;
    return (legacyChecks ?? []).some((c) => c.assignmentId === m.id && c.mobCycleNumber === cyc && c.result === 'pass');
  };

  const workerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workers ?? []) {
      const name = workerFullName(w);
      if (name) map.set(w.id, name);
    }
    for (const m of people) {
      if (m.workerName && !looksLikeDocId(m.workerName, m.workerId)) map.set(m.workerId, m.workerName);
    }
    return map;
  }, [workers, people]);

  const displayWorkerName = (workerId: string | undefined, storedName?: string) => {
    if (storedName && !looksLikeDocId(storedName, workerId)) return storedName;
    if (workerId && workerNameById.get(workerId)) return workerNameById.get(workerId) as string;
    return 'ไม่ทราบชื่อ';
  };

  const nameQuery = nameFilter.trim().toLowerCase();
  const filteredPeople = people.filter((m) => {
    if (!nameQuery) return true;
    const name = displayWorkerName(m.workerId, m.workerName).toLowerCase();
    return name.includes(nameQuery) || String(m.projectName || '').toLowerCase().includes(nameQuery);
  });
  const peopleTotalPages = Math.max(1, Math.ceil(filteredPeople.length / PAGE_LIST_LIMIT));
  const safePeoplePage = Math.min(peoplePage, peopleTotalPages);
  const visiblePeople = filteredPeople.slice((safePeoplePage - 1) * PAGE_LIST_LIMIT, safePeoplePage * PAGE_LIST_LIMIT);
  const filteredHistory = history.filter((row) => {
    if (!nameQuery) return true;
    return displayWorkerName(row.workerId, row.workerName).toLowerCase().includes(nameQuery);
  });
  const historyTotalPages = Math.max(1, Math.ceil(filteredHistory.length / PAGE_LIST_LIMIT));
  const safeHistoryPage = Math.min(historyPage, historyTotalPages);
  const visibleHistory = filteredHistory.slice((safeHistoryPage - 1) * PAGE_LIST_LIMIT, safeHistoryPage * PAGE_LIST_LIMIT);

  useEffect(() => {
    setPeoplePage(1);
    setHistoryPage(1);
  }, [nameFilter, selectedId]);

  const canDelete = canDeleteSafetyRecord(currentUser);

  const deleteTest = async (row: WorkerDrugTest) => {
    if (!firestore || !canDelete || !row.workerId) return;
    try {
      await deleteDoc(doc(firestore, 'workers', row.workerId, 'drug_tests', row.id));
      await deleteSafetyPersonPhotos(firebaseApp, listWorkerDrugTestAttachments(row));
      toast({ title: 'ลบแล้ว', description: 'รายการตรวจถูกลบออกจากประวัติ' });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'ลบไม่สำเร็จ', description: e instanceof Error ? e.message : 'ลองใหม่' });
      throw e;
    }
  };

  const onPickFiles = (list: FileList | null) => {
    if (!list) return;
    setFiles((prev) => [...prev, ...Array.from(list)].slice(0, MAX_WORKER_DRUG_TEST_ATTACHMENTS));
  };

  const save = async () => {
    if (!firestore || !currentUser || !selected) return;
    const temp = parseOptionalNumber(bodyTemp);
    const sys = parseOptionalNumber(bpSys);
    const dia = parseOptionalNumber(bpDia);
    const alc = parseOptionalNumber(alcohol);
    if (temp == null || sys == null || dia == null || alc == null) {
      toast({ variant: 'destructive', title: 'กรอกข้อมูลไม่ครบ', description: 'ใส่อุณหภูมิ ความดันตัวบน ตัวล่าง และผลแอลกอฮอล์' });
      return;
    }
    if (substances.length === 0) {
      toast({ variant: 'destructive', title: 'ยังไม่มีชุดตรวจ', description: 'ตั้งรายการสารที่แผงงานเซฟตี้ก่อน' });
      return;
    }
    if (files.length === 0) {
      toast({ variant: 'destructive', title: 'ยังไม่มีรูป', description: 'แนบรูปการตรวจอย่างน้อย 1 รูป' });
      return;
    }
    if (locationType === 'OTHER' && !locationOther.trim()) {
      toast({ variant: 'destructive', title: 'กรอกข้อมูลไม่ครบ', description: 'ระบุสถานที่ตรวจ' });
      return;
    }
    const prohibitedResults = prohibited.map((item) => ({
      itemId: item.id,
      label: item.label,
      pass: itemPass[item.id] !== false,
    }));
    const kitResults = substances.map((s) => ({
      substanceKey: s.id,
      substanceLabelSnapshot: s.label,
      result: kitResult[s.id] || 'none',
    }));
    if (kitResults.some((k) => k.result === 'none')) {
      toast({ variant: 'destructive', title: 'กรอกข้อมูลไม่ครบ', description: 'ระบุผลของทุกชุดตรวจ' });
      return;
    }
    const checklistOk = prohibitedResults.every((r) => r.pass);
    const kitsOk = kitResults.every((k) => k.result === 'negative');
    const finalConclusion: DrugTestScreeningConclusion = checklistOk && kitsOk && conclusion === 'pass' ? 'pass' : 'fail';
    const primary = kitResults.find((k) => k.result === 'positive') || kitResults[0];

    setSaving(true);
    try {
      const photos: WaveMonthTimesheetPhotoAttachment[] = [];
      for (let i = 0; i < files.length; i++) {
        photos.push(await uploadWorkerDrugTestPhoto(firebaseApp, selected.workerId, `${primary.substanceKey}_${i + 1}`, files[i]));
      }
      const now = Date.now();
      const payload = sanitizeFirestorePayload({
        workerId: selected.workerId,
        workerName: displayWorkerName(selected.workerId, selected.workerName),
        assignmentId: selected.id,
        mobCycleNumber: cycle,
        contractId: selected.contractId || '',
        projectName: selected.projectName || '',
        customerId: selected.customerId || '',
        substanceKey: primary.substanceKey,
        substanceLabelSnapshot: primary.substanceLabelSnapshot,
        testDate: htmlDateValueToTimestampMs(checkDate) ?? now,
        testLocationType: locationType,
        testLocationOther: locationType === 'OTHER' ? locationOther.trim() : '',
        result: primary.result,
        kitResults,
        bodyTemperatureC: temp,
        bloodPressureSystolic: sys,
        bloodPressureDiastolic: dia,
        alcoholMgPercent: alc,
        conclusion: finalConclusion,
        prohibitedResults,
        note: note.trim(),
        attachments: photos,
        attachment: photos[0],
        recordedByUserId: currentUser.id,
        recordedByName: currentUser.displayName || currentUser.email,
        recordedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await addDoc(collection(firestore, 'workers', selected.workerId, 'drug_tests'), payload);
      toast({ title: 'บันทึกแล้ว', description: finalConclusion === 'pass' ? 'ตรวจผ่าน และขึ้นในทะเบียนลูกจ้างแล้ว' : 'ตรวจไม่ผ่าน และขึ้นในทะเบียนลูกจ้างแล้ว' });
      setFiles([]);
      setNote('');
      setBodyTemp('');
      setBpSys('');
      setBpDia('');
      setAlcohol('');
      setItemPass({});
      setKitResult({});
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'บันทึกไม่สำเร็จ', description: e instanceof Error ? e.message : 'ลองใหม่' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <SafetyBackButton href="/safety" />
        <h1 className="text-2xl font-bold text-primary">ตรวจความพร้อม สารเสพติดและอื่นๆ ก่อนเดินทาง</h1>
        <p className="text-sm text-muted-foreground">บันทึกชุดเดียวกับทะเบียนลูกจ้าง เข้าจากหน้านี้หรือจากทะเบียนก็เห็นรายการเดียวกัน</p>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
          <CardTitle className="text-base">คนที่อยู่ในรอบขึ้นเรือ</CardTitle>
          <Input
            value={nameFilter}
            onChange={(e) => setNameFilter(e.target.value)}
            placeholder="กรองรายชื่อ"
            className="h-9 max-w-xs"
          />
        </CardHeader>
        <CardContent className="space-y-2">
          {filteredPeople.length === 0 ? <p className="text-sm text-muted-foreground">ไม่มีรายชื่อที่ตรงกับคำค้น</p> : null}
          {visiblePeople.map((m) => {
            const cyc = m.mobCycleNumber || 1;
            const done = cyclePassed(m);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setSelectedId(m.id);
                  setItemPass({});
                  setFiles([]);
                }}
                className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm ${selected?.id === m.id ? 'border-primary' : ''}`}
              >
                <span>{displayWorkerName(m.workerId, m.workerName)} · {m.projectName} · รอบ {cyc}</span>
                <Badge variant={done ? 'default' : 'secondary'}>{done ? 'ตรวจผ่านแล้ว' : 'ยังไม่ผ่าน'}</Badge>
              </button>
            );
          })}
          <ListPager page={safePeoplePage} totalPages={peopleTotalPages} onPage={setPeoplePage} />
        </CardContent>
      </Card>

      {selected ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">บันทึกตรวจ {selected.workerName || selected.workerId}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>ชุดตรวจสารเสพติด</Label>
              {substances.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-40">{s.label}</span>
                  <Button type="button" size="sm" variant={(kitResult[s.id] || 'none') === 'negative' ? 'default' : 'outline'} onClick={() => setKitResult((prev) => ({ ...prev, [s.id]: 'negative' }))}>NEGATIVE</Button>
                  <Button type="button" size="sm" variant={kitResult[s.id] === 'positive' ? 'destructive' : 'outline'} onClick={() => setKitResult((prev) => ({ ...prev, [s.id]: 'positive' }))}>POSITIVE</Button>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <Label>สิ่งของต้องห้าม — ติ๊กเมื่อไม่พบ</Label>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {prohibited.map((item) => (
                  <label key={item.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={itemPass[item.id] !== false}
                      onCheckedChange={(v) => setItemPass((prev) => ({ ...prev, [item.id]: v === true }))}
                    />
                    {item.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-4">
              <div className="space-y-1">
                <Label>อุณหภูมิ (°C)</Label>
                <Input value={bodyTemp} onChange={(e) => setBodyTemp(e.target.value)} inputMode="decimal" />
              </div>
              <div className="space-y-1">
                <Label>ความดันตัวบน</Label>
                <Input value={bpSys} onChange={(e) => setBpSys(e.target.value)} inputMode="numeric" />
              </div>
              <div className="space-y-1">
                <Label>ความดันตัวล่าง</Label>
                <Input value={bpDia} onChange={(e) => setBpDia(e.target.value)} inputMode="numeric" />
              </div>
              <div className="space-y-1">
                <Label>แอลกอฮอล์ (mg%)</Label>
                <Input value={alcohol} onChange={(e) => setAlcohol(e.target.value)} inputMode="decimal" />
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label>วันที่ตรวจ</Label>
                <Input type="date" value={checkDate} onChange={(e) => setCheckDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>สถานที่ตรวจ</Label>
                <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={locationType} onChange={(e) => setLocationType(e.target.value as 'OPEC' | 'OTHER')}>
                  <option value="OPEC">OPEC</option>
                  <option value="OTHER">อื่นๆ</option>
                </select>
                {locationType === 'OTHER' ? <Input value={locationOther} onChange={(e) => setLocationOther(e.target.value)} placeholder="ระบุสถานที่" /> : null}
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant={conclusion === 'pass' ? 'default' : 'outline'} onClick={() => setConclusion('pass')}>ข้อสรุป ผ่าน</Button>
              <Button type="button" variant={conclusion === 'fail' ? 'destructive' : 'outline'} onClick={() => setConclusion('fail')}>ข้อสรุป ไม่ผ่าน</Button>
            </div>
            <div className="space-y-1">
              <Label>รูปการตรวจ (ไม่เกิน {MAX_WORKER_DRUG_TEST_ATTACHMENTS} รูป รูปใหญ่กว่า 500 KB จะถูกบีบ)</Label>
              <Input type="file" accept="image/*" multiple onChange={(e) => onPickFiles(e.target.files)} />
              <p className="text-xs text-muted-foreground">{files.length} รูปที่เลือก</p>
            </div>
            <div className="space-y-1">
              <Label>หมายเหตุ</Label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <Button type="button" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              บันทึกผลตรวจ
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
          <CardTitle className="text-base">
            {selected ? `ประวัติการตรวจของ ${displayWorkerName(selected.workerId, selected.workerName)}` : 'ประวัติการตรวจ'}
          </CardTitle>
          <Input
            value={nameFilter}
            onChange={(e) => setNameFilter(e.target.value)}
            placeholder="กรองรายชื่อ"
            className="h-9 max-w-xs"
          />
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">เรียงจากรายการล่าสุดลงไปหารายการเก่าสุด — กดรายการเพื่อดูรายละเอียดและรูป</p>
            <ListPager page={safeHistoryPage} totalPages={historyTotalPages} onPage={setHistoryPage} />
          </div>
          {visibleHistory.length === 0 ? <p className="text-muted-foreground">ยังไม่มีประวัติ</p> : null}
          {visibleHistory.map((row) => (
            <div key={`${row.workerId}-${row.id}`} className="rounded-md border p-3">
              <div className="flex items-start justify-between gap-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setDetail(row)}>
                  <div className="font-medium">
                    {displayWorkerName(row.workerId, row.workerName)} · {formatYmdLocalThaiBE(testYmd(row))} · {row.conclusion === 'fail' || row.result === 'positive' ? 'ไม่ผ่าน' : 'ผ่าน'}
                    {row.mobCycleNumber ? ` · รอบ ${row.mobCycleNumber}` : ''}
                  </div>
                  <div className="text-muted-foreground">
                    อุณหภูมิ {row.bodyTemperatureC ?? '—'} · ความดัน {row.bloodPressureSystolic ?? '—'}/{row.bloodPressureDiastolic ?? '—'} · แอลกอฮอล์ {row.alcoholMgPercent ?? '—'} · บันทึกโดย {row.recordedByName || '—'}
                  </div>
                  <div className="mt-1 text-xs text-primary">ดูรายละเอียดและรูป</div>
                </button>
                {canDelete ? (
                  <SafetyAdminDeleteButton
                    itemLabel={`${displayWorkerName(row.workerId, row.workerName)} ${formatYmdLocalThaiBE(testYmd(row))}`}
                    onDelete={() => deleteTest(row)}
                  />
                ) : null}
              </div>
            </div>
          ))}
          <ListPager page={safeHistoryPage} totalPages={historyTotalPages} onPage={setHistoryPage} />
        </CardContent>
      </Card>

      <Dialog open={!!detail} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {detail ? `${displayWorkerName(detail.workerId, detail.workerName)} · ${formatYmdLocalThaiBE(testYmd(detail))}` : 'รายละเอียดการตรวจ'}
            </DialogTitle>
          </DialogHeader>
          {detail ? (
            <div className="space-y-3 text-sm">
              <div>ผลสรุป: {detail.conclusion === 'fail' || detail.result === 'positive' ? 'ไม่ผ่าน' : 'ผ่าน'}</div>
              <div>สถานที่: {displayLocation(detail)}</div>
              <div>อุณหภูมิ {detail.bodyTemperatureC ?? '—'} °C · ความดัน {detail.bloodPressureSystolic ?? '—'}/{detail.bloodPressureDiastolic ?? '—'} · แอลกอฮอล์ {detail.alcoholMgPercent ?? '—'} mg%</div>
              <div className="space-y-1">
                <div className="font-medium">ชุดตรวจ</div>
                {kitResultsForDisplay(detail).map((kit) => (
                  <div key={kit.substanceKey}>{kit.substanceLabelSnapshot || kit.substanceKey}: {kit.result === 'negative' ? 'NEGATIVE' : kit.result === 'positive' ? 'POSITIVE' : 'NONE'}</div>
                ))}
              </div>
              {(detail.prohibitedResults ?? []).length > 0 ? (
                <div className="space-y-1">
                  <div className="font-medium">สิ่งของต้องห้าม</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {detail.prohibitedResults!.map((item) => (
                      <div key={item.itemId}>{item.label}: {item.pass ? 'ไม่พบ' : 'พบ'}</div>
                    ))}
                  </div>
                </div>
              ) : null}
              {detail.note?.trim() ? <div>หมายเหตุ: {detail.note.trim()}</div> : null}
              <div className="text-muted-foreground">บันทึกโดย {detail.recordedByName || '—'}</div>
              <div className="space-y-2">
                <div className="font-medium">รูปภาพ</div>
                {listWorkerDrugTestAttachments(detail).length === 0 ? <p className="text-muted-foreground">ไม่มีรูป</p> : null}
                <div className="flex flex-wrap gap-2">
                  {listWorkerDrugTestAttachments(detail).map((p) => (
                    <a key={p.id} href={p.downloadUrl} target="_blank" rel="noreferrer" className="block">
                      {String(p.contentType || p.fileName || '').toLowerCase().includes('pdf') ? (
                        <span className="text-primary underline">{p.fileName}</span>
                      ) : (
                        <img src={p.downloadUrl} alt={p.fileName} className="h-28 w-28 rounded-md border object-cover" />
                      )}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function SafetyBoardingPage() {
  return (
    <SafetyShell>
      <Suspense fallback={<div className="p-8 text-muted-foreground">กำลังโหลด…</div>}>
        <BoardingInner />
      </Suspense>
    </SafetyShell>
  );
}
