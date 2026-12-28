'use client';

import { use } from 'react';
import { DepartmentDocumentsPage } from '@/components/document-center/department-documents-page';
import { isDocumentCenterDepartment } from '@/lib/document-center/departments';

export default function DocumentCenterDepartmentPage({
  params,
}: {
  params: Promise<{ department: string }>;
}) {
  const { department } = use(params);
  if (!isDocumentCenterDepartment(department)) {
    return <div className="p-8 text-center text-muted-foreground">ไม่พบหมวดเอกสารนี้</div>;
  }
  return <DepartmentDocumentsPage department={department} />;
}
