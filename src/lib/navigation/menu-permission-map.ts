/**
 * Single source of truth สำหรับ "กลุ่มเมนู → เมนูหลัก → moduleKey"
 *
 * ใช้ใน `/system-admin/menu-permissions` เพื่อแสดงเมทริกซ์สิทธิ์ตามเมนู UI
 * โดยรวมเฉพาะ "เมนูหลักของแต่ละกลุ่ม" (ไม่ลงเมนูย่อย — ถ้าไม่มีสิทธิ์เข้าเมนูหลักก็ไม่เข้าเมนูย่อยโดยปริยาย)
 *
 * รายการนี้สะท้อนโครงสร้างใน `src/components/layout/sidebar-nav.tsx`
 */

import type { ModulePermission, User } from '@/lib/types';
import type { ModuleKey } from '@/lib/permissions';
import { canManageEquipmentRentalContracts, getPermissions, NO_ACCESS } from '@/lib/permissions';

export interface MenuPermissionItem {
  /** Module key ที่ใช้ดึงสิทธิ์ผ่าน `getPermissions()` */
  moduleKey: ModuleKey;
  /** ชื่อเมนูที่ผู้ใช้เห็นใน sidebar */
  label: string;
  /** path หลักของเมนู (ไว้แสดงใต้ชื่อเป็น breadcrumb สั้น ๆ) */
  path?: string;
  /** หมายเหตุพิเศษ (เช่น "เมนูย่อย: payroll runs, payslips ฯลฯ") */
  note?: string;
}

export interface MenuPermissionGroup {
  /** ชื่อกลุ่มที่ผู้ใช้เห็นใน sidebar */
  label: string;
  /** กลุ่มเป้าหมาย */
  audience: 'internal' | 'admin' | 'accounting' | 'client';
  /** เมนูหลักในกลุ่มนี้ */
  items: MenuPermissionItem[];
  /** กลุ่ม HR ที่ประกอบใน sidebar จาก hr-nav-items — สคริปต์เทียบเมทริกซ์ใช้ข้ามรายการขาย */
  hrStructured?: boolean;
}

export function menuPermissionCellKey(item: MenuPermissionItem): string {
  if (item.path === '/rent-contracts') return 'rent_contracts';
  return item.moduleKey;
}

export function getMenuItemBaselinePermission(user: User, item: MenuPermissionItem): ModulePermission {
  if (item.path === '/rent-contracts') {
    const contracts = getPermissions(user, 'main_contracts', null);
    if (canManageEquipmentRentalContracts(user)) {
      if (contracts.view) return contracts;
      return { view: true, create: true, edit: true, delete: false, approve: false };
    }
    if (contracts.view) return contracts;
    return { ...NO_ACCESS };
  }
  return getPermissions(user, item.moduleKey, null);
}

export const MENU_PERMISSION_GROUPS: MenuPermissionGroup[] = [
  {
    label: 'ภาพรวม (Overview)',
    audience: 'internal',
    items: [
      { moduleKey: 'overview_dashboard', label: 'แดชบอร์ดหลัก (Dashboard)', path: '/ops' },
      { moduleKey: 'employee_self_profile', label: 'โปรไฟล์ของฉัน (My Profile)', path: '/my-profile' },
    ],
  },
  {
    label: 'งานขายและสัญญา (Commercial)',
    audience: 'internal',
    items: [
      { moduleKey: 'customers', label: 'ทะเบียนลูกค้า (Customers)', path: '/customers', note: 'รวมสรุปฐานวางบิล' },
      { moduleKey: 'quotations', label: 'ใบเสนอราคา (Quotations)', path: '/quotations' },
      { moduleKey: 'main_contracts', label: 'สัญญาหลัก (Main Contracts)', path: '/main-contracts' },
      { moduleKey: 'main_contracts', label: 'สัญญาเช่า (Rent contracts)', path: '/rent-contracts' },
      { moduleKey: 'customer_pos', label: 'ใบสั่งซื้อลูกค้า (Customer POs)', path: '/purchase-orders' },
    ],
  },
  {
    label: 'งานบุคคล (HR — โต๊ะทำงาน)',
    audience: 'internal',
    items: [
      {
        moduleKey: 'worker_payroll',
        label: 'การจ่ายค่าจ้าง (Payroll)',
        path: '/hr/payroll',
        note: 'รวม payroll runs, payslips, payment exports',
      },
      {
        moduleKey: 'timesheets',
        label: 'ลงเวลาและภารกิจหน้างาน (Timesheets)',
        path: '/timesheets',
        note: 'รวมรายวัน/รายเดือน/exception',
      },
      { moduleKey: 'hr_hub', label: 'ศูนย์อนุมัติ (Approval)', path: '/hr/approval' },
      {
        moduleKey: 'workers',
        label: 'ทะเบียน (Master Data)',
        path: '/workers',
        note: 'รวม workers, office_staff, positions, worker_documents',
      },
    ],
  },
  {
    label: 'งานปฏิบัติการ (Operations)',
    audience: 'internal',
    items: [
      {
        moduleKey: 'waves',
        label: 'คิวเติมโควต้า (PO Active)',
        path: '/po-active-quota-queue',
      },
      { moduleKey: 'assignments', label: 'การมอบหมายงาน (Assignments)', path: '/assignments' },
      { moduleKey: 'mobilization', label: 'การเตรียมส่งตัว (Mobilization)', path: '/mobilization' },
      {
        moduleKey: 'safety',
        label: 'งานด้านความปลอดภัย',
        path: '/safety',
        note: 'ตรวจก่อนขึ้นเรือ รายงานอุบัติเหตุ ตั้งแผงงานเซฟตี้ · อนุมัติอุบัติเหตุเฉพาะผู้จัดการ/แอดมิน · เจ้าหน้าที่ปฏิบัติการแก้แผงได้',
      },
      {
        moduleKey: 'store_inventory',
        label: 'คลังอุปกรณ์ (Store)',
        path: '/store',
        note: 'รวมใบเซอร์อุปกรณ์/PPE ใกล้หมดอายุ และคำขออนุมัติสั่งซื้อ',
      },
      { moduleKey: 'vendors', label: 'คู่ค้า/ผู้ขาย (Vendors)', path: '/vendors' },
      { moduleKey: 'purchases', label: 'ใบสั่งซื้อ (Purchases)', path: '/purchases' },
      { moduleKey: 'draft_invoices', label: 'การออกใบแจ้งหนี้ (Invoice)', path: '/draft-invoices' },
      {
        moduleKey: 'operations_petty_cash',
        label: 'Petty Cash — เบิกหน้างาน',
        path: '/operations/petty-cash',
        note: 'ผู้จัดการปฏิบัติการและผู้ถือกองที่ถูกกำหนดบนบัญชี',
      },
    ],
  },
  {
    label: 'ศูนย์เอกสาร (Document Center)',
    audience: 'internal',
    items: [
      {
        moduleKey: 'employee_self_profile',
        label: 'ศูนย์เอกสาร (Document Center)',
        path: '/document-center',
        note: 'อ่านได้ทุกแผนก · อัปโหลดเฉพาะแผนกของสิทธิ์ · ลบได้เฉพาะแอดมิน',
      },
    ],
  },
  {
    label: 'บัญชี (Accounting)',
    audience: 'accounting',
    items: [
      { moduleKey: 'accounting_dashboard', label: 'แดชบอร์ดบัญชี', path: '/accounting/dashboard' },
      {
        moduleKey: 'tax_invoices',
        label: 'ระบบลูกหนี้ (AR + Tax Invoice + Receipt)',
        path: '/tax-invoices',
        note: 'รวม draft_invoices, tax_invoices, receipts, accounts_receivable',
      },
      {
        moduleKey: 'ap_bills',
        label: 'ระบบเจ้าหนี้ (AP)',
        path: '/ap-bills',
        note: 'รวม ap_bills, accounts_payable',
      },
      {
        moduleKey: 'accounts_payable',
        label: 'การจัดการสัญญา (Contracts)',
        path: '/accounting/contracts',
        note: 'ค่าเช่าเชื่อม AP + Cashbook + WHT · rental_contracts / rental_payables',
      },
      {
        moduleKey: 'executive_payroll',
        label: 'หัก ณ ที่จ่าย (ผู้บริหาร)',
        path: '/accounting/withholding-payroll/executive',
      },
      {
        moduleKey: 'withholding_tax_items',
        label: 'หัก ณ ที่จ่าย (บุคลากร/คู่ค้า)',
        path: '/accounting/withholding-payroll',
      },
      {
        moduleKey: 'cashbook',
        label: 'สมุดบัญชีและธนาคาร (Cashbook + Bank)',
        path: '/cashbook',
        note: 'รวม cashbook, bank_accounts',
      },
      {
        moduleKey: 'office_payroll',
        label: 'เงินเดือน — พนักงานออฟฟิศ (บัญชี)',
        path: '/accounting/office-payroll',
      },
      {
        moduleKey: 'worker_payroll',
        label: 'เงินเดือน — ลูกจ้าง · ทำจ่าย (บัญชี)',
        path: '/accounting/worker-payroll',
      },
      { moduleKey: 'cash_advances', label: 'รอจ่ายเงินเบิกล่วงหน้า', path: '/accounting/cash-advances-payout' },
      { moduleKey: 'ap_bills', label: 'รายการรอจ่ายเจ้าหนี้', path: '/accounting/vendor-bills-payout' },
      {
        moduleKey: 'executive_payroll',
        label: 'เงินเดือนผู้บริหาร (Executive Payroll)',
        path: '/accounting/executive-payroll',
      },
    ],
  },
  {
    label: 'การจัดการระบบ (Administration)',
    audience: 'admin',
    items: [
      {
        moduleKey: 'system_admin',
        label: 'จัดการผู้ใช้ + ตรวจความปลอดภัย',
        path: '/users',
        note: 'รวม Users, Security Check, Document Profile, Drug Test Panel, Client Portal switcher',
      },
      { moduleKey: 'document_numbering', label: 'เลขที่เอกสาร (Numbering)', path: '/system-admin/numbering' },
      { moduleKey: 'audit_logs', label: 'ประวัติกิจกรรม (Audit Logs)', path: '/system-admin/audit-logs' },
    ],
  },
  {
    label: 'ลูกค้า (Project Portal)',
    audience: 'client',
    items: [
      {
        moduleKey: 'client_portal',
        label: 'พอร์ทัลลูกค้า (ทั้งหมด)',
        path: '/client-portal/dashboard',
        note: 'รวม Dashboard, Personnel, Activity (Timesheets), Billing',
      },
    ],
  },
];
