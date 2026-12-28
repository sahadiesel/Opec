'use client';

import { useMemo } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { useCollection, useFirestore, useMemoFirebase, useUser } from '@/firebase';
import type { BankAccount, User } from '@/lib/types';
import { isPettyCashLikeAccount, isBankAccountUsableStatus } from '@/lib/petty-cash/accounts';
import { userHoldsPettyCashAccount } from '@/lib/petty-cash/holder-access';

export function usePettyCashHolder(user: User | null | undefined) {
  const firestore = useFirestore();
  const { user: firebaseUser } = useUser();
  const uid = user?.id || firebaseUser?.uid || '';

  const heldQuery = useMemoFirebase(() => {
    if (!firestore || !uid) return null;
    return query(collection(firestore, 'bank_accounts'), where('holderUserId', '==', uid));
  }, [firestore, uid]);

  const { data: heldRows, isLoading } = useCollection<BankAccount>(heldQuery);

  const heldAccounts = useMemo(
    () =>
      (heldRows ?? [])
        .filter(isPettyCashLikeAccount)
        .filter(isBankAccountUsableStatus)
        .sort((a, b) => String(a.accountCode || '').localeCompare(String(b.accountCode || ''))),
    [heldRows],
  );

  const isHolder = userHoldsPettyCashAccount(user) || heldAccounts.length > 0;

  return { isHolder, heldAccounts, isLoading };
}
