import type { WaveMonthTimesheetPhotoAttachment } from './misc';

export type SafetyProhibitedItemKind = 'check' | 'medicine';

export type SafetyMedicineStatus = 'none' | 'declared';

export type SafetyProhibitedItem = {
  id: string;
  label: string;
  /** รายละเอียดที่ครอบคลุมเวลาตรวจ เช่น ตัวอย่างสิ่งของในกลุ่มนี้ */
  details?: string;
  /** check = ติ๊กเมื่อไม่พบ, medicine = เลือก ไม่มี / สำแดงแล้ว */
  kind?: SafetyProhibitedItemKind;
};

export type SafetyProhibitedResult = {
  itemId: string;
  label: string;
  details?: string;
  kind?: SafetyProhibitedItemKind;
  pass: boolean;
  /** บันทึกเพิ่มของแถวนี้ หรือรายละเอียดยาเมื่อสำแดงแล้ว */
  note?: string;
  medicineStatus?: SafetyMedicineStatus;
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
  prohibitedResults: SafetyProhibitedResult[];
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

export type SafetyIncidentKind = 'FIRST_AID' | 'SERIOUS' | 'NEAR_MISS';
export type SafetyIncidentStatus = 'RECORDED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
/** ระดับการบาดเจ็บที่บันทึกในรายงานอุบัติเหตุ */
export type SafetyIncidentInjuryLevel = 'MINOR_CAN_WORK' | 'REST' | 'HOSPITAL';

export type SafetyIncidentEditChange = {
  field: string;
  label: string;
  from: string;
  to: string;
};

export type SafetyIncidentEditLog = {
  at: number;
  byUserId: string;
  byName: string;
  changes: SafetyIncidentEditChange[];
};

export interface SafetyIncident {
  id: string;
  kind: SafetyIncidentKind;
  status: SafetyIncidentStatus;
  incidentDate: string;
  workerId?: string;
  workerName?: string;
  contractId?: string;
  projectName?: string;
  customerName?: string;
  description: string;
  stoppedWork: boolean;
  sentToHospital: boolean;
  /** รายการใหม่บันทึกระดับนี้ — รายการเก่ายังอ่านจาก stoppedWork / sentToHospital */
  injuryLevel?: SafetyIncidentInjuryLevel;
  photos: WaveMonthTimesheetPhotoAttachment[];
  hoursBeforeReset?: number;
  recordedByUserId: string;
  recordedByName: string;
  recordedAt: number;
  /** วันที่บันทึก yyyy-mm-dd — รายการเก่าใช้วันจาก recordedAt */
  recordedDate?: string;
  approvedByUserId?: string;
  approvedByName?: string;
  approvedAt?: number;
  rejectReason?: string;
  investigation?: string;
  cause?: string;
  correctiveAction?: string;
  correctiveDueYmd?: string;
  correctiveStatus?: 'OPEN' | 'CLOSED';
  correctiveClosedAt?: number;
  correctiveClosedByName?: string;
  /** ประวัติการแก้ไข — ใครแก้อะไรเมื่อไหร่ */
  editLogs?: SafetyIncidentEditLog[];
}

export interface SafetyHourReset {
  id: string;
  incidentId: string;
  resetAt: number;
  resetYmd: string;
  previousTotalHours: number;
  approvedByName: string;
}
