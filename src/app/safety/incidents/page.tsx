'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SafetyShell } from '@/components/safety/safety-shell';
import { useAppUser } from '@/hooks/use-app-user';
import { useToast } from '@/hooks/use-toast';
import { useCollection, useFirestore, useFirebaseApp, useMemoFirebase } from '@/firebase';
import { addDoc, collection, deleteDoc, doc, getDocs, query, where } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import type { Assignment, Customer, DailyTimesheet, SafetyHourReset, SafetyIncident, WaveMonthTimesheetPhotoAttachment, Worker } from '@/lib/types';
import { hoursAfterReset, latestResetYmd } from '@/lib/safety/hours';
import { thailandTodayYmd } from '@/lib/ops/mobilization-final-clearance';
import {
  assignmentExcludedFromPoDailyBoardOnDate,
  assignmentIncludedInWaveTimesheetRoster,
  isYmdWithinAssignmentMobTimesheetWindow,
} from '@/lib/constants/timesheet-ui';
import { assignmentCountsTowardQuota } from '@/lib/ops/po-fulfillment-read-model';
import { pickRosterLinePerWorker } from '@/lib/ops/assignment-roster';
import { compareAssignmentWorkerNamesTh, mobilizationWorkerNameFromWorker } from '@/lib/ops/mobilization-worker-name';
import { deleteSafetyPersonPhotos, MAX_SAFETY_PHOTOS_PER_PERSON, uploadSafetyPersonPhoto } from '@/lib/storage/safety-photos';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { canDeleteSafetyRecord } from '@/lib/safety/access';
import { SafetyBackButton } from '@/components/safety/safety-back-button';
import { SafetyAdminDeleteButton } from '@/components/safety/safety-admin-delete-button';
import { Loader2 } from 'lucide-react';

export default function SafetyIncidentsPage() {
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const { currentUser } = useAppUser();
  const { toast } = useToast();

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
  const resetQuery = useMemoFirebase(() => (firestore ? collection(firestore, 'safety_hour_resets') : null), [firestore]);
  const { data: resets } = useCollection<SafetyHourReset>(resetQuery as never);
  const incidentQuery = useMemoFirebase(() => (firestore ? collection(firestore, 'safety_incidents') : null), [firestore]);
  const { data: incidents } = useCollection<SafetyIncident>(incidentQuery as never);
  const customerQuery = useMemoFirebase(() => (firestore ? collection(firestore, 'customers') : null), [firestore]);
  const { data: customers } = useCollection<Customer>(customerQuery as never);
  const workerQuery = useMemoFirebase(() => (firestore ? collection(firestore, 'workers') : null), [firestore]);
  const { data: workers } = useCollection<Worker>(workerQuery as never);

  const [assignmentId, setAssignmentId] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [companySearch, setCompanySearch] = useState('');
  const [companyOpen, setCompanyOpen] = useState(false);
  const [personSearch, setPersonSearch] = useState('');
  const [personOpen, setPersonOpen] = useState(false);
  const personBoxRef = useRef<HTMLDivElement>(null);
  const companyBoxRef = useRef<HTMLDivElement>(null);
  const [incidentDate, setIncidentDate] = useState(thailandTodayYmd());
  const [description, setDescription] = useState('');
  const [stoppedWork, setStoppedWork] = useState(false);
  const [sentToHospital, setSentToHospital] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  const customerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers ?? []) map.set(c.id, c.name || c.customerCode || '');
    return map;
  }, [customers]);

  const workerById = useMemo(() => {
    const map = new Map<string, Worker>();
    for (const w of workers ?? []) map.set(w.id, w);
    return map;
  }, [workers]);

  const displayWorkerName = (assignment: Pick<Assignment, 'workerId' | 'workerName'>) => {
    const fromWorker = mobilizationWorkerNameFromWorker(workerById.get(assignment.workerId));
    if (fromWorker) return fromWorker;
    const stored = String(assignment.workerName || '').trim();
    if (stored && stored !== assignment.workerId) return stored;
    return 'ไม่ทราบชื่อ';
  };

  const today = thailandTodayYmd();
  const workingRoster = useMemo(() => {
    const inScope = (mobs ?? []).filter((m) => {
      if (!assignmentCountsTowardQuota(m)) return false;
      if (!assignmentIncludedInWaveTimesheetRoster(m)) return false;
      if (assignmentExcludedFromPoDailyBoardOnDate(m, today)) return false;
      return isYmdWithinAssignmentMobTimesheetWindow(m, today);
    });
    return pickRosterLinePerWorker(inScope).sort((a, b) => compareAssignmentWorkerNamesTh(a, b, workers));
  }, [mobs, today, workers]);

  const companyOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const m of workingRoster) {
      if (m.customerId) ids.add(m.customerId);
    }
    return [...ids]
      .map((id) => ({ id, name: customerNameById.get(id) || 'ไม่ทราบชื่อบริษัท' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [workingRoster, customerNameById]);

  const visibleCompanies = useMemo(() => {
    const queryText = companySearch.trim().toLowerCase();
    if (!queryText) return companyOptions;
    return companyOptions.filter((c) => c.name.toLowerCase().includes(queryText));
  }, [companyOptions, companySearch]);

  const workingPeople = useMemo(() => {
    const personQueryText = personSearch.trim().toLowerCase();
    return workingRoster.filter((m) => {
      if (selectedCustomerId && m.customerId !== selectedCustomerId) return false;
      if (!personQueryText) return true;
      return displayWorkerName(m).toLowerCase().includes(personQueryText);
    });
  }, [workingRoster, selectedCustomerId, personSearch, workerById]);

  const selected = workingRoster.find((m) => m.id === assignmentId) || null;

  useEffect(() => {
    if (!assignmentId) return;
    const row = workingRoster.find((m) => m.id === assignmentId);
    if (!row || (selectedCustomerId && row.customerId !== selectedCustomerId)) setAssignmentId('');
  }, [assignmentId, workingRoster, selectedCustomerId]);
  const selectedLabel = selected ? displayWorkerName(selected) : '';
  const selectedCompanyName = companyOptions.find((c) => c.id === selectedCustomerId)?.name || '';

  useEffect(() => {
    if (!personOpen && !companyOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (personOpen && !personBoxRef.current?.contains(target)) setPersonOpen(false);
      if (companyOpen && !companyBoxRef.current?.contains(target)) setCompanyOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPersonOpen(false);
      setCompanyOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [personOpen, companyOpen]);
  const serious = stoppedWork || sentToHospital;
  const currentHours = hoursAfterReset(timesheets ?? [], latestResetYmd(resets ?? []));
  const history = useMemo(
    () => [...(incidents ?? [])].sort((a, b) => b.recordedAt - a.recordedAt),
    [incidents],
  );
  const canDelete = canDeleteSafetyRecord(currentUser);

  const deleteIncident = async (row: SafetyIncident) => {
    if (!firestore || !canDelete) return;
    try {
      const resetSnap = await getDocs(
        query(collection(firestore, 'safety_hour_resets'), where('incidentId', '==', row.id)),
      );
      await deleteDoc(doc(firestore, 'safety_incidents', row.id));
      for (const resetDoc of resetSnap.docs) {
        await deleteDoc(resetDoc.ref);
      }
      await deleteSafetyPersonPhotos(firebaseApp, row.photos);
      toast({ title: 'ลบแล้ว', description: 'รายงานถูกลบออกจากประวัติ' });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'ลบไม่สำเร็จ', description: e instanceof Error ? e.message : 'ลองใหม่' });
      throw e;
    }
  };

  const save = async () => {
    if (!firestore || !currentUser) return;
    if (!description.trim()) {
      toast({ variant: 'destructive', title: 'กรอกรายละเอียด', description: 'ใส่สิ่งที่เกิดขึ้น' });
      return;
    }
    setSaving(true);
    try {
      const photos: WaveMonthTimesheetPhotoAttachment[] = [];
      const workerKey = selected?.workerId || 'unassigned';
      for (let i = 0; i < files.length; i++) {
        photos.push(await uploadSafetyPersonPhoto(firebaseApp, workerKey, `incident_${i + 1}`, files[i]));
      }
      const now = Date.now();
      const payload = sanitizeFirestorePayload({
        kind: serious ? 'SERIOUS' : 'FIRST_AID',
        status: serious ? 'PENDING_APPROVAL' : 'RECORDED',
        incidentDate,
        workerId: selected?.workerId || '',
        workerName: selected ? displayWorkerName(selected) : '',
        contractId: selected?.contractId || '',
        projectName: selected?.projectName || '',
        description: description.trim(),
        stoppedWork,
        sentToHospital,
        photos,
        ...(serious ? { hoursBeforeReset: currentHours } : {}),
        recordedByUserId: currentUser.id,
        recordedByName: currentUser.displayName || currentUser.email,
        recordedAt: now,
      });
      await addDoc(collection(firestore, 'safety_incidents'), payload);
      toast({
        title: 'บันทึกแล้ว',
        description: serious ? 'ส่งให้ผู้จัดการอนุมัติแล้ว ชั่วโมงจะรีเซ็ตหลังอนุมัติ' : 'ปฐมพยาบาลถูกบันทึก ชั่วโมงเดินต่อ',
      });
      setDescription('');
      setFiles([]);
      setStoppedWork(false);
      setSentToHospital(false);
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'บันทึกไม่สำเร็จ', description: e instanceof Error ? e.message : 'ลองใหม่' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafetyShell>
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <SafetyBackButton href="/safety" />
          <h1 className="text-2xl font-bold text-primary">รายงานอุบัติเหตุ</h1>
          <p className="text-sm text-muted-foreground">ปฐมพยาบาลไม่รีเซ็ตชั่วโมง อุบัติเหตุร้ายแรงคือบาดเจ็บจนหยุดงานหรือส่งโรงพยาบาล และต้องให้ผู้จัดการอนุมัติก่อนรีเซ็ต</p>
        </div>
        <Card>
          <CardHeader><CardTitle className="text-base">บันทึกรายงาน</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-nowrap items-end gap-2">
              <div ref={personBoxRef} className="relative min-w-0 flex-1 space-y-1">
                <Label>ชื่อพนักงาน</Label>
                <Input
                  value={personOpen ? personSearch : selectedLabel}
                  onChange={(e) => {
                    setPersonSearch(e.target.value);
                    setPersonOpen(true);
                    setAssignmentId('');
                  }}
                  onFocus={() => {
                    setPersonSearch('');
                    setPersonOpen(true);
                    setCompanyOpen(false);
                  }}
                  placeholder="พิมพ์ชื่อพนักงานเพื่อค้นหา"
                />
                {personOpen ? (
                  <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-background shadow-md">
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        setAssignmentId('');
                        setPersonSearch('');
                        setPersonOpen(false);
                      }}
                    >
                      ไม่ระบุคน
                    </button>
                    {workingPeople.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-muted-foreground">ไม่พบคนที่กำลังทำงาน</p>
                    ) : null}
                    {workingPeople.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => {
                          setAssignmentId(m.id);
                          setPersonSearch('');
                          setPersonOpen(false);
                        }}
                      >
                        {displayWorkerName(m)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div ref={companyBoxRef} className="relative min-w-0 flex-1 space-y-1">
                <Label>ชื่อบริษัท</Label>
                <Input
                  value={companyOpen ? companySearch : selectedCompanyName}
                  onChange={(e) => {
                    setCompanySearch(e.target.value);
                    setCompanyOpen(true);
                    setSelectedCustomerId('');
                  }}
                  onFocus={() => {
                    setCompanySearch('');
                    setCompanyOpen(true);
                    setPersonOpen(false);
                  }}
                  placeholder="เลือกหรือพิมพ์ชื่อบริษัท"
                />
                {companyOpen ? (
                  <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-background shadow-md">
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        setSelectedCustomerId('');
                        setCompanySearch('');
                        setCompanyOpen(false);
                      }}
                    >
                      ทุกบริษัท
                    </button>
                    {visibleCompanies.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-muted-foreground">ไม่พบบริษัท</p>
                    ) : null}
                    {visibleCompanies.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => {
                          setSelectedCustomerId(c.id);
                          setCompanySearch('');
                          setCompanyOpen(false);
                        }}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="w-[9.25rem] shrink-0 space-y-1">
                <Label>วันที่</Label>
                <Input
                  type="date"
                  className="w-[9.25rem] px-2"
                  value={incidentDate}
                  onChange={(e) => setIncidentDate(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>รายละเอียด</Label>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={stoppedWork} onCheckedChange={(v) => setStoppedWork(v === true)} />
              บาดเจ็บจนหยุดงาน
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={sentToHospital} onCheckedChange={(v) => setSentToHospital(v === true)} />
              ส่งโรงพยาบาล
            </label>
            <p className="text-sm">{serious ? 'รายการนี้เป็นอุบัติเหตุร้ายแรง' : 'รายการนี้เป็นปฐมพยาบาล'}</p>
            <div className="space-y-1">
              <Label>รูป (ไม่เกิน {MAX_SAFETY_PHOTOS_PER_PERSON} รูป)</Label>
              <Input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, MAX_SAFETY_PHOTOS_PER_PERSON))}
              />
            </div>
            <Button type="button" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              บันทึกรายงาน
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">ประวัติรายงาน</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-xs text-muted-foreground">เรียงจากรายการล่าสุดลงไปหารายการเก่าสุด</p>
            {history.map((row) => (
              <div key={row.id} className="rounded-md border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{row.incidentDate}</span>
                    <Badge variant="secondary">{row.kind === 'SERIOUS' ? 'ร้ายแรง' : 'ปฐมพยาบาล'}</Badge>
                    <Badge>{row.status}</Badge>
                  </div>
                  {canDelete ? (
                    <SafetyAdminDeleteButton
                      itemLabel={`${row.incidentDate} ${row.workerName || 'รายงานอุบัติเหตุ'}`}
                      onDelete={() => deleteIncident(row)}
                    />
                  ) : null}
                </div>
                <div>{row.workerName || 'ไม่ระบุคน'} · {row.projectName || '—'}</div>
                <p className="mt-1">{row.description}</p>
                <div className="text-muted-foreground">บันทึกโดย {row.recordedByName}{row.approvedByName ? ` · อนุมัติโดย ${row.approvedByName}` : ''}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </SafetyShell>
  );
}
