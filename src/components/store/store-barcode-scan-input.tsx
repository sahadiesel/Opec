'use client';

import { useRef, useState } from 'react';
import { ScanBarcode } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Props = {
  id?: string;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  onScan: (code: string) => void;
};

export function StoreBarcodeScanInput({
  id = 'store-barcode-scan',
  label = 'สแกนบาร์โค้ด',
  placeholder = 'ยิงบาร์โค้ดแล้วเครื่องจะส่งรหัสให้อัตโนมัติ',
  disabled,
  onScan,
}: Props) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = (raw: string) => {
    const code = raw.trim();
    setValue('');
    if (!code) return;
    onScan(code);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  return (
    <div className="space-y-1">
      {label ? <Label htmlFor={id}>{label}</Label> : null}
      <div className="relative">
        <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          id={id}
          value={value}
          disabled={disabled}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={placeholder}
          className="h-11 pl-9 font-mono"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            submit(value);
          }}
        />
      </div>
    </div>
  );
}
