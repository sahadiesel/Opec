import type { FirebaseApp } from 'firebase/app';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { WaveMonthTimesheetPhotoAttachment } from '@/lib/types';
import { getNamedStorage } from '@/firebase/named-storage';

const MAX_CERTIFICATE_BYTES = 8 * 1024 * 1024;

export const STORE_ITEM_CERTIFICATE_ACCEPT =
  'image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf';

function safeFileSegment(name: string): string {
  return name.replace(/[^\w.\-()\u0E00-\u0E7F]+/g, '_').slice(0, 80) || 'certificate';
}

export function validateStoreItemCertificateFile(file: File): string | null {
  const type = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  const okType =
    type.startsWith('image/') ||
    type === 'application/pdf' ||
    /\.(jpe?g|png|webp|pdf)$/.test(name);
  if (!okType) return 'แนบได้เฉพาะไฟล์รูปหรือไฟล์เอกสาร';
  if (file.size > MAX_CERTIFICATE_BYTES) return 'ไฟล์ใบเซอร์ใหญ่เกิน 8 เมกะไบต์';
  return null;
}

export async function uploadStoreItemCertificate(
  firebaseApp: FirebaseApp,
  itemId: string,
  serialNo: string,
  file: File,
): Promise<WaveMonthTimesheetPhotoAttachment> {
  const invalid = validateStoreItemCertificateFile(file);
  if (invalid) throw new Error(invalid);
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
  const path = `store_item_certificates/${safeFileSegment(itemId)}/${Date.now()}_${id.slice(0, 8)}_${safeFileSegment(file.name)}`;
  const storage = getNamedStorage(firebaseApp);
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file, { contentType: file.type || 'application/octet-stream' });
  const downloadUrl = await getDownloadURL(storageRef);
  return {
    id,
    storagePath: path,
    downloadUrl,
    fileName: file.name || serialNo,
    contentType: file.type || undefined,
    uploadedAt: Date.now(),
  };
}
