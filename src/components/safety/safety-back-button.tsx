'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function SafetyBackButton({ href, label = 'ย้อนกลับ' }: { href: string; label?: string }) {
  return (
    <Button variant="ghost" size="sm" asChild className="gap-1 px-2">
      <Link href={href}>
        <ArrowLeft className="h-4 w-4" />
        {label}
      </Link>
    </Button>
  );
}
