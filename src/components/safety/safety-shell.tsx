'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { useAppUser } from '@/hooks/use-app-user';
import { canUseSafetyWork } from '@/lib/safety/access';

export function SafetyShell({ children }: { children: ReactNode }) {
  const { currentUser, isLoading } = useAppUser();
  if (isLoading || !currentUser) {
    return <div className="flex min-h-screen items-center justify-center text-muted-foreground">กำลังโหลด…</div>;
  }
  if (!canUseSafetyWork(currentUser)) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-8 text-center text-muted-foreground">หน้านี้ใช้ได้สำหรับงานเซฟตี้</div>
      </AppShell>
    );
  }
  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      {children}
    </AppShell>
  );
}
