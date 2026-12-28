import type { BankAccount } from '@/lib/types';

export function normalizedBankAccountTypeKey(a: Partial<BankAccount>): string {
  return String(a.accountType ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

/** กอง Petty — รองรับข้อมูลเก่าที่อาจไม่มี accountType แต่ตั้ง bankName เป็น Petty Cash ตอนสร้าง */
export function isPettyCashLikeAccount(a: Partial<BankAccount>): boolean {
  if (normalizedBankAccountTypeKey(a) === 'PETTY_CASH') return true;
  const bn = String(a.bankName ?? '').trim().toLowerCase();
  return bn === 'petty cash';
}

/** ยังใช้กองได้ — ข้อมูลเก่าอาจไม่มีฟิลด์ status */
export function isBankAccountUsableStatus(a: Partial<BankAccount>): boolean {
  const s = a.status;
  if (s == null || String(s).trim() === '') return true;
  const u = String(s).trim().toUpperCase();
  return u !== 'INACTIVE';
}

export function isCompanyBankAccount(a: Partial<BankAccount>): boolean {
  return !isPettyCashLikeAccount(a);
}

export function bankAccountTransferLabel(a: Partial<BankAccount>): string {
  const code = String(a.accountCode || a.id || '').trim();
  const name = String(a.accountName || a.bankName || '').trim();
  const type = isPettyCashLikeAccount(a) ? 'Petty Cash' : String(a.bankName || a.accountType || '').trim();
  return [code, name, type].filter(Boolean).join(' — ');
}
