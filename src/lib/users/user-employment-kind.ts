import type { ExecutivePayrollStaff, OfficeStaff, User, Worker } from '@/lib/types';
import { deriveBusinessRoleKey } from '@/lib/auth-mapping';

export type UserEmploymentKind = 'office' | 'company_worker' | 'lump_sum_worker' | 'executive' | 'other';

export const USER_EMPLOYMENT_KIND_OPTIONS: Array<{ value: UserEmploymentKind | 'all'; label: string }> = [
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'office', label: 'พนักงานออฟฟิศ' },
  { value: 'company_worker', label: 'ลูกจ้างบริษัท' },
  { value: 'lump_sum_worker', label: 'ลูกจ้างเหมา' },
  { value: 'executive', label: 'ผู้บริหาร' },
];

export function userEmploymentKindLabel(kind: UserEmploymentKind): string {
  if (kind === 'office') return 'พนักงานออฟฟิศ';
  if (kind === 'company_worker') return 'ลูกจ้างบริษัท';
  if (kind === 'lump_sum_worker') return 'ลูกจ้างเหมา';
  if (kind === 'executive') return 'ผู้บริหาร';
  return '—';
}

function normEmail(value: string | undefined): string {
  return (value || '').trim().toLowerCase();
}

export function resolveUserEmploymentKind(
  user: User,
  registries: {
    officeStaff: OfficeStaff[];
    workers: Worker[];
    executives: ExecutivePayrollStaff[];
  },
): UserEmploymentKind {
  const executive = registries.executives.find((row) => row.linkedUserId === user.id);
  if (executive) return 'executive';

  const office = registries.officeStaff.find((row) => row.linkedUserId === user.id);
  if (office) return office.payrollBand === 'EXECUTIVE' ? 'executive' : 'office';

  const worker =
    registries.workers.find((row) => row.linkedUserId === user.id) ||
    registries.workers.find((row) => normEmail(row.email) && normEmail(row.email) === normEmail(user.email));
  if (worker) return worker.payrollEngagementKind === 'LUMP_SUM' ? 'lump_sum_worker' : 'company_worker';

  if (deriveBusinessRoleKey(user) === 'executive') return 'executive';
  return 'other';
}
