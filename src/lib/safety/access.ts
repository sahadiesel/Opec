import type { User } from '@/lib/types';
import {
  isHrManager,
  isOperationManager,
  isOperationsOfficer,
  isSystemAdmin,
} from '@/lib/permission-core';
import { isSimpleAdmin } from '@/lib/simple-tier-model';

/** เจ้าหน้าที่เซฟตี้ใช้สิทธิ์ operations officer และผู้จัดการที่เกี่ยวข้อง */
export function canUseSafetyWork(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isSystemAdmin(user) || isSimpleAdmin(user)) return true;
  if (isOperationsOfficer(user) || isOperationManager(user) || isHrManager(user)) return true;
  return false;
}

export function canApproveSafetyIncident(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isSystemAdmin(user) || isSimpleAdmin(user)) return true;
  return isOperationManager(user) || isHrManager(user);
}

export function canEditSafetyPanelSubstances(user: User | null | undefined): boolean {
  if (!user) return false;
  return isSystemAdmin(user) || isSimpleAdmin(user);
}

export function canDeleteSafetyRecord(user: User | null | undefined): boolean {
  if (!user) return false;
  return isSystemAdmin(user) || isSimpleAdmin(user);
}
