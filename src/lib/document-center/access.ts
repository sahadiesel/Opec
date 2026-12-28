import type { User } from '@/lib/types';
import {
  getPrimaryLegacyRole,
  isAccountingManager,
  isAccountingOfficer,
  isExecutiveViewer,
  isHrManager,
  isOperationManager,
  isOperationsOfficer,
  isPayrollOfficer,
  isPrimaryHrOfficer,
  isStoreOfficer,
  isSystemAdmin,
  isTimekeeper,
} from '@/lib/permission-core';
import { isClient } from '@/lib/permissions';
import { isSimpleAdmin, isSimpleInternalEligible } from '@/lib/simple-tier-model';
import type { DocumentCenterDepartment } from '@/lib/document-center/departments';

function isDocumentCenterAdmin(user: User | null | undefined): boolean {
  if (!user) return false;
  return isSystemAdmin(user) || isSimpleAdmin(user);
}

/** พนักงานภายในอ่านเอกสารได้ทุกแผนก — ลูกค้าพอร์ทัลเข้าไม่ได้ */
export function canReadDocumentCenter(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isClient(user)) return false;
  if (isDocumentCenterAdmin(user) || isExecutiveViewer(user)) return true;
  return isSimpleInternalEligible(user);
}

function roleKey(user: User): string | null {
  return getPrimaryLegacyRole(user);
}

/** อัปโหลดได้เฉพาะแผนกของสิทธิ์ตนเอง — แอดมินอัปโหลดได้เฉพาะเอกสารบริษัทและระบบ */
export function canUploadDocumentCenterDepartment(
  user: User | null | undefined,
  department: DocumentCenterDepartment,
): boolean {
  if (!user || !canReadDocumentCenter(user)) return false;
  if (isExecutiveViewer(user)) return false;

  if (department === 'company') return isDocumentCenterAdmin(user);
  if (isDocumentCenterAdmin(user)) return false;

  const role = roleKey(user);
  if (department === 'operations') {
    return (
      isOperationsOfficer(user) ||
      isOperationManager(user) ||
      isStoreOfficer(user) ||
      isTimekeeper(user) ||
      role === 'operations_officer' ||
      role === 'operations_manager' ||
      role === 'store_officer' ||
      role === 'timekeeper'
    );
  }
  if (department === 'hr') {
    return (
      isHrManager(user) ||
      isPrimaryHrOfficer(user) ||
      isPayrollOfficer(user) ||
      role === 'hr_manager' ||
      role === 'hr_officer' ||
      role === 'payroll_officer'
    );
  }
  return (
    isAccountingManager(user) ||
    isAccountingOfficer(user) ||
    role === 'accounting_manager' ||
    role === 'accounting_officer'
  );
}

/** ลบเอกสารได้เฉพาะแอดมิน */
export function canDeleteDocumentCenterDocument(user: User | null | undefined): boolean {
  return isDocumentCenterAdmin(user);
}
