import type { FirebaseApp } from 'firebase/app';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { getNamedStorage } from '@/firebase/named-storage';
import type { DocumentCenterDepartment } from '@/lib/document-center/departments';

export const DOCUMENT_CENTER_PDF_ACCEPT = 'application/pdf,.pdf';
export const MAX_DOCUMENT_CENTER_PDF_BYTES = 20 * 1024 * 1024;

function safeFileSegment(name: string): string {
  return name.replace(/[^\w.\-()\u0E00-\u0E7F]+/g, '_').slice(0, 80) || 'document.pdf';
}

export function isDocumentCenterPdf(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type === 'application/pdf') return true;
  return file.name.toLowerCase().endsWith('.pdf');
}

export function validateDocumentCenterPdf(file: File): string | null {
  if (!isDocumentCenterPdf(file)) return 'อัปโหลดได้เฉพาะไฟล์ PDF';
  if (file.size > MAX_DOCUMENT_CENTER_PDF_BYTES) return 'ไฟล์ PDF ต้องไม่เกิน 20 MB';
  if (file.size <= 0) return 'ไฟล์ว่าง';
  return null;
}

export async function uploadDocumentCenterPdf(
  firebaseApp: FirebaseApp,
  department: DocumentCenterDepartment,
  file: File,
): Promise<{ storagePath: string; downloadUrl: string; fileName: string; sizeBytes: number }> {
  const err = validateDocumentCenterPdf(file);
  if (err) throw new Error(err);

  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
  const fileName = safeFileSegment(file.name.toLowerCase().endsWith('.pdf') ? file.name : `${file.name}.pdf`);
  const storagePath = `document_center/${department}/${Date.now()}_${id.slice(0, 8)}_${fileName}`;
  const storage = getNamedStorage(firebaseApp);
  const fileRef = ref(storage, storagePath);
  await uploadBytes(fileRef, file, { contentType: 'application/pdf' });
  const downloadUrl = await getDownloadURL(fileRef);
  return { storagePath, downloadUrl, fileName, sizeBytes: file.size };
}

export async function deleteDocumentCenterPdf(firebaseApp: FirebaseApp, storagePath: string): Promise<void> {
  const path = storagePath.trim();
  if (!path.startsWith('document_center/')) return;
  const storage = getNamedStorage(firebaseApp);
  await deleteObject(ref(storage, path));
}
