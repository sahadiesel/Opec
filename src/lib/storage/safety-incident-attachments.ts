import type { FirebaseApp } from 'firebase/app';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { WaveMonthTimesheetPhotoAttachment } from '@/lib/types';
import { getNamedStorage } from '@/firebase/named-storage';
import { compressImageFileToMaxSize, MAX_STORED_IMAGE_BYTES } from '@/lib/storage/image-compress';
import { isPdfFile } from '@/lib/storage/worker-credential-attachment';

export const MAX_SAFETY_INCIDENT_ATTACHMENTS = 6;
export const MAX_SAFETY_INCIDENT_ATTACHMENT_BYTES = MAX_STORED_IMAGE_BYTES;
export const SAFETY_INCIDENT_ATTACHMENT_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.pdf';

const MAX_IMAGE_ORIGINAL_BYTES = 25 * 1024 * 1024;
const MAX_PDF_ORIGINAL_BYTES = 25 * 1024 * 1024;

function safeFileSegment(name: string): string {
  return name.replace(/[^\w.\-()\u0E00-\u0E7F]+/g, '_').slice(0, 80) || 'file';
}

function isIncidentImageFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
}

export function validateSafetyIncidentAttachmentFile(file: File): string | null {
  if (isPdfFile(file)) {
    if (file.size > MAX_PDF_ORIGINAL_BYTES) {
      return 'ไฟล์เอกสารต้นฉบับใหญ่เกินไป (จำกัดประมาณ 25 เมกะไบต์ ก่อนลดขนาด)';
    }
    return null;
  }
  if (!isIncidentImageFile(file)) {
    return 'แนบได้เฉพาะไฟล์รูปหรือไฟล์เอกสาร';
  }
  if (file.size > MAX_IMAGE_ORIGINAL_BYTES) {
    return 'ไฟล์รูปต้นฉบับใหญ่เกินไป (จำกัดประมาณ 25 เมกะไบต์ ก่อนลดขนาด)';
  }
  return null;
}

function loadImageFromBytes(bytes: Uint8Array, mime: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('อ่านรูปในไฟล์เอกสารไม่ได้'));
    };
    img.src = url;
  });
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('ลดขนาดรูปในไฟล์เอกสารไม่สำเร็จ'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/jpeg',
      quality,
    );
  });
}

/** ดึงรูป JPEG ที่ฝังใน PDF เช่น ไฟล์สแกนหรือรูปที่บันทึกเป็น PDF */
function extractJpegStreams(bytes: Uint8Array): Uint8Array[] {
  const found: Uint8Array[] = [];
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8) continue;
    let end = -1;
    for (let j = i + 2; j < bytes.length - 1; j++) {
      if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
        end = j + 2;
        break;
      }
    }
    if (end < 0) continue;
    const slice = bytes.subarray(i, end);
    if (slice.length >= 1024) found.push(slice);
    i = end - 1;
  }
  return found;
}

async function recompressJpeg(bytes: Uint8Array, maxBytes: number): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const img = await loadImageFromBytes(bytes, 'image/jpeg');
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  const maxDimension = 1600;
  if (width > maxDimension || height > maxDimension) {
    const scale = maxDimension / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('ไม่รองรับการลดขนาดไฟล์ในเบราว์เซอร์นี้');

  let quality = 0.82;
  let scale = 1;
  let out = bytes;
  for (let attempt = 0; attempt < 12; attempt++) {
    const w = Math.max(320, Math.round(width * scale));
    const h = Math.max(320, Math.round(height * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    out = await canvasToJpegBytes(canvas, quality);
    if (out.length <= maxBytes) {
      return { bytes: out, width: w, height: h };
    }
    if (quality > 0.4) quality -= 0.1;
    else scale *= 0.82;
  }
  const w = canvas.width;
  const h = canvas.height;
  return { bytes: out, width: w, height: h };
}

function pdfEscapeName(name: string): string {
  return name.replace(/[^\x20-\x7E]/g, '_');
}

/** สร้าง PDF ใหม่จากรูป JPEG ที่ลดขนาดแล้ว */
function buildPdfFromJpegs(images: Array<{ bytes: Uint8Array; width: number; height: number }>): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let offset = 0;

  const pushText = (text: string) => {
    const bytes = encoder.encode(text);
    chunks.push(bytes);
    offset += bytes.length;
  };
  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const startObject = (id: number) => {
    offsets[id] = offset;
    pushText(`${id} 0 obj\n`);
  };

  pushText('%PDF-1.4\n');
  const pageIds: number[] = [];
  let nextId = 3;
  const imageObjectIds: number[] = [];
  const contentObjectIds: number[] = [];
  for (let i = 0; i < images.length; i++) {
    imageObjectIds.push(nextId++);
    contentObjectIds.push(nextId++);
    pageIds.push(nextId++);
  }

  startObject(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  startObject(2);
  pushText(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`);

  images.forEach((image, index) => {
    const imageId = imageObjectIds[index];
    const contentId = contentObjectIds[index];
    const pageId = pageIds[index];
    const pageW = Math.max(1, image.width);
    const pageH = Math.max(1, image.height);

    startObject(imageId);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${pageW} /Height ${pageH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`,
    );
    pushBytes(image.bytes);
    pushText('\nendstream\nendobj\n');

    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im${index} Do Q\n`;
    const contentBytes = encoder.encode(content);
    startObject(contentId);
    pushText(`<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushText('endstream\nendobj\n');

    startObject(pageId);
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im${index} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
  });

  const xrefOffset = offset;
  const objectCount = nextId;
  pushText(`xref\n0 ${objectCount}\n`);
  pushText('0000000000 65535 f \n');
  for (let id = 1; id < objectCount; id++) {
    pushText(`${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${objectCount} /Root 1 0 R /Info << /Title (${pdfEscapeName('incident')}) >> >>\n`);
  pushText(`startxref\n${xrefOffset}\n%%EOF\n`);

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

async function renderPdfPagesToJpegs(
  file: File,
  scale: number,
  quality: number,
): Promise<Array<{ bytes: Uint8Array; width: number; height: number }>> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    const images: Array<{ bytes: Uint8Array; width: number; height: number }> = [];
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('ไม่รองรับการลดขนาดไฟล์ในเบราว์เซอร์นี้');
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      images.push({
        bytes: await canvasToJpegBytes(canvas, quality),
        width: canvas.width,
        height: canvas.height,
      });
    }
    return images;
  } finally {
    await doc.destroy();
  }
}

async function compressRenderedPdf(file: File, maxBytes: number): Promise<Blob> {
  let scale = 1.15;
  let quality = 0.72;
  let built = new Uint8Array();
  for (let attempt = 0; attempt < 8; attempt++) {
    const images = await renderPdfPagesToJpegs(file, scale, quality);
    if (images.length === 0) throw new Error('ไฟล์เอกสารไม่มีหน้าให้บันทึก');
    built = buildPdfFromJpegs(images);
    if (built.length <= maxBytes) return new Blob([built], { type: 'application/pdf' });
    if (quality > 0.42) quality -= 0.1;
    else scale *= 0.78;
  }
  throw new Error('ลดขนาดไฟล์เอกสารแล้วยังใหญ่เกิน 500 กิโลไบต์ กรุณาใช้ไฟล์ที่เล็กลง');
}

async function compressPdfByEmbeddedJpegs(file: File, maxBytes: number): Promise<Blob> {
  const source = new Uint8Array(await file.arrayBuffer());
  const jpegs = extractJpegStreams(source);
  const decoded: Uint8Array[] = [];
  for (const jpeg of jpegs) {
    try {
      await loadImageFromBytes(jpeg, 'image/jpeg');
      decoded.push(jpeg);
    } catch {
      /* ข้ามข้อมูลที่ไม่ใช่รูป */
    }
  }
  if (decoded.length === 0) {
    throw new Error('ลดขนาดไฟล์เอกสารไม่สำเร็จ กรุณาใช้ไฟล์เอกสารที่ไม่เกิน 500 กิโลไบต์');
  }

  const overhead = 2048 + decoded.length * 512;
  let budget = Math.max(24 * 1024, Math.floor((maxBytes - overhead) / decoded.length));
  let built = new Uint8Array();
  for (let guard = 0; guard < 7; guard++) {
    const images = [];
    for (const jpeg of decoded) {
      images.push(await recompressJpeg(jpeg, budget));
    }
    built = buildPdfFromJpegs(images);
    if (built.length <= maxBytes) return new Blob([built], { type: 'application/pdf' });
    budget = Math.max(16 * 1024, Math.floor(budget * (maxBytes / built.length) * 0.9));
  }
  throw new Error('ลดขนาดไฟล์เอกสารแล้วยังใหญ่เกิน 500 กิโลไบต์ กรุณาใช้ไฟล์ที่เล็กลง');
}

async function compressPdfFileToMaxSize(file: File, maxBytes: number): Promise<Blob> {
  if (file.size <= maxBytes) return file;
  try {
    return await compressRenderedPdf(file, maxBytes);
  } catch (renderError) {
    try {
      return await compressPdfByEmbeddedJpegs(file, maxBytes);
    } catch {
      throw renderError instanceof Error
        ? renderError
        : new Error('ลดขนาดไฟล์เอกสารไม่สำเร็จ');
    }
  }
}

/** ลดขนาดไฟล์แนบรายงานอุบัติเหตุให้ไม่เกิน 500 KB ก่อนบันทึก */
export async function prepareSafetyIncidentAttachment(file: File): Promise<{ blob: Blob; contentType: string; fileName: string }> {
  const err = validateSafetyIncidentAttachmentFile(file);
  if (err) throw new Error(err);

  if (isPdfFile(file)) {
    const blob = await compressPdfFileToMaxSize(file, MAX_SAFETY_INCIDENT_ATTACHMENT_BYTES);
    if (blob.size > MAX_SAFETY_INCIDENT_ATTACHMENT_BYTES) {
      throw new Error('ไฟล์เอกสารยังใหญ่เกิน 500 กิโลไบต์ หลังลดขนาด');
    }
    const base = file.name.replace(/\.[^.]+$/i, '') || 'document';
    return { blob, contentType: 'application/pdf', fileName: `${base}.pdf` };
  }

  const blob = await compressImageFileToMaxSize(file, MAX_SAFETY_INCIDENT_ATTACHMENT_BYTES);
  if (blob.size > MAX_SAFETY_INCIDENT_ATTACHMENT_BYTES) {
    throw new Error('ไฟล์รูปยังใหญ่เกิน 500 กิโลไบต์ หลังลดขนาด');
  }
  const base = file.name.replace(/\.[^.]+$/i, '') || 'photo';
  const contentType = blob.type || 'image/jpeg';
  const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
  return { blob, contentType, fileName: `${base}.${ext}` };
}

export async function uploadSafetyIncidentAttachment(
  firebaseApp: FirebaseApp,
  workerId: string,
  scope: string,
  file: File,
): Promise<WaveMonthTimesheetPhotoAttachment> {
  const prepared = await prepareSafetyIncidentAttachment(file);
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
  const safeName = safeFileSegment(prepared.fileName);
  const path = `safety_person_photos/${workerId}/${safeFileSegment(scope)}/${Date.now()}_${id.slice(0, 8)}_${safeName}`;
  const storage = getNamedStorage(firebaseApp);
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, prepared.blob, { contentType: prepared.contentType });
  const downloadUrl = await getDownloadURL(storageRef);

  return {
    id,
    storagePath: path,
    downloadUrl,
    fileName: file.name,
    contentType: prepared.contentType,
    uploadedAt: Date.now(),
  };
}
