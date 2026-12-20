'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export function SafetyAdminDeleteButton({
  itemLabel,
  onDelete,
}: {
  itemLabel: string;
  onDelete: () => Promise<void>;
}) {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [busy, setBusy] = useState(false);

  const runDelete = async () => {
    setBusy(true);
    try {
      await onDelete();
      setStep(0);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8 text-destructive"
        aria-label={`ลบ ${itemLabel}`}
        onClick={() => setStep(1)}
      >
        <Trash2 className="h-4 w-4" />
      </Button>

      <AlertDialog open={step > 0} onOpenChange={(open) => { if (!open && !busy) setStep(0); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{step === 2 ? 'ยืนยันอีกครั้งก่อนลบ' : 'ลบรายการนี้?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {step === 2
                ? `การลบนี้กู้คืนไม่ได้ ยืนยันอีกครั้งเพื่อลบ ${itemLabel}`
                : `${itemLabel} จะถูกลบออกจากประวัติ กดยืนยันเพื่อไปขั้นถัดไป`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>ยกเลิก</AlertDialogCancel>
            {step === 1 ? (
              <Button type="button" onClick={() => setStep(2)}>ยืนยันขั้นที่ 1</Button>
            ) : (
              <AlertDialogAction
                disabled={busy}
                onClick={(e) => {
                  e.preventDefault();
                  void runDelete();
                }}
              >
                ยืนยันลบ
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
