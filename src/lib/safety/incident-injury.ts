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

export function safetyIncidentInjuryLabel(
  row: Pick<SafetyIncident, 'injuryLevel' | 'stoppedWork' | 'sentToHospital'>,
): string {
  const level = safetyIncidentInjuryLevel(row);
  const option = SAFETY_INCIDENT_INJURY_OPTIONS.find((item) => item.value === level);
  return option?.label ?? 'ปฐมพยาบาล';
}

export function safetyIncidentIsSerious(level: SafetyIncidentInjuryLevel | null): boolean {
  return level === 'REST' || level === 'HOSPITAL';
}
