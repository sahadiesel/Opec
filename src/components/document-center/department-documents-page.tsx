'use client';

import { useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { useAppUser } from '@/hooks/use-app-user';
import { useToast } from '@/hooks/use-toast';
import { useCollection, useFirestore, useFirebaseApp, useMemoFirebase } from '@/firebase';
import { addDoc, collection, deleteDoc, doc, query, where } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FileText, Loader2, Plus, Search, Trash2, Upload } from 'lucide-react';
import {
  DOCUMENT_CENTER_COLLECTION,
  documentCenterDepartmentInfo,
  type DepartmentDocument,
  type DocumentCenterDepartment,
} from '@/lib/document-center/departments';
import {
  canDeleteDocumentCenterDocument,
  canReadDocumentCenter,
  canUploadDocumentCenterDepartment,
} from '@/lib/document-center/access';
import {
  DOCUMENT_CENTER_PDF_ACCEPT,
  deleteDocumentCenterPdf,
  uploadDocumentCenterPdf,
  validateDocumentCenterPdf,
} from '@/lib/storage/document-center-files';
import { sanitizeFirestorePayload } from '@/lib/utils';

function formatUploadedAt(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms));
}

export function DepartmentDocumentsPage({ department }: { department: DocumentCenterDepartment }) {
  const info = documentCenterDepartmentInfo(department);
  const firestore = useFirestore();
  const firebaseApp = useFirebaseApp();
  const { currentUser, isLoading } = useAppUser();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [pendingDelete, setPendingDelete] = useState<DepartmentDocument | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const docsQuery = useMemoFirebase(
    () =>
      firestore
        ? query(collection(firestore, DOCUMENT_CENTER_COLLECTION), where('department', '==', department))
        : null,
    [firestore, department],
  );
  const { data: rows, isLoading: rowsLoading } = useCollection<DepartmentDocument>(docsQuery as never);

  const documents = useMemo(() => {
    return [...(rows ?? [])].sort((a, b) => {
      const timeDiff = Number(b.uploadedAt || 0) - Number(a.uploadedAt || 0);
      if (timeDiff !== 0) return timeDiff;
      return (a.title || '').localeCompare(b.title || '', 'th');
    });
  }, [rows]);

  const filteredDocuments = useMemo(() => {
    const needle = searchTerm.trim().toLocaleLowerCase('th');
    if (!needle) return documents;
    return documents.filter((row) => (row.title || '').toLocaleLowerCase('th').includes(needle));
  }, [documents, searchTerm]);

  const canRead = canReadDocumentCenter(currentUser);
  const canUpload = canUploadDocumentCenterDepartment(currentUser, department);
  const canDelete = canDeleteDocumentCenterDocument(currentUser);

  const resetForm = () => {
    setTitle('');
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const setAddDialogOpen = (open: boolean) => {
    if (saving) return;
    setAddOpen(open);
    if (!open) resetForm();
  };

  const save = async () => {
    if (!firestore || !firebaseApp || !currentUser || !canUpload) return;
    const name = title.trim();
    if (!name) {
      toast({ variant: 'destructive', title: 'ใส่ชื่อเอกสาร', description: 'ต้องระบุชื่อเอกสารก่อนอัปโหลด' });
      return;
    }
    if (!file) {
      toast({ variant: 'destructive', title: 'เลือกไฟล์ PDF', description: 'ต้องเลือกไฟล์เอกสารที่จะอัปโหลด' });
      return;
    }
    const fileError = validateDocumentCenterPdf(file);
    if (fileError) {
      toast({ variant: 'destructive', title: 'ไฟล์ไม่ถูกต้อง', description: fileError });
      return;
    }

    setSaving(true);
    let storagePath = '';
    try {
      const uploaded = await uploadDocumentCenterPdf(firebaseApp, department, file);
      storagePath = uploaded.storagePath;
      const now = Date.now();
      await addDoc(
        collection(firestore, DOCUMENT_CENTER_COLLECTION),
        sanitizeFirestorePayload({
          department,
          title: name,
          fileName: uploaded.fileName,
          storagePath: uploaded.storagePath,
          downloadUrl: uploaded.downloadUrl,
          contentType: 'application/pdf',
          sizeBytes: uploaded.sizeBytes,
          uploadedByUserId: currentUser.id,
          uploadedByName: (currentUser.displayName || currentUser.email || '').trim() || 'ผู้ใช้',
          uploadedAt: now,
          createdAt: now,
        }),
      );
      resetForm();
      setAddOpen(false);
      toast({ title: 'อัปโหลดแล้ว', description: name });
    } catch (e: unknown) {
      if (storagePath) {
        try {
          await deleteDocumentCenterPdf(firebaseApp, storagePath);
        } catch {
          /* ไฟล์ค้างในคลังไม่บล็อกการแจ้งข้อผิดพลาด */
        }
      }
      toast({
        variant: 'destructive',
        title: 'อัปโหลดไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'ลองใหม่',
      });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!firestore || !firebaseApp || !pendingDelete || !canDelete) return;
    setDeleting(true);
    try {
      await deleteDocumentCenterPdf(firebaseApp, pendingDelete.storagePath);
      await deleteDoc(doc(firestore, DOCUMENT_CENTER_COLLECTION, pendingDelete.id));
      toast({ title: 'ลบเอกสารแล้ว', description: pendingDelete.title });
      setPendingDelete(null);
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'ลบไม่สำเร็จ',
        description: e instanceof Error ? e.message : 'ลองใหม่',
      });
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) {
    return <div className="flex min-h-screen items-center justify-center text-muted-foreground">กำลังโหลด…</div>;
  }

  if (!currentUser) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 text-center">
        <h2 className="text-lg font-bold">ยังไม่ได้เข้าสู่ระบบ</h2>
        <p className="text-muted-foreground">กรุณาเข้าสู่ระบบแล้วเปิดหน้านี้อีกครั้ง</p>
      </div>
    );
  }

  if (!canRead) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-8 text-center text-muted-foreground">หน้านี้ใช้ได้สำหรับพนักงานภายใน</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-primary">
            <FileText className="h-7 w-7" />
            {info.title}
          </h1>
          <p className="mt-1 text-muted-foreground">
            อ่านเอกสารได้ทุกแผนก ผู้ดูแลระบบอัปโหลดได้ทุกแผนก พนักงานอื่นอัปโหลดได้เฉพาะแผนกของสิทธิ์ตนเอง และลบได้เฉพาะผู้ดูแลระบบ
          </p>
        </div>

        {!canUpload ? (
          <p className="text-sm text-muted-foreground">{info.uploadHint} แผนกอื่นอ่านได้อย่างเดียว</p>
        ) : null}

        <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 shadow-sm md:flex-row md:items-center md:justify-between">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="ค้นหาตามชื่อเอกสาร..."
              className="h-11 pl-9"
              aria-label="ค้นหาตามชื่อเอกสาร"
            />
          </div>
          {canUpload ? (
            <Button
              type="button"
              className="h-11 gap-2 px-6 font-bold shadow-md"
              onClick={() => setAddOpen(true)}
            >
              <Plus className="h-5 w-5" />
              เพิ่มเอกสาร
            </Button>
          ) : null}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>รายการเอกสาร</CardTitle>
            <CardDescription>
              {searchTerm.trim()
                ? `พบ ${filteredDocuments.length} รายการจากชื่อที่ค้นหา`
                : 'เรียงจากรายการที่อัปโหลดล่าสุด'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {rowsLoading ? (
              <div className="flex justify-center py-10 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : documents.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">ยังไม่มีเอกสารในแผนกนี้</p>
            ) : filteredDocuments.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">ไม่พบเอกสารที่ตรงกับชื่อที่ค้นหา</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">ชื่อเอกสาร</th>
                      <th className="py-2 pr-3 font-medium">วันเวลา</th>
                      <th className="py-2 pr-3 font-medium">ผู้บันทึก</th>
                      <th className="py-2 text-right font-medium">เปิด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDocuments.map((row) => (
                      <tr key={row.id} className="border-b last:border-0">
                        <td className="py-3 pr-3">
                          <div className="font-medium">{row.title}</div>
                          <div className="text-xs text-muted-foreground">{row.fileName}</div>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">{formatUploadedAt(Number(row.uploadedAt || 0))}</td>
                        <td className="py-3 pr-3">{row.uploadedByName || '—'}</td>
                        <td className="py-3">
                          <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" asChild>
                              <a href={row.downloadUrl} target="_blank" rel="noreferrer">
                                เปิด PDF
                              </a>
                            </Button>
                            {canDelete ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="text-destructive"
                                onClick={() => setPendingDelete(row)}
                              >
                                <Trash2 className="h-4 w-4" />
                                ลบ
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={addOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>เพิ่มเอกสาร</DialogTitle>
            <DialogDescription>{info.uploadHint} · ไฟล์ PDF เท่านั้น</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <Label htmlFor="document-title">ชื่อเอกสาร</Label>
              <Input
                id="document-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="เช่น ขั้นตอนการส่งตัวขึ้นแท่น"
                maxLength={200}
                disabled={saving}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="document-file">ไฟล์ PDF</Label>
              <Input
                ref={fileInputRef}
                id="document-file"
                type="file"
                accept={DOCUMENT_CENTER_PDF_ACCEPT}
                disabled={saving}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              {file ? <p className="text-xs text-muted-foreground">{file.name}</p> : null}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setAddDialogOpen(false)}>
              ยกเลิก
            </Button>
            <Button type="button" onClick={() => void save()} disabled={saving} className="gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              อัปโหลด
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ลบเอกสารนี้</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete ? `ลบ “${pendingDelete.title}” ออกจากศูนย์เอกสาร` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? 'กำลังลบ…' : 'ลบ'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
