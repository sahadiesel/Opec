import {
  collection,
  doc,
  getDocs,
  query,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { isPettyCashLikeAccount } from '@/lib/petty-cash/accounts';
import type { BankAccount } from '@/lib/types';

async function remainingPettyAccountIdsForHolder(
  db: Firestore,
  holderUserId: string,
  excludeAccountId?: string,
): Promise<string[]> {
  const q = query(collection(db, 'bank_accounts'), where('holderUserId', '==', holderUserId));
  const snap = await getDocs(q);
  const ids: string[] = [];
  for (const d of snap.docs) {
    if (excludeAccountId && d.id === excludeAccountId) continue;
    const data = d.data() as Partial<BankAccount>;
    if (!isPettyCashLikeAccount(data)) continue;
    ids.push(d.id);
  }
  return ids;
}

async function writeHolderFlags(
  db: Firestore,
  userId: string,
  accountIds: string[],
): Promise<void> {
  const uid = userId.trim();
  if (!uid) return;
  await updateDoc(doc(db, 'users', uid), {
    pettyCashHolder: accountIds.length > 0,
    pettyCashAccountIds: accountIds,
    updatedAt: Date.now(),
  });
}

/**
 * อัปเดตธงผู้ถือกองบน users/{uid} หลังสร้าง/แก้บัญชี Petty
 * เพื่อให้เมนู PCASH ขึ้นหน้าเว็บของผู้ถือบัญชี
 */
export async function syncPettyCashHolderUserFlags(
  db: Firestore,
  params: {
    accountId: string;
    previousHolderUserId?: string | null;
    nextHolderUserId?: string | null;
  },
): Promise<void> {
  const prev = String(params.previousHolderUserId || '').trim();
  const next = String(params.nextHolderUserId || '').trim();
  const accountId = params.accountId.trim();
  if (!accountId) return;

  if (prev && prev !== next) {
    const remaining = await remainingPettyAccountIdsForHolder(db, prev, accountId);
    await writeHolderFlags(db, prev, remaining);
  }

  if (next) {
    const remaining = await remainingPettyAccountIdsForHolder(db, next);
    const ids = remaining.includes(accountId) ? remaining : [...remaining, accountId];
    await writeHolderFlags(db, next, ids);
  }
}
