import type {
  Assignment,
  ChecklistItemStatus,
  MobilizationRequirementFulfillmentLine,
  PositionCertificateRequirement,
  PositionPPERequirement,
  PositionToolRequirement,
  Worker,
  WorkerCertificate,
  WorkerDocument,
  WorkerMedicalRecord,
  WorkerRequirementSkip,
} from '@/lib/types';
import { isStoredExpiryPast } from '@/lib/date-thai';
import {
  buildManualRequirementSkipPredicate,
  mandatoryCertificateComplianceMet,
  resolveCredentialHasExpiry,
  type CredentialCatalogLookup,
} from '@/lib/position-certificate-compliance';
import {
  fulfillmentLineDocId,
  mobilizationStoreLinesComplete,
} from '@/lib/store/mobilization-fulfillment';

function status(ok: boolean): ChecklistItemStatus {
  return ok ? 'pass' : 'missing';
}

export function passportOrIdReady(
  worker: Pick<Worker, 'passportNo' | 'thaiNationalId'> | null | undefined,
  documents: WorkerDocument[],
  catalogLookup: CredentialCatalogLookup,
  now = Date.now(),
): boolean {
  const hasIdentity = Boolean((worker?.passportNo || '').trim() || (worker?.thaiNationalId || '').trim());
  if (!hasIdentity) return false;
  return !documents.some((doc) => {
    const catalogItem = catalogLookup(doc.documentType);
    if (!resolveCredentialHasExpiry(undefined, catalogItem)) return false;
    return isStoredExpiryPast(doc.expiryDate, now);
  });
}

export function medicalReady(medicals: WorkerMedicalRecord[], now = Date.now()): boolean {
  const latest = [...medicals].sort((a, b) => Number(b.expiryDate || 0) - Number(a.expiryDate || 0))[0];
  if (!latest) return false;
  if (latest.fitStatus === 'unfit') return false;
  return Number(latest.expiryDate || 0) >= now;
}

function offshoreOnlyCertificate(req: PositionCertificateRequirement): boolean {
  const code = (req.certificateCode || '').trim().toUpperCase();
  const name = req.certificateName || '';
  return code === 'BOSIET' || code === 'OGUK' || code === 'H2S' || /BOSIET|OGUK|H2S/i.test(name);
}

export function certificatesReady(input: {
  workMode: Assignment['workMode'];
  requirements: PositionCertificateRequirement[];
  certificates: WorkerCertificate[];
  documents: WorkerDocument[];
  skips: WorkerRequirementSkip[];
  catalogLookup: CredentialCatalogLookup;
  now?: number;
}): boolean {
  const manualSkip = buildManualRequirementSkipPredicate(input.skips);
  return mandatoryCertificateComplianceMet(
    input.requirements,
    input.certificates,
    input.documents,
    input.now ?? Date.now(),
    (req) => manualSkip(req) || (input.workMode !== 'OFFSHORE' && offshoreOnlyCertificate(req)),
    input.catalogLookup,
  );
}

export function equipmentKindReady(
  kind: 'ppe' | 'tool',
  requirements: Array<PositionPPERequirement | PositionToolRequirement>,
  fulfillment: Map<string, MobilizationRequirementFulfillmentLine>,
): boolean {
  if (kind === 'ppe') {
    return mobilizationStoreLinesComplete(requirements as PositionPPERequirement[], [], fulfillment);
  }
  return mobilizationStoreLinesComplete([], requirements as PositionToolRequirement[], fulfillment);
}

export function fulfillmentMapFromLines(
  lines: MobilizationRequirementFulfillmentLine[],
): Map<string, MobilizationRequirementFulfillmentLine> {
  const map = new Map<string, MobilizationRequirementFulfillmentLine>();
  for (const line of lines) {
    const id = line.id || fulfillmentLineDocId(line.kind === 'tool' ? 'tool' : 'ppe', line.positionRequirementId);
    map.set(id, line);
  }
  return map;
}

export function liveMobilizationChecklist(input: {
  assignment: Pick<Assignment, 'workMode'>;
  worker: Pick<Worker, 'passportNo' | 'thaiNationalId'> | null | undefined;
  documents: WorkerDocument[];
  medicals: WorkerMedicalRecord[];
  certificates: WorkerCertificate[];
  requirements: PositionCertificateRequirement[];
  skips: WorkerRequirementSkip[];
  catalogLookup: CredentialCatalogLookup;
  ppeRequirements: PositionPPERequirement[];
  toolRequirements: PositionToolRequirement[];
  fulfillment: Map<string, MobilizationRequirementFulfillmentLine>;
}): {
  passportValid: ChecklistItemStatus;
  medicalValid: ChecklistItemStatus;
  certificatesComplete: ChecklistItemStatus;
  ppeIssued: ChecklistItemStatus;
  toolsIssued: ChecklistItemStatus;
} {
  return {
    passportValid: status(passportOrIdReady(input.worker, input.documents, input.catalogLookup)),
    medicalValid: status(medicalReady(input.medicals)),
    certificatesComplete: status(
      certificatesReady({
        workMode: input.assignment.workMode,
        requirements: input.requirements,
        certificates: input.certificates,
        documents: input.documents,
        skips: input.skips,
        catalogLookup: input.catalogLookup,
      }),
    ),
    ppeIssued: status(equipmentKindReady('ppe', input.ppeRequirements, input.fulfillment)),
    toolsIssued: status(equipmentKindReady('tool', input.toolRequirements, input.fulfillment)),
  };
}

export function offshoreSiteReadinessDone(
  assignment: Pick<Assignment, 'workMode' | 'siteInductionYmd' | 'toolboxTalkYmd' | 'riskAssessmentYmd'>,
): boolean {
  if (assignment.workMode !== 'OFFSHORE') return true;
  return (
    /^\d{4}-\d{2}-\d{2}$/.test((assignment.siteInductionYmd || '').trim()) &&
    /^\d{4}-\d{2}-\d{2}$/.test((assignment.toolboxTalkYmd || '').trim()) &&
    /^\d{4}-\d{2}-\d{2}$/.test((assignment.riskAssessmentYmd || '').trim())
  );
}
