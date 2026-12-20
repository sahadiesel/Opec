import type { FirebaseApp } from 'firebase/app';
import { deleteObject, ref } from 'firebase/storage';
import type { WaveMonthTimesheetPhotoAttachment } from '@/lib/types';
import { getNamedStorage } from '@/firebase/named-storage';
import { uploadWorkerCredentialAttachment } from '@/lib/storage/worker-credential-attachment';

export const MAX_SAFETY_PHOTOS_PER_PERSON = 6;

/** รูปตรวจเซฟตี้รายคน — บีบไม่เกิน 500 KB แบบเดียวกับรูปผลตรวจ */
export async function uploadSafetyPersonPhoto(
  firebaseApp: FirebaseApp,
  workerId: string,
  scope: string,
  file: File,
): Promise<WaveMonthTimesheetPhotoAttachment> {
  return uploadWorkerCredentialAttachment(firebaseApp, 'safety_person_photos', workerId, scope, file);
}

export async function deleteSafetyPersonPhotos(
  firebaseApp: FirebaseApp,
  photos: Array<{ storagePath?: string }> | undefined,
): Promise<void> {
  const storage = getNamedStorage(firebaseApp);
  for (const photo of photos ?? []) {
    const path = String(photo.storagePath || '').trim();
    if (!path) continue;
    try {
      await deleteObject(ref(storage, path));
    } catch {
      /* ไฟล์อาจถูกลบไปแล้ว */
    }
  }
}
