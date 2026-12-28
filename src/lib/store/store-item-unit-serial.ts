import type { StoreItem, StoreItemUnit } from '@/lib/types';

export function normalizeStoreSerial(value: string): string {
  return value.trim().toUpperCase();
}

export function serialsMatch(a: string, b: string): boolean {
  return normalizeStoreSerial(a) === normalizeStoreSerial(b) && Boolean(normalizeStoreSerial(a));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function reservedStoreSerialSet(serials: Iterable<string>): Set<string> {
  const used = new Set<string>();
  for (const serial of serials) {
    const key = normalizeStoreSerial(serial);
    if (key) used.add(key);
  }
  return used;
}

export function nextStoreItemUnitSerial(itemCode: string, reserved: Iterable<string>): string {
  const prefix = normalizeStoreSerial(itemCode) || 'UNIT';
  const used = reservedStoreSerialSet(reserved);
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`);
  let next = 1;
  for (const serial of used) {
    const match = serial.match(pattern);
    if (!match) continue;
    const n = Number(match[1]);
    if (Number.isFinite(n) && n >= next) next = n + 1;
  }
  let candidate = `${prefix}-${String(next).padStart(4, '0')}`;
  while (used.has(candidate)) {
    next += 1;
    candidate = `${prefix}-${String(next).padStart(4, '0')}`;
  }
  return candidate;
}

export function findStoreItemUnitBySerial(
  units: StoreItemUnit[] | undefined,
  serial: string,
): StoreItemUnit | undefined {
  const key = normalizeStoreSerial(serial);
  if (!key) return undefined;
  return (units ?? []).find((unit) => normalizeStoreSerial(unit.serialNo || '') === key);
}

export function findStoreItemByCode(items: StoreItem[] | undefined, code: string): StoreItem | undefined {
  const key = normalizeStoreSerial(code);
  if (!key) return undefined;
  return (items ?? []).find((item) => normalizeStoreSerial(item.itemCode || '') === key);
}

export function collectDraftSerials(
  drafts: Array<{ serialNo?: string } | null | undefined> | undefined,
): string[] {
  return (drafts ?? []).map((draft) => draft?.serialNo || '').filter((serial) => serial.trim());
}
