'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SafetyShell } from '@/components/safety/safety-shell';
import { useAppUser } from '@/hooks/use-app-user';
import { useToast } from '@/hooks/use-toast';
import { useCollection, useDoc, useFirestore, useFirebaseApp, useMemoFirebase } from '@/firebase';
import { addDoc, collection, deleteDoc, doc, getDocs, query, where } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Assignment, Customer, DailyTimesheet, SafetyHourReset, SafetyIncident, SafetyIncidentInjuryLevel, SafetyIncidentKind, WaveMonthTimesheetPhotoAttachment, Worker } from '@/lib/types';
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
import { deleteSafetyPersonPhotos } from '@/lib/storage/safety-photos';
import {
  MAX_SAFETY_INCIDENT_ATTACHMENTS,
  SAFETY_INCIDENT_ATTACHMENT_ACCEPT,
  uploadSafetyIncidentAttachment,
  validateSafetyIncidentAttachmentFile,
} from '@/lib/storage/safety-incident-attachments';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import {
  SAFETY_INCIDENT_INJURY_OPTIONS,
  safetyIncidentFormGaps,
  safetyIncidentInjuryLabel,
  safetyIncidentIsSerious,
  safetyIncidentKindLabel,
  safetyIncidentStatusLabel,
} from '@/lib/safety/incident-injury';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { canDeleteSafetyRecord } from '@/lib/safety/access';
import { SafetyIncidentDetailDialog } from '@/components/safety/safety-incident-detail-dialog';
import { SafetyBackButton } from '@/components/safety/safety-back-button';
import { SafetyAdminDeleteButton } from '@/components/safety/safety-admin-delete-button';
import { formatDateTimeThaiBE, formatStoredDateThaiBE } from '@/lib/date-thai';
import { buildSafetyIncidentPrintHtml, openStandardPrintWindow } from '@/lib/documents/standard-document-print';
import type { CompanyProfilePrint } from '@/lib/documents/print/standard-html-primitives';
import { ChevronLeft, ChevronRight, Loader2, Printer } from 'lucide-react';
import { DocumentPrintLocaleToggle } from '@/components/documents/document-print-locale-toggle';
import { useDocumentPrintLocale } from '@/hooks/use-document-print-locale';

function recordedAtFromDate(ymd: string, nowMs: number): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || ymd === thailandTodayYmd()) return nowMs;
  const now = new Date(nowMs);
  const [year, month, day] = ymd.split('-').map(Number);
  return new Date(year, month - 1, day, now.getHours(), now.getMinutes(), now.getSeconds()).getTime();
}

export default function SafetyIncidentsPage() {
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const { currentUser } = useAppUser();
  const { toast } = useToast();
  const { printLocale, setPrintLocale } = useDocumentPrintLocale();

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
  const companyRef = useMemoFirebase(() => (firestore ? doc(firestore, 'system', 'company_profile') : null), [firestore]);
  const { data: companyProfile } = useDoc<CompanyProfilePrint>(companyRef);

  const [personScope, setPersonScope] = useState<'working' | 'all'>('working');
  const [assignmentId, setAssignmentId] = useState('');
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [recordedDate, setRecordedDate] = useState(thailandTodayYmd());
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [filterIncidentDate, setFilterIncidentDate] = useState('');
  const [filterName, setFilterName] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [companySearch, setCompanySearch] = useState('');
  const [companyOpen, setCompanyOpen] = useState(false);
  const [personSearch, setPersonSearch] = useState('');
  const [personOpen, setPersonOpen] = useState(false);
  const personBoxRef = useRef<HTMLDivElement>(null);
  const companyBoxRef = useRef<HTMLDivElement>(null);
  const [incidentDate, setIncidentDate] = useState(thailandTodayYmd());
  const [description, setDescription] = useState('');
  const [reportKind, setReportKind] = useState<'INJURY' | 'NEAR_MISS'>('INJURY');
  const [injuryLevel, setInjuryLevel] = useState<SafetyIncidentInjuryLevel | null>(null);
  const [investigation, setInvestigation] = useState('');
  const [cause, setCause] = useState('');
  const [correctiveAction, setCorrectiveAction] = useState('');
  const [correctiveDueYmd, setCorrectiveDueYmd] = useState('');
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

  const activeWorkers = useMemo(() => {
    const personQueryText = personSearch.trim().toLowerCase();
    return (workers ?? [])
      .filter((w) => w.workerStatus !== 'INACTIVE' && w.workerStatus !== 'BLACKLISTED')
      .filter((w) => {
        if (!personQueryText) return true;
        const name = mobilizationWorkerNameFromWorker(w).toLowerCase();
        const code = String(w.workerCode || '').toLowerCase();
        return name.includes(personQueryText) || code.includes(personQueryText);
      })
      .sort((a, b) => mobilizationWorkerNameFromWorker(a).localeCompare(mobilizationWorkerNameFromWorker(b), 'th'));
  }, [workers, personSearch]);

  const selectedAssignmentRaw = workingRoster.find((m) => m.id === assignmentId) || null;
  const selectedAssignment =
    selectedAssignmentRaw && (!selectedCustomerId || selectedAssignmentRaw.customerId === selectedCustomerId)
      ? selectedAssignmentRaw
      : null;
  const selectedWorker = selectedWorkerId ? workerById.get(selectedWorkerId) || null : null;
  const selected =
    personScope === 'working'
      ? selectedAssignment
      : selectedWorker
        ? workingRoster.find((m) => m.workerId === selectedWorker.id) || null
        : null;
  const selectedLabel =
    personScope === 'all'
      ? selectedWorker
        ? mobilizationWorkerNameFromWorker(selectedWorker) || selectedWorker.workerCode || ''
        : ''
      : selectedAssignment
        ? displayWorkerName(selectedAssignment)
        : '';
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
  const nearMiss = reportKind === 'NEAR_MISS';
  const serious = !nearMiss && safetyIncidentIsSerious(injuryLevel);
  const formGaps = safetyIncidentFormGaps({
    description,
    nearMiss,
    injuryLevel,
    investigation,
    cause,
    correctiveAction,
    correctiveDueYmd,
  });
  const currentHours = hoursAfterReset(timesheets ?? [], latestResetYmd(resets ?? []));
  const history = useMemo(
    () => [...(incidents ?? [])].sort((a, b) => b.recordedAt - a.recordedAt),
    [incidents],
  );
  const filteredHistory = useMemo(() => {
    const nameQuery = filterName.trim().toLowerCase();
    return history.filter((row) => {
      if (filterIncidentDate && row.incidentDate !== filterIncidentDate) return false;
      if (nameQuery && !(row.workerName || '').toLowerCase().includes(nameQuery)) return false;
      return true;
    });
  }, [history, filterIncidentDate, filterName]);
  const historyPageCount = Math.max(1, Math.ceil(filteredHistory.length / 10));
  const currentHistoryPage = Math.min(historyPage, historyPageCount);
  const pagedHistory = filteredHistory.slice((currentHistoryPage - 1) * 10, currentHistoryPage * 10);
  const detailIncident = (incidents ?? []).find((row) => row.id === detailId) ?? null;
  const canDelete = canDeleteSafetyRecord(currentUser);

  const printIncident = async (row: SafetyIncident) => {
    setPrintingId(row.id);
    try {
      const body = await buildSafetyIncidentPrintHtml({
        company: companyProfile ?? undefined,
        incident: row,
        locale: printLocale,
      });
      const opened = await openStandardPrintWindow({
        windowTitle:
          printLocale === 'en'
            ? `Incident Report ${row.incidentDate} ${row.workerName || ''}`.trim()
            : `รายงานอุบัติเหตุ ${row.incidentDate} ${row.workerName || ''}`.trim(),
        bodyInnerHtml: body,
        htmlLang: printLocale,
      });
      if (!opened) {
        toast({
          variant: 'destructive',
          title: 'เปิดหน้าต่างพิมพ์ไม่ได้',
          description: 'กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้',
        });
      }
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'พิมพ์ไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'ลองใหม่',
      });
    } finally {
      setPrintingId(null);
    }
  };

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
    if (formGaps.length > 0) {
      toast({
        variant: 'destructive',
        title: 'กรอกฟอร์มไม่ครบ',
        description: `ต้องกรอก ${formGaps.join(' · ')}`,
      });
      return;
    }
    setSaving(true);
    try {
      const photos: WaveMonthTimesheetPhotoAttachment[] = [];
      const workerKey = selectedWorker?.id || selected?.workerId || 'unassigned';
      for (let i = 0; i < files.length; i++) {
        photos.push(await uploadSafetyIncidentAttachment(firebaseApp, workerKey, `incident_${i + 1}`, files[i]));
      }
      const now = Date.now();
      const recordedAt = recordedAtFromDate(recordedDate, now);
      const workerName =
        personScope === 'all'
          ? selectedWorker
            ? mobilizationWorkerNameFromWorker(selectedWorker) || selectedWorker.workerCode || ''
            : ''
          : selected
            ? displayWorkerName(selected)
            : '';
      const payload = sanitizeFirestorePayload({
        kind: (nearMiss ? 'NEAR_MISS' : serious ? 'SERIOUS' : 'FIRST_AID') as SafetyIncidentKind,
        status: serious ? 'PENDING_APPROVAL' : 'RECORDED',
        incidentDate,
        workerId: selectedWorker?.id || selected?.workerId || '',
        workerName,
        contractId: selected?.contractId || '',
        projectName: selected?.projectName || '',
        customerName: selectedCompanyName || (selected?.customerId ? customerNameById.get(selected.customerId) || '' : ''),
        description: description.trim(),
        ...(nearMiss ? {} : { injuryLevel }),
        stoppedWork: !nearMiss && injuryLevel === 'REST',
        sentToHospital: !nearMiss && injuryLevel === 'HOSPITAL',
        investigation: investigation.trim(),
        cause: cause.trim(),
        correctiveAction: correctiveAction.trim(),
        correctiveDueYmd: correctiveDueYmd || '',
        correctiveStatus: 'OPEN',
        photos,
        ...(serious ? { hoursBeforeReset: currentHours } : {}),
        recordedByUserId: currentUser.id,
        recordedByName: currentUser.displayName || currentUser.email,
        recordedAt,
        recordedDate,
      });
      await addDoc(collection(firestore, 'safety_incidents'), payload);
      toast({
        title: 'บันทึกแล้ว',
        description: serious
          ? 'ส่งให้ผู้จัดการอนุมัติแล้ว ชั่วโมงจะรีเซ็ตหลังอนุมัติ'
          : nearMiss
            ? 'บันทึกเกือบเกิดอุบัติเหตุแล้ว ชั่วโมงเดินต่อ'
            : 'ปฐมพยาบาลถูกบันทึก ชั่วโมงเดินต่อ',
      });
      setDescription('');
      setFiles([]);
      setInjuryLevel(null);
      setInvestigation('');
      setCause('');
      setCorrectiveAction('');
      setCorrectiveDueYmd('');
      setReportKind('INJURY');
      setRecordedDate(thailandTodayYmd());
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
          <p className="text-sm text-muted-foreground">บันทึกได้เมื่อกรอกประเภทเหตุการณ์ รายละเอียด การสอบสวน สาเหตุ และมาตรการแก้ไขครบ บาดเจ็บเล็กน้อยไม่รีเซ็ตชั่วโมง บาดเจ็บต้องหยุดพักหรือส่งโรงพยาบาลต้องให้ผู้จัดการอนุมัติก่อนรีเซ็ต</p>
        </div>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">บันทึกรายงาน</CardTitle>
            <Select
              value={personScope}
              onValueChange={(value) => {
                setPersonScope(value === 'all' ? 'all' : 'working');
                setAssignmentId('');
                setSelectedWorkerId('');
                setPersonSearch('');
                setPersonOpen(false);
              }}
            >
              <SelectTrigger className="h-9 w-[220px]" aria-label="ขอบเขตรายชื่อพนักงาน">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="working">เฉพาะพนักงานที่ทำงาน</SelectItem>
                <SelectItem value="all">พนักงานทั้งหมด</SelectItem>
              </SelectContent>
            </Select>
          </CardHeader>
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
                    setSelectedWorkerId('');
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
                        setSelectedWorkerId('');
                        setPersonSearch('');
                        setPersonOpen(false);
                      }}
                    >
                      ไม่ระบุคน
                    </button>
                    {personScope === 'working' ? (
                      <>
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
                              setSelectedWorkerId(m.workerId);
                              setPersonSearch('');
                              setPersonOpen(false);
                            }}
                          >
                            {displayWorkerName(m)}
                          </button>
                        ))}
                      </>
                    ) : (
                      <>
                        {activeWorkers.length === 0 ? (
                          <p className="px-3 py-2 text-sm text-muted-foreground">ไม่พบลูกจ้างที่ยังทำงานอยู่</p>
                        ) : null}
                        {activeWorkers.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                            onClick={() => {
                              const current = workingRoster.find((m) => m.workerId === w.id);
                              setSelectedWorkerId(w.id);
                              setAssignmentId(current?.id || '');
                              if (current?.customerId) setSelectedCustomerId(current.customerId);
                              setPersonSearch('');
                              setPersonOpen(false);
                            }}
                          >
                            {mobilizationWorkerNameFromWorker(w) || w.workerCode || w.id}
                          </button>
                        ))}
                      </>
                    )}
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
              <div className="w-[10.75rem] shrink-0 space-y-1">
                <Label>วันที่เกิดเหตุ</Label>
                <Input
                  type="date"
                  className="w-[10.75rem] px-2"
                  value={incidentDate}
                  onChange={(e) => setIncidentDate(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-3 rounded-md border p-3">
              <p className="text-sm font-medium">1. ประเภทเหตุการณ์</p>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={reportKind === 'INJURY'}
                    onCheckedChange={(checked) => {
                      if (checked === true) setReportKind('INJURY');
                    }}
                  />
                  มีผู้บาดเจ็บ
                </label>
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={reportKind === 'NEAR_MISS'}
                    onCheckedChange={(checked) => {
                      if (checked === true) {
                        setReportKind('NEAR_MISS');
                        setInjuryLevel(null);
                      }
                    }}
                  />
                  เกือบเกิดอุบัติเหตุ
                </label>
              </div>
              {nearMiss ? null : (
                <div className="flex flex-nowrap items-center gap-x-5 overflow-x-auto text-sm">
                  {SAFETY_INCIDENT_INJURY_OPTIONS.map((option) => (
                    <label key={option.value} className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                      <Checkbox
                        checked={injuryLevel === option.value}
                        onCheckedChange={(checked) => setInjuryLevel(checked === true ? option.value : null)}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              )}
              <p className="text-sm">
                {nearMiss ? 'รายการนี้เป็นเกือบเกิดอุบัติเหตุ' : serious ? 'รายการนี้เป็นอุบัติเหตุร้ายแรง' : 'รายการนี้เป็นปฐมพยาบาล'}
              </p>
            </div>
            <div className="space-y-1 rounded-md border p-3">
              <Label>2. รายละเอียดสิ่งที่เกิดขึ้น *</Label>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="space-y-1 rounded-md border p-3">
              <Label>3. การสอบสวน *</Label>
              <p className="text-xs text-muted-foreground">บันทึกสิ่งที่ตรวจพบ ลำดับเหตุการณ์ และผู้เกี่ยวข้อง</p>
              <Textarea value={investigation} onChange={(e) => setInvestigation(e.target.value)} />
            </div>
            <div className="space-y-1 rounded-md border p-3">
              <Label>4. สาเหตุ *</Label>
              <p className="text-xs text-muted-foreground">ระบุสาเหตุโดยตรงและสาเหตุที่ทำให้เกิดเหตุ</p>
              <Textarea value={cause} onChange={(e) => setCause(e.target.value)} />
            </div>
            <div className="space-y-3 rounded-md border p-3">
              <Label>5. มาตรการแก้ไข *</Label>
              <p className="text-xs text-muted-foreground">ระบุสิ่งที่จะทำเพื่อไม่ให้เกิดซ้ำ และวันครบกำหนด</p>
              <div className="grid gap-3 sm:grid-cols-[1fr_10.75rem]">
                <Textarea value={correctiveAction} onChange={(e) => setCorrectiveAction(e.target.value)} />
                <div className="space-y-1">
                  <Label>วันครบกำหนดแก้ไข *</Label>
                  <Input type="date" value={correctiveDueYmd} onChange={(e) => setCorrectiveDueYmd(e.target.value)} />
                </div>
              </div>
            </div>
            <div className="space-y-1">
              <Label>แนบเอกสาร ไม่เกิน {MAX_SAFETY_INCIDENT_ATTACHMENTS} ไฟล์ เป็นรูปหรือไฟล์เอกสาร</Label>
              <Input
                type="file"
                accept={SAFETY_INCIDENT_ATTACHMENT_ACCEPT}
                multiple
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []).slice(0, MAX_SAFETY_INCIDENT_ATTACHMENTS);
                  const invalid = picked.map((file) => validateSafetyIncidentAttachmentFile(file)).find(Boolean);
                  if (invalid) {
                    toast({ variant: 'destructive', title: 'ไฟล์ไม่ถูกต้อง', description: invalid });
                    e.target.value = '';
                    setFiles([]);
                    return;
                  }
                  setFiles(picked);
                }}
              />
              <p className="text-xs text-muted-foreground">ระบบลดขนาดแต่ละไฟล์ให้ไม่เกิน 500 กิโลไบต์ ก่อนบันทึก</p>
              {files.length > 0 ? (
                <ul className="text-xs text-muted-foreground">
                  {files.map((file) => (
                    <li key={`${file.name}-${file.size}-${file.lastModified}`}>{file.name}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            {formGaps.length > 0 ? (
              <p className="text-sm text-amber-800">ยังบันทึกไม่ได้ — กรอกให้ครบ: {formGaps.join(' · ')}</p>
            ) : (
              <p className="text-sm text-muted-foreground">กรอกครบแล้ว บันทึกได้</p>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <Button type="button" onClick={save} disabled={saving || formGaps.length > 0}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                บันทึกรายงาน
              </Button>
              <div className="space-y-1">
                <Label>วันที่บันทึก</Label>
                <Input
                  type="date"
                  className="w-[10.75rem] px-2"
                  value={recordedDate}
                  onChange={(e) => setRecordedDate(e.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 space-y-0">
            <CardTitle className="text-base">ประวัติรายงาน</CardTitle>
            <div className="flex flex-wrap items-end gap-2">
              <DocumentPrintLocaleToggle
                printLocale={printLocale}
                setPrintLocale={setPrintLocale}
                showLabel
              />
              <div className="space-y-1">
                <Label className="text-xs">วันที่เกิดเหตุ</Label>
                <Input
                  type="date"
                  className="h-9 w-[10.75rem] px-2"
                  value={filterIncidentDate}
                  onChange={(e) => {
                    setFilterIncidentDate(e.target.value);
                    setHistoryPage(1);
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">ชื่อ</Label>
                <Input
                  className="h-9 w-[12rem]"
                  value={filterName}
                  onChange={(e) => {
                    setFilterName(e.target.value);
                    setHistoryPage(1);
                  }}
                  placeholder="ค้นหาชื่อ"
                />
              </div>
              <div className="flex items-center gap-1 pb-0.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9"
                  disabled={currentHistoryPage <= 1}
                  onClick={() => setHistoryPage((page) => Math.max(1, page - 1))}
                  aria-label="หน้าก่อนหน้า"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="min-w-[4.5rem] text-center text-sm">{currentHistoryPage} / {historyPageCount}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9"
                  disabled={currentHistoryPage >= historyPageCount}
                  onClick={() => setHistoryPage((page) => Math.min(historyPageCount, page + 1))}
                  aria-label="หน้าถัดไป"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-xs text-muted-foreground">เรียงจากรายการล่าสุดลงไปหารายการเก่าสุด · ไม่เกิน 10 รายการต่อหน้า</p>
            {pagedHistory.length === 0 ? <p className="text-muted-foreground">ไม่พบรายงานตามตัวกรอง</p> : null}
            {pagedHistory.map((row) => (
              <div key={row.id} className="rounded-md border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">วันที่เกิดเหตุ {formatStoredDateThaiBE(row.incidentDate)}</span>
                    <Badge variant="secondary">{safetyIncidentKindLabel(row.kind)}</Badge>
                    <Badge variant="outline">{safetyIncidentInjuryLabel(row)}</Badge>
                    <Badge>{safetyIncidentStatusLabel(row.status)}</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setDetailId(row.id)}>
                      ดู/แก้ไข
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={printingId === row.id}
                      onClick={() => printIncident(row)}
                    >
                      {printingId === row.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Printer className="mr-1 h-4 w-4" />}
                      พิมพ์
                    </Button>
                    {canDelete ? (
                      <SafetyAdminDeleteButton
                        itemLabel={`${row.incidentDate} ${row.workerName || 'รายงานอุบัติเหตุ'}`}
                        onDelete={() => deleteIncident(row)}
                      />
                    ) : null}
                  </div>
                </div>
                <div>{row.workerName || 'ไม่ระบุคน'} · {row.projectName || '—'}</div>
                <p className="mt-1">{row.description}</p>
                {row.cause ? <p className="text-muted-foreground">สาเหตุ: {row.cause}</p> : null}
                {row.correctiveAction ? (
                  <p className="text-muted-foreground">
                    แก้ไข: {row.correctiveAction}
                    {row.correctiveDueYmd ? ` · ครบกำหนด ${formatStoredDateThaiBE(row.correctiveDueYmd)}` : ''}
                    {row.correctiveStatus === 'CLOSED' ? ' · ปิดแล้ว' : row.correctiveStatus === 'OPEN' ? ' · ยังเปิด' : ''}
                  </p>
                ) : null}
                {(row.photos ?? []).length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {row.photos.map((photo) => (
                      <a
                        key={photo.id}
                        href={photo.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary underline"
                      >
                        {isPdfAttachment(photo) ? `ไฟล์เอกสาร · ${photo.fileName}` : photo.fileName}
                      </a>
                    ))}
                  </div>
                ) : null}
                <div className="text-muted-foreground">
                  วันที่บันทึก {formatDateTimeThaiBE(row.recordedAt) || formatStoredDateThaiBE(row.recordedDate)} · ผู้บันทึก {row.recordedByName}
                  {row.approvedByName ? ` · อนุมัติโดย ${row.approvedByName}` : ''}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
        {currentUser && firestore ? (
          <SafetyIncidentDetailDialog
            key={detailIncident ? `${detailIncident.id}-${detailIncident.editLogs?.length ?? 0}` : 'closed'}
            incident={detailIncident}
            open={Boolean(detailIncident)}
            onOpenChange={(open) => {
              if (!open) setDetailId(null);
            }}
            currentUser={currentUser}
            firestore={firestore}
            firebaseApp={firebaseApp}
            onPrint={printIncident}
            printing={Boolean(detailIncident && printingId === detailIncident.id)}
            printLocale={printLocale}
            setPrintLocale={setPrintLocale}
          />
        ) : null}
      </div>
    </SafetyShell>
  );
}
