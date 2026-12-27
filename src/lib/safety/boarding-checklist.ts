import type {
  SafetyMedicineStatus,
  SafetyProhibitedItem,
  SafetyProhibitedResult,
} from '@/lib/types';

export function isMedicineChecklistItem(
  item: Pick<SafetyProhibitedItem, 'kind'> | Pick<SafetyProhibitedResult, 'kind' | 'medicineStatus'>,
): boolean {
  return item.kind === 'medicine' || ('medicineStatus' in item && Boolean(item.medicineStatus));
}

export function medicineStatusOf(
  itemId: string,
  medicineStatus: Record<string, SafetyMedicineStatus>,
): SafetyMedicineStatus {
  return medicineStatus[itemId] === 'declared' ? 'declared' : 'none';
}

export function checklistItemPasses(result: SafetyProhibitedResult): boolean {
  if (isMedicineChecklistItem(result)) return true;
  return result.pass !== false;
}

export function checklistResultsPass(results: SafetyProhibitedResult[] | undefined): boolean {
  return (results ?? []).every((result) => checklistItemPasses(result));
}

export function buildChecklistResults(input: {
  items: SafetyProhibitedItem[];
  pass: Record<string, boolean>;
  notes: Record<string, string>;
  medicineStatus: Record<string, SafetyMedicineStatus>;
}): SafetyProhibitedResult[] {
  return input.items.map((item) => {
    const details = (item.details || '').trim();
    if (isMedicineChecklistItem(item)) {
      const status = medicineStatusOf(item.id, input.medicineStatus);
      return {
        itemId: item.id,
        label: item.label,
        details,
        kind: 'medicine',
        pass: true,
        medicineStatus: status,
        note: status === 'declared' ? (input.notes[item.id] || '').trim() : '',
      };
    }
    return {
      itemId: item.id,
      label: item.label,
      details,
      kind: 'check',
      pass: input.pass[item.id] === true,
      note: (input.notes[item.id] || '').trim(),
    };
  });
}

export function declaredMedicineMissingNote(results: SafetyProhibitedResult[]): boolean {
  return results.some(
    (result) => isMedicineChecklistItem(result) && result.medicineStatus === 'declared' && !(result.note || '').trim(),
  );
}

export function checklistResultLabel(result: SafetyProhibitedResult): string {
  if (isMedicineChecklistItem(result)) {
    return result.medicineStatus === 'declared' ? 'สำแดงแล้ว' : 'ไม่มี';
  }
  return result.pass ? 'ไม่พบ' : 'พบ';
}

export function prohibitedSummary(rows: SafetyProhibitedResult[] | undefined): string {
  return (rows ?? [])
    .map((item) => {
      const note = (item.note || '').trim();
      return `${item.label}: ${checklistResultLabel(item)}${note ? ` (${note})` : ''}`;
    })
    .join(', ') || '—';
}

export function checklistItemsFromResults(rows: SafetyProhibitedResult[] | undefined): SafetyProhibitedItem[] {
  return (rows ?? []).map((row) => ({
    id: row.itemId,
    label: row.label,
    details: row.details || '',
    kind: isMedicineChecklistItem(row) ? 'medicine' : 'check',
  }));
}
