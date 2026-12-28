import type { FirebaseApp } from 'firebase/app';
import { collection, doc, type Firestore, writeBatch } from 'firebase/firestore';
import type { StoreItemUnit } from '@/lib/types';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { uploadStoreItemCertificate } from '@/lib/storage/store-item-certificate';
import type { StoreItemUnitDraft } from '@/lib/store/store-item-units';

export async function persistStoreItemUnitDrafts(params: {
  firestore: Firestore;
  firebaseApp: FirebaseApp;
  itemId: string;
  drafts: StoreItemUnitDraft[];
  existingUnits: StoreItemUnit[];
  statusForNew?: StoreItemUnit['status'];
}): Promise<void> {
  const { firestore, firebaseApp, itemId, drafts, existingUnits } = params;
  const now = Date.now();
  const batch = writeBatch(firestore);
  const keptIds = new Set<string>();

  for (const draft of drafts) {
    let certificate = draft.certificate ?? null;
    if (draft.pendingFile) {
      certificate = await uploadStoreItemCertificate(firebaseApp, itemId, draft.serialNo.trim(), draft.pendingFile);
    }
    const testing = draft.testingInProgress === true;
    const payload = sanitizeFirestorePayload({
      itemId,
      serialNo: draft.serialNo.trim(),
      status: testing ? 'TESTING' : params.statusForNew ?? 'IN_STOCK',
      testingInProgress: testing,
      testDate: draft.testDate || '',
      expiryDate: draft.expiryDate || '',
      warningDays: Math.max(0, Math.floor(Number(draft.warningDays) || 0)),
      certificate: certificate ?? null,
      updatedAt: now,
    });
    if (draft.id) {
      keptIds.add(draft.id);
      const existing = existingUnits.find((unit) => unit.id === draft.id);
      batch.set(
        doc(firestore, 'store_item_units', draft.id),
        {
          ...payload,
          status: existing?.status === 'ISSUED' ? 'ISSUED' : testing ? 'TESTING' : 'IN_STOCK',
          issuedWorkerId: existing?.issuedWorkerId || '',
          issuedAssignmentId: existing?.issuedAssignmentId || '',
          issuedOfficeStaffId: existing?.issuedOfficeStaffId || '',
          lastIssueSlipId: existing?.lastIssueSlipId || '',
          createdAt: existing?.createdAt || now,
        },
        { merge: true },
      );
    } else {
      const ref = doc(collection(firestore, 'store_item_units'));
      keptIds.add(ref.id);
      batch.set(ref, {
        ...payload,
        createdAt: now,
      });
    }
  }

  for (const unit of existingUnits) {
    if (unit.itemId !== itemId) continue;
    if (unit.status === 'ISSUED' || unit.status === 'WRITTEN_OFF') continue;
    if (!keptIds.has(unit.id)) {
      batch.delete(doc(firestore, 'store_item_units', unit.id));
    }
  }

  await batch.commit();
}
