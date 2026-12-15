function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** จุดในวงเล็บของบรรทัด Mob/Demob — ใช้รวมบรรทัดที่อยู่เดียวกัน */
export function mobDemobLocationLabelFromDescription(description: string): string {
  const matches = [...String(description || '').matchAll(/\(([^)]+)\)/g)];
  const label = matches.map((m) => m[1]?.trim() || '').find((s) => s.length > 0);
  return label || String(description || '').trim();
}

function isMobDemobRoundTripLine(line: { eventType?: string; description: string }): boolean {
  if (line.eventType === 'trip_mob_demob_round_trip') return true;
  return /ค่า Mob\/Demob ไป-กลับ|Mob\/Demob round-trip fee/i.test(line.description || '');
}

type MobDemobCollapsibleLine = {
  description: string;
  eventType?: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  workerId?: string;
  workerName?: string;
  positionId?: string;
  timesheetIds?: string[];
};

/** จุดเดียวกัน + ราคาเดียวกัน = หนึ่งบรรทัด ไม่ใส่ชื่อคนหรือตำแหน่ง */
export function collapseSameLocationMobDemobLines<T extends MobDemobCollapsibleLine>(lines: T[]): T[] {
  const out: T[] = [];
  const indexByKey = new Map<string, number>();
  for (const line of lines) {
    if (!isMobDemobRoundTripLine(line)) {
      out.push(line);
      continue;
    }
    const loc = mobDemobLocationLabelFromDescription(line.description);
    const price = roundMoney(Number(line.unitPrice) || 0);
    const key = `${loc}__${price}`;
    const quantity = Number(line.quantity) || 0;
    const hit = indexByKey.get(key);
    if (hit == null) {
      indexByKey.set(key, out.length);
      const collapsed = {
        ...line,
        description: `ค่า Mob/Demob ไป-กลับ (${loc})`,
        quantity,
        unitPrice: price,
        amount: roundMoney(price * quantity),
      };
      delete (collapsed as { workerId?: string }).workerId;
      delete (collapsed as { workerName?: string }).workerName;
      delete (collapsed as { positionId?: string }).positionId;
      out.push(collapsed);
      continue;
    }
    const prev = out[hit]!;
    const nextQty = (Number(prev.quantity) || 0) + quantity;
    const timesheetIds = [...(prev.timesheetIds ?? []), ...(line.timesheetIds ?? [])];
    const merged = {
      ...prev,
      quantity: nextQty,
      unitPrice: price,
      amount: roundMoney(price * nextQty),
      timesheetIds: timesheetIds.length > 0 ? [...new Set(timesheetIds)] : prev.timesheetIds,
    };
    delete (merged as { workerId?: string }).workerId;
    delete (merged as { workerName?: string }).workerName;
    delete (merged as { positionId?: string }).positionId;
    out[hit] = merged;
  }
  return out;
}

type PositionPriceLine = MobDemobCollapsibleLine & {
  lineSource?: string;
  workerIds?: string[];
};

function isHourBillingLine(line: { eventType?: string; description: string }): boolean {
  const eventType = line.eventType || '';
  if (
    eventType === 'ot_1.5' ||
    eventType === 'ot_2.0' ||
    eventType === 'ot_3.0' ||
    eventType === 'sell_overflow_normal'
  ) {
    return true;
  }
  return /ชม\.|\bhrs\b/i.test(line.description || '');
}

function workerCountFromDescription(description: string): number {
  const thai = description.match(/พนักงาน\s+(\d+)\s*คน/);
  if (thai) return Number(thai[1]) || 0;
  const english = description.match(/(\d+)\s+workers/i);
  if (english) return Number(english[1]) || 0;
  return 0;
}

function formatBillingQty(n: number): string {
  const rounded = roundMoney(n);
  if (Math.abs(rounded - Math.round(rounded)) < 1e-9) return String(Math.round(rounded));
  return rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function descriptionWithMergedTotals(
  description: string,
  quantity: number,
  workerCount: number,
  hours: boolean,
): string {
  const qty = formatBillingQty(quantity);
  const english = /\bworkers\b|person-days|\bhrs\b/i.test(description);
  const phrase = english
    ? hours
      ? `(Total ${qty} hrs${workerCount > 0 ? `, ${workerCount} workers` : ''})`
      : `(Total ${qty} person-days${workerCount > 0 ? `, ${workerCount} workers` : ''})`
    : hours
      ? `(รวม ${qty} ชม.${workerCount > 0 ? ` · พนักงาน ${workerCount} คน` : ''})`
      : `(รวม ${qty} คน-วัน${workerCount > 0 ? ` · พนักงาน ${workerCount} คน` : ''})`;
  const base = description.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return `${base} ${phrase}`;
}

function canMergePositionPriceLine(line: PositionPriceLine): boolean {
  if (isMobDemobRoundTripLine(line)) return false;
  const source = line.lineSource;
  if (source === 'manual' || source === 'po_line' || source === 'quotation_line') return false;
  return Boolean(String(line.positionId || '').trim() && String(line.eventType || '').trim());
}

/** ตำแหน่งเดียวกัน + ประเภทค่าเดียวกัน + ราคาต่อหน่วยเดียวกัน = หนึ่งบรรทัด */
export function mergeSamePositionUnitPriceLines<T extends PositionPriceLine>(lines: T[]): T[] {
  const out: T[] = [];
  const indexByKey = new Map<string, number>();
  for (const line of lines) {
    if (!canMergePositionPriceLine(line)) {
      out.push(line);
      continue;
    }
    const price = roundMoney(Number(line.unitPrice) || 0);
    const key = `${String(line.positionId).trim()}__${String(line.eventType).trim()}__${price}`;
    const quantity = Number(line.quantity) || 0;
    const hit = indexByKey.get(key);
    if (hit == null) {
      indexByKey.set(key, out.length);
      out.push({
        ...line,
        unitPrice: price,
        quantity,
        amount: roundMoney(Number(line.amount) || price * quantity),
        ...(line.workerIds?.length ? { workerIds: [...line.workerIds] } : {}),
      });
      continue;
    }
    const prev = out[hit]!;
    const nextQty = roundMoney((Number(prev.quantity) || 0) + quantity);
    const timesheetIds = [...new Set([...(prev.timesheetIds ?? []), ...(line.timesheetIds ?? [])])];
    const bothHaveWorkers = Boolean(prev.workerIds?.length && line.workerIds?.length);
    const workerIds = bothHaveWorkers
      ? [...new Set([...(prev.workerIds ?? []), ...(line.workerIds ?? [])])]
      : undefined;
    const workerCount = workerIds
      ? workerIds.length
      : workerCountFromDescription(prev.description) + workerCountFromDescription(line.description);
    const merged = {
      ...prev,
      quantity: nextQty,
      unitPrice: price,
      amount: roundMoney(price * nextQty),
      description: descriptionWithMergedTotals(prev.description, nextQty, workerCount, isHourBillingLine(prev)),
      ...(timesheetIds.length > 0 ? { timesheetIds } : {}),
    };
    if (workerIds) merged.workerIds = workerIds;
    else delete merged.workerIds;
    out[hit] = merged;
  }
  return out;
}

/** รวมตำแหน่งราคาเดียวกัน แล้วรวมค่า Mob/Demob จุดเดียวกัน */
export function prepareCommercialBillingLines<T extends PositionPriceLine>(lines: T[]): T[] {
  return collapseSameLocationMobDemobLines(mergeSamePositionUnitPriceLines(lines));
}
