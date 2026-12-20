import type { WaveMonthTimesheetPhotoAttachment } from './misc';

export type SafetyProhibitedItem = {
  id: string;
  label: string;
};

export type SafetyBoardingCheckResult = 'pass' | 'fail';

export interface SafetyBoardingCheck {
  id: string;
  workerId: string;
  workerName: string;
  assignmentId: string;
  mobCycleNumber: number;
  contractId?: string;
  projectName?: string;
  customerId?: string;
  checkDate: string;
  prohibitedResults: Array<{ itemId: string; label: string; pass: boolean }>;
  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;
  alcoholMgPercent?: number | null;
  drugResult: SafetyBoardingCheckResult;
  result: SafetyBoardingCheckResult;
  note?: string;
  photos: WaveMonthTimesheetPhotoAttachment[];
  recordedByUserId: string;
  recordedByName: string;
  recordedAt: number;
  updatedAt: number;
}

export type SafetyIncidentKind = 'FIRST_AID' | 'SERIOUS';
export type SafetyIncidentStatus = 'RECORDED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface SafetyIncident {
  id: string;
  kind: SafetyIncidentKind;
  status: SafetyIncidentStatus;
  incidentDate: string;
  workerId?: string;
  workerName?: string;
  contractId?: string;
  projectName?: string;
  description: string;
  stoppedWork: boolean;
  sentToHospital: boolean;
  photos: WaveMonthTimesheetPhotoAttachment[];
  hoursBeforeReset?: number;
  recordedByUserId: string;
  recordedByName: string;
  recordedAt: number;
  approvedByUserId?: string;
  approvedByName?: string;
  approvedAt?: number;
  rejectReason?: string;
}

export interface SafetyHourReset {
  id: string;
  incidentId: string;
  resetAt: number;
  resetYmd: string;
  previousTotalHours: number;
  approvedByName: string;
}
