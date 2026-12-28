'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/app-shell';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Loader2, UserCircle, KeyRound, Clock, ImagePlus, Save, Trash2, ZoomIn, ZoomOut, ChevronLeft, ChevronRight, ChevronUp, ChevronDown } from 'lucide-react';
import { SubjectAttendanceHistory } from '@/components/attendance/subject-attendance-history';
import { SelfLeavePanel } from '@/components/leaves/self-leave-panel';
import { OfficeStaffPayslipHistory } from '@/components/payroll/office-staff-payslip-history';
import { WorkerPayslipHistory } from '@/components/payroll/worker-payslip-history';
import {
  SelfProfileOfficeWhtPrintButton,
  SelfProfileWorkerWhtPrintButton,
} from '@/components/payroll/self-profile-wht-print-button';
import { useFirestore, useCollection, useMemoFirebase, useAuth, useFirebaseApp } from '@/firebase';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  query,
  deleteField,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getEffectiveSimpleRole } from '@/lib/simple-tier-model';
import { sanitizeFirestorePayload } from '@/lib/utils';
import type { OfficeStaff } from '@/lib/types';
import { useAppUser } from '@/hooks/use-app-user';
import { canView } from '@/lib/permissions';
import { fetchLinkedPersonnelForUser } from '@/lib/hr/linked-personnel';
import { isEffectivelyActiveOfficeStaff } from '@/lib/hr/office-staff-active';
import type {
  CashAdvanceRequest,
  OfficePayrollLine,
  PayrollBatchLine,
  PayrollPolicyRecord,
  User,
} from '@/lib/types';
import { HR_OFFICE_ONSHORE_LABOR_POLICY_ID } from '@/lib/payroll/d8/hr-statutory-policy-ids';
import {
  DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT,
  officeOnshoreLaborContextFromPolicy,
  type OfficeOnshoreLaborContext,
} from '@/lib/payroll/office-onshore-labor-policy';
import { formatDateThaiBE, formatDateTimeThaiBE, formatYmdLocalThaiBE } from '@/lib/date-thai';
import { WEEKLY_REST_OPTIONS } from '@/lib/contract-position-rate-extras';
import { generateNextDocumentCode } from '@/lib/services/numbering-service';
import {
  useOfficeStaffPayrollLines,
  useWorkerPayrollLines,
} from '@/lib/payroll/fetch-self-payroll-lines';
import { useToast } from '@/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { compressProfilePhotoCanvas } from '@/lib/profile/compress-profile-photo';
import { uploadUserProfilePhoto } from '@/lib/storage/user-profile-photo';
import { resolveUserSignatureDisplayUrl, uploadUserSignatureImage } from '@/lib/storage/user-signature';

function workerBatchLineLumpWhtBaht(line: PayrollBatchLine): number {
  const br = line.deductionsBreakdown || {};
  const v = Number(br.lump_sum_wht) || 0;
  if (Number.isFinite(v) && v > 0) return v;
  const snap = line.d8Snapshot?.deductions as Record<string, number> | undefined;
  const s = Number(snap?.lump_sum_wht) || 0;
  return Number.isFinite(s) && s > 0 ? s : 0;
}

function workerBatchLinePitBaht(line: PayrollBatchLine): number {
  const br = line.deductionsBreakdown || {};
  const direct =
    Number(br['pit_withholding']) ||
    Number(br['PIT_WITHHOLDING']) ||
    Number(br['pit']) ||
    Number(br['PIT']) ||
    0;
  if (Number.isFinite(direct) && direct > 0) return direct;
  const snapDed = line.d8Snapshot?.deductions as Record<string, number> | undefined;
  if (snapDed && typeof snapDed === 'object') {
    const v =
      Number(snapDed.pit_withholding) ||
      Number(snapDed.PIT_WITHHOLDING) ||
      Number(snapDed.pit) ||
      Number(snapDed.PIT) ||
      0;
    if (Number.isFinite(v) && v > 0) return v;
  }
  return 0;
}

function fmtBahtDisplay(n: number | undefined): string {
  if (n === undefined || n === null || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
}

function payrollBandLabel(b?: OfficeStaff['payrollBand']) {
  if (b === 'EXECUTIVE') return 'ผู้บริหาร (Executive payroll)';
  if (b === 'OFFICE') return 'พนักงานสำนักงาน (Office payroll)';
  return '—';
}

function salaryTypeLabel(t?: OfficeStaff['salaryType']) {
  if (t === 'MONTHLY') return 'รายเดือน (MONTHLY)';
  if (t === 'DAILY') return 'รายวัน (DAILY)';
  return '—';
}

function employmentTypeLabel(t?: OfficeStaff['employmentType']) {
  if (t === 'FULL_TIME') return 'ประจำ (FULL_TIME)';
  if (t === 'PART_TIME') return 'พาร์ทไทม์ (PART_TIME)';
  if (t === 'CONTRACT') return 'สัญญาจ้าง (CONTRACT)';
  return '—';
}

const PHOTO_FRAME = 160;
const SIGN_W = 245;
const SIGN_H = Math.round(SIGN_W * (15 / 35));

export function ProfilePhotoEditor({
  photoUrl,
  letter,
  busy,
  onSave,
  onDelete,
  retainDraft = false,
  frameSize = PHOTO_FRAME,
  shape = 'square',
}: {
  photoUrl?: string;
  letter: string;
  busy: boolean;
  onSave: (blob: Blob) => Promise<void>;
  onDelete: () => void;
  /** Keep the arranged picture on screen. The parent dialog saves it later. */
  retainDraft?: boolean;
  /** Side length of the crop frame. Default is the full editor size. */
  frameSize?: number;
  shape?: 'square' | 'circle';
}) {
  const frame = frameSize;
  const fileRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [draftUrl, setDraftUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [ox, setOx] = useState(0);
  const [oy, setOy] = useState(0);

  useEffect(() => {
    return () => {
      if (draftUrl) URL.revokeObjectURL(draftUrl);
    };
  }, [draftUrl]);

  const place = () => {
    if (!natural) return null;
    const cover = Math.max(frame / natural.w, frame / natural.h);
    const w = natural.w * cover * zoom;
    const h = natural.h * cover * zoom;
    const maxX = Math.max(0, (w - frame) / 2);
    const maxY = Math.max(0, (h - frame) / 2);
    const cx = Math.min(maxX, Math.max(-maxX, ox));
    const cy = Math.min(maxY, Math.max(-maxY, oy));
    return { w, h, left: (frame - w) / 2 + cx, top: (frame - h) / 2 + cy };
  };

  const laid = draftUrl ? place() : null;

  const nudge = (dx: number, dy: number) => {
    setOx((v) => v + dx);
    setOy((v) => v + dy);
  };

  const cropBlob = async () => {
    const box = place();
    if (!draftUrl || !box) throw new Error('ยังไม่ได้เลือกรูป');
    const img = new Image();
    img.src = draftUrl;
    await img.decode();
    const out = 512;
    const scale = out / frame;
    const canvas = document.createElement('canvas');
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ไม่สามารถตัดรูปได้');
    ctx.drawImage(img, box.left * scale, box.top * scale, box.w * scale, box.h * scale);
    return compressProfilePhotoCanvas(canvas);
  };

  return (
    <div className="flex w-fit flex-col items-center gap-2">
      <div
        className={`relative overflow-hidden border border-[#cbd5e1] bg-[#10233f] shadow-sm ${shape === 'circle' ? 'rounded-full' : 'rounded-md'}`}
        style={{ width: frame, height: frame, touchAction: 'none' }}
        onPointerDown={(e) => {
          if (!draftUrl) return;
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, ox, oy };
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag) return;
          setOx(drag.ox + (e.clientX - drag.x));
          setOy(drag.oy + (e.clientY - drag.y));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
      >
        {draftUrl ? (
          <>
            <img
              src={draftUrl}
              alt=""
              draggable={false}
              className="absolute max-w-none select-none"
              style={
                laid
                  ? { width: laid.w, height: laid.h, left: laid.left, top: laid.top }
                  : { width: '100%', height: '100%', objectFit: 'cover' }
              }
              onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            />
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/70" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/70" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/70" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/70" />
            </div>
          </>
        ) : photoUrl ? (
          <img src={photoUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <span className={`flex h-full w-full items-center justify-center font-black text-white ${frame < 100 ? 'text-xl' : 'text-4xl'}`}>{letter}</span>
        )}
        {busy ? (
          <span className="absolute inset-0 flex items-center justify-center bg-black/40">
            <Loader2 className="h-6 w-6 animate-spin text-white" />
          </span>
        ) : null}
      </div>
      {draftUrl ? (
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="เล็กลง" onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.1) * 10) / 10))}>
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ใหญ่ขึ้น" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 10) / 10))}>
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ซ้าย" onClick={() => nudge(-12, 0)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ขวา" onClick={() => nudge(12, 0)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ขึ้น" onClick={() => nudge(0, -12)}>
            <ChevronUp className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ลง" onClick={() => nudge(0, 12)}>
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : null}
      <div className="flex items-center gap-1">
        <Button type="button" size="icon" variant="outline" className="h-8 w-8" title="อัปโหลดรูป" disabled={busy} onClick={() => fileRef.current?.click()}>
          <ImagePlus className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          className="h-8 w-8"
          title="บันทึก"
          disabled={busy || !draftUrl}
          onClick={() => {
            void (async () => {
              try {
                const blob = await cropBlob();
                await onSave(blob);
                if (!retainDraft) {
                  setDraftUrl((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return null;
                  });
                  setNatural(null);
                  setZoom(1);
                  setOx(0);
                  setOy(0);
                }
              } catch (e: unknown) {
                console.error(e);
              }
            })();
          }}
        >
          <Save className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="h-8 w-8 text-destructive hover:text-destructive"
          title="ลบรูป"
          disabled={busy || (!photoUrl && !draftUrl)}
          onClick={() => {
            setDraftUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return null;
            });
            setNatural(null);
            setZoom(1);
            setOx(0);
            setOy(0);
            if (photoUrl || retainDraft) onDelete();
          }}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || !file.type.startsWith('image/')) return;
          setZoom(1);
          setOx(0);
          setOy(0);
          setDraftUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(file);
          });
        }}
      />
    </div>
  );
}

function ProfileSignatureEditor({
  userId,
  storedUrl,
  busy,
  onSave,
  onDelete,
}: {
  userId: string;
  storedUrl?: string;
  busy: boolean;
  onSave: (blob: Blob) => Promise<void>;
  onDelete: () => void;
}) {
  const firebaseApp = useFirebaseApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [displayUrl, setDisplayUrl] = useState<string | null>(null);
  const [draftUrl, setDraftUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [ox, setOx] = useState(0);
  const [oy, setOy] = useState(0);

  useEffect(() => {
    return () => {
      if (draftUrl) URL.revokeObjectURL(draftUrl);
    };
  }, [draftUrl]);

  useEffect(() => {
    if (!storedUrl) {
      setDisplayUrl(null);
      return;
    }
    let cancel = false;
    void resolveUserSignatureDisplayUrl(firebaseApp, userId, storedUrl).then((url) => {
      if (!cancel) setDisplayUrl(url || null);
    });
    return () => {
      cancel = true;
    };
  }, [firebaseApp, userId, storedUrl]);

  const place = () => {
    if (!natural) return null;
    const fit = SIGN_W / natural.w;
    const w = natural.w * fit * zoom;
    const h = natural.h * fit * zoom;
    return { w, h, left: ox, top: (SIGN_H - natural.h * fit) / 2 + oy };
  };

  const laid = draftUrl ? place() : null;

  const nudge = (dx: number, dy: number) => {
    setOx((v) => v + dx);
    setOy((v) => v + dy);
  };

  const cropBlob = async () => {
    const box = place();
    if (!draftUrl || !box) throw new Error('ยังไม่ได้เลือกลายเซ็น');
    const img = new Image();
    img.src = draftUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 700;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ไม่สามารถจัดลายเซ็นได้');
    const scale = 700 / SIGN_W;
    ctx.clearRect(0, 0, 700, 300);
    ctx.drawImage(img, box.left * scale, box.top * scale, box.w * scale, box.h * scale);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('ไม่สามารถบันทึกลายเซ็นได้');
    return blob;
  };

  return (
    <div className="flex w-fit flex-col items-center gap-2">
      <p className="text-xs font-medium text-muted-foreground">ลายเซ็น</p>
      <div
        className="relative overflow-hidden rounded-md border-2 border-dashed border-primary/40 bg-white"
        style={{ width: SIGN_W, height: SIGN_H, touchAction: 'none' }}
        onPointerDown={(e) => {
          if (!draftUrl) return;
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, ox, oy };
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag) return;
          setOx(drag.ox + (e.clientX - drag.x));
          setOy(drag.oy + (e.clientY - drag.y));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
      >
        {draftUrl ? (
          <img
            src={draftUrl}
            alt=""
            draggable={false}
            className="absolute max-w-none select-none"
            style={
              laid
                ? { width: laid.w, height: laid.h, left: laid.left, top: laid.top }
                : undefined
            }
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          />
        ) : displayUrl ? (
          <img src={displayUrl} alt="ลายเซ็น" className="h-full w-full object-contain" />
        ) : (
          <span className="flex h-full items-center justify-center px-3 text-center text-xs text-muted-foreground">
            {storedUrl ? 'กำลังโหลดลายเซ็น…' : 'ยังไม่มีลายเซ็น'}
          </span>
        )}
        {busy ? (
          <span className="absolute inset-0 flex items-center justify-center bg-white/70">
            <Loader2 className="h-5 w-5 animate-spin" />
          </span>
        ) : null}
      </div>
      {draftUrl ? (
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="เล็กลง" onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.1) * 10) / 10))}>
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ใหญ่ขึ้น" onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 10) / 10))}>
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ซ้าย" onClick={() => nudge(-12, 0)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ขวา" onClick={() => nudge(12, 0)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ขึ้น" onClick={() => nudge(0, -8)}>
            <ChevronUp className="h-3.5 w-3.5" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-7 w-7" title="ลง" onClick={() => nudge(0, 8)}>
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : null}
      <div className="flex items-center gap-1">
        <Button type="button" size="icon" variant="outline" className="h-8 w-8" title="เลือกไฟล์ลายเซ็น" disabled={busy} onClick={() => fileRef.current?.click()}>
          <ImagePlus className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          className="h-8 w-8"
          title="บันทึกลายเซ็น"
          disabled={busy || !draftUrl}
          onClick={() => {
            void (async () => {
              try {
                const blob = await cropBlob();
                await onSave(blob);
                setDraftUrl((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return null;
                });
                setNatural(null);
                setZoom(1);
                setOx(0);
                setOy(0);
              } catch (e: unknown) {
                console.error(e);
              }
            })();
          }}
        >
          <Save className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="h-8 w-8 text-destructive hover:text-destructive"
          title="ลบลายเซ็น"
          disabled={busy || (!storedUrl && !draftUrl)}
          onClick={() => {
            setDraftUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return null;
            });
            setNatural(null);
            setZoom(1);
            setOx(0);
            setOy(0);
            if (storedUrl) onDelete();
          }}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || !file.type.startsWith('image/')) return;
          setZoom(1);
          setOx(0);
          setOy(0);
          setNatural(null);
          setDraftUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(file);
          });
        }}
      />
    </div>
  );
}

function ssStatusLabel(s?: OfficeStaff['socialSecurityStatus']) {
  if (s === 'ENROLLED') return 'รับประกันสังคม';
  if (s === 'EXEMPT') return 'ไม่รับประกันสังคม / ยกเว้น';
  return '—';
}

export default function MyProfilePage() {
  const router = useRouter();
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const auth = useAuth();
  const { toast } = useToast();
  const { currentUser, isLoading: userLoading } = useAppUser();

  const ok = useMemo(() => !!currentUser && canView(currentUser, 'employee_self_profile'), [currentUser]);

  const [linkedLoad, setLinkedLoad] = useState(true);
  const [linked, setLinked] = useState<Awaited<ReturnType<typeof fetchLinkedPersonnelForUser>>>(null);

  const loadLinked = useCallback(async () => {
    if (!firestore || !currentUser?.id) {
      setLinked(null);
      setLinkedLoad(false);
      return;
    }
    setLinkedLoad(true);
    try {
      const r = await fetchLinkedPersonnelForUser(firestore, currentUser.id);
      setLinked(r);
    } catch (e: unknown) {
      console.error('[my-profile] linked personnel', e);
      setLinked(null);
      toast({
        variant: 'destructive',
        title: 'โหลดการผูกทะเบียนไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setLinkedLoad(false);
    }
  }, [firestore, currentUser?.id, toast]);

  useEffect(() => {
    void loadLinked();
  }, [loadLinked]);

  useEffect(() => {
    if (linked?.kind !== 'office_staff') return;
    const r = linked.record;
    setOfficeForm({
      fullName: r.fullName ?? '',
      nickname: r.nickname ?? '',
      phone: r.phone ?? '',
      nationalId: r.nationalId ?? '',
      address: r.address ?? '',
      emergencyContactName: r.emergencyContactName ?? '',
      emergencyContactRelation: r.emergencyContactRelation ?? '',
      emergencyContactPhone: r.emergencyContactPhone ?? '',
    });
  }, [linked]);

  const canSelfEditOfficeStaffProfile = useMemo(
    () => linked?.kind === 'office_staff' && getEffectiveSimpleRole(currentUser) === 'employee_self',
    [linked, currentUser],
  );

  const saveOfficePersonal = async () => {
    if (!firestore || !currentUser || linked?.kind !== 'office_staff') return;
    if (!canSelfEditOfficeStaffProfile) {
      toast({ variant: 'destructive', title: 'ไม่มีสิทธิ์แก้ไขทะเบียนนี้' });
      return;
    }
    setOfficePersonalBusy(true);
    try {
      const now = Date.now();
      await updateDoc(
        doc(firestore, 'office_staff', linked.record.id),
        sanitizeFirestorePayload({
          ...officeForm,
          updatedAt: now,
          updatedBy: currentUser.displayName || currentUser.email || currentUser.id,
        } as Partial<OfficeStaff>),
      );
      toast({ title: 'บันทึกข้อมูลส่วนตัวแล้ว' });
      void loadLinked();
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'บันทึกไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setOfficePersonalBusy(false);
    }
  };

  const myAdvancesQ = useMemoFirebase(() => {
    if (!firestore || !currentUser?.id) return null;
    return query(collection(firestore, 'cash_advance_requests'), where('subjectLinkedUserId', '==', currentUser.id));
  }, [firestore, currentUser?.id]);

  const { data: myAdvances, isLoading: advLoading } = useCollection<CashAdvanceRequest>(myAdvancesQ as any);

  const [advAmount, setAdvAmount] = useState('');
  const [advReason, setAdvReason] = useState('');
  const [advBusy, setAdvBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [officePersonalBusy, setOfficePersonalBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [signatureBusy, setSignatureBusy] = useState(false);

  const saveProfilePhoto = async (blob: Blob) => {
    if (!firestore || !currentUser) return;
    setPhotoBusy(true);
    try {
      const url = await uploadUserProfilePhoto(firebaseApp, currentUser.id, blob);
      await updateDoc(doc(firestore, 'users', currentUser.id), {
        profilePhotoUrl: url,
        updatedAt: Date.now(),
      });
      toast({ title: 'บันทึกรูปโปรไฟล์แล้ว', description: `ขนาดไฟล์ ${(blob.size / 1024).toFixed(0)} KB` });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'อัปโหลดรูปไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
      throw e;
    } finally {
      setPhotoBusy(false);
    }
  };

  const saveSignature = async (blob: Blob) => {
    if (!firestore || !currentUser) return;
    setSignatureBusy(true);
    try {
      const url = await uploadUserSignatureImage(firebaseApp, currentUser.id, blob);
      await updateDoc(doc(firestore, 'users', currentUser.id), {
        signatureImageUrl: url,
        updatedAt: Date.now(),
      });
      toast({ title: 'บันทึกลายเซ็นแล้ว' });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'บันทึกลายเซ็นไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
      throw e;
    } finally {
      setSignatureBusy(false);
    }
  };

  const deleteSignature = async () => {
    if (!firestore || !currentUser) return;
    setSignatureBusy(true);
    try {
      await updateDoc(doc(firestore, 'users', currentUser.id), {
        signatureImageUrl: deleteField(),
        updatedAt: Date.now(),
      });
      toast({ title: 'ลบลายเซ็นแล้ว' });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ลบลายเซ็นไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSignatureBusy(false);
    }
  };

  const deleteProfilePhoto = async () => {
    if (!firestore || !currentUser) return;
    setPhotoBusy(true);
    try {
      await updateDoc(doc(firestore, 'users', currentUser.id), {
        profilePhotoUrl: deleteField(),
        updatedAt: Date.now(),
      });
      toast({ title: 'ลบรูปโปรไฟล์แล้ว' });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ลบรูปไม่สำเร็จ',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setPhotoBusy(false);
    }
  };
  const [officeForm, setOfficeForm] = useState({
    fullName: '',
    nickname: '',
    phone: '',
    nationalId: '',
    address: '',
    emergencyContactName: '',
    emergencyContactRelation: '',
    emergencyContactPhone: '',
  });

  const [companyHolidayView, setCompanyHolidayView] = useState<OfficeOnshoreLaborContext | null>(null);
  const [companyHolidayLoad, setCompanyHolidayLoad] = useState(false);
  const [holidayYear, setHolidayYear] = useState(() => String(new Date().getFullYear()));

  useEffect(() => {
    if (!firestore || !linked) {
      setCompanyHolidayView(null);
      return;
    }
    setCompanyHolidayLoad(true);
    void (async () => {
      try {
        const snap = await getDoc(doc(firestore, 'payroll_policies', HR_OFFICE_ONSHORE_LABOR_POLICY_ID));
        const rec = snap.exists()
          ? ({ id: snap.id, ...(snap.data() as Omit<PayrollPolicyRecord, 'id'>) } as PayrollPolicyRecord)
          : null;
        setCompanyHolidayView(
          rec ? officeOnshoreLaborContextFromPolicy(rec) : { ...DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT, calendarHolidays: [] },
        );
      } catch {
        setCompanyHolidayView({ ...DEFAULT_OFFICE_ONSHORE_LABOR_CONTEXT, calendarHolidays: [] });
      } finally {
        setCompanyHolidayLoad(false);
      }
    })();
  }, [firestore, linked]);

  const holidayYearOptions = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear()), holidayYear]);
    for (const holiday of companyHolidayView?.calendarHolidays ?? []) {
      const year = String(holiday.date || '').slice(0, 4);
      if (/^\d{4}$/.test(year)) years.add(year);
    }
    return [...years].sort((a, b) => Number(b) - Number(a));
  }, [companyHolidayView, holidayYear]);

  const holidaysInSelectedYear = useMemo(() => {
    return (companyHolidayView?.calendarHolidays ?? [])
      .filter((holiday) => String(holiday.date || '').startsWith(`${holidayYear}-`))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [companyHolidayView, holidayYear]);

  const officeSelfPayrollEnabled = linked?.kind === 'office_staff';

  const officePayrollLinesHook = useOfficeStaffPayrollLines(
    firestore,
    linked?.kind === 'office_staff' ? linked.record.id : null,
    !!linked && linked.kind === 'office_staff' && officeSelfPayrollEnabled,
    {
      linkedUserId: currentUser?.id,
      payrollLineRefs: linked?.kind === 'office_staff' ? linked.record.payrollLineRefs : undefined,
      staffCode: linked?.kind === 'office_staff' ? linked.record.staffCode : undefined,
      autoSyncWhenEmpty: true,
    },
  );
  const workerPayrollLinesHook = useWorkerPayrollLines(
    firestore,
    linked?.kind === 'worker' ? linked.record.id : null,
    !!linked && linked.kind === 'worker',
    { linkedUserId: currentUser?.id },
  );

  const myPayrollLinesLoading =
    linked?.kind === 'office_staff'
      ? officePayrollLinesHook.isLoading
      : linked?.kind === 'worker'
        ? workerPayrollLinesHook.isLoading
        : false;

  const myPayrollLines = useMemo((): (OfficePayrollLine | PayrollBatchLine)[] => {
    if (linked?.kind === 'office_staff') return officePayrollLinesHook.lines ?? [];
    if (linked?.kind === 'worker') return workerPayrollLinesHook.lines ?? [];
    return [];
  }, [linked, officePayrollLinesHook.lines, workerPayrollLinesHook.lines]);

  const myPayrollLinesError =
    linked?.kind === 'office_staff'
      ? officePayrollLinesHook.error
      : linked?.kind === 'worker'
        ? workerPayrollLinesHook.error
        : null;

  const myPayrollLinesSyncHint =
    linked?.kind === 'office_staff' ? officePayrollLinesHook.syncHint : null;

  const reloadMyPayrollLines =
    linked?.kind === 'office_staff'
      ? officePayrollLinesHook.reload
      : linked?.kind === 'worker'
        ? workerPayrollLinesHook.reload
        : undefined;

  const handleChangePassword = async () => {
    const u = auth.currentUser;
    const email = currentUser?.email?.trim();
    if (!u || !email) {
      toast({ variant: 'destructive', title: 'ไม่พบบัญชีอีเมล/รหัสผ่านสำหรับเปลี่ยนรหัส' });
      return;
    }
    if (newPassword.length < 6) {
      toast({
        variant: 'destructive',
        title: 'รหัสใหม่สั้นเกินไป',
        description: 'Firebase กำหนดอย่างน้อย 6 ตัวอักษร',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ variant: 'destructive', title: 'ยืนยันรหัสผ่านไม่ตรงกัน' });
      return;
    }
    setPasswordBusy(true);
    try {
      const cred = EmailAuthProvider.credential(email, currentPassword);
      await reauthenticateWithCredential(u, cred);
      await updatePassword(u, newPassword);
      toast({ title: 'เปลี่ยนรหัสผ่านแล้ว' });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({
        variant: 'destructive',
        title: 'เปลี่ยนรหัสไม่สำเร็จ',
        description: msg.includes('auth/wrong-password')
          ? 'รหัสผ่านปัจจุบันไม่ถูกต้อง'
          : msg,
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const submitOwnAdvance = async () => {
    if (!firestore || !currentUser || !linked) {
      toast({ variant: 'destructive', title: 'ยังไม่มีทะเบียนผูกบัญชี — ติดต่อ HR' });
      return;
    }
    if (linked.kind === 'executive_staff') {
      toast({ variant: 'destructive', title: 'ผู้บริหารยังไม่เปิดคำขอเบิกจากหน้านี้' });
      return;
    }
    const amt = Number(advAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast({ variant: 'destructive', title: 'จำนวนเงินไม่ถูกต้อง' });
      return;
    }
    setAdvBusy(true);
    try {
      const { code: requestNo } = await generateNextDocumentCode(firestore, 'cash_advance', {
        actor: currentUser.displayName,
      });
      const now = Date.now();
      const base = {
        requestNo,
        origin: 'employee' as const,
        status: 'PENDING_PAYROLL_REVIEW' as const,
        subjectLinkedUserId: currentUser.id,
        amountBaht: amt,
        reason: advReason.trim() || '-',
        createdAt: now,
        createdByUid: currentUser.id,
        createdByName: currentUser.displayName || currentUser.email,
        updatedAt: now,
      };
      const row =
        linked.kind === 'worker'
          ? {
              ...base,
              subjectType: 'worker' as const,
              workerId: linked.record.id,
              subjectNameSnapshot: `${linked.record.firstName} ${linked.record.lastName} (${linked.record.workerCode})`,
            }
          : {
              ...base,
              subjectType: 'office_staff' as const,
              officeStaffId: linked.record.id,
              subjectNameSnapshot: `${linked.record.fullName} (${linked.record.staffCode})`,
            };
      const ref = await addDoc(collection(firestore, 'cash_advance_requests'), row);
      toast({ title: 'ส่งคำขอแล้ว', description: 'รอฝ่าย Payroll ตรวจสอบ' });
      setAdvAmount('');
      setAdvReason('');
      router.push(`/hr/cash-advances/${ref.id}`);
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'ไม่สำเร็จ', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setAdvBusy(false);
    }
  };

  const confirmOfficeAdvance = async (docId: string) => {
    if (!firestore) return;
    setAdvBusy(true);
    try {
      await updateDoc(doc(firestore, 'cash_advance_requests', docId), {
        status: 'PENDING_PAYROLL_REVIEW',
        subjectConfirmedAt: Date.now(),
        updatedAt: Date.now(),
      });
      toast({ title: 'ยืนยันแล้ว' });
      void loadLinked();
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'ไม่สำเร็จ', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setAdvBusy(false);
    }
  };

  if (userLoading || !currentUser) return null;

  if (!ok) {
    return (
      <AppShell user={currentUser as User} onLogout={() => {}}>
        <div className="max-w-lg mx-auto py-16 text-center text-muted-foreground">ไม่มีสิทธิ์เข้าเมนูนี้</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="max-w-6xl mx-auto space-y-6 px-1 sm:px-0">
        <div className="flex items-center gap-3">
          <UserCircle className="h-10 w-10 text-primary shrink-0" />
          <div>
            <h1 className="text-2xl font-bold text-primary">My Profile</h1>
            <p className="text-sm text-muted-foreground">
              ข้อมูลส่วนตัวและแบบฟอร์มที่เกี่ยวข้อง — เชื่อมจากทะเบียนที่ผูก <code className="text-xs">linkedUserId</code> กับบัญชีของคุณ
            </p>
          </div>
        </div>

        {linkedLoad ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : !linked ? (
          <Card className="border-amber-300 bg-amber-50/50">
            <CardHeader>
              <CardTitle className="text-base text-amber-900">ยังไม่พบการผูกทะเบียน</CardTitle>
              <CardDescription className="text-amber-800">
                ให้ HR ตั้งค่า <strong>linkedUserId</strong> ในแฟ้มพนักงานออฟฟิศ ลูกจ้าง หรือผู้บริหารให้ตรงกับ UID บัญชีนี้
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <Tabs defaultValue="personal" className="w-full">
            <TabsList className="flex w-full flex-wrap h-auto justify-start gap-1 p-1">
              <TabsTrigger value="attendance" className="gap-1 text-xs sm:text-sm shrink-0">
                <Clock className="h-3.5 w-3.5 opacity-80" /> ประวัติการลงเวลา
              </TabsTrigger>
              <TabsTrigger value="personal" className="text-xs sm:text-sm shrink-0">
                ข้อมูลส่วนตัว
              </TabsTrigger>
              <TabsTrigger value="holidays" className="text-xs sm:text-sm shrink-0">
                วันหยุดบริษัท
              </TabsTrigger>
              <TabsTrigger value="payslips" className="text-xs sm:text-sm shrink-0">
                สลิปเงินเดือน
              </TabsTrigger>
              <TabsTrigger value="wht" className="text-xs sm:text-sm shrink-0">
                ใบหัก ณ ที่จ่าย
              </TabsTrigger>
              <TabsTrigger value="leave" className="text-xs sm:text-sm shrink-0">
                การลา
              </TabsTrigger>
              <TabsTrigger value="advances" className="text-xs sm:text-sm shrink-0">
                เบิกล่วงหน้า
              </TabsTrigger>
              <TabsTrigger value="password" className="gap-1 text-xs sm:text-sm shrink-0">
                <KeyRound className="h-3.5 w-3.5 opacity-80" /> เปลี่ยนรหัสผ่าน
              </TabsTrigger>
            </TabsList>

            <TabsContent value="attendance" className="mt-4">
              {linked.kind === 'executive_staff' ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">ประวัติการลงเวลา</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ทะเบียนผู้บริหารไม่ได้เก็บประวัติลงเวลา
                  </CardContent>
                </Card>
              ) : firestore ? (
                <SubjectAttendanceHistory
                  firestore={firestore}
                  subjectType={linked.kind === 'worker' ? 'worker' : 'office_staff'}
                  subjectId={linked.record.id}
                  title="ประวัติการลงเวลา"
                  staff={linked.kind === 'office_staff' ? linked.record : null}
                />
              ) : (
                <Card>
                  <CardContent className="py-8 text-center text-sm text-muted-foreground">
                    ยังไม่เชื่อมต่อ Firestore — โหลดประวัติไม่ได้
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="personal" className="mt-4">
              <Card>
                <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
                  <div className="min-w-0 space-y-1">
                    <CardTitle className="text-base">
                      {linked.kind === 'worker'
                        ? 'ลูกจ้าง'
                        : linked.kind === 'executive_staff'
                          ? 'ผู้บริหาร'
                          : 'พนักงานออฟฟิศ'}
                    </CardTitle>
                    {linked.kind === 'executive_staff' ? (
                      <p className="text-xs text-muted-foreground">
                        ดูข้อมูลทะเบียนผู้บริหารที่ผูกกับบัญชีนี้ — แก้ไขที่เมนูบัญชี
                      </p>
                    ) : null}
                  </div>
                  <div className="ml-auto flex shrink-0 items-start gap-4">
                    <ProfileSignatureEditor
                      userId={currentUser.id}
                      storedUrl={currentUser.signatureImageUrl}
                      busy={signatureBusy}
                      onSave={saveSignature}
                      onDelete={deleteSignature}
                    />
                    <ProfilePhotoEditor
                      photoUrl={currentUser.profilePhotoUrl}
                      letter={(
                        currentUser.displayName ||
                        (linked.kind === 'worker'
                          ? `${linked.record.firstName} ${linked.record.lastName}`.trim()
                          : linked.record.fullName) ||
                        '?'
                      ).charAt(0)}
                      busy={photoBusy}
                      onSave={saveProfilePhoto}
                      onDelete={deleteProfilePhoto}
                    />
                  </div>
                </CardHeader>
                <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
                  {linked.kind === 'worker' ? (
                    <>
                      <p>
                        <span className="text-muted-foreground">ชื่อ</span>
                        <br />
                        {linked.record.firstName} {linked.record.lastName}
                      </p>
                      <p>
                        <span className="text-muted-foreground">รหัส</span>
                        <br />
                        {linked.record.workerCode}
                      </p>
                      <p>
                        <span className="text-muted-foreground">โทรศัพท์</span>
                        <br />
                        {linked.record.contactPhone}
                      </p>
                      <p>
                        <span className="text-muted-foreground">อีเมล</span>
                        <br />
                        {linked.record.email || '—'}
                      </p>
                      <p className="sm:col-span-2">
                        <span className="text-muted-foreground">ที่อยู่</span>
                        <br />
                        {linked.record.address || '—'}
                      </p>
                      <p>
                        <span className="text-muted-foreground">เลขบัตรประชาชน</span>
                        <br />
                        {linked.record.thaiNationalId}
                      </p>
                      <p>
                        <span className="text-muted-foreground">โรงพยาบาล สปส.</span>
                        <br />
                        {linked.record.socialSecurityHospital || '—'}
                      </p>
                      <div className="sm:col-span-2 rounded-lg border bg-muted/25 p-4 space-y-3">
                        <div>
                          <p className="text-sm font-semibold text-foreground">บัญชีธนาคารสำหรับโอนเงิน</p>
                          <p className="text-xs text-muted-foreground mt-1">
                            แก้ไขไม่ได้ — ติดต่อแผนก HR เพื่อแก้ไขข้อมูลการเงินและบัญชี
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label>ชื่อธนาคาร</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.bankName ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                              placeholder="—"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>ชื่อบัญชี</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.bankAccountName ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                              placeholder="—"
                            />
                          </div>
                          <div className="space-y-2 sm:col-span-2">
                            <Label>เลขที่บัญชี</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.bankAccountNumber ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100 font-mono"
                              placeholder="—"
                            />
                          </div>
                        </div>
                      </div>
                    </>
                  ) : linked.kind === 'executive_staff' ? (
                    <div className="sm:col-span-2 w-full">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="space-y-2">
                          <Label>ชื่อ-นามสกุล</Label>
                          <Input readOnly disabled value={linked.record.fullName} className="bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                        <div className="space-y-2">
                          <Label>รหัส</Label>
                          <Input readOnly disabled value={linked.record.staffCode} className="bg-muted/80 cursor-not-allowed opacity-100 font-mono" />
                        </div>
                        <div className="space-y-2">
                          <Label>สถานะ</Label>
                          <Input readOnly disabled value={linked.record.status} className="bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                        <div className="space-y-2">
                          <Label>แผนก</Label>
                          <Input readOnly disabled value={linked.record.department} className="bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                        <div className="space-y-2">
                          <Label>ตำแหน่ง</Label>
                          <Input readOnly disabled value={linked.record.positionTitle} className="bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                        <div className="space-y-2">
                          <Label>ประเภทการจ้าง</Label>
                          <Input readOnly disabled value={employmentTypeLabel(linked.record.employmentType)} className="bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                        <div className="space-y-2">
                          <Label>รูปแบบเงินเดือน</Label>
                          <Input readOnly disabled value={salaryTypeLabel(linked.record.salaryType)} className="bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                        <div className="space-y-2">
                          <Label>เงินเดือน (บาท/เดือน)</Label>
                          <Input readOnly disabled value={fmtBahtDisplay(linked.record.monthlySalary)} className="bg-muted/80 cursor-not-allowed opacity-100 font-mono text-right" />
                        </div>
                        <div className="space-y-2">
                          <Label>เลขบัตรประชาชน</Label>
                          <Input readOnly disabled value={linked.record.nationalId ?? ''} className="bg-muted/80 cursor-not-allowed opacity-100 font-mono" placeholder="—" />
                        </div>
                        <div className="space-y-2">
                          <Label>เลขผู้เสียภาษี</Label>
                          <Input readOnly disabled value={linked.record.taxId ?? ''} className="bg-muted/80 cursor-not-allowed opacity-100 font-mono" placeholder="—" />
                        </div>
                        <div className="space-y-2">
                          <Label>ชื่อธนาคาร</Label>
                          <Input readOnly disabled value={linked.record.bankName ?? ''} className="bg-muted/80 cursor-not-allowed opacity-100" placeholder="—" />
                        </div>
                        <div className="space-y-2">
                          <Label>เลขที่บัญชี</Label>
                          <Input readOnly disabled value={linked.record.bankAccountNumber ?? ''} className="bg-muted/80 cursor-not-allowed opacity-100 font-mono" placeholder="—" />
                        </div>
                        <div className="space-y-2 sm:col-span-3">
                          <Label>ที่อยู่</Label>
                          <Textarea readOnly disabled value={linked.record.address ?? ''} className="min-h-[88px] bg-muted/80 cursor-not-allowed opacity-100" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="sm:col-span-2 space-y-4 w-full">
                      {canSelfEditOfficeStaffProfile ? (
                        <p className="text-xs text-muted-foreground rounded-md border bg-muted/40 px-3 py-2">
                          แก้ไขและบันทึกได้เฉพาะข้อมูลส่วนตัวในช่องด้านล่าง — ข้อมูลการเงิน ภาษี ประกันสังคม และบัญชีธนาคารเป็นการดูอย่างเดียว
                          หากต้องการแก้ไขให้ติดต่อแผนก HR
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          ดูข้อมูลทะเบียนพนักงานออฟฟิศ — แก้ไขส่วนตัวได้เมื่อบัญชีของคุณเป็นประเภทพนักงาน (employee_self) และ HR ผูกบัญชีแล้ว
                        </p>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-2 sm:col-span-2">
                          <Label>ชื่อ-นามสกุล</Label>
                          <Input
                            value={officeForm.fullName}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, fullName: e.target.value }))}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>ชื่อเล่น</Label>
                          <Input
                            value={officeForm.nickname}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, nickname: e.target.value }))}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>โทรศัพท์</Label>
                          <Input
                            value={officeForm.phone}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, phone: e.target.value }))}
                            inputMode="tel"
                          />
                        </div>
                        <div className="space-y-2 sm:col-span-2">
                          <Label>เลขบัตรประชาชน</Label>
                          <Input
                            value={officeForm.nationalId}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, nationalId: e.target.value }))}
                            className="font-mono"
                          />
                        </div>
                        <div className="space-y-2 sm:col-span-2">
                          <Label>ที่อยู่</Label>
                          <Textarea
                            value={officeForm.address}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, address: e.target.value }))}
                            className="min-h-[88px]"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>ผู้ติดต่อฉุกเฉิน — ชื่อ</Label>
                          <Input
                            value={officeForm.emergencyContactName}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, emergencyContactName: e.target.value }))}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>ความสัมพันธ์</Label>
                          <Input
                            value={officeForm.emergencyContactRelation}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, emergencyContactRelation: e.target.value }))}
                          />
                        </div>
                        <div className="space-y-2 sm:col-span-2">
                          <Label>เบอร์ฉุกเฉิน</Label>
                          <Input
                            value={officeForm.emergencyContactPhone}
                            disabled={!canSelfEditOfficeStaffProfile}
                            onChange={(e) => setOfficeForm((f) => ({ ...f, emergencyContactPhone: e.target.value }))}
                            inputMode="tel"
                          />
                        </div>
                      </div>

                      <div className="rounded-lg border bg-muted/25 p-4 space-y-3">
                        <div>
                          <p className="text-sm font-semibold text-foreground">ข้อมูลการเงินและการจ่ายเงิน</p>
                          <p className="text-xs text-muted-foreground mt-1">
                            แก้ไขไม่ได้ — ติดต่อแผนก HR เพื่อแก้ไขข้อมูลการเงิน ภาษี และประกันสังคม
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label>ประเภทการจ้าง</Label>
                            <Input
                              readOnly
                              disabled
                              value={employmentTypeLabel(linked.record.employmentType)}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>กลุ่มงวดเงินเดือน</Label>
                            <Input
                              readOnly
                              disabled
                              value={payrollBandLabel(linked.record.payrollBand)}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>รูปแบบเงินเดือนในระบบ</Label>
                            <Input
                              readOnly
                              disabled
                              value={salaryTypeLabel(linked.record.salaryType)}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>เงินเดือน (บาท/เดือน)</Label>
                            <Input
                              readOnly
                              disabled
                              value={fmtBahtDisplay(linked.record.monthlySalary)}
                              className="bg-muted/80 cursor-not-allowed opacity-100 font-mono text-right"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>ค่าแรงรายวัน (บาท/วัน)</Label>
                            <Input
                              readOnly
                              disabled
                              value={fmtBahtDisplay(linked.record.dailyWage)}
                              className="bg-muted/80 cursor-not-allowed opacity-100 font-mono text-right"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>เลขผู้เสียภาษี</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.taxId ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100 font-mono"
                              placeholder="—"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>เลขประกันสังคม</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.socialSecurityNo ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100 font-mono"
                              placeholder="—"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>สิทธิประกันสังคม</Label>
                            <Input
                              readOnly
                              disabled
                              value={ssStatusLabel(linked.record.socialSecurityStatus)}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                            />
                          </div>
                          <div className="space-y-2 sm:col-span-2">
                            <Label>โรงพยาบาลประกันสังคม</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.socialSecurityHospital ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                              placeholder="—"
                            />
                          </div>
                          {(linked.record.monthlyAttendanceExempt ||
                            linked.record.excludeFromPayrollRuns ||
                            linked.record.officePayrollTimeDeductionBasis === 'BASE_SALARY') && (
                            <p className="text-xs text-muted-foreground sm:col-span-2">
                              {[
                                linked.record.monthlyAttendanceExempt && 'ยกเว้นการอ้างอิงเวลาเข้างาน (รายเดือน)',
                                linked.record.officePayrollTimeDeductionBasis === 'BASE_SALARY' &&
                                  'คำนวนจากฐานเงินเดือน (ไม่หักสาย/ขาดจากสแกน)',
                                linked.record.excludeFromPayrollRuns && 'ไม่นำเข้างวดจ่ายอัตโนมัติ',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg border bg-muted/25 p-4 space-y-3">
                        <div>
                          <p className="text-sm font-semibold text-foreground">บัญชีธนาคาร</p>
                          <p className="text-xs text-muted-foreground mt-1">
                            แก้ไขไม่ได้ — ติดต่อแผนก HR เพื่อแก้ไขข้อมูลบัญชีรับโอน
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label>ชื่อธนาคาร</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.bankName ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                              placeholder="—"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>ชื่อบัญชี</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.bankAccountName ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100"
                              placeholder="—"
                            />
                          </div>
                          <div className="space-y-2 sm:col-span-2">
                            <Label>เลขที่บัญชี</Label>
                            <Input
                              readOnly
                              disabled
                              value={linked.record.bankAccountNumber ?? ''}
                              className="bg-muted/80 cursor-not-allowed opacity-100 font-mono"
                              placeholder="—"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                        <p>
                          <span className="font-medium text-foreground">รหัส / แผนก / ตำแหน่ง</span> — ดูอย่างเดียว:{' '}
                          {linked.record.staffCode} · {linked.record.department} · {linked.record.positionTitle}
                        </p>
                      </div>
                      {canSelfEditOfficeStaffProfile ? (
                        <Button type="button" onClick={() => void saveOfficePersonal()} disabled={officePersonalBusy}>
                          {officePersonalBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                          บันทึกข้อมูลส่วนตัว
                        </Button>
                      ) : null}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="holidays" className="mt-4">
              {linked.kind === 'office_staff' && !isEffectivelyActiveOfficeStaff(linked.record) ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">วันหยุดและกฎค่าจ้างอ้างอิง</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ทะเบียนพนักงานของคุณไม่ได้อยู่ในสถานะ ACTIVE — ติดต่อ HR หากต้องการตรวจสอบสถานะการจ้าง
                  </CardContent>
                </Card>
              ) : (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">วันหยุดและกฎค่าจ้างอ้างอิง</CardTitle>
                  <CardDescription>
                    ปฏิทินวันหยุดออฟฟิศ/Onshore จาก{' '}
                    <strong className="text-foreground">ตั้งค่า HR</strong>
                    {linked.kind === 'worker'
                      ? ' — ตัวคูณและวันหยุดจ่ายค่าแรงลูกจ้างภาคสนามดูที่สัญญาหลักที่ทำงาน'
                      : ''}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  {companyHolidayLoad ? (
                    <div className="flex justify-center py-8">
                      <Loader2 className="h-7 w-7 animate-spin text-primary" />
                    </div>
                  ) : companyHolidayView ? (
                    <>
                      <div className="rounded-lg border bg-muted/30 p-3 text-xs">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1">
                            <p className="font-semibold text-foreground">รูปแบบวันหยุดประจำสัปดาห์</p>
                            <p className="text-muted-foreground">
                              {WEEKLY_REST_OPTIONS.find((o) => o.value === companyHolidayView.weeklyRestPattern)?.label ??
                                companyHolidayView.weeklyRestPattern}
                            </p>
                            {linked.kind === 'worker' ? (
                              <p className="text-muted-foreground pt-2">
                                ตัวคูณ OT / Standby / วันหยุดจ่ายของลูกจ้างภาคสนามกำหนดในสัญญาหลัก
                                (ตารางเงินเดือนหรือแบบเหมาค่าแรง) ตามประเภทลูกจ้างและสัญญาที่ทำงาน
                              </p>
                            ) : (
                              <p className="text-muted-foreground pt-2">
                                พนักงานออฟฟิศใช้ตารางวันหยุดด้านล่างเป็นองค์ความรู้ทั่วไป — ตัวคูณ OT ออฟฟิศอยู่ในตั้งค่า HR
                              </p>
                            )}
                          </div>
                          <div className="w-full space-y-1 sm:w-[140px] sm:shrink-0">
                            <Label className="text-xs text-muted-foreground">ปี</Label>
                            <Select value={holidayYear} onValueChange={setHolidayYear}>
                              <SelectTrigger className="h-9 bg-background" aria-label="กรองปี">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {holidayYearOptions.map((year) => (
                                  <SelectItem key={year} value={year}>
                                    พ.ศ. {Number(year) + 543}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      </div>
                      {companyHolidayView.calendarHolidays.length === 0 ? (
                        <p className="text-muted-foreground">ยังไม่มีวันที่เพิ่มในปฏิทิน — ติดต่อ HR หากต้องการตรวจสอบ</p>
                      ) : holidaysInSelectedYear.length === 0 ? (
                        <p className="text-muted-foreground">ไม่มีวันหยุดในปี พ.ศ. {Number(holidayYear) + 543}</p>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>วันที่</TableHead>
                              <TableHead>รายการ</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {holidaysInSelectedYear.map((h, i) => (
                              <TableRow key={`${h.date}-${i}`}>
                                <TableCell className="font-mono text-xs">
                                  {formatYmdLocalThaiBE(h.date, h.date)}
                                </TableCell>
                                <TableCell>{h.label}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </>
                  ) : (
                    <p className="text-muted-foreground">โหลดข้อมูลไม่สำเร็จ</p>
                  )}
                </CardContent>
              </Card>
              )}
            </TabsContent>

            <TabsContent value="payslips" className="mt-4">
              {linked.kind === 'office_staff' && !isEffectivelyActiveOfficeStaff(linked.record) ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">สลิปเงินเดือน</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ทะเบียนพนักงานของคุณไม่ได้อยู่ในสถานะ ACTIVE — ไม่แสดงสลิปใน My Profile
                  </CardContent>
                </Card>
              ) : linked.kind === 'executive_staff' ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">สลิปเงินเดือน</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    สลิปผู้บริหารอยู่ในเมนูบัญชี ทะเบียนนี้ผูกกับบัญชีคุณแล้ว
                  </CardContent>
                </Card>
              ) : linked.kind === 'office_staff' ? (
                <OfficeStaffPayslipHistory
                  staffId={linked.record.id}
                  currentUser={currentUser}
                  selfProfileOnly
                  linkedUserId={currentUser.id}
                  payrollLineRefs={linked.record.payrollLineRefs}
                  staffCode={linked.record.staffCode}
                />
              ) : (
                <WorkerPayslipHistory
                  workerId={linked.record.id}
                  currentUser={currentUser}
                  selfProfileOnly
                  linkedUserId={currentUser.id}
                />
              )}
            </TabsContent>

            <TabsContent value="wht" className="mt-4">
              {linked.kind === 'office_staff' && !isEffectivelyActiveOfficeStaff(linked.record) ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">ใบหัก ณ ที่จ่าย (ภงด.1 / 50ทวิ)</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ทะเบียนพนักงานของคุณไม่ได้อยู่ในสถานะ ACTIVE — ไม่แสดงใบหัก ณ ที่จ่ายใน My Profile
                  </CardContent>
                </Card>
              ) : linked.kind === 'executive_staff' ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">ใบหัก ณ ที่จ่าย (ภงด.1 และ 50ทวิ)</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ใบหัก ณ ที่จ่ายผู้บริหารออกจากเมนูบัญชี
                  </CardContent>
                </Card>
              ) : (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">ใบหัก ณ ที่จ่าย (ภงด.1 และ 50ทวิ)</CardTitle>
                  <CardDescription>
                    เก็บทั้งแบบลูกจ้างบริษัท (ภงด.1) และแบบเหมา (50ทวิ) ไว้ในโปรไฟล์ — เมื่อเปลี่ยนประเภทการจ้างยังดูเอกสารย้อนหลังได้ทั้งสองแบบ
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {myPayrollLinesLoading ? (
                    <div className="flex justify-center py-10">
                      <Loader2 className="h-7 w-7 animate-spin text-primary" />
                    </div>
                  ) : !myPayrollLines?.length ? (
                    <div className="space-y-3 text-muted-foreground">
                      <p>
                        {myPayrollLinesError
                          ? `โหลดข้อมูลไม่สำเร็จ: ${myPayrollLinesError}`
                          : myPayrollLinesSyncHint ||
                            'ยังไม่มีบรรทัดงวดจ่ายในประวัติ — เมื่อมีงวดที่คุณอยู่ในชุดจ่าย จะแสดงที่นี่'}
                      </p>
                      {linked.kind === 'office_staff' && reloadMyPayrollLines ? (
                        <Button type="button" variant="outline" size="sm" onClick={() => void reloadMyPayrollLines()}>
                          โหลดสลิปจากระบบ
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>งวด / ช่วง</TableHead>
                            <TableHead className="text-right">เงินได้รวม</TableHead>
                            <TableHead className="text-right">ภาษีหัก ณ ที่จ่าย</TableHead>
                            <TableHead className="text-right whitespace-nowrap">ภงด.1</TableHead>
                            {linked.kind !== 'office_staff' ? (
                              <TableHead className="text-right whitespace-nowrap">50ทวิ</TableHead>
                            ) : null}
                            <TableHead className="text-right whitespace-nowrap">อัปเดตล่าสุด</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {myPayrollLines.map((row) => {
                            if (linked.kind === 'office_staff') {
                              const ol = row as OfficePayrollLine & { id: string };
                              const periodLabel =
                                ol.payrollMonth?.trim() ||
                                (ol.officePayrollRunId ? `งวด ${ol.officePayrollRunId.slice(0, 10)}…` : ol.id);
                              const pit = Number(ol.tax) || 0;
                              const gross = Number(ol.grossPay) || 0;
                              return (
                                <TableRow key={ol.id}>
                                  <TableCell className="font-medium">{periodLabel}</TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {gross.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {pit.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <SelfProfileOfficeWhtPrintButton
                                      line={ol}
                                      staff={linked.record}
                                      currentUser={currentUser}
                                    />
                                  </TableCell>
                                  <TableCell className="text-right text-xs text-muted-foreground whitespace-nowrap">
                                    {formatDateTimeThaiBE(ol.updatedAt)}
                                  </TableCell>
                                </TableRow>
                              );
                            }
                            const wl = row as PayrollBatchLine & { id: string; createdAt?: number; updatedAt?: number };
                            const pit = workerBatchLinePitBaht(wl);
                            const lumpWht = workerBatchLineLumpWhtBaht(wl);
                            const gross = Number(wl.grossAmount) || 0;
                            const spanLabel =
                              wl.periodStartDate && wl.periodEndDate
                                ? `${formatDateThaiBE(wl.periodStartDate)} – ${formatDateThaiBE(wl.periodEndDate)}`
                                : wl.id;
                            const ts = wl.updatedAt ?? wl.createdAt ?? wl.financePaidAt ?? null;
                            return (
                              <TableRow key={wl.id}>
                                <TableCell className="font-medium">{spanLabel}</TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {gross.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {(lumpWht > 0 ? lumpWht : pit).toLocaleString('th-TH', {
                                    minimumFractionDigits: 2, maximumFractionDigits: 2,
                                  })}
                                </TableCell>
                                <TableCell className="text-right">
                                  <SelfProfileWorkerWhtPrintButton
                                    line={wl}
                                    worker={linked.record}
                                    currentUser={currentUser}
                                    certificateKind="pnd1"
                                  />
                                </TableCell>
                                <TableCell className="text-right">
                                  <SelfProfileWorkerWhtPrintButton
                                    line={wl}
                                    worker={linked.record}
                                    currentUser={currentUser}
                                    certificateKind="vendor_50tw"
                                  />
                                </TableCell>
                                <TableCell className="text-right text-xs text-muted-foreground whitespace-nowrap">
                                  {ts ? formatDateTimeThaiBE(ts) : '—'}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                      <p className="text-xs text-muted-foreground">
                        กด «ภงด.1» หรือ «50ทวิ» เพื่อดู/พิมพ์ใบหัก ณ ที่จ่ายของงวดนั้น — เก็บทั้งสองแบบไว้ในโปรไฟล์
                      </p>
                    </>
                  )}
                </CardContent>
              </Card>
              )}
            </TabsContent>

            <TabsContent value="leave" className="mt-4">
              {linked.kind === 'office_staff' && firestore ? (
                <SelfLeavePanel firestore={firestore} currentUser={currentUser} staff={linked.record} />
              ) : (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">รายการลา / แบบฟอร์มลา</CardTitle>
                    <CardDescription>
                      เปิดใช้งานเฉพาะพนักงานออฟฟิศ (ทะเบียน <code className="text-xs">office_staff</code>)
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ลูกจ้างหน้างานยังไม่อยู่ในขอบเขตของระบบลา (ใช้รอบ timesheet)
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="advances" className="mt-4 space-y-4">
              {linked.kind === 'executive_staff' ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">เบิกล่วงหน้า</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    ผู้บริหารยังไม่เปิดคำขอเบิกจากหน้านี้
                  </CardContent>
                </Card>
              ) : (
              <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">สร้างคำขอเบิกล่วงหน้า (ด้วยตนเอง)</CardTitle>
                  <CardDescription>
                    ไม่ต้องยืนยันรอบแรก — ส่งเข้าคิว Payroll ทันที
                    {canView(currentUser, 'cash_advances') ? (
                      <>
                        {' '}
                        — ดูคิวทั้งหมดใน{' '}
                        <Link href="/hr/cash-advances" className="text-primary underline font-medium">
                          รายการ HR
                        </Link>
                      </>
                    ) : (
                      <> — เปิดรายละเอียดจากตารางด้านล่างเมื่อส่งแล้ว</>
                    )}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 max-w-md">
                  <div className="space-y-2">
                    <Label>จำนวนเงิน (บาท)</Label>
                    <Input
                      type="number"
                      min={1}
                      value={advAmount}
                      onChange={(e) => setAdvAmount(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>เหตุผล</Label>
                    <Textarea rows={3} value={advReason} onChange={(e) => setAdvReason(e.target.value)} />
                  </div>
                  <Button onClick={() => void submitOwnAdvance()} disabled={advBusy}>
                    {advBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    ส่งคำขอ
                  </Button>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">รายการของฉัน</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {advLoading ? (
                    <div className="flex justify-center py-10">
                      <Loader2 className="h-6 w-6 animate-spin" />
                    </div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>เลขที่</TableHead>
                          <TableHead>สถานะ</TableHead>
                          <TableHead className="text-right">จำนวน</TableHead>
                          <TableHead />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(myAdvances ?? []).map((r) => (
                          <TableRow key={r.id}>
                            <TableCell className="font-mono text-xs">{r.requestNo}</TableCell>
                            <TableCell>
                              <Badge variant="outline">{r.status}</Badge>
                            </TableCell>
                            <TableCell className="text-right">฿{Number(r.amountBaht).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                            <TableCell className="text-right">
                              {r.status === 'PENDING_SUBJECT_CONFIRMATION' && r.origin === 'office' ? (
                                <Button size="sm" variant="default" disabled={advBusy} onClick={() => void confirmOfficeAdvance(r.id)}>
                                  ยืนยันรับทราบ
                                </Button>
                              ) : (
                                <Button size="sm" variant="ghost" asChild>
                                  <Link href={`/hr/cash-advances/${r.id}`}>เปิด</Link>
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                        {(myAdvances ?? []).length === 0 && (
                          <TableRow>
                            <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                              ยังไม่มีรายการ
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
              </>
              )}
            </TabsContent>

            <TabsContent value="password" className="mt-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <KeyRound className="h-5 w-5 text-primary" /> เปลี่ยนรหัสผ่าน
                  </CardTitle>
                  <CardDescription>
                    ใช้ได้เมื่อเข้าระบบด้วยอีเมลและรหัสผ่าน — ถ้าลืมรหัสให้ใช้ลิงก์{' '}
                    <Link href="/ops" className="text-primary underline font-medium">
                      Forgot password
                    </Link>{' '}
                    ที่หน้าเข้าสู่ระบบ (ส่งลิงก์รีเซ็ตไปที่อีเมล)
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4 max-w-md">
                  <div className="space-y-2">
                    <Label>รหัสผ่านปัจจุบัน</Label>
                    <Input
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>รหัสผ่านใหม่</Label>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>ยืนยันรหัสผ่านใหม่</Label>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                  <Button onClick={() => void handleChangePassword()} disabled={passwordBusy}>
                    {passwordBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    บันทึกรหัสผ่านใหม่
                  </Button>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        )}
      </div>
    </AppShell>
  );
}
