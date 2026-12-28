import type { SafetyIncident, SafetyIncidentInjuryLevel } from '@/lib/types';

export const SAFETY_INCIDENT_INJURY_OPTIONS: Array<{
  value: SafetyIncidentInjuryLevel;
  label: string;
}> = [
  { value: 'MINOR_CAN_WORK', label: '1. บาดเจ็บเล็กน้อยทำงานได้' },
  { value: 'REST', label: '2. บาดเจ็บต้องหยุดพัก' },
  { value: 'HOSPITAL', label: '3. บาดเจ็บส่งโรงพยาบาล' },
];

export function safetyIncidentInjuryLevel(
  row: Pick<SafetyIncident, 'injuryLevel' | 'stoppedWork' | 'sentToHospital'>,
): SafetyIncidentInjuryLevel | null {
  if (row.injuryLevel === 'MINOR_CAN_WORK' || row.injuryLevel === 'REST' || row.injuryLevel === 'HOSPITAL') {
    return row.injuryLevel;
  }
  if (row.sentToHospital) return 'HOSPITAL';
  if (row.stoppedWork) return 'REST';
  return null;
}

const INJURY_LABEL_EN: Record<SafetyIncidentInjuryLevel, string> = {
  MINOR_CAN_WORK: 'Minor injury, can continue work',
  REST: 'Injury requiring rest',
  HOSPITAL: 'Injury sent to hospital',
};

export function safetyIncidentInjuryLabel(
  row: Pick<SafetyIncident, 'kind' | 'injuryLevel' | 'stoppedWork' | 'sentToHospital'>,
  locale: 'th' | 'en' = 'th',
): string {
  if (row.kind === 'NEAR_MISS') return locale === 'en' ? 'Near miss' : 'เกือบเกิดอุบัติเหตุ';
  const level = safetyIncidentInjuryLevel(row);
  if (locale === 'en') return level ? INJURY_LABEL_EN[level] : 'First aid';
  const option = SAFETY_INCIDENT_INJURY_OPTIONS.find((item) => item.value === level);
  return option?.label ?? 'ปฐมพยาบาล';
}

export function safetyIncidentKindLabel(kind: SafetyIncident['kind'] | undefined, locale: 'th' | 'en' = 'th'): string {
  if (kind === 'NEAR_MISS') return locale === 'en' ? 'Near miss' : 'เกือบเกิดอุบัติเหตุ';
  if (kind === 'SERIOUS') return locale === 'en' ? 'Serious' : 'ร้ายแรง';
  return locale === 'en' ? 'First aid' : 'ปฐมพยาบาล';
}

export function safetyIncidentStatusLabel(status: SafetyIncident['status'], locale: 'th' | 'en' = 'th'): string {
  if (status === 'PENDING_APPROVAL') return locale === 'en' ? 'Pending approval' : 'รออนุมัติ';
  if (status === 'APPROVED') return locale === 'en' ? 'Approved' : 'อนุมัติแล้ว';
  if (status === 'REJECTED') return locale === 'en' ? 'Rejected' : 'ไม่อนุมัติ';
  return locale === 'en' ? 'Recorded' : 'บันทึกแล้ว';
}

export function safetyIncidentIsSerious(level: SafetyIncidentInjuryLevel | null): boolean {
  return level === 'REST' || level === 'HOSPITAL';
}

export function safetyIncidentFormGaps(input: {
  description: string;
  nearMiss: boolean;
  injuryLevel: SafetyIncidentInjuryLevel | null;
  investigation: string;
  cause: string;
  correctiveAction: string;
  correctiveDueYmd: string;
}): string[] {
  const gaps: string[] = [];
  if (!input.description.trim()) gaps.push('รายละเอียดสิ่งที่เกิดขึ้น');
  if (!input.nearMiss && !input.injuryLevel) gaps.push('ระดับการบาดเจ็บ');
  if (!input.investigation.trim()) gaps.push('การสอบสวน');
  if (!input.cause.trim()) gaps.push('สาเหตุ');
  if (!input.correctiveAction.trim()) gaps.push('มาตรการแก้ไข');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.correctiveDueYmd.trim())) gaps.push('วันครบกำหนดแก้ไข');
  return gaps;
}
