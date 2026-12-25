'use client';

import {
  Firestore,
  collection,
  doc,
  deleteField,
  getDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type {
  BillingNote,
  BillingNoteLine,
  CommercialInvoice,
  CommercialInvoiceLine,
  TaxInvoice,
  User,
} from '@/lib/types';
import { generateNextDocumentCode } from '@/lib/services/numbering-service';
import { sanitizeFirestorePayload } from '@/lib/utils';
import { writeAuditLog } from '@/lib/services/audit-service';
import { isConfirmedLatestCommercialInvoice } from '@/lib/commercial/commercial-invoice-revision';
import { htmlDateValueToTimestampMs, timestampToHtmlDateValue } from '@/lib/date-thai';
import { roundMoney2 } from '@/lib/ops/purchase-payment-milestones';
import { supplierWhtCategoryDefaultRate } from '@/lib/ops/supplier-wht-category';
import { resolveInvoiceNotesWorkerNames } from '@/lib/commercial/invoice-worker-display-name';

function newLineId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function addDaysToHtmlDate(issueYmd: string, days: number): string {
  const ms = htmlDateValueToTimestampMs(issueYmd?.trim() || '');
  if (ms == null) return issueYmd;
  return timestampToHtmlDateValue(ms + days * 86400000);
}

function commercialLineToBillingLine(
  bnId: string,
  line: CommercialInvoiceLine,
  now: number,
  displayOrder: number,
): BillingNoteLine {
  const hasTs = !!(line.timesheetIds && line.timesheetIds.length > 0);
  return {
    id: newLineId(),
    billingNoteId: bnId,
    displayOrder,
    description: line.description || '—',
    referenceType: hasTs ? 'TIMESHEET' : 'SERVICE',
    ...(line.timesheetIds?.[0] ? { referenceId: line.timesheetIds[0] } : {}),
    ...(line.workerId ? { workerId: line.workerId } : {}),
    ...(line.workerName ? { workerName: line.workerName } : {}),
    ...(line.positionId ? { positionId: line.positionId } : {}),
    ...(line.eventType ? { eventType: line.eventType } : {}),
    ...(line.timesheetIds ? { timesheetIds: line.timesheetIds } : {}),
    quantity: line.quantity,
    ...((line.unit || '').trim() ? { unit: (line.unit || '').trim() } : {}),
    unitPrice: line.unitPrice,
    amount: line.amount,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * หลังใบเรียกเก็บ (commercial) ถูกยืนยัน (ISSUED) — สร้างใบวางบิล + ใบกำกับภาษี (ร่าง) ในคราวเดียว
 * ใบกำกับภาษี/ใบวางบิล = ชุดเรียกเก็บส่งลูกค้า — **แยก**จากใบเสร็จรับเงิน (ออกหลังบัญชียืนยันรับเงินจริง)
 */
export async function createTaxInvoiceDraftFromIssuedCommercial(
  db: Firestore,
  commercialInvoiceId: string,
  actor: User,
  options?: {
    /** แสดงยอดหัก ณ ที่จ่ายบนใบกำกับ — คำนวณจากฐานก่อน VAT × อัตรา */
    showWithholdingOnDocument?: boolean;
    withholdingTaxRatePercentOnDocument?: number;
    withholdingTaxCategoryOnDocument?: TaxInvoice['withholdingTaxCategoryOnDocument'];
  },
): Promise<{ taxInvoiceId: string; billingNoteId: string; taxInvoiceNo: string }> {
  const comRef = doc(db, 'commercial_invoices', commercialInvoiceId);
  const snap = await getDoc(comRef);
  if (!snap.exists()) throw new Error('ไม่พบใบเรียกเก็บ');
  const com = { ...snap.data(), id: snap.id } as CommercialInvoice;

  if (!isConfirmedLatestCommercialInvoice(com)) {
    throw new Error(
      'สร้างใบกำกับภาษีได้เฉพาะใบแจ้งหนี้ที่ยืนยันแล้ว (ISSUED) และเป็นฉบับล่าสุด — รุ่นที่ถูกแก้ไข (REVISED) ใช้ไม่ได้',
    );
  }
  if (com.taxTerms === 'TAX_EXEMPT') {
    throw new Error(
      'ใบแจ้งหนี้นี้เป็นสินค้า/บริการยกเว้นภาษี — ไม่ต้องออกใบกำกับภาษี ให้ข้ามไปออกใบเสร็จรับเงินหลังลูกค้ายืนยันการจ่าย',
    );
  }
  const linkedTaxId = String(com.linkedTaxInvoiceId || '').trim();
  if (linkedTaxId) {
    const linkedSnap = await getDoc(doc(db, 'tax_invoices', linkedTaxId));
    if (linkedSnap.exists()) {
      const linked = linkedSnap.data() as { status?: string; taxInvoiceNo?: string };
      if (linked.status !== 'CANCELLED') {
        throw new Error(
          `มีใบกำกับภาษีอ้างอิงแล้ว (${linked.taxInvoiceNo || linkedTaxId}) — เปิดจากลิงก์ด้านบน หรือยกเลิกใบกำกับก่อน`,
        );
      }
    }
    // ลิงก์ค้างจากใบที่ CANCELLED/ถูกลบ — เคลียร์ก่อนสร้างใหม่
    await updateDoc(comRef, {
      linkedTaxInvoiceId: deleteField(),
      updatedAt: Date.now(),
    });
  }

  const [{ code: billingNoteNo }] = await Promise.all([
    generateNextDocumentCode(db, 'billing_note', { actor: actor.displayName, userId: actor.id }),
  ]);

  const bnRef = doc(collection(db, 'billing_notes'));
  const taxRef = doc(collection(db, 'tax_invoices'));
  const now = Date.now();
  /** วันที่ร่าง — วันที่ออกฉบับจริง + เลข INV กำหนดตอนกด ISSUED */
  const issueYmd = timestampToHtmlDateValue(now);
  const dueYmd = addDaysToHtmlDate(issueYmd, 30);

  const category = options?.withholdingTaxCategoryOnDocument;
  const ratePct = category
    ? supplierWhtCategoryDefaultRate(category)
    : Math.max(0, Number(options?.withholdingTaxRatePercentOnDocument ?? 3));
  const showWht = options?.showWithholdingOnDocument === true;
  const withholdingForDocs = showWht ? roundMoney2((com.amountBeforeTax * ratePct) / 100) : 0;

  const termNotes = (
    (await resolveInvoiceNotesWorkerNames(db, com.notes, com.coveredWorkerIds)) ?? ''
  ).trim();

  const billingNotePayload: Omit<BillingNote, 'id'> = {
    billingNoteNo,
    customerId: com.customerId,
    ...(com.contractId ? { contractId: com.contractId } : {}),
    poId: com.poId,
    waveId: com.waveId,
    billingDate: issueYmd,
    dueDate: dueYmd,
    billingPeriodStart: com.periodStart,
    billingPeriodEnd: com.periodEnd,
    amountBeforeTax: com.amountBeforeTax,
    vatPercent: com.vatPercent,
    vatAmount: com.vatAmount,
    withholdingTaxAmount: withholdingForDocs,
    netAmount: com.totalAmount,
    currency: com.currency || 'THB',
    status: 'SUBMITTED',
    notes: termNotes || `สร้างอัตโนมัติจากใบเรียกเก็บ ${com.invoiceNo}`,
    createdAt: now,
    createdBy: actor.displayName || actor.email || actor.id,
    updatedAt: now,
    updatedBy: actor.displayName || actor.email || actor.id,
  };

  const lines = (com.lines ?? []).map((l, idx) => commercialLineToBillingLine(bnRef.id, l, now, idx));

  const billingSource: TaxInvoice['billingCustomerApprovalSource'] =
    com.customerApprovalSource === 'CLIENT_PORTAL' ? 'client_portal' : 'internal_representative';

  const taxPayload: Omit<TaxInvoice, 'id'> = {
    /** ว่างจนกว่าจะ ISSUED — ไม่วิ่งเลข INV ตอนสร้างร่าง */
    taxInvoiceNo: '',
    billingNoteId: bnRef.id,
    sourceCommercialInvoiceId: com.id,
    customerId: com.customerId,
    waveId: com.waveId,
    issueDate: issueYmd,
    taxableAmount: com.amountBeforeTax,
    vatAmount: com.vatAmount,
    withholdingTaxAmount: withholdingForDocs,
    showWithholdingOnDocument: showWht,
    withholdingTaxRatePercentOnDocument: ratePct,
    ...(category ? { withholdingTaxCategoryOnDocument: category } : {}),
    totalAmount: com.totalAmount,
    currency: com.currency || 'THB',
    status: 'DRAFT',
    // คัดลอก Term & Note จากใบเรียกเก็บ เพื่อแสดงบนเอกสารพิมพ์
    notes: termNotes,
    createdByUid: actor.id,
    createdByName: (actor.displayName || actor.email || actor.id).trim(),
    ...(com.customerApprovedAt
      ? {
          billingCustomerApprovedAt: com.customerApprovedAt,
          billingCustomerApprovedByUid: com.customerApprovedByUid,
          billingCustomerApprovedByName: com.customerApprovedByName,
          billingCustomerApprovalSource: billingSource,
        }
      : {}),
    createdAt: now,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(bnRef, sanitizeFirestorePayload(billingNotePayload as Record<string, unknown>));
  for (const line of lines) {
    const lineRef = doc(collection(db, 'billing_notes', bnRef.id, 'lines'), line.id);
    batch.set(lineRef, sanitizeFirestorePayload(line as unknown as Record<string, unknown>));
  }
  batch.set(taxRef, sanitizeFirestorePayload(taxPayload as unknown as Record<string, unknown>));
  batch.update(
    comRef,
    sanitizeFirestorePayload({
      linkedTaxInvoiceId: taxRef.id,
      updatedAt: now,
      updatedByUid: actor.id,
      updatedByName: actor.displayName || actor.email || actor.id,
    }),
  );

  await batch.commit();

  await writeAuditLog(db, actor, {
    actionType: 'CREATE',
    entityType: 'TaxInvoice',
    entityId: taxRef.id,
    entityLabel: `DRAFT ← ${com.invoiceNo}`,
    sourceModule: 'tax_invoices',
    linkedIds: [com.customerId, com.poId, com.waveId, bnRef.id, com.id],
    taxInvoiceId: taxRef.id,
    billingNoteId: bnRef.id,
    afterSummary: `สร้างใบกำกับภาษีร่างจากใบเรียกเก็บ ${com.invoiceNo} (พร้อมใบวางบิล ${billingNoteNo}) — ยังไม่ออกเลข INV`,
  });

  return { taxInvoiceId: taxRef.id, billingNoteId: bnRef.id, taxInvoiceNo: '' };
}

/**
 * After a tax invoice exists, Term & Note can still change.
 * Writes the same text onto the commercial invoice, the tax invoice, and its billing note.
 * Line items, document numbers, dates, and amounts are not touched.
 */
export async function updateLinkedInvoiceTermNotes(
  db: Firestore,
  commercial: CommercialInvoice,
  notesRaw: string,
  actor: User,
): Promise<{ taxInvoiceNo: string }> {
  const taxId = commercial.linkedTaxInvoiceId?.trim();
  if (!taxId) throw new Error('ยังไม่มีใบกำกับภาษีผูกกับใบนี้');
  if (commercial.status !== 'ISSUED') {
    throw new Error('แก้ Term & Note แบบนี้ได้เฉพาะใบที่ออกแล้วและมีใบกำกับภาษี');
  }

  const taxRef = doc(db, 'tax_invoices', taxId);
  const taxSnap = await getDoc(taxRef);
  if (!taxSnap.exists()) throw new Error('ไม่พบใบกำกับภาษี');
  const tax = { ...taxSnap.data(), id: taxSnap.id } as TaxInvoice;
  if (tax.status === 'CANCELLED') {
    throw new Error('ใบกำกับภาษีถูกยกเลิกแล้ว — แก้หมายเหตุไม่ได้');
  }
  if (tax.sourceCommercialInvoiceId && tax.sourceCommercialInvoiceId !== commercial.id) {
    throw new Error('ใบกำกับภาษีไม่ได้ผูกกับใบเรียกเก็บนี้');
  }

  const notes = (
    (await resolveInvoiceNotesWorkerNames(db, notesRaw, commercial.coveredWorkerIds)) ?? ''
  ).trim();
  const now = Date.now();
  const actorName = (actor.displayName || actor.email || actor.id).trim();
  const batch = writeBatch(db);

  batch.update(doc(db, 'commercial_invoices', commercial.id), {
    notes,
    updatedAt: now,
    updatedByUid: actor.id,
    updatedByName: actorName,
  });
  batch.update(taxRef, {
    notes,
    updatedAt: now,
  });

  const billingNoteId = String(tax.billingNoteId || '').trim();
  if (billingNoteId) {
    batch.update(doc(db, 'billing_notes', billingNoteId), {
      notes,
      updatedAt: now,
      updatedBy: actorName,
    });
  }

  await batch.commit();

  await writeAuditLog(db, actor, {
    actionType: 'UPDATE',
    entityType: 'TaxInvoice',
    entityId: taxId,
    entityLabel: tax.taxInvoiceNo || commercial.invoiceNo,
    sourceModule: 'tax_invoices',
    linkedIds: [commercial.id, commercial.customerId, billingNoteId].filter(Boolean),
    taxInvoiceId: taxId,
    ...(billingNoteId ? { billingNoteId } : {}),
    afterSummary: `แก้ Term & Note ของ ${commercial.invoiceNo} และใบกำกับภาษี${tax.taxInvoiceNo ? ` ${tax.taxInvoiceNo}` : ''} — ไม่แก้รายการ เลขที่ หรือวันที่`,
  });

  return { taxInvoiceNo: tax.taxInvoiceNo || '' };
}
