'use client';

import { useMemo, useRef, useState } from 'react';
import type { FirebaseApp } from 'firebase/app';
import type { Firestore } from 'firebase/firestore';
import { doc, updateDoc } from 'firebase/firestore';
import { useDoc, useMemoFirebase } from '@/firebase';
import { Button } from '@/components/ui/button';
import { SafetyBoardingChecklistTable } from '@/components/safety/safety-boarding-checklist-table';
import {
  buildChecklistResults,
  checklistItemsFromResults,
  checklistResultsPass,
  declaredMedicineMissingNote,
  prohibitedSummary,
} from '@/lib/safety/boarding-checklist';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type {
  DrugTestPanelConfig,
  DrugTestResult,
  DrugTestScreeningConclusion,
  SafetyMedicineStatus,
  User,
  WaveMonthTimesheetPhotoAttachment,
  WorkerDrugTest,
} from '@/lib/types';
import { formatDateTimeThaiBE, formatStoredDateThaiBE, htmlDateValueToTimestampMs, timestampToHtmlDateValue } from '@/lib/date-thai';
import { displayLocation, DRUG_TEST_PANEL_DOC_PATH, kitResultsForDisplay, listWorkerDrugTestAttachments } from '@/lib/drug-test-panel';
import { DRUG_TEST_RESULT_OPTIONS, drugTestResultLabel } from '@/lib/safety/drug-test-result-label';
import { MAX_WORKER_DRUG_TEST_ATTACHMENTS, uploadWorkerDrugTestPhoto } from '@/lib/storage/worker-drug-test-photos';
import { deleteSafetyPersonPhotos } from '@/lib/storage/safety-photos';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import {
  resolveVitalThresholds,
  drugTestVitalsPass,
  drugTestVitalsWithinInputRange,
  vitalInputRangeMessageTh,
} from '@/lib/safety/vital-thresholds';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { writeAuditLog } from '@/lib/services/audit-service';
import { Loader2, Printer } from 'lucide-react';

type EditChange = { field: string; label: string; from: string; to: string };

function testDateInput(row: WorkerDrugTest): string {
  return timestampToHtmlDateValue(row.testDate) || '';
}

function pushChange(changes: EditChange[], field: string, label: string, from: string, to: string) {
  if (from === to) return;
  changes.push({ field, label, from: from || '—', to: to || '—' });
}

function kitSummary(row: WorkerDrugTest): string {
  return kitResultsForDisplay(row)
    .map((kit) => `${kit.substanceLabelSnapshot || kit.substanceKey}: ${drugTestResultLabel(kit.result)}`)
    .join(', ');
}

function attachmentSummary(photos: WaveMonthTimesheetPhotoAttachment[]): string {
  return photos.map((photo) => photo.fileName || 'ไฟล์แนบ').join(', ') || 'ไม่มีไฟล์แนบ';
}

function parseOptionalNumber(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export function SafetyBoardingDetailDialog({
  test,
  workerName,
  open,
  onOpenChange,
  currentUser,
  firestore,
  firebaseApp,
  onPrint,
  printing,
}: {
  test: WorkerDrugTest | null;
  workerName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUser: User;
  firestore: Firestore;
  firebaseApp: FirebaseApp;
  onPrint: (row: WorkerDrugTest) => void;
  printing: boolean;
}) {
  const kits = test ? kitResultsForDisplay(test) : [];
  const panelRef = useMemoFirebase(
    () => doc(firestore, DRUG_TEST_PANEL_DOC_PATH[0], DRUG_TEST_PANEL_DOC_PATH[1]),
    [firestore],
  );
  const { data: panelConfig } = useDoc<DrugTestPanelConfig>(panelRef);
  const vitalThresholds = resolveVitalThresholds(panelConfig);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [checkDate, setCheckDate] = useState(test ? testDateInput(test) : '');
  const [locationType, setLocationType] = useState<'OPEC' | 'OTHER'>(test?.testLocationType === 'OTHER' ? 'OTHER' : 'OPEC');
  const [locationOther, setLocationOther] = useState(test?.testLocationOther || '');
  const [bodyTemp, setBodyTemp] = useState(test?.bodyTemperatureC != null ? String(test.bodyTemperatureC) : '');
  const [bpSys, setBpSys] = useState(test?.bloodPressureSystolic != null ? String(test.bloodPressureSystolic) : '');
  const [bpDia, setBpDia] = useState(test?.bloodPressureDiastolic != null ? String(test.bloodPressureDiastolic) : '');
  const [alcohol, setAlcohol] = useState(test?.alcoholMgPercent != null ? String(test.alcoholMgPercent) : '');
  const [note, setNote] = useState(test?.note || '');
  const [conclusion, setConclusion] = useState<'' | DrugTestScreeningConclusion>('');
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [kitResult, setKitResult] = useState<Record<string, DrugTestResult>>(() => {
    const map: Record<string, DrugTestResult> = {};
    for (const kit of kits) map[kit.substanceKey] = kit.result || 'none';
    return map;
  });
  const checklistItems = checklistItemsFromResults(test?.prohibitedResults);
  const [itemPass, setItemPass] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const item of test?.prohibitedResults ?? []) map[item.itemId] = item.pass === true;
    return map;
  });
  const [itemNote, setItemNote] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const item of test?.prohibitedResults ?? []) map[item.itemId] = item.note || '';
    return map;
  });
  const [medicineStatus, setMedicineStatus] = useState<Record<string, SafetyMedicineStatus>>(() => {
    const map: Record<string, SafetyMedicineStatus> = {};
    for (const item of test?.prohibitedResults ?? []) {
      if (item.kind === 'medicine' || item.medicineStatus) {
        map[item.itemId] = item.medicineStatus === 'declared' ? 'declared' : 'none';
      }
    }
    return map;
  });
  const [keptPhotos, setKeptPhotos] = useState<WaveMonthTimesheetPhotoAttachment[]>(test ? listWorkerDrugTestAttachments(test) : []);
  const [newFiles, setNewFiles] = useState<File[]>([]);

  const logs = useMemo(() => [...(test?.editLogs ?? [])].sort((a, b) => b.at - a.at), [test]);

  const saveEdit = async () => {
    if (!test?.workerId) return;
    const temp = parseOptionalNumber(bodyTemp);
    const sys = parseOptionalNumber(bpSys);
    const dia = parseOptionalNumber(bpDia);
    const alc = parseOptionalNumber(alcohol);
    if (temp == null || sys == null || dia == null || alc == null) {
      setError('ใส่อุณหภูมิ ความดัน และผลแอลกอฮอล์');
      return;
    }
    if (!drugTestVitalsWithinInputRange({ bodyTemperatureC: temp, bloodPressureSystolic: sys, bloodPressureDiastolic: dia, alcoholMgPercent: alc })) {
      setError(vitalInputRangeMessageTh());
      return;
    }
    if (locationType === 'OTHER' && !locationOther.trim()) {
      setError('ระบุสถานที่ตรวจ');
      return;
    }
    if (conclusion !== 'pass' && conclusion !== 'fail') {
      setError('เลือกข้อสรุป ผ่าน หรือ ไม่ผ่าน');
      return;
    }
    if (keptPhotos.length + newFiles.length > MAX_WORKER_DRUG_TEST_ATTACHMENTS) {
      setError(`แนบได้ไม่เกิน ${MAX_WORKER_DRUG_TEST_ATTACHMENTS} ไฟล์`);
      return;
    }
    const nextProhibited = buildChecklistResults({
      items: checklistItems,
      pass: itemPass,
      notes: itemNote,
      medicineStatus,
    });
    if (declaredMedicineMissingNote(nextProhibited)) {
      setError('เลือกสำแดงแล้ว ต้องระบุรายละเอียดยา');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const uploaded: WaveMonthTimesheetPhotoAttachment[] = [];
      for (let i = 0; i < newFiles.length; i++) {
        uploaded.push(await uploadWorkerDrugTestPhoto(firebaseApp, test.workerId, `boarding_edit_${Date.now()}_${i + 1}`, newFiles[i]));
      }
      const nextPhotos = [...keptPhotos, ...uploaded];
      const previousPhotos = listWorkerDrugTestAttachments(test);
      const removed = previousPhotos.filter((photo) => !keptPhotos.some((kept) => kept.id === photo.id));
      const nextKits = kits.map((kit) => ({
        substanceKey: kit.substanceKey,
        substanceLabelSnapshot: kit.substanceLabelSnapshot,
        result: kitResult[kit.substanceKey] || 'none',
      }));
      const kitsOk = nextKits.every((kit) => kit.result === 'negative');
      const checklistOk = checklistResultsPass(nextProhibited);
      const finalConclusion: DrugTestScreeningConclusion =
        checklistOk && kitsOk && drugTestVitalsPass(
          { bodyTemperatureC: temp, bloodPressureSystolic: sys, bloodPressureDiastolic: dia, alcoholMgPercent: alc },
          vitalThresholds,
        ) && conclusion === 'pass'
          ? 'pass'
          : 'fail';
      const primary = nextKits.find((kit) => kit.result === 'positive') || nextKits[0];
      const nextTestDate = htmlDateValueToTimestampMs(checkDate) ?? test.testDate;

      const changes: EditChange[] = [];
      pushChange(changes, 'testDate', 'วันที่ตรวจ', formatStoredDateThaiBE(testDateInput(test)), formatStoredDateThaiBE(checkDate));
      pushChange(changes, 'location', 'สถานที่ตรวจ', displayLocation(test), locationType === 'OTHER' ? locationOther.trim() : 'OPEC');
      pushChange(changes, 'kits', 'ชุดตรวจสารเสพติด', kitSummary(test), nextKits.map((kit) => `${kit.substanceLabelSnapshot || kit.substanceKey}: ${drugTestResultLabel(kit.result)}`).join(', '));
      pushChange(changes, 'prohibited', 'สิ่งของต้องห้าม', prohibitedSummary(test.prohibitedResults), prohibitedSummary(nextProhibited));
      pushChange(changes, 'vitals', 'อุณหภูมิ / ความดัน / แอลกอฮอล์', `${test.bodyTemperatureC ?? '—'} / ${test.bloodPressureSystolic ?? '—'}-${test.bloodPressureDiastolic ?? '—'} / ${test.alcoholMgPercent ?? '—'}`, `${temp} / ${sys}-${dia} / ${alc}`);
      pushChange(changes, 'conclusion', 'ผลสรุป', test.conclusion === 'fail' || test.result === 'positive' ? 'ไม่ผ่าน' : 'ผ่าน', finalConclusion === 'pass' ? 'ผ่าน' : 'ไม่ผ่าน');
      pushChange(changes, 'note', 'หมายเหตุ', test.note || '', note.trim());
      pushChange(changes, 'photos', 'ไฟล์แนบ', attachmentSummary(previousPhotos), attachmentSummary(nextPhotos));

      if (changes.length === 0) {
        setEditing(false);
        return;
      }

      const log = {
        at: Date.now(),
        byUserId: currentUser.id,
        byName: currentUser.displayName || currentUser.email || 'ผู้ใช้',
        changes,
      };
      await updateDoc(
        doc(firestore, 'workers', test.workerId, 'drug_tests', test.id),
        sanitizeFirestorePayload({
          testDate: nextTestDate,
          testLocationType: locationType,
          testLocationOther: locationType === 'OTHER' ? locationOther.trim() : '',
          bodyTemperatureC: temp,
          bloodPressureSystolic: sys,
          bloodPressureDiastolic: dia,
          alcoholMgPercent: alc,
          note: note.trim(),
          kitResults: nextKits,
          substanceKey: primary?.substanceKey || test.substanceKey,
          substanceLabelSnapshot: primary?.substanceLabelSnapshot || test.substanceLabelSnapshot,
          result: primary?.result || 'none',
          prohibitedResults: nextProhibited,
          conclusion: finalConclusion,
          attachments: nextPhotos,
          attachment: nextPhotos[0] || null,
          updatedAt: log.at,
          updatedByUserId: currentUser.id,
          updatedByName: log.byName,
          editLogs: [...(test.editLogs ?? []), log],
        }),
      );
      if (removed.length > 0) await deleteSafetyPersonPhotos(firebaseApp, removed);
      try {
        await writeAuditLog(firestore, currentUser, {
          actionType: 'UPDATE',
          entityType: 'WorkerDrugTest',
          entityId: test.id,
          entityLabel: `${workerName} ${formatStoredDateThaiBE(checkDate)}`,
          beforeSummary: changes.map((change) => `${change.label}: ${change.from}`).join(' · '),
          afterSummary: changes.map((change) => `${change.label}: ${change.to}`).join(' · '),
          changedFields: changes.map((change) => change.field),
        });
      } catch {
        /* ประวัติบนรายการตรวจถูกบันทึกแล้ว */
      }
      setEditing(false);
      onOpenChange(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'บันทึกการแก้ไขไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'แก้ไขผลตรวจก่อนเดินทาง' : 'รายละเอียดผลตรวจก่อนเดินทาง'}</DialogTitle>
          <DialogDescription>ดูรายละเอียดก่อนพิมพ์ และบันทึกว่าใครแก้อะไรเมื่อไหร่</DialogDescription>
        </DialogHeader>
        {test ? (
          <div className="space-y-3 text-sm">
            {editing ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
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
                <div className="space-y-2">
                  <Label>ชุดตรวจสารเสพติด</Label>
                  <div className="grid grid-cols-[minmax(12rem,1fr)_14rem] items-center gap-x-4 gap-y-2">
                    {kits.map((kit) => (
                      <div key={kit.substanceKey} className="contents">
                        <span className="truncate">{kit.substanceLabelSnapshot || kit.substanceKey}</span>
                        <select
                          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                          value={kitResult[kit.substanceKey] || 'none'}
                          onChange={(e) => setKitResult((prev) => ({ ...prev, [kit.substanceKey]: e.target.value as DrugTestResult }))}
                        >
                          {DRUG_TEST_RESULT_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>รายการเช็คลิส — ติ๊กเมื่อไม่พบ</Label>
                  <SafetyBoardingChecklistTable
                    items={checklistItems}
                    pass={itemPass}
                    notes={itemNote}
                    medicineStatus={medicineStatus}
                    onPassChange={(itemId, nextPass) => setItemPass((prev) => ({ ...prev, [itemId]: nextPass }))}
                    onNoteChange={(itemId, nextNote) => setItemNote((prev) => ({ ...prev, [itemId]: nextNote }))}
                    onMedicineStatusChange={(itemId, status) => {
                      setMedicineStatus((prev) => ({ ...prev, [itemId]: status }));
                      if (status !== 'declared') setItemNote((prev) => ({ ...prev, [itemId]: '' }));
                    }}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="space-y-1"><Label>อุณหภูมิ</Label><Input value={bodyTemp} onChange={(e) => setBodyTemp(e.target.value)} /></div>
                  <div className="space-y-1"><Label>ความดันตัวบน</Label><Input value={bpSys} onChange={(e) => setBpSys(e.target.value)} /></div>
                  <div className="space-y-1"><Label>ความดันตัวล่าง</Label><Input value={bpDia} onChange={(e) => setBpDia(e.target.value)} /></div>
                  <div className="space-y-1"><Label>แอลกอฮอล์</Label><Input value={alcohol} onChange={(e) => setAlcohol(e.target.value)} /></div>
                </div>
                <div className="space-y-1">
                  <Label>ข้อสรุป</Label>
                  <select
                    className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                    value={conclusion}
                    onChange={(e) => setConclusion(e.target.value as '' | DrugTestScreeningConclusion)}
                  >
                    <option value="">-</option>
                    <option value="pass">ผ่าน</option>
                    <option value="fail">ไม่ผ่าน</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>หมายเหตุ</Label>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>ไฟล์แนบ</Label>
                  {keptPhotos.map((photo) => (
                    <div key={photo.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1">
                      <a href={photo.downloadUrl} target="_blank" rel="noreferrer" className="truncate text-primary underline">
                        {isPdfAttachment(photo) ? `PDF · ${photo.fileName}` : photo.fileName}
                      </a>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setKeptPhotos((prev) => prev.filter((item) => item.id !== photo.id))}>เอาออก</Button>
                    </div>
                  ))}
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const room = MAX_WORKER_DRUG_TEST_ATTACHMENTS - keptPhotos.length - newFiles.length;
                      const picked = Array.from(e.target.files ?? []).slice(0, Math.max(0, room));
                      setNewFiles((prev) => [...prev, ...picked].slice(0, Math.max(0, MAX_WORKER_DRUG_TEST_ATTACHMENTS - keptPhotos.length)));
                      e.target.value = '';
                    }}
                  />
                  <Button type="button" variant="outline" onClick={() => photoInputRef.current?.click()}>
                    เพิ่มไฟล์รูป
                  </Button>
                  {newFiles.map((file) => (
                    <p key={`${file.name}-${file.size}-${file.lastModified}`} className="text-xs text-muted-foreground">เพิ่มใหม่: {file.name}</p>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p><span className="text-muted-foreground">ชื่อ</span> {workerName}</p>
                <p><span className="text-muted-foreground">วันที่ตรวจ</span> {formatStoredDateThaiBE(testDateInput(test))}</p>
                <p><span className="text-muted-foreground">สถานที่</span> {displayLocation(test)}</p>
                <p>อุณหภูมิ {test.bodyTemperatureC ?? '—'} °C · ความดัน {test.bloodPressureSystolic ?? '—'}/{test.bloodPressureDiastolic ?? '—'} · แอลกอฮอล์ {test.alcoholMgPercent ?? '—'} mg%</p>
                <p>ผลสรุป: {test.conclusion === 'fail' || test.result === 'positive' ? 'ไม่ผ่าน' : 'ผ่าน'}</p>
                <div className="space-y-1">
                  <p className="font-medium">ชุดตรวจสารเสพติด</p>
                  {kits.map((kit) => (
                    <p key={kit.substanceKey}>{kit.substanceLabelSnapshot || kit.substanceKey}: {drugTestResultLabel(kit.result)}</p>
                  ))}
                </div>
                {(test.prohibitedResults ?? []).length > 0 ? (
                  <div className="space-y-2">
                    <Label>รายการเช็คลิส</Label>
                    <SafetyBoardingChecklistTable
                      items={checklistItems}
                      pass={itemPass}
                      notes={itemNote}
                      medicineStatus={medicineStatus}
                      readOnly
                    />
                  </div>
                ) : null}
                {test.note?.trim() ? <p>หมายเหตุ: {test.note.trim()}</p> : null}
                <p className="text-muted-foreground">
                  วันที่บันทึก {formatDateTimeThaiBE(test.recordedAt || test.createdAt) || '—'} · ผู้บันทึก {test.recordedByName || '—'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {listWorkerDrugTestAttachments(test).map((photo) => (
                    <a key={photo.id} href={photo.downloadUrl} target="_blank" rel="noreferrer" className="text-primary underline">
                      {isPdfAttachment(photo) ? `PDF · ${photo.fileName}` : photo.fileName}
                    </a>
                  ))}
                </div>
              </>
            )}
            <div className="space-y-2 border-t pt-3">
              <p className="font-medium">บันทึกการแก้ไข</p>
              {logs.length === 0 ? <p className="text-muted-foreground">ยังไม่มีการแก้ไข</p> : null}
              {logs.map((log) => (
                <div key={`${log.at}-${log.byUserId}`} className="rounded-md border p-2">
                  <p>{formatDateTimeThaiBE(log.at)} · {log.byName}</p>
                  <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                    {log.changes.map((change) => (
                      <li key={`${log.at}-${change.field}`}>{change.label}: {change.from} → {change.to}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {error ? <p className="text-destructive">{error}</p> : null}
          </div>
        ) : null}
        <DialogFooter>
          {test ? (
            <Button type="button" variant="outline" disabled={printing} onClick={() => onPrint(test)}>
              {printing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Printer className="mr-1 h-4 w-4" />}
              พิมพ์
            </Button>
          ) : null}
          {editing ? (
            <>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setEditing(false)}>ยกเลิก</Button>
              <Button type="button" disabled={saving} onClick={saveEdit}>
                {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
                บันทึกการแก้ไข
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setEditing(true)}>แก้ไข</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
