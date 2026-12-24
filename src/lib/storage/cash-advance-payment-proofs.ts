import type { FirebaseApp } from 'firebase/app';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { getNamedStorage } from '@/firebase/named-storage';
import { compressImageFileToMaxSize, MAX_STORED_IMAGE_BYTES } from '@/lib/storage/image-compress';

const MAX_IMAGE_ORIGINAL_BYTES = 25 * 1024 * 1024;

function safeFileSegment(name: string): string {
  return name.replace(/[^\w.\-()\u0E00-\u0E7F]+/g, '_').slice(0, 80) || 'file';
}

function extensionOf(name: string): string {
  const m = name.match(/(\.[a-z0-9]+)$/i);
  return m ? m[1].toLowerCase() : '';
}

function resolvedProofContentType(file: File): string {
  const t = (file.type || '').trim().toLowerCase();
  if (t === 'application/pdf') return 'application/pdf';
  if (t === 'image/jpeg' || t === 'image/jpg' || t === 'image/pjpeg') return 'image/jpeg';
  if (t === 'image/png') return 'image/png';
  if (t === 'image/webp') return 'image/webp';
  if (t === 'image/gif') return 'image/gif';

  const ext = extensionOf(file.name);
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return '';
}

export function validateCashAdvancePaymentProof(file: File): string | null {
  const contentType = resolvedProofContentType(file);
  if (!contentType) {
    return 'แนบได้เฉพาะรูปภาพ (JPG, PNG, WEBP, GIF) หรือไฟล์ PDF';
  }
  if (contentType.startsWith('image/') && file.size > MAX_IMAGE_ORIGINAL_BYTES) {
    return 'ไฟล์รูปต้นฉบับใหญ่เกินไป (จำกัดประมาณ 25 MB ก่อนบีบอัด)';
  }
  if (contentType === 'application/pdf' && file.size > MAX_STORED_IMAGE_BYTES) {
    return 'ไฟล์ PDF ต้องไม่เกิน 500 KB';
  }
  return null;
}

/** รูปถูกบีบเป็น JPEG ไม่เกิน 500 KB — PDF ต้องไม่เกิน 500 KB อยู่แล้ว */
export async function prepareCashAdvancePaymentProof(file: File): Promise<{
  body: Blob;
  contentType: string;
  fileName: string;
  sizeBytes: number;
}> {
  const err = validateCashAdvancePaymentProof(file);
  if (err) throw new Error(err);

  const contentType = resolvedProofContentType(file);
  if (contentType === 'application/pdf') {
    return {
      body: file,
      contentType,
      fileName: file.name,
      sizeBytes: file.size,
    };
  }

  const blob = await compressImageFileToMaxSize(file, MAX_STORED_IMAGE_BYTES);
  if (blob.size > MAX_STORED_IMAGE_BYTES) {
    throw new Error('บีบอัดแล้วยังใหญ่กว่า 500 KB');
  }
  const stem = file.name.replace(/\.[^.]+$/, '') || 'slip';
  const keepOriginal = blob === file;
  return {
    body: blob,
    contentType: keepOriginal ? contentType || blob.type || 'image/jpeg' : blob.type || 'image/jpeg',
    fileName: keepOriginal ? file.name : `${stem}.jpg`,
    sizeBytes: blob.size,
  };
}

export async function uploadCashAdvancePaymentProof(
  firebaseApp: FirebaseApp,
  cashAdvanceId: string,
  uploaderUid: string,
  prepared: { body: Blob; contentType: string; fileName: string },
): Promise<{ downloadUrl: string; fileName: string; storagePath: string; sizeBytes: number }> {
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
  const ext =
    prepared.contentType === 'application/pdf'
      ? '.pdf'
      : prepared.contentType === 'image/png'
        ? '.png'
        : prepared.contentType === 'image/webp'
          ? '.webp'
          : prepared.contentType === 'image/gif'
            ? '.gif'
            : '.jpg';
  const stem = prepared.fileName.replace(/\.[^.]+$/, '');
  const safeName = safeFileSegment(`${stem}${ext}`);
  const path = `cash_advance_payment_proofs/${uploaderUid}/${cashAdvanceId}/${Date.now()}_${id.slice(0, 8)}_${safeName}`;
  const storage = getNamedStorage(firebaseApp);
  const r = ref(storage, path);
  await uploadBytes(r, prepared.body, { contentType: prepared.contentType });
  const downloadUrl = await getDownloadURL(r);
  return {
    downloadUrl,
    fileName: prepared.fileName,
    storagePath: path,
    sizeBytes: prepared.body.size,
  };
}
