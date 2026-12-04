/**
 * หนังสือรับรองหัก ณ ที่จ่ายลูกจ้างแบบเหมา — ใช้แบบฟอร์ม ม.50 ทวิ ชุดเดียวกับจัดซื้อ
 */
import type {
  PayrollBatch,
  PayrollBatchLine,
  PaymentMethod,
  Worker,
  WithholdingCertificateCopyVariant,
  WithholdingCertificateDocument,
} from '@/lib/types';
import {
  buildWithholdingCertificateDocumentHtml,
  type WithholdingCertificateDocumentPrintBaseOptions,
} from '@/lib/documents/withholding-certificate-50-tw-print';
import { buildWhtElectronicDataFromDocument, buildWhtPayerSnapshotFromCompany } from '@/lib/wht/wht-certificate-build';
import { buildLumpSumGroupWhtDocumentNo } from '@/lib/wht/wht-document-no';
import type { CompanyProfileWhtInput } from '@/lib/wht/wht-certificate-build';
import { DEFAULT_LUMP_SUM_WHT_RATE_PERCENT } from '@/lib/payroll/lump-sum-worker';
import {
  resolvePayrollWorkerWhtPaymentDateYmd,
  workerPayrollLineLumpSumWhtAmount,
} from '@/lib/payroll/payroll-worker-wht-model';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * ฐานหัก ณ ที่จ่ายแบบเหมา = ยอดที่ใช้ตอน generate (effectiveGross ใน d8Snapshot)
 * — รวมเบี้ยเลี้ยง HR แล้ว ไม่ใช่แค่ line.grossAmount (ยอดใบงานอย่างเดียว)
 * ถ้าใช้ grossAmount อย่างเดียว อัตราที่แสดงจะเพี้ยน เช่น 3.08% แทน 3%
 */
export function resolveLumpSumWhtTaxBase(line: PayrollBatchLine): number {
  const snapGross = Number(line.d8Snapshot?.gross);
  if (Number.isFinite(snapGross) && snapGross > 0.005) return round2(snapGross);

  const hr = line.hrLineAdjustments;
  const allowSum = round2(
    (hr?.allowanceItems ?? []).reduce((s, x) => s + Math.max(0, Number(x.amount) || 0), 0),
  );
  const priorSum = round2(
    (hr?.priorPeriodAllowanceItems ?? []).reduce(
      (s, x) => s + Math.max(0, Number(x.amount) || 0),
      0,
    ),
  );
  const timesheetGross = round2(Number(line.grossAmount) || 0);
  /** ไม่มี snapshot: รวมเบี้ยเลี้ยง/ตกเบิกเข้ากับยอดใบงานให้ใกล้ effectiveGross */
  const withExtras = round2(Math.max(0, timesheetGross + allowSum + priorSum));
  if (withExtras > 0.005) return withExtras;
  return timesheetGross;
}

function workerDisplayName(w: Worker): string {
  const th = `${w.firstNameTh || ''} ${w.lastNameTh || ''}`.trim();
  if (th) return th;
  const full = `${w.firstName || ''} ${w.lastName || ''}`.trim();
  if (full) return full;
  return (w.nickname || '').trim() || w.workerCode || w.id;
}

function inferPaymentMethod(line: PayrollBatchLine): PaymentMethod {
  const m = line.workerPaymentProfileSnapshot?.paymentMethod;
  if (m === 'BANK_TRANSFER' || m === 'PROMPTPAY') return 'TRANSFER';
  if (m === 'CASH') return 'CASH';
  if (m === 'OTHER') return 'OTHER';
  return 'CASH';
}

export function buildLumpSumWorker50TwCertificate(input: {
  batch: PayrollBatch;
  line: PayrollBatchLine;
  worker: Worker;
  company: CompanyProfileWhtInput | null | undefined;
  periodLabel: string;
  issueDateYmd: string;
  paymentDateYmd?: string;
}): WithholdingCertificateDocument {
  const { batch, line, worker, company, periodLabel, issueDateYmd } = input;
  const gross = resolveLumpSumWhtTaxBase(line);
  const wht = workerPayrollLineLumpSumWhtAmount(line);
  const derivedRate = gross > 0.005 ? round2((wht / gross) * 100) : DEFAULT_LUMP_SUM_WHT_RATE_PERCENT;
  /** แสดงอัตรานโยบาย (เช่น 3%) เมื่อยอดหักสอดคล้องฐาน — กันเลขลอยเป็น 3.08 จากฐานผิด */
  const rate =
    Math.abs(derivedRate - DEFAULT_LUMP_SUM_WHT_RATE_PERCENT) < 0.05
      ? DEFAULT_LUMP_SUM_WHT_RATE_PERCENT
      : derivedRate;
  const net = round2(Number(line.netAmount) || Math.max(0, gross - wht));
  const paymentDateYmd =
    input.paymentDateYmd || resolvePayrollWorkerWhtPaymentDateYmd(batch, line) || issueDateYmd;

  const thaiId = (worker.thaiNationalId || '').trim();
  const passport = (worker.passportNo || '').trim();
  const foreign = !thaiId && !!passport;
  const disp = company?.whtCertificateDisplay;
  const payer = buildWhtPayerSnapshotFromCompany(company);
  const payee: WithholdingCertificateDocument['payee'] = {
    displayName: workerDisplayName(worker),
    taxId: thaiId || undefined,
    branchType: 'HEAD_OFFICE',
    addressTh: (worker.address || '').trim() || '—',
    vendorCategory: foreign ? 'FOREIGN' : 'INDIVIDUAL',
    countryCode: foreign ? undefined : 'TH',
  };

  const now = Date.now();
  const paid = batch.status === 'PAID' || batch.status === 'LOCKED';
  const core: Omit<WithholdingCertificateDocument, 'whtElectronicData'> & {
    whtElectronicData: WithholdingCertificateDocument['whtElectronicData'];
  } = {
    id: `lump-50tw-${batch.id}-${line.id}`,
    documentStatus: paid ? 'ISSUED' : 'DRAFT',
    xmlExportStatus: 'NOT_EXPORTED',
    certificateNo: paid
      ? buildLumpSumGroupWhtDocumentNo({
          workerCode: worker.workerCode || '',
          batchId: batch.id,
          batchType: batch.batchType,
        })
      : undefined,
    taxCondition: 'WITHHOLDING',
    incomeTypeCode: 'SERVICE_CONTRACT',
    incomeTypeDisplayTh: 'ค่าจ้างทำของ / ค่าบริการ (ลูกจ้างแบบเหมา)',
    withholdingIncomeCode: 'SERVICE_CONTRACT',
    formTypeCode: 'PND3',
    withholdingFormType: 'PND3',
    payer,
    payee,
    amountBeforeVat: gross,
    vatAmount: 0,
    grossAmount: gross,
    withholdingTaxBase: gross,
    withholdingTaxRatePercent: rate,
    withholdingTaxAmount: wht,
    netPaidAmount: net,
    paymentDate: paymentDateYmd,
    paymentIssueDate: issueDateYmd,
    paymentMethod: inferPaymentMethod(line),
    bankName: (worker.bankName || '').trim() || undefined,
    bankAccountLast4: (worker.bankAccountNumber || '').replace(/\s/g, '').slice(-4) || undefined,
    paymentReferenceNo: batch.id,
    referenceVendorBillNo: batch.id,
    referencePurchaseNo: periodLabel,
    referencePaymentNo: batch.id,
    jobDescription: `ค่าแรงลูกจ้างแบบเหมา · งวด ${periodLabel} · ${line.workerNameSnapshot || workerDisplayName(worker)}`,
    sourceVendorBillId: line.id,
    sourcePurchaseId: batch.id,
    sourceCashbookEntryId: line.financePayoutCashbookEntryId,
    authorizedSignerName: disp?.authorizedSignerName,
    signerPosition: disp?.signerPosition,
    signatureImageUrl: disp?.showSignatureImage !== false ? disp?.signatureImageUrl : undefined,
    companyStampImageUrl: disp?.showCompanyStamp ? disp?.companyStampImageUrl : undefined,
    createdAt: now,
    createdByUid: '',
    updatedAt: now,
    issuedAt: paid ? line.financePaidAt || batch.lockedAt : undefined,
    whtElectronicData: {},
  };
  core.whtElectronicData = {
    ...buildWhtElectronicDataFromDocument({ ...core, certificateNo: core.certificateNo }),
    xmlExportStatus: 'NOT_EXPORTED',
    currencyCode: 'THB',
    exchangeRate: 1,
  };
  return core;
}

export function lumpSumWorker50TwPrintBase(input: {
  printedByName: string;
  printedAtMs?: number;
  showSignatureImage?: boolean;
  showCompanyStamp?: boolean;
  showSystemGeneratedNote?: boolean;
}): WithholdingCertificateDocumentPrintBaseOptions {
  return {
    official: false,
    printedByName: input.printedByName,
    printedAtMs: input.printedAtMs ?? Date.now(),
    showSignatureImage: input.showSignatureImage !== false,
    showCompanyStamp: input.showCompanyStamp === true,
    showSystemGeneratedNote: input.showSystemGeneratedNote !== false,
  };
}

export function buildLumpSumWorker50TwPrintHtml(
  cert: WithholdingCertificateDocument,
  variants: WithholdingCertificateCopyVariant[],
  base: WithholdingCertificateDocumentPrintBaseOptions,
): string {
  const list =
    variants.length > 0
      ? variants
      : (['COPY_PAYEE_TAX_RETURN'] as WithholdingCertificateCopyVariant[]);
  if (list.length === 1) {
    return buildWithholdingCertificateDocumentHtml(cert, { ...base, copyVariant: list[0] });
  }
  const pages = list.map((copyVariant) =>
    buildWithholdingCertificateDocumentHtml(cert, { ...base, copyVariant }),
  );
  const firstHead = pages[0].match(/<head[^>]*>([\s\S]*)<\/head>/i)?.[1] ?? '';
  const bodies = pages.map((html) => html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? '');
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"/>${firstHead}</head><body>${bodies.join('')}</body></html>`;
}
