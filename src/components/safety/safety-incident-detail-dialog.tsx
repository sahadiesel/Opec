'use client';

import { useMemo, useState } from 'react';
import type { FirebaseApp } from 'firebase/app';
import type { Firestore } from 'firebase/firestore';
import { doc, updateDoc } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
  SafetyIncident,
  SafetyIncidentEditChange,
  SafetyIncidentEditLog,
  SafetyIncidentInjuryLevel,
  User,
  WaveMonthTimesheetPhotoAttachment,
} from '@/lib/types';
import { formatDateTimeThaiBE, formatStoredDateThaiBE } from '@/lib/date-thai';
import {
  SAFETY_INCIDENT_INJURY_OPTIONS,
  safetyIncidentFormGaps,
  safetyIncidentInjuryLabel,
  safetyIncidentInjuryLevel,
  safetyIncidentIsSerious,
  safetyIncidentKindLabel,
  safetyIncidentStatusLabel,
} from '@/lib/safety/incident-injury';
import { DocumentPrintLocaleToggle } from '@/components/documents/document-print-locale-toggle';
import type { PrintDocumentLocale } from '@/lib/documents/document-print-i18n';
import {
  MAX_SAFETY_INCIDENT_ATTACHMENTS,
  SAFETY_INCIDENT_ATTACHMENT_ACCEPT,
  uploadSafetyIncidentAttachment,
  validateSafetyIncidentAttachmentFile,
} from '@/lib/storage/safety-incident-attachments';
import { deleteSafetyPersonPhotos } from '@/lib/storage/safety-photos';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { writeAuditLog } from '@/lib/services/audit-service';
import { Loader2, Printer } from 'lucide-react';

function statusLabel(status: SafetyIncident['status']): string {
  return safetyIncidentStatusLabel(status);
}

function recordedDateOf(incident: SafetyIncident | null): string {
  if (!incident) return '';
  if (incident.recordedDate) return incident.recordedDate;
  if (!incident.recordedAt) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(incident.recordedAt));
}

function attachmentSummary(photos: WaveMonthTimesheetPhotoAttachment[] | undefined): string {
  const names = (photos ?? []).map((photo) => photo.fileName || 'ไฟล์แนบ');
  return names.length ? names.join(', ') : 'ไม่มีไฟล์แนบ';
}

function pushChange(
  changes: SafetyIncidentEditChange[],
  field: string,
  label: string,
  from: string,
  to: string,
) {
  if (from === to) return;
  changes.push({ field, label, from: from || '—', to: to || '—' });
}

export function SafetyIncidentDetailDialog({
  incident,
  open,
  onOpenChange,
  currentUser,
  firestore,
  firebaseApp,
  onPrint,
  printing,
  printLocale,
  setPrintLocale,
}: {
  incident: SafetyIncident | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUser: User;
  firestore: Firestore;
  firebaseApp: FirebaseApp;
  onPrint: (row: SafetyIncident) => void;
  printing: boolean;
  printLocale: PrintDocumentLocale;
  setPrintLocale: (locale: PrintDocumentLocale) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [incidentDate, setIncidentDate] = useState(incident?.incidentDate || '');
  const [workerName, setWorkerName] = useState(incident?.workerName || '');
  const [customerName, setCustomerName] = useState(incident?.customerName || '');
  const [projectName, setProjectName] = useState(incident?.projectName || '');
  const [description, setDescription] = useState(incident?.description || '');
  const [injuryLevel, setInjuryLevel] = useState<SafetyIncidentInjuryLevel | null>(
    incident ? safetyIncidentInjuryLevel(incident) : null,
  );
  const [nearMiss, setNearMiss] = useState(incident?.kind === 'NEAR_MISS');
  const [investigation, setInvestigation] = useState(incident?.investigation || '');
  const [cause, setCause] = useState(incident?.cause || '');
  const [correctiveAction, setCorrectiveAction] = useState(incident?.correctiveAction || '');
  const [correctiveDueYmd, setCorrectiveDueYmd] = useState(incident?.correctiveDueYmd || '');
  const [correctiveClosed, setCorrectiveClosed] = useState(incident?.correctiveStatus === 'CLOSED');
  const [recordedDate, setRecordedDate] = useState(() => recordedDateOf(incident));
  const [keptPhotos, setKeptPhotos] = useState<WaveMonthTimesheetPhotoAttachment[]>(incident?.photos ?? []);
  const [newFiles, setNewFiles] = useState<File[]>([]);

  const logs = useMemo(
    () => [...(incident?.editLogs ?? [])].sort((a, b) => b.at - a.at),
    [incident],
  );

  const saveEdit = async () => {
    if (!incident) return;
    const gaps = safetyIncidentFormGaps({
      description,
      nearMiss,
      injuryLevel,
      investigation,
      cause,
      correctiveAction,
      correctiveDueYmd,
    });
    if (gaps.length > 0) {
      setError(`กรอกให้ครบ: ${gaps.join(' · ')}`);
      return;
    }
    if (keptPhotos.length + newFiles.length > MAX_SAFETY_INCIDENT_ATTACHMENTS) {
      setError(`แนบได้ไม่เกิน ${MAX_SAFETY_INCIDENT_ATTACHMENTS} ไฟล์`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const uploaded: WaveMonthTimesheetPhotoAttachment[] = [];
      const workerKey = incident.workerId || 'unassigned';
      for (let i = 0; i < newFiles.length; i++) {
        uploaded.push(
          await uploadSafetyIncidentAttachment(firebaseApp, workerKey, `incident_edit_${Date.now()}_${i + 1}`, newFiles[i]),
        );
      }
      const nextPhotos = [...keptPhotos, ...uploaded];
      const removed = (incident.photos ?? []).filter((photo) => !keptPhotos.some((kept) => kept.id === photo.id));
      const serious = !nearMiss && safetyIncidentIsSerious(injuryLevel);
      const lockedDecision = incident.status === 'APPROVED' || incident.status === 'REJECTED';
      const nextKind = nearMiss ? 'NEAR_MISS' : serious ? 'SERIOUS' : 'FIRST_AID';
      const nextStatus = lockedDecision ? incident.status : serious ? 'PENDING_APPROVAL' : 'RECORDED';
      const nextCorrectiveStatus = correctiveClosed ? 'CLOSED' : 'OPEN';

      const changes: SafetyIncidentEditChange[] = [];
      pushChange(changes, 'incidentDate', 'วันที่เกิดเหตุ', incident.incidentDate, incidentDate);
      pushChange(changes, 'workerName', 'ชื่อพนักงาน', incident.workerName || '', workerName.trim());
      pushChange(changes, 'customerName', 'ชื่อบริษัท', incident.customerName || '', customerName.trim());
      pushChange(changes, 'projectName', 'โครงการ', incident.projectName || '', projectName.trim());
      pushChange(changes, 'description', 'รายละเอียด', incident.description || '', description.trim());
      pushChange(changes, 'kind', 'ประเภท', safetyIncidentKindLabel(incident.kind), safetyIncidentKindLabel(nextKind));
      pushChange(changes, 'injuryLevel', 'ระดับการบาดเจ็บ', safetyIncidentInjuryLabel(incident), nearMiss ? 'เกือบเกิดอุบัติเหตุ' : SAFETY_INCIDENT_INJURY_OPTIONS.find((item) => item.value === injuryLevel)?.label || '');
      pushChange(changes, 'investigation', 'การสอบสวน', incident.investigation || '', investigation.trim());
      pushChange(changes, 'cause', 'สาเหตุ', incident.cause || '', cause.trim());
      pushChange(changes, 'correctiveAction', 'มาตรการแก้ไข', incident.correctiveAction || '', correctiveAction.trim());
      pushChange(changes, 'correctiveDueYmd', 'วันครบกำหนดแก้ไข', incident.correctiveDueYmd || '', correctiveDueYmd);
      pushChange(changes, 'correctiveStatus', 'สถานะการแก้ไข', incident.correctiveStatus || '', nextCorrectiveStatus);
      pushChange(changes, 'recordedDate', 'วันที่บันทึก', incident.recordedDate || '', recordedDate);
      pushChange(changes, 'photos', 'ไฟล์แนบ', attachmentSummary(incident.photos), attachmentSummary(nextPhotos));
      pushChange(changes, 'status', 'สถานะ', statusLabel(incident.status), statusLabel(nextStatus));

      if (changes.length === 0) {
        setEditing(false);
        return;
      }

      const log: SafetyIncidentEditLog = {
        at: Date.now(),
        byUserId: currentUser.id,
        byName: currentUser.displayName || currentUser.email || 'ผู้ใช้',
        changes,
      };
      await updateDoc(
        doc(firestore, 'safety_incidents', incident.id),
        sanitizeFirestorePayload({
          incidentDate,
          workerName: workerName.trim(),
          customerName: customerName.trim(),
          projectName: projectName.trim(),
          description: description.trim(),
          injuryLevel: nearMiss ? '' : injuryLevel,
          stoppedWork: !nearMiss && injuryLevel === 'REST',
          sentToHospital: !nearMiss && injuryLevel === 'HOSPITAL',
          kind: nextKind,
          status: nextStatus,
          investigation: investigation.trim(),
          cause: cause.trim(),
          correctiveAction: correctiveAction.trim(),
          correctiveDueYmd,
          correctiveStatus: nextCorrectiveStatus,
          ...(nextCorrectiveStatus === 'CLOSED'
            ? {
                correctiveClosedAt: incident.correctiveClosedAt || Date.now(),
                correctiveClosedByName: incident.correctiveClosedByName || currentUser.displayName || currentUser.email || '',
              }
            : {}),
          recordedDate: recordedDate || incident.recordedDate || '',
          photos: nextPhotos,
          editLogs: [...(incident.editLogs ?? []), log],
        }),
      );
      if (removed.length > 0) await deleteSafetyPersonPhotos(firebaseApp, removed);
      try {
        await writeAuditLog(firestore, currentUser, {
          actionType: 'UPDATE',
          entityType: 'SafetyIncident',
          entityId: incident.id,
          entityLabel: `${incident.incidentDate} ${incident.workerName || 'รายงานอุบัติเหตุ'}`,
          beforeSummary: changes.map((change) => `${change.label}: ${change.from}`).join(' · '),
          afterSummary: changes.map((change) => `${change.label}: ${change.to}`).join(' · '),
          changedFields: changes.map((change) => change.field),
        });
      } catch {
        /* บันทึกการแก้ไขบนรายงานแล้ว แม้ audit กลางเขียนไม่สำเร็จ */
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
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'แก้ไขรายงานอุบัติเหตุ' : 'รายละเอียดรายงานอุบัติเหตุ'}</DialogTitle>
          <DialogDescription>ดูรายละเอียดก่อนพิมพ์ และบันทึกว่าใครแก้อะไรเมื่อไหร่</DialogDescription>
        </DialogHeader>
        {incident ? (
          <div className="space-y-3 text-sm">
            {editing ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label>วันที่เกิดเหตุ</Label>
                    <Input type="date" value={incidentDate} onChange={(e) => setIncidentDate(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label>วันที่บันทึก</Label>
                    <Input type="date" value={recordedDate} onChange={(e) => setRecordedDate(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label>ชื่อพนักงาน</Label>
                    <Input value={workerName} onChange={(e) => setWorkerName(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label>ชื่อบริษัท</Label>
                    <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>โครงการ</Label>
                  <Input value={projectName} onChange={(e) => setProjectName(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>รายละเอียดสิ่งที่เกิดขึ้น *</Label>
                  <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={!nearMiss}
                      onCheckedChange={(checked) => {
                        if (checked === true) setNearMiss(false);
                      }}
                    />
                    มีผู้บาดเจ็บ
                  </label>
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={nearMiss}
                      onCheckedChange={(checked) => {
                        if (checked === true) {
                          setNearMiss(true);
                          setInjuryLevel(null);
                        }
                      }}
                    />
                    เกือบเกิดอุบัติเหตุ
                  </label>
                </div>
                {nearMiss ? null : (
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {SAFETY_INCIDENT_INJURY_OPTIONS.map((option) => (
                      <label key={option.value} className="flex items-center gap-2">
                        <Checkbox
                          checked={injuryLevel === option.value}
                          onCheckedChange={(checked) => setInjuryLevel(checked === true ? option.value : null)}
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                )}
                <div className="space-y-1">
                  <Label>การสอบสวน *</Label>
                  <Textarea value={investigation} onChange={(e) => setInvestigation(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>สาเหตุ *</Label>
                  <Textarea value={cause} onChange={(e) => setCause(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>มาตรการแก้ไข *</Label>
                  <Textarea value={correctiveAction} onChange={(e) => setCorrectiveAction(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>วันครบกำหนดแก้ไข *</Label>
                  <Input type="date" value={correctiveDueYmd} onChange={(e) => setCorrectiveDueYmd(e.target.value)} />
                </div>
                <label className="flex items-center gap-2">
                  <Checkbox checked={correctiveClosed} onCheckedChange={(checked) => setCorrectiveClosed(checked === true)} />
                  ปิดมาตรการแก้ไขแล้ว
                </label>
                <div className="space-y-2">
                  <Label>ไฟล์แนบ</Label>
                  {keptPhotos.map((photo) => (
                    <div key={photo.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1">
                      <a href={photo.downloadUrl} target="_blank" rel="noreferrer" className="truncate text-primary underline">
                        {isPdfAttachment(photo) ? `ไฟล์เอกสาร · ${photo.fileName}` : photo.fileName}
                      </a>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setKeptPhotos((prev) => prev.filter((item) => item.id !== photo.id))}>
                        เอาออก
                      </Button>
                    </div>
                  ))}
                  <Input
                    type="file"
                    accept={SAFETY_INCIDENT_ATTACHMENT_ACCEPT}
                    multiple
                    onChange={(e) => {
                      const room = MAX_SAFETY_INCIDENT_ATTACHMENTS - keptPhotos.length;
                      const picked = Array.from(e.target.files ?? []).slice(0, Math.max(0, room));
                      const invalid = picked.map((file) => validateSafetyIncidentAttachmentFile(file)).find(Boolean);
                      if (invalid) {
                        setError(invalid);
                        e.target.value = '';
                        return;
                      }
                      setNewFiles(picked);
                    }}
                  />
                  {newFiles.map((file) => (
                    <p key={`${file.name}-${file.size}`} className="text-xs text-muted-foreground">เพิ่มใหม่: {file.name}</p>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p><span className="text-muted-foreground">วันที่เกิดเหตุ</span> {formatStoredDateThaiBE(incident.incidentDate)}</p>
                <p><span className="text-muted-foreground">ชื่อพนักงาน</span> {incident.workerName || 'ไม่ระบุคน'}</p>
                <p><span className="text-muted-foreground">ชื่อบริษัท</span> {incident.customerName || '—'}</p>
                <p><span className="text-muted-foreground">โครงการ</span> {incident.projectName || '—'}</p>
                <p><span className="text-muted-foreground">ประเภท</span> {safetyIncidentKindLabel(incident.kind)}</p>
                <p><span className="text-muted-foreground">ระดับการบาดเจ็บ</span> {safetyIncidentInjuryLabel(incident)}</p>
                <p><span className="text-muted-foreground">สถานะ</span> {statusLabel(incident.status)}</p>
                <p className="whitespace-pre-wrap">{incident.description}</p>
                <p className="whitespace-pre-wrap"><span className="text-muted-foreground">การสอบสวน</span> {incident.investigation || '—'}</p>
                <p className="whitespace-pre-wrap"><span className="text-muted-foreground">สาเหตุ</span> {incident.cause || '—'}</p>
                <p className="whitespace-pre-wrap"><span className="text-muted-foreground">มาตรการแก้ไข</span> {incident.correctiveAction || '—'}</p>
                <p>
                  <span className="text-muted-foreground">วันครบกำหนดแก้ไข</span>{' '}
                  {incident.correctiveDueYmd ? formatStoredDateThaiBE(incident.correctiveDueYmd) : '—'}
                  {incident.correctiveStatus === 'CLOSED' ? ' · ปิดแล้ว' : incident.correctiveStatus === 'OPEN' ? ' · ยังเปิด' : ''}
                </p>
                <p>
                  <span className="text-muted-foreground">วันที่บันทึก</span>{' '}
                  {formatDateTimeThaiBE(incident.recordedAt) || formatStoredDateThaiBE(incident.recordedDate)} · {incident.recordedByName}
                </p>
                {(incident.photos ?? []).length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {incident.photos.map((photo) => (
                      <a key={photo.id} href={photo.downloadUrl} target="_blank" rel="noreferrer" className="text-primary underline">
                        {isPdfAttachment(photo) ? `ไฟล์เอกสาร · ${photo.fileName}` : photo.fileName}
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground">ไม่มีไฟล์แนบ</p>
                )}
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
                      <li key={`${log.at}-${change.field}`}>
                        {change.label}: {change.from} → {change.to}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {error ? <p className="text-destructive">{error}</p> : null}
          </div>
        ) : null}
        <DialogFooter>
          {incident ? (
            <>
              <DocumentPrintLocaleToggle
                printLocale={printLocale}
                setPrintLocale={setPrintLocale}
                showLabel
              />
              <Button type="button" variant="outline" disabled={printing} onClick={() => onPrint(incident)}>
                {printing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Printer className="mr-1 h-4 w-4" />}
                พิมพ์
              </Button>
            </>
          ) : null}
          {editing ? (
            <>
              <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>ยกเลิก</Button>
              <Button type="button" onClick={saveEdit} disabled={saving}>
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
