'use client';

import { useMemo, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { useAppUser } from '@/hooks/use-app-user';
import { useToast } from '@/hooks/use-toast';
import { canApproveSafetyIncident } from '@/lib/safety/access';
import { useCollection, useFirestore, useMemoFirebase } from '@/firebase';
import { addDoc, collection, doc, query, updateDoc, where } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { DailyTimesheet, SafetyHourReset, SafetyIncident } from '@/lib/types';
import { hoursAfterReset, latestResetYmd } from '@/lib/safety/hours';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { SafetyBackButton } from '@/components/safety/safety-back-button';
import { safetyIncidentInjuryLabel, safetyIncidentKindLabel } from '@/lib/safety/incident-injury';
import { isPdfAttachment } from '@/lib/storage/worker-credential-attachment';

function recordedAtMs(): number {
  return Date.now();
}

export default function SafetyApprovalsPage() {
  const { currentUser, isLoading } = useAppUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const incidentQuery = useMemoFirebase(() => (firestore ? collection(firestore, 'safety_incidents') : null), [firestore]);
  const { data: incidents } = useCollection<SafetyIncident>(incidentQuery as never);
  const tsQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'daily_timesheets'), where('workMode', '==', 'OFFSHORE')) : null),
    [firestore],
  );
  const { data: timesheets } = useCollection<DailyTimesheet>(tsQuery as never);
  const resetQuery = useMemoFirebase(() => (firestore ? collection(firestore, 'safety_hour_resets') : null), [firestore]);
  const { data: resets } = useCollection<SafetyHourReset>(resetQuery as never);

  const pending = useMemo(
    () => (incidents ?? []).filter((i) => i.status === 'PENDING_APPROVAL').sort((a, b) => b.recordedAt - a.recordedAt),
    [incidents],
  );
  const decided = useMemo(
    () => (incidents ?? []).filter((i) => i.status === 'APPROVED' || i.status === 'REJECTED').sort((a, b) => (b.approvedAt || 0) - (a.approvedAt || 0)),
    [incidents],
  );

  const approve = async (row: SafetyIncident) => {
    if (!firestore || !currentUser) return;
    setBusyId(row.id);
    try {
      const previousTotalHours = hoursAfterReset(timesheets ?? [], latestResetYmd(resets ?? []));
      const now = recordedAtMs();
      await addDoc(
        collection(firestore, 'safety_hour_resets'),
        sanitizeFirestorePayload({
          incidentId: row.id,
          resetAt: now,
          resetYmd: row.incidentDate,
          previousTotalHours,
          approvedByName: currentUser.displayName || currentUser.email,
        }),
      );
      await updateDoc(
        doc(firestore, 'safety_incidents', row.id),
        sanitizeFirestorePayload({
          status: 'APPROVED',
          hoursBeforeReset: previousTotalHours,
          approvedByUserId: currentUser.id,
          approvedByName: currentUser.displayName || currentUser.email,
          approvedAt: now,
        }),
      );
      toast({ title: 'อนุมัติแล้ว', description: `รีเซ็ตชั่วโมงแล้ว ชั่วโมงก่อนรีเซ็ต ${previousTotalHours}` });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'อนุมัติไม่สำเร็จ', description: e instanceof Error ? e.message : 'ลองใหม่' });
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (row: SafetyIncident) => {
    if (!firestore || !currentUser) return;
    const reason = (rejectReason[row.id] || '').trim();
    if (!reason) {
      toast({ variant: 'destructive', title: 'ใส่เหตุผล', description: 'การไม่อนุมัติต้องมีเหตุผล' });
      return;
    }
    setBusyId(row.id);
    try {
      await updateDoc(
        doc(firestore, 'safety_incidents', row.id),
        sanitizeFirestorePayload({
          status: 'REJECTED',
          rejectReason: reason,
          approvedByUserId: currentUser.id,
          approvedByName: currentUser.displayName || currentUser.email,
          approvedAt: recordedAtMs(),
        }),
      );
      toast({ title: 'ไม่อนุมัติแล้ว', description: 'ชั่วโมงยังไม่ถูกรีเซ็ต' });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'บันทึกไม่สำเร็จ', description: e instanceof Error ? e.message : 'ลองใหม่' });
    } finally {
      setBusyId(null);
    }
  };

  if (isLoading || !currentUser) {
    return <div className="flex min-h-screen items-center justify-center text-muted-foreground">กำลังโหลด…</div>;
  }
  if (!canApproveSafetyIncident(currentUser)) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-8 text-center text-muted-foreground">
          <SafetyBackButton href="/safety" />
          <p>หน้านี้ใช้ได้สำหรับผู้จัดการที่อนุมัติอุบัติเหตุ</p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <SafetyBackButton href="/safety" />
          <h1 className="text-2xl font-bold text-primary">อนุมัติอุบัติเหตุร้ายแรง</h1>
          <p className="text-sm text-muted-foreground">ชั่วโมงที่ไม่มีอุบัติเหตุร้ายแรงจะรีเซ็ตหลังผู้จัดการอนุมัติเท่านั้น</p>
        </div>
        <Card>
          <CardHeader><CardTitle className="text-base">รออนุมัติ</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {pending.length === 0 ? <p className="text-sm text-muted-foreground">ไม่มีรายการรอ</p> : null}
            {pending.map((row) => (
              <div key={row.id} className="space-y-2 rounded-md border p-3 text-sm">
                <div className="font-medium">{row.incidentDate} · {row.workerName || 'ไม่ระบุคน'} · {row.projectName || '—'}</div>
                <div className="text-muted-foreground">{safetyIncidentKindLabel(row.kind)} · {safetyIncidentInjuryLabel(row)}</div>
                <p>{row.description}</p>
                {row.cause ? <p className="text-muted-foreground">สาเหตุ: {row.cause}</p> : null}
                {row.correctiveAction ? <p className="text-muted-foreground">แก้ไข: {row.correctiveAction}</p> : null}
                {(row.photos ?? []).length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {row.photos.map((photo) => (
                      <a key={photo.id} href={photo.downloadUrl} target="_blank" rel="noreferrer" className="text-primary underline">
                        {isPdfAttachment(photo) ? `ไฟล์เอกสาร · ${photo.fileName}` : photo.fileName}
                      </a>
                    ))}
                  </div>
                ) : null}
                <div className="text-muted-foreground">บันทึกโดย {row.recordedByName} · ชั่วโมงก่อนรีเซ็ตตอนบันทึก {row.hoursBeforeReset ?? '—'}</div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={busyId === row.id} onClick={() => approve(row)}>อนุมัติและรีเซ็ตชั่วโมง</Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Input
                    placeholder="เหตุผลที่ไม่อนุมัติ"
                    value={rejectReason[row.id] || ''}
                    onChange={(e) => setRejectReason((prev) => ({ ...prev, [row.id]: e.target.value }))}
                  />
                  <Button type="button" variant="outline" disabled={busyId === row.id} onClick={() => reject(row)}>ไม่อนุมัติ</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">ประวัติการอนุมัติ</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-xs text-muted-foreground">เรียงจากรายการล่าสุดลงไปหารายการเก่าสุด</p>
            {decided.map((row) => (
              <div key={row.id} className="border-b py-2">
                {row.incidentDate} · {row.status === 'APPROVED' ? 'อนุมัติ' : 'ไม่อนุมัติ'} · {row.approvedByName}
                {row.hoursBeforeReset != null ? ` · ชั่วโมงก่อนรีเซ็ต ${row.hoursBeforeReset}` : ''}
                {row.rejectReason ? ` · ${row.rejectReason}` : ''}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
