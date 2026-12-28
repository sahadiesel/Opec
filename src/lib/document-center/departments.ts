export const DOCUMENT_CENTER_DEPARTMENTS = ['operations', 'hr', 'accounting', 'company'] as const;

export type DocumentCenterDepartment = (typeof DOCUMENT_CENTER_DEPARTMENTS)[number];

export const DOCUMENT_CENTER_COLLECTION = 'department_documents';

export interface DocumentCenterDepartmentInfo {
  id: DocumentCenterDepartment;
  title: string;
  href: string;
  uploadHint: string;
}

export const DOCUMENT_CENTER_DEPARTMENT_INFO: DocumentCenterDepartmentInfo[] = [
  {
    id: 'operations',
    title: 'เอกสารส่วนปฏิบัติการ',
    href: '/document-center/operations',
    uploadHint: 'อัปโหลดได้เฉพาะพนักงานสิทธิ์ปฏิบัติการและคลัง และผู้ดูแลระบบ',
  },
  {
    id: 'hr',
    title: 'เอกสารส่วนบุคลากร',
    href: '/document-center/hr',
    uploadHint: 'อัปโหลดได้เฉพาะพนักงานสิทธิ์บุคคล และผู้ดูแลระบบ',
  },
  {
    id: 'accounting',
    title: 'เอกสารส่วนบัญชีและการเงิน',
    href: '/document-center/accounting',
    uploadHint: 'อัปโหลดได้เฉพาะพนักงานสิทธิ์บัญชีและการเงิน และผู้ดูแลระบบ',
  },
  {
    id: 'company',
    title: 'เอกสารส่วนบริษัทและระบบ',
    href: '/document-center/company',
    uploadHint: 'อัปโหลดได้เฉพาะผู้ดูแลระบบ',
  },
];

export function isDocumentCenterDepartment(value: string): value is DocumentCenterDepartment {
  return (DOCUMENT_CENTER_DEPARTMENTS as readonly string[]).includes(value);
}

export function documentCenterDepartmentInfo(
  department: DocumentCenterDepartment,
): DocumentCenterDepartmentInfo {
  return DOCUMENT_CENTER_DEPARTMENT_INFO.find((item) => item.id === department)!;
}

export interface DepartmentDocument {
  id: string;
  department: DocumentCenterDepartment;
  title: string;
  fileName: string;
  storagePath: string;
  downloadUrl: string;
  contentType: string;
  sizeBytes: number;
  uploadedByUserId: string;
  uploadedByName: string;
  uploadedAt: number;
  createdAt: number;
}
