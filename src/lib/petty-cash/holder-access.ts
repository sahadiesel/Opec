import type { User } from '@/lib/types';
import {
  canView,
  isOperationManager,
  isSystemAdmin,
} from '@/lib/permissions';
import { isSimpleAdmin } from '@/lib/simple-tier-model';
import {
  getEffectiveAccessGroup,
  getEffectiveAccessLevel,
  getPrimaryLegacyRole,
  isHrManager,
  isOperationGroupMember,
  isOperationsPillarExecutive,
} from '@/lib/permission-core';

/** ผู้จัดการปฏิบัติการ / แอดมิน — เห็นทุกกอง Petty ตามสิทธิ์เดิม */
export function canOverseeAllPettyCashFunds(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isSystemAdmin(user) || isSimpleAdmin(user)) return true;
  if (isOperationManager(user)) return true;
  return (
    isOperationsPillarExecutive(user) &&
    isOperationGroupMember(user) &&
    getEffectiveAccessLevel(user) === 'manager' &&
    getEffectiveAccessGroup(user) === 'operations' &&
    !isHrManager(user) &&
    getPrimaryLegacyRole(user) !== 'sales_manager' &&
    getPrimaryLegacyRole(user) !== 'store_officer'
  );
}

export function userHoldsPettyCashAccount(user: User | null | undefined): boolean {
  if (!user) return false;
  if (user.pettyCashHolder) return true;
  return Array.isArray(user.pettyCashAccountIds) && user.pettyCashAccountIds.length > 0;
}

export function canAccessOperationsPettyCashPage(
  user: User | null | undefined,
  profile?: Parameters<typeof canView>[2],
): boolean {
  if (!user) return false;
  if (canView(user, 'operations_petty_cash', profile)) return true;
  return userHoldsPettyCashAccount(user);
}

export function withPettyCashHolderOverlay(user: User, isHolder: boolean): User {
  if (!isHolder || user.pettyCashHolder) return user;
  return { ...user, pettyCashHolder: true };
}
