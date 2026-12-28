'use client';

import { useEffect, type ComponentType } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  ShieldCheck,
  ClipboardList,
  ShoppingCart,
  UserPlus,
  Clock,
  Warehouse,
  ShieldAlert,
  FileText,
  Activity,
  HardHat,
  Waves,
  Truck,
  Store,
  CreditCard,
  Coins,
  ArrowUpRight,
  ArrowDownLeft,
  BookOpen,
  UserSearch,
  FileBadge,
  PackageSearch,
  Inbox,
  Banknote,
  LockKeyhole,
  FileSignature,
  Hash,
  History,
  FileBarChart,
  Building2,
  FlaskConical,
  ChevronRight,
  Receipt,
  Percent,
  FileQuestion,
  Calculator,
  Wallet,
  QrCode,
  ExternalLink,
  Wrench,
  X,
  FolderOpen,
} from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar';
import { companySidebarPanelStyle, COMPANY_NAV_BAR_HEIGHT } from '@/components/company-site/nav-bar-style';
import { CompanyLogoMark } from '@/components/brand/company-logo-mark';
import { formatPlatformUpdateLabel, useCompanyDocumentProfile } from '@/hooks/use-company-document-profile';
import { User, PermissionProfile } from '@/lib/types';
import {
  ModuleKey,
  canView,
  isClient,
  canAccess,
  isStoreOfficer,
  isPayrollOfficer,
  isOperationsOfficer,
  isSalesOfficer,
  isTimekeeper,
  getPrimaryLegacyRole,
  canManageEquipmentRentalContracts,
} from '@/lib/permissions';
import { isSystemAdmin, isExecutiveViewer } from '@/lib/permission-core';
import { canApproveSafetyIncident, canUseSafetyWork } from '@/lib/safety/access';
import { canReadDocumentCenter } from '@/lib/document-center/access';
import { DOCUMENT_CENTER_DEPARTMENT_INFO } from '@/lib/document-center/departments';
import { isSimpleAccounting, isSimpleAdmin, isSimpleInternalEligible } from '@/lib/simple-tier-model';
import { UI_LABELS } from '@/lib/constants/labels';
import { HR_NAV_SUBSECTIONS } from '@/lib/navigation/hr-nav-items';
import {
  pathMatches,
  sidebarMatrixVisibilityForPath,
  canViewHrHubItem,
  canViewHrPayrollFlowSubsection,
  canViewHrFieldTimesheetSubsection,
  canViewHrApprovalSubsection,
} from '@/lib/navigation/nav-access';
import { cn } from '@/lib/utils';
import { useAccountingSidebarAlerts } from '@/hooks/use-accounting-sidebar-alerts';
import { useApprovalSidebarAlerts } from '@/hooks/use-approval-sidebar-alerts';
import { AccountingNavAlertDot } from '@/components/layout/accounting-nav-alert-dot';

/** ข้อความเมนู — ใหญ่ขึ้นเล็กน้อยจาก text-xs ให้อ่านชัด โดยไม่มีแถบพื้นหลัง */
const SIDEBAR_MAIN_ITEM_TEXT = 'text-[13px] font-bold leading-snug tracking-tight text-foreground';
const SIDEBAR_GROUP_LABEL =
  'mb-1.5 h-8 rounded-md bg-[#d5e3f4] px-3 text-[12px] font-black tracking-wide text-[#16365c]';

type NavAudience = 'internal' | 'client' | 'admin' | 'accounting';

interface NavItem {
  key: ModuleKey;
  title: string;
  href: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon: any;
}

interface NavGroup {
  label: string;
  audience: NavAudience;
  items: NavItem[];
  /** แผนกบุคคล: แสดงเมนูแบบหมวดย่อย (collapsible) — รายการใน `items` ไม่ใช้ */
  hrStructured?: boolean;
  /** บัญชี: รายการหลักใน `items` + หมวดเงินเดือนย่อย */
  accountingStructured?: boolean;
}

/** แยกหมวดบัญชี: ระบบลูกหนี้ / ระบบเจ้าหนี้ / สมุดรายวัน — ไม่รวมเงินเดือน (อยู่ใน ACCOUNTING_PAYROLL_SUBSECTIONS) */
/** ลิงก์เดี่ยวใต้หัวข้อ «บัญชี» — ภาพรวมก่อนระบบลูกหนี้ */
const ACCOUNTING_DASHBOARD_ITEM: NavItem = {
  key: 'accounting_dashboard',
  title: 'แดชบอร์ดบัญชี',
  href: '/accounting/dashboard',
  icon: LayoutDashboard,
};

const ACCOUNTING_DOCUMENT_SUBSECTIONS: Array<{
  title: string;
  icon: ComponentType<{ className?: string }>;
  items: NavItem[];
}> = [
  {
    title: 'ระบบลูกหนี้',
    icon: FileBadge,
    items: [
      { key: 'draft_invoices', title: 'การออกใบแจ้งหนี้ (Invoice)', href: '/draft-invoices', icon: FileText },
      { key: 'tax_invoices', title: 'ใบกำกับภาษีขาย', href: '/tax-invoices', icon: FileBadge },
      { key: 'receipts', title: 'ใบเสร็จรับเงิน (ลูกค้า)', href: '/receipts', icon: Receipt },
      { key: 'accounts_receivable', title: 'ลูกหนี้การค้า (AR)', href: '/accounts-receivable', icon: ArrowUpRight },
      { key: 'withholding_tax_items', title: 'หัก ณ ที่จ่าย ( OPEC )', href: '/accounting/withholding-opec', icon: Percent },
    ],
  },
  {
    title: 'ระบบเจ้าหนี้',
    icon: Inbox,
    items: [
      { key: 'ap_bills', title: 'รับวางบิลเจ้าหนี้ (AP Bills)', href: '/ap-bills', icon: Inbox },
      { key: 'accounts_payable', title: 'เจ้าหนี้การค้า (AP)', href: '/accounts-payable', icon: ArrowDownLeft },
      {
        key: 'accounts_payable',
        title: 'การจัดการสัญญา',
        href: '/accounting/contracts',
        icon: FileSignature,
      },
    ],
  },
  {
    title: 'เอกสาร หัก ณ ที่จ่าย',
    icon: Percent,
    items: [
      {
        key: 'withholding_tax_items',
        title: '1. หัก ณ ที่จ่าย ( พนักงาน )',
        href: '/accounting/withholding-payroll',
        icon: FileText,
      },
      {
        key: 'withholding_tax_items',
        title: '2. หัก ณ ที่จ่าย (ภงด.3 / 53)',
        href: '/accounting/withholding-vendor',
        icon: Building2,
      },
    ],
  },
  {
    title: 'สมุดบัญชีและธนาคาร',
    icon: BookOpen,
    items: [
      { key: 'cashbook', title: 'รายรับรายจ่าย (Cashbook)', href: '/cashbook', icon: BookOpen },
      { key: 'bank_accounts', title: 'บัญชีธนาคาร (Bank Accounts)', href: '/bank-accounts', icon: CreditCard },
    ],
  },
];

/** รายการเมนูใต้ «รายการรอทำจ่าย (บัญชี)» — รองรับโฟลเดอร์ย่อย (เช่น เงินเดือนผู้บริหาร) */
type AccountingPayrollNavFolder = {
  kind: 'folder';
  folderKey: string;
  title: string;
  icon: ComponentType<{ className?: string }>;
  children: NavItem[];
};
type AccountingPayrollNavEntry = NavItem | AccountingPayrollNavFolder;

function isAccountingPayrollFolder(e: AccountingPayrollNavEntry): e is AccountingPayrollNavFolder {
  return 'kind' in e && e.kind === 'folder';
}

const ACCOUNTING_PAYROLL_SUBSECTIONS: Array<{
  title: string;
  icon: ComponentType<{ className?: string }>;
  entries: AccountingPayrollNavEntry[];
}> = [
  {
    title: 'รายการรอทำจ่าย (บัญชี)',
    icon: Coins,
    entries: [
      { key: 'office_payroll', title: 'พนักงานออฟฟิศ (ตัดจ่าย)', href: '/accounting/office-payroll', icon: Users },
      { key: 'worker_payroll', title: 'ลูกจ้าง · ทำจ่าย (บัญชี)', href: '/accounting/worker-payroll', icon: Banknote },
      {
        key: 'cash_advances',
        title: 'รอจ่ายเงินเบิกล่วงหน้า',
        href: '/accounting/cash-advances-payout',
        icon: Wallet,
      },
      {
        key: 'ap_bills',
        title: 'รายการรอจ่ายเจ้าหนี้',
        href: '/accounting/vendor-bills-payout',
        icon: Inbox,
      },
      {
        key: 'withholding_tax_items',
        title: 'จ่ายประกันสังคม',
        href: '/accounting/social-security-payroll',
        icon: ShieldCheck,
      },
      {
        kind: 'folder',
        folderKey: 'executive_payroll_folder',
        title: 'เงินเดือนผู้บริหาร',
        icon: LockKeyhole,
        children: [
          {
            key: 'executive_payroll',
            title: 'การคำนวณการจ่ายเงิน',
            href: '/accounting/executive-payroll',
            icon: Calculator,
          },
          {
            key: 'executive_payroll',
            title: 'รายชื่อผู้บริหาร',
            href: '/accounting/executive-payroll/staff',
            icon: UserSearch,
          },
        ],
      },
    ],
  },
];

function sidebarMatrixVisibility(user: User, item: NavItem): boolean | null {
  return sidebarMatrixVisibilityForPath(user, item.href.split('#')[0]);
}

/** ลำดับเมนูย่อยภายใต้ «การจัดการคลังสินค้า/เอกสาร» — หน้าคลัง → คู่ค้า → PR → PO → รับวางบิล → หัก ณ ที่จ่ายคู่ค้า */
const OPS_WAREHOUSE_SUB_PATHS = [
  '/store',
  '/vendors',
  '/store/purchase-requests',
  '/purchases',
  '/store/vendor-bills',
  '/accounting/withholding-vendor',
] as const;

/** ลำดับเมนูย่อยภายใต้ «งานด้านความปลอดภัย» */
const OPS_SAFETY_SUB_PATHS = [
  '/safety',
  '/safety/boarding',
  '/safety/incidents',
  '/safety/approvals',
  '/safety/panel',
] as const;

/** แดชบอร์ดเดียว: ฝ่าย HR กด «แดชบอร์ด» ที่ Overview ไป /hr/dashboard (ไม่ซ้ำกับลิงก์ใน HR) */
function patchOverviewDashboardForHrPillar(user: User, groups: NavGroup[]): NavGroup[] {
  if (isStoreOfficer(user)) return groups;
  const rk = getPrimaryLegacyRole(user);
  if (
    !rk ||
    ![
      'hr_officer',
      'payroll_officer',
      'hr_manager',
      'operations_manager',
      'operations_officer',
    ].includes(rk)
  )
    return groups;
  return groups.map((g) => {
    if (g.label !== 'ภาพรวม (Overview)') return g;
    return {
      ...g,
      items: g.items.map((it) =>
        it.key === 'overview_dashboard' && (it.href === '/ops' || it.href === '/' || it.href === '')
          ? { ...it, href: '/hr/dashboard' }
          : it
      ),
    };
  });
}

const navGroups: NavGroup[] = [
  {
    label: 'ภาพรวม (Overview)',
    audience: 'internal',
    items: [
      { key: 'overview_dashboard', title: UI_LABELS.DASHBOARD, href: '/ops', icon: LayoutDashboard },
      {
        key: 'employee_self_profile',
        title: 'My Profile',
        href: '/my-profile',
        icon: UserSearch,
      },
    ],
  },
  {
    label: 'งานขายและสัญญา (Commercial)',
    audience: 'internal',
    items: [
      { key: 'customers', title: UI_LABELS.CUSTOMERS, href: '/customers', icon: Users },
      { key: 'customers', title: 'สรุปฐานวางบิล (Client)', href: '/billing-client', icon: FileBarChart },
      { key: 'quotations', title: UI_LABELS.QUOTATIONS, href: '/quotations', icon: FileSignature },
      { key: 'main_contracts', title: UI_LABELS.MAIN_CONTRACTS, href: '/main-contracts', icon: ClipboardList },
      { key: 'main_contracts', title: 'สัญญาเช่า (Rent contracts)', href: '/rent-contracts', icon: Wrench },
      { key: 'customer_pos', title: UI_LABELS.CUSTOMER_POS, href: '/purchase-orders', icon: ShoppingCart },
    ],
  },
  {
    label: 'งานบุคคล (HR — โต๊ะทำงาน)',
    audience: 'internal',
    hrStructured: true,
    items: [],
  },
  {
    label: 'งานปฏิบัติการ (Operations)',
    audience: 'internal',
    items: [
      {
        key: 'waves',
        title: 'คิวเติมโควต้า (PO Active)',
        href: '/po-active-quota-queue',
        icon: ClipboardList,
      },
      { key: 'assignments', title: UI_LABELS.ASSIGNMENTS, href: '/assignments', icon: UserPlus },
      { key: 'mobilization', title: UI_LABELS.MOBILIZATION, href: '/mobilization', icon: Truck },
      { key: 'mobilization', title: 'แดชบอร์ดเซฟตี้', href: '/safety', icon: ShieldAlert },
      { key: 'mobilization', title: 'ตรวจก่อนขึ้นเรือ', href: '/safety/boarding', icon: HardHat },
      { key: 'mobilization', title: 'รายงานอุบัติเหตุ', href: '/safety/incidents', icon: ShieldAlert },
      { key: 'mobilization', title: 'อนุมัติอุบัติเหตุ', href: '/safety/approvals', icon: ShieldCheck },
      { key: 'mobilization', title: 'ตั้งแผงงานเซฟตี้', href: '/safety/panel', icon: FlaskConical },
      { key: 'store_inventory', title: UI_LABELS.STORE, href: '/store', icon: Warehouse },
      { key: 'store_inventory', title: 'ใบเซอร์ อุปกรณ์/PPE ใกล้หมดอายุ', href: '/store/certificates', icon: Warehouse },
      { key: 'vendors', title: UI_LABELS.VENDORS, href: '/vendors', icon: Store },
      {
        key: 'store_inventory',
        title: 'การขออนุมัติสั่งซื้อ (PR)',
        href: '/store/purchase-requests',
        icon: FileQuestion,
      },
      { key: 'purchases', title: UI_LABELS.PURCHASES, href: '/purchases', icon: PackageSearch },
      {
        key: 'store_inventory',
        title: 'รับวางบิล (Vendor billing)',
        href: '/store/vendor-bills',
        icon: FileText,
      },
      {
        key: 'withholding_tax_items',
        title: 'หัก ณ ที่จ่าย (ภงด.3 / 53)',
        href: '/accounting/withholding-vendor',
        icon: Percent,
      },
      {
        key: 'draft_invoices',
        title: 'การออกใบแจ้งหนี้ (Invoice)',
        href: '/draft-invoices',
        icon: FileText,
      },
      {
        key: 'operations_petty_cash',
        title: 'Petty Cash — เบิกหน้างาน',
        href: '/operations/petty-cash',
        icon: Banknote,
      },
    ],
  },
  {
    label: 'ศูนย์เอกสาร (Document Center)',
    audience: 'internal',
    items: DOCUMENT_CENTER_DEPARTMENT_INFO.map((item) => ({
      key: 'employee_self_profile' as const,
      title: item.title,
      href: item.href,
      icon: FolderOpen,
    })),
  },
  {
    label: 'บัญชี (Accounting)',
    audience: 'accounting',
    accountingStructured: true,
    items: [],
  },
  {
    label: 'การจัดการระบบ (Administration)',
    audience: 'admin',
    items: [
      { key: 'system_admin', title: 'จัดการผู้ใช้ (User Access)', href: '/users', icon: ShieldCheck },
      { key: 'system_admin', title: 'เมทริกซ์สิทธิ์ตามเมนู (Menu × Role)', href: '/system-admin/menu-permissions', icon: LockKeyhole },
      { key: 'system_admin', title: 'ตรวจสอบความปลอดภัย (Security)', href: '/system-admin/security-check', icon: ShieldAlert },
      { key: 'document_numbering', title: 'เลขที่เอกสาร (Numbering)', href: '/system-admin/numbering', icon: Hash },
      { key: 'system_admin', title: 'Company Setting', href: '/system-admin/document-profile', icon: Building2 },
      { key: 'system_admin', title: 'ตั้งแผงงานเซฟตี้', href: '/system-admin/drug-test-panel', icon: FlaskConical },
      { key: 'audit_logs', title: 'ประวัติกิจกรรม (Audit Logs)', href: '/system-admin/audit-logs', icon: History },
      {
        key: 'system_admin',
        title: 'เข้าสู่ Client Portal',
        href: '/system-admin/enter-client-portal',
        icon: ExternalLink,
      },
    ],
  },
  {
    label: 'ลูกค้า (Project Portal)',
    audience: 'client',
    items: [
      { key: 'client_portal', title: 'หน้าหลัก (Dashboard)', href: '/client-portal/dashboard', icon: LayoutDashboard },
      { key: 'client_portal', title: 'ประวัติกำลังพล (Personnel)', href: '/client-portal/workers', icon: HardHat },
      { key: 'client_portal', title: 'หลักฐานการลงเวลา (Activity)', href: '/client-portal/timesheets', icon: Clock },
      { key: 'client_portal', title: 'การเงินและวางบิล (Billing)', href: '/client-portal/accounting?tab=invoices', icon: FileBarChart },
    ],
  },
];

/** เมนูเฉพาะ Timekeeper: เฉพาะจัดการลงเวลา + Kiosk QR */
function navGroupsForTimekeeper(): NavGroup[] {
  return [
    {
      label: 'ลงเวลา',
      audience: 'internal',
      items: [
        {
          key: 'timesheets',
          title: 'จัดการการลงเวลา (Kiosk / สรุป)',
          href: '/hr/attendance',
          icon: Clock,
        },
        {
          key: 'timesheets',
          title: 'Kiosk ลงเวลา (QR)',
          href: '/hr/attendance/kiosk',
          icon: QrCode,
        },
      ],
    },
    {
      label: 'ศูนย์เอกสาร (Document Center)',
      audience: 'internal',
      items: DOCUMENT_CENTER_DEPARTMENT_INFO.map((item) => ({
        key: 'employee_self_profile' as const,
        title: item.title,
        href: item.href,
        icon: FolderOpen,
      })),
    },
  ];
}

/** เมนูเฉพาะเจ้าหน้าที่คลัง: หน้าแรก = คลัง, ไม่มี HR/ขาย, เฉพาะคลัง–จัดซื้อ */
function navGroupsForUser(user: User): NavGroup[] {
  if (isTimekeeper(user)) {
    return navGroupsForTimekeeper();
  }
  if (isPayrollOfficer(user) || isOperationsOfficer(user)) {
    return patchOverviewDashboardForHrPillar(
      user,
      navGroups.filter((g) => !g.label.startsWith('งานขายและสัญญา'))
    );
  }
  if (!isStoreOfficer(user)) {
    return patchOverviewDashboardForHrPillar(user, navGroups);
  }
  return navGroups
    .filter((g) => !g.hrStructured)
    .filter((g) => !g.label.startsWith('งานขายและสัญญา'))
    .map((g) => {
      if (g.label === 'ภาพรวม (Overview)') {
        return {
          ...g,
          items: [
            {
              key: 'store_inventory',
              title: 'หน้าหลัก (คลังอุปกรณ์)',
              href: '/store',
              icon: LayoutDashboard,
            },
            {
              key: 'employee_self_profile',
              title: 'My Profile',
              href: '/my-profile',
              icon: UserSearch,
            },
          ],
        };
      }
      if (g.label === 'งานปฏิบัติการ (Operations)') {
        return {
          ...g,
          items: [
            { key: 'store_inventory', title: UI_LABELS.STORE, href: '/store', icon: Warehouse },
            { key: 'store_inventory', title: 'ใบเซอร์ อุปกรณ์/PPE ใกล้หมดอายุ', href: '/store/certificates', icon: Warehouse },
            { key: 'vendors', title: UI_LABELS.VENDORS, href: '/vendors', icon: Store },
            {
              key: 'store_inventory',
              title: 'การขออนุมัติสั่งซื้อ (PR)',
              href: '/store/purchase-requests',
              icon: FileQuestion,
            },
            { key: 'purchases', title: UI_LABELS.PURCHASES, href: '/purchases', icon: PackageSearch },
            {
              key: 'store_inventory',
              title: 'รับวางบิล (Vendor billing)',
              href: '/store/vendor-bills',
              icon: FileText,
            },
          ],
        };
      }
      return g;
    });
}

function canSeeGroup(group: NavGroup, user: User, fullMenuAccess: boolean): boolean {
  const clientUser = isClient(user);
  const acct =
    fullMenuAccess || isSimpleAccounting(user) || isSimpleAdmin(user);

  if (group.audience === 'admin') return fullMenuAccess;
  if (group.audience === 'accounting') {
    if (clientUser) return false;
    if (acct) return true;
    /** เจ้าหน้าที่ขาย — ระบบลูกหนี้ (ใบกำกับ/ใบเสร็จ) อยู่ในหมวดบัญชี */
    return isSalesOfficer(user);
  }
  if (group.audience === 'client') return clientUser;
  if (group.audience === 'internal') return !clientUser;

  return false;
}

export function SidebarNav({
  user,
  profiles,
}: {
  user: User;
  profiles?: PermissionProfile[] | null;
}) {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);
  const admin = isSystemAdmin(user);
  const fullMenuAccess = admin || isExecutiveViewer(user);
  const profile = profiles?.[0] ?? null;
  const {
    payrollAlert,
    apAlert,
    officePayrollAlert,
    workerPayrollAlert,
    cashAdvanceAlert,
    vendorBillAlert,
  } = useAccountingSidebarAlerts(user);
  const { approvalAlert, documentSignatureAlert } = useApprovalSidebarAlerts(user);
  const { profile: companyProfile } = useCompanyDocumentProfile();
  const platformUpdateLabel = formatPlatformUpdateLabel(companyProfile?.platformUpdateDate);

  /** ไฟเตือนรายเมนูย่อยใต้ «รายการรอทำจ่าย (บัญชี)» — href → มีรายการรอจ่ายหรือไม่ */
  const payoutQueueAlertByHref: Record<string, { active: boolean; title: string }> = {
    '/accounting/office-payroll': {
      active: officePayrollAlert,
      title: 'มีงวดเงินเดือนพนักงานออฟฟิศรอบัญชีตัดจ่าย',
    },
    '/accounting/worker-payroll': {
      active: workerPayrollAlert,
      title: 'มีงวดค่าจ้างลูกจ้างรอบัญชีทำจ่าย',
    },
    '/accounting/cash-advances-payout': {
      active: cashAdvanceAlert,
      title: 'มีรายการเบิกเงินล่วงหน้ารอจ่าย',
    },
    '/accounting/vendor-bills-payout': {
      active: vendorBillAlert,
      title: 'มีใบรับวางบิลเจ้าหนี้รอจ่าย',
    },
  };

  return (
    <Sidebar variant="sidebar" collapsible="icon" panelStyle={companySidebarPanelStyle()}>
      <SidebarHeader
        className="opec-header-box shrink-0 justify-center border-b-0 px-3 py-2 text-[#10233f] group-data-[collapsible=icon]:px-1"
        style={{ height: COMPANY_NAV_BAR_HEIGHT }}
      >
        <video
          className="opec-header-video"
          src="/videos/SeaWave.mp4"
          autoPlay
          muted
          loop
          playsInline
          aria-hidden
        />
        <div className="opec-header-content flex items-center gap-2.5 font-bold">
          <CompanyLogoMark
            fallbackSrc="/company/logo-compass.jpg"
            className="h-[76px] w-[76px] shrink-0 object-contain group-data-[collapsible=icon]:h-8 group-data-[collapsible=icon]:w-8"
          />
          <div className="flex min-w-0 flex-col leading-none group-data-[collapsible=icon]:hidden">
            <span className="text-[28px] font-black tracking-tight text-[#10233f]">OPEC</span>
            <span className="mt-1 text-[10px] font-semibold tracking-wide text-[#1d4ed8]">Platform version 15.2.009</span>
            <span className="mt-0.5 text-[10px] font-semibold tracking-wide text-[#1d4ed8]">Copyright 02.2026 By Joe</span>
            <span className="mt-0.5 text-[10px] font-semibold tracking-wide text-[#1d4ed8]">Update {platformUpdateLabel}</span>
          </div>
          {isMobile ? (
            <button
              type="button"
              onClick={() => setOpenMobile(false)}
              className="ml-auto rounded-md p-2 text-[#10233f]/80 hover:bg-black/5 hover:text-[#10233f]"
              aria-label="ปิดเมนู"
              title="ปิดเมนู"
            >
              <X className="h-5 w-5" />
            </button>
          ) : null}
        </div>
      </SidebarHeader>

      <SidebarContent className="py-4">
        {navGroupsForUser(user).map((group) => {
          if (!canSeeGroup(group, user, fullMenuAccess)) return null;

          if (group.accountingStructured) {
            const filterNav = (item: NavItem) => {
              if (fullMenuAccess) return true;
              const byMatrix = sidebarMatrixVisibility(user, item);
              if (byMatrix !== null) return byMatrix;
              return canView(user, item.key, profile);
            };

            const documentSubs = ACCOUNTING_DOCUMENT_SUBSECTIONS.map((sub) => ({
              ...sub,
              visibleItems: sub.items.filter(filterNav),
            })).filter((s) => s.visibleItems.length > 0);

            const filterPayrollEntry = (entry: AccountingPayrollNavEntry): AccountingPayrollNavEntry | null => {
              if (isAccountingPayrollFolder(entry)) {
                const visibleChildren = entry.children.filter(filterNav);
                if (visibleChildren.length === 0) return null;
                return { ...entry, children: visibleChildren };
              }
              return filterNav(entry) ? entry : null;
            };

            const payrollSubs = ACCOUNTING_PAYROLL_SUBSECTIONS.map((sub) => ({
              ...sub,
              visibleEntries: sub.entries
                .map(filterPayrollEntry)
                .filter((e): e is AccountingPayrollNavEntry => e != null),
            })).filter((s) => s.visibleEntries.length > 0);

            if (documentSubs.length === 0 && payrollSubs.length === 0 && !filterNav(ACCOUNTING_DASHBOARD_ITEM)) {
              return null;
            }

            return (
              <SidebarGroup key={group.label} className="py-2">
                <SidebarGroupLabel className={SIDEBAR_GROUP_LABEL}>
                  {group.label}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {filterNav(ACCOUNTING_DASHBOARD_ITEM) && (
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          asChild
                          isActive={pathMatches(pathname, ACCOUNTING_DASHBOARD_ITEM.href)}
                          tooltip="ภาพรวมลูกหนี้ เจ้าหนี้ รายรับ-จ่าย เงินเดือน และแจ้งชำระจากลูกค้า"
                          className={`transition-all duration-200`}
                        >
                          <Link href={ACCOUNTING_DASHBOARD_ITEM.href}>
                            <ACCOUNTING_DASHBOARD_ITEM.icon
                              className={`h-4 w-4 ${pathMatches(pathname, ACCOUNTING_DASHBOARD_ITEM.href) ? 'text-primary' : 'text-muted-foreground'}`}
                            />
                            <span className={SIDEBAR_MAIN_ITEM_TEXT}>{ACCOUNTING_DASHBOARD_ITEM.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                    {documentSubs.map((sub) => {
                      const isSubActive = sub.visibleItems.some((it) => pathMatches(pathname, it.href));
                      return (
                        <Collapsible key={sub.title} defaultOpen={isSubActive} className="group">
                          <SidebarMenuItem>
                            <CollapsibleTrigger asChild>
                              <SidebarMenuButton tooltip={sub.title} className={`transition-all duration-200 h-auto min-h-10 py-2`}>
                                <sub.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                                <span className={cn(SIDEBAR_MAIN_ITEM_TEXT, 'text-left leading-snug line-clamp-2')}>
                                  {sub.title}
                                </span>
                                {sub.title === 'ระบบเจ้าหนี้' && apAlert ? (
                                  <AccountingNavAlertDot title="มีบิลเจ้าหนี้ถึงกำหนดจ่ายหรือรอจ่าย" />
                                ) : null}
                                <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                              </SidebarMenuButton>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <SidebarMenuSub>
                                {sub.visibleItems.map((item) => {
                                  const active = pathMatches(pathname, item.href);
                                  return (
                                    <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                      <SidebarMenuSubButton asChild isActive={active} size="sm">
                                        <Link href={item.href}>
                                          <item.icon
                                            className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                          />
                                          <span>{item.title}</span>
                                        </Link>
                                      </SidebarMenuSubButton>
                                    </SidebarMenuSubItem>
                                  );
                                })}
                              </SidebarMenuSub>
                            </CollapsibleContent>
                          </SidebarMenuItem>
                        </Collapsible>
                      );
                    })}
                    {payrollSubs.map((sub) => {
                      const isSubActive = sub.visibleEntries.some((entry) => {
                        if (isAccountingPayrollFolder(entry)) {
                          return entry.children.some((it) => pathMatches(pathname, it.href));
                        }
                        return pathMatches(pathname, entry.href);
                      });
                      return (
                        <Collapsible key={sub.title} defaultOpen={isSubActive} className="group">
                          <SidebarMenuItem>
                            <CollapsibleTrigger asChild>
                              <SidebarMenuButton tooltip={sub.title} className={`transition-all duration-200`}>
                                <sub.icon className="h-4 w-4 text-muted-foreground" />
                                <span className={cn(SIDEBAR_MAIN_ITEM_TEXT, 'truncate')}>{sub.title}</span>
                                {payrollAlert ? (
                                  <AccountingNavAlertDot title="มีรายการรอทำจ่าย (เงินเดือน / เบิกล่วงหน้า / เจ้าหนี้)" />
                                ) : null}
                                <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                              </SidebarMenuButton>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <SidebarMenuSub>
                                {sub.visibleEntries.map((entry) => {
                                  if (isAccountingPayrollFolder(entry)) {
                                    const folderOpen = entry.children.some((it) => pathMatches(pathname, it.href));
                                    const FolderIcon = entry.icon;
                                    return (
                                      <Collapsible
                                        key={entry.folderKey}
                                        defaultOpen={folderOpen}
                                        className="group/subfolder"
                                      >
                                        <SidebarMenuSubItem>
                                          <CollapsibleTrigger asChild>
                                            <SidebarMenuSubButton
                                              className="cursor-pointer text-xs font-bold"
                                              size="sm"
                                            >
                                              <FolderIcon className="h-3.5 w-3.5 text-muted-foreground" />
                                              <span className="truncate">{entry.title}</span>
                                              <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-data-[state=open]/subfolder:rotate-90" />
                                            </SidebarMenuSubButton>
                                          </CollapsibleTrigger>
                                        </SidebarMenuSubItem>
                                        <CollapsibleContent>
                                          {entry.children.map((item) => {
                                            const active = pathMatches(pathname, item.href);
                                            return (
                                              <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                                <SidebarMenuSubButton
                                                  asChild
                                                  isActive={active}
                                                  size="sm"
                                                  className="pl-6"
                                                >
                                                  <Link href={item.href}>
                                                    <item.icon
                                                      className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                                    />
                                                    <span>{item.title}</span>
                                                  </Link>
                                                </SidebarMenuSubButton>
                                              </SidebarMenuSubItem>
                                            );
                                          })}
                                        </CollapsibleContent>
                                      </Collapsible>
                                    );
                                  }
                                  const item = entry;
                                  const active = pathMatches(pathname, item.href);
                                  const itemAlert = payoutQueueAlertByHref[item.href.split('#')[0].split('?')[0]];
                                  return (
                                    <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                      <SidebarMenuSubButton asChild isActive={active} size="sm">
                                        <Link href={item.href}>
                                          <item.icon
                                            className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                          />
                                          <span>{item.title}</span>
                                          {itemAlert?.active ? (
                                            <AccountingNavAlertDot title={itemAlert.title} />
                                          ) : null}
                                        </Link>
                                      </SidebarMenuSubButton>
                                    </SidebarMenuSubItem>
                                  );
                                })}
                              </SidebarMenuSub>
                            </CollapsibleContent>
                          </SidebarMenuItem>
                        </Collapsible>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          }

          if (group.hrStructured) {
            const subsections = HR_NAV_SUBSECTIONS.map((sub) => ({
              ...sub,
              visibleItems: sub.items.filter((item) => {
                if (sub.audienceOpsHrManagersOnly && !canViewHrApprovalSubsection(user, admin)) {
                  return false;
                }
                if (sub.audiencePayrollLeadsOnly && !canViewHrPayrollFlowSubsection(user, profile, admin)) {
                  return false;
                }
                if (sub.audienceFieldOpsTimesheets && !canViewHrFieldTimesheetSubsection(user, profile, admin)) {
                  return false;
                }
                return canViewHrHubItem(user, profile, admin, item);
              }),
            })).filter((s) => s.visibleItems.length > 0);

            if (subsections.length === 0) return null;

            return (
              <SidebarGroup key={group.label} className="py-2">
                <SidebarGroupLabel className={SIDEBAR_GROUP_LABEL}>
                  {group.label}
                </SidebarGroupLabel>

                <SidebarGroupContent>
                  <SidebarMenu>
                    {subsections.map((sub) => {
                      const isSubActive = sub.visibleItems.some((it) => pathMatches(pathname, it.href));
                      if (sub.visibleItems.length === 1) {
                        const item = sub.visibleItems[0];
                        const active = pathMatches(pathname, item.href);
                        return (
                          <SidebarMenuItem key={sub.title}>
                            <SidebarMenuButton
                              asChild
                              isActive={active}
                              tooltip={`${sub.title} — ${sub.description}`}
                              className={`transition-all duration-200`}
                            >
                              <Link href={item.href}>
                                <item.icon
                                  className={`h-4 w-4 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                />
                                <span className={SIDEBAR_MAIN_ITEM_TEXT}>{item.title}</span>
                              </Link>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        );
                      }
                      return (
                        <Collapsible key={sub.title} defaultOpen={isSubActive} className="group">
                          <SidebarMenuItem>
                            <CollapsibleTrigger asChild>
                              <SidebarMenuButton
                                tooltip={`${sub.title} — ${sub.description}`}
                                className={`h-auto min-h-10 py-2 transition-all duration-200`}
                              >
                                <sub.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                                <div className="grid min-w-0 flex-1 gap-0.5 pr-1 text-left leading-tight">
                                  <span className={cn(SIDEBAR_MAIN_ITEM_TEXT, 'line-clamp-2')}>{sub.title}</span>
                                  <span className="line-clamp-2 text-[10px] font-normal text-muted-foreground">
                                    {sub.description}
                                  </span>
                                </div>
                                {sub.audienceOpsHrManagersOnly && approvalAlert ? (
                                  <AccountingNavAlertDot title="มีรายการรออนุมัติในศูนย์อนุมัติ" />
                                ) : null}
                                <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                              </SidebarMenuButton>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <SidebarMenuSub>
                                {sub.visibleItems.map((item) => {
                                  const active = pathMatches(pathname, item.href);
                                  const signatureAlert =
                                    documentSignatureAlert &&
                                    item.href === '/hr/approval-center/document-signatures';
                                  return (
                                    <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                      <SidebarMenuSubButton asChild isActive={active} size="sm">
                                        <Link href={item.href}>
                                          <item.icon
                                            className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                          />
                                          <span>{item.title}</span>
                                          {signatureAlert ? (
                                            <AccountingNavAlertDot title="มีคำขอรออนุมัติลายเซ็นเอกสาร" />
                                          ) : null}
                                        </Link>
                                      </SidebarMenuSubButton>
                                    </SidebarMenuSubItem>
                                  );
                                })}
                              </SidebarMenuSub>
                            </CollapsibleContent>
                          </SidebarMenuItem>
                        </Collapsible>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          }

          const visibleItems = group.items.filter((item) => {
            if (fullMenuAccess) return true;
            const basePath = item.href.split('?')[0];
            if (basePath === '/safety' || basePath.startsWith('/safety/')) {
              if (basePath === '/safety/approvals') return canApproveSafetyIncident(user);
              return canUseSafetyWork(user);
            }
            if (basePath === '/document-center' || basePath.startsWith('/document-center/')) {
              return canReadDocumentCenter(user);
            }
            if (isPayrollOfficer(user) && OPS_WAREHOUSE_SUB_PATHS.some((p) => p === basePath)) {
              return false;
            }
            const warehouseDenyRole = getPrimaryLegacyRole(user);
            if (
              (warehouseDenyRole === 'operations_officer' || warehouseDenyRole === 'timekeeper') &&
              ['/vendors', '/purchases', '/store/vendor-bills'].includes(basePath)
            ) {
              return false;
            }
            if (
              (item.href === '/ops' || item.href === '/') &&
              item.key === 'overview_dashboard' &&
              isSimpleInternalEligible(user) &&
              !isClient(user)
            ) {
              return true;
            }
            if (item.href.split('?')[0] === '/rent-contracts') {
              return canManageEquipmentRentalContracts(user);
            }
            const byMatrix = sidebarMatrixVisibility(user, item);
            if (byMatrix !== null) return byMatrix;
            return canView(user, item.key, profile);
          });

          if (visibleItems.length === 0) return null;

          const staffingBasePaths = ['/po-active-quota-queue', '/assignments', '/mobilization'];
          const warehousePathSet = new Set<string>(OPS_WAREHOUSE_SUB_PATHS);
          const safetyPathSet = new Set<string>(OPS_SAFETY_SUB_PATHS);
          const staffingItems =
            group.label === 'งานปฏิบัติการ (Operations)'
              ? visibleItems.filter((item) => staffingBasePaths.includes(item.href.split('?')[0]))
              : [];
          const storeBillingItems =
            group.label === 'งานปฏิบัติการ (Operations)'
              ? OPS_WAREHOUSE_SUB_PATHS.map((path) =>
                  visibleItems.find((item) => item.href.split('?')[0] === path),
                ).filter((x): x is NavItem => x != null)
              : [];
          const safetyItems =
            group.label === 'งานปฏิบัติการ (Operations)'
              ? OPS_SAFETY_SUB_PATHS.map((path) =>
                  visibleItems.find((item) => item.href.split('?')[0] === path),
                ).filter((x): x is NavItem => x != null)
              : [];
          const restItems =
            group.label === 'งานปฏิบัติการ (Operations)'
              ? visibleItems.filter(
                  (item) =>
                    !staffingBasePaths.includes(item.href.split('?')[0]) &&
                    !warehousePathSet.has(item.href.split('?')[0]) &&
                    !safetyPathSet.has(item.href.split('?')[0]),
                )
              : visibleItems;

          if (group.label === 'งานปฏิบัติการ (Operations)') {
            const isStaffingOpen = staffingItems.some((it) => pathMatches(pathname, it.href));
            const isStoreBillingOpen = storeBillingItems.some((it) => pathMatches(pathname, it.href));
            const isSafetyOpen = safetyItems.some((it) => pathMatches(pathname, it.href));
            const singleStoreBilling = storeBillingItems.length === 1 ? storeBillingItems[0] : null;
            const SingleStoreBillingIcon = singleStoreBilling?.icon;
            return (
              <SidebarGroup key={group.label} className="py-2">
                <SidebarGroupLabel className={SIDEBAR_GROUP_LABEL}>
                  {group.label}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {staffingItems.length > 0 ? (
                      <Collapsible defaultOpen={isStaffingOpen} className="group">
                        <SidebarMenuItem>
                          <CollapsibleTrigger asChild>
                            <SidebarMenuButton tooltip="Wave → มอบหมาย → เตรียมส่งตัว" className={`transition-all duration-200`}>
                              <Waves className="h-4 w-4 text-muted-foreground" />
                              <span className={SIDEBAR_MAIN_ITEM_TEXT}>การจัดการ Manpower</span>
                              <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                            </SidebarMenuButton>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <SidebarMenuSub>
                              {staffingItems.map((item) => {
                                const active = pathMatches(pathname, item.href);
                                return (
                                  <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                    <SidebarMenuSubButton asChild isActive={active} size="sm">
                                      <Link href={item.href}>
                                        <item.icon
                                          className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                        />
                                        <span>{item.title}</span>
                                      </Link>
                                    </SidebarMenuSubButton>
                                  </SidebarMenuSubItem>
                                );
                              })}
                            </SidebarMenuSub>
                          </CollapsibleContent>
                        </SidebarMenuItem>
                      </Collapsible>
                    ) : null}
                    {singleStoreBilling && SingleStoreBillingIcon ? (
                      <SidebarMenuItem key={`${singleStoreBilling.key}-${singleStoreBilling.href}`}>
                        <SidebarMenuButton
                          asChild
                          isActive={pathMatches(pathname, singleStoreBilling.href)}
                          tooltip={singleStoreBilling.title}
                          className={`transition-all duration-200`}
                        >
                          <Link href={singleStoreBilling.href}>
                            <SingleStoreBillingIcon
                              className={`h-4 w-4 ${pathMatches(pathname, singleStoreBilling.href) ? 'text-primary' : 'text-muted-foreground'}`}
                            />
                            <span className={SIDEBAR_MAIN_ITEM_TEXT}>{singleStoreBilling.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ) : null}
                    {storeBillingItems.length > 1 ? (
                      <Collapsible defaultOpen={isStoreBillingOpen} className="group">
                        <SidebarMenuItem>
                          <CollapsibleTrigger asChild>
                            <SidebarMenuButton
                              tooltip="คลัง · คู่ค้า · PR · ใบสั่งซื้อ · รับวางบิล · หัก ณ ที่จ่าย (ภงด.3 / 53)"
                              className={`transition-all duration-200`}
                            >
                              <Warehouse className="h-4 w-4 text-muted-foreground" />
                              <span className={SIDEBAR_MAIN_ITEM_TEXT}>การจัดการคลังสินค้า/เอกสาร</span>
                              <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                            </SidebarMenuButton>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <SidebarMenuSub>
                              {storeBillingItems.map((item) => {
                                const active = pathMatches(pathname, item.href);
                                return (
                                  <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                    <SidebarMenuSubButton asChild isActive={active} size="sm">
                                      <Link href={item.href}>
                                        <item.icon
                                          className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                        />
                                        <span>{item.title}</span>
                                      </Link>
                                    </SidebarMenuSubButton>
                                  </SidebarMenuSubItem>
                                );
                              })}
                            </SidebarMenuSub>
                          </CollapsibleContent>
                        </SidebarMenuItem>
                      </Collapsible>
                    ) : null}
                    {safetyItems.length > 0 ? (
                      <Collapsible defaultOpen={isSafetyOpen} className="group">
                        <SidebarMenuItem>
                          <CollapsibleTrigger asChild>
                            <SidebarMenuButton
                              tooltip="แดชบอร์ด · ตรวจก่อนขึ้นเรือ · อุบัติเหตุ · แผงงานเซฟตี้"
                              className={`transition-all duration-200`}
                            >
                              <HardHat className="h-4 w-4 text-muted-foreground" />
                              <span className={SIDEBAR_MAIN_ITEM_TEXT}>งานด้านความปลอดภัย</span>
                              <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                            </SidebarMenuButton>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <SidebarMenuSub>
                              {safetyItems.map((item) => {
                                const active = pathMatches(pathname, item.href);
                                return (
                                  <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                    <SidebarMenuSubButton asChild isActive={active} size="sm">
                                      <Link href={item.href}>
                                        <item.icon
                                          className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                        />
                                        <span>{item.title}</span>
                                      </Link>
                                    </SidebarMenuSubButton>
                                  </SidebarMenuSubItem>
                                );
                              })}
                            </SidebarMenuSub>
                          </CollapsibleContent>
                        </SidebarMenuItem>
                      </Collapsible>
                    ) : null}
                    {restItems.map((item) => (
                      <SidebarMenuItem key={`${item.key}-${item.href}`}>
                        <SidebarMenuButton
                          asChild
                          isActive={pathMatches(pathname, item.href)}
                          tooltip={item.title}
                          className={`transition-all duration-200`}
                        >
                          <Link href={item.href}>
                            <item.icon
                              className={`h-4 w-4 ${pathMatches(pathname, item.href) ? 'text-primary' : 'text-muted-foreground'}`}
                            />
                            <span className={SIDEBAR_MAIN_ITEM_TEXT}>{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          }

          if (group.label.startsWith('ศูนย์เอกสาร')) {
            const isDocumentCenterOpen = visibleItems.some((it) => pathMatches(pathname, it.href));
            return (
              <SidebarGroup key={group.label} className="py-2">
                <SidebarGroupLabel className={SIDEBAR_GROUP_LABEL}>{group.label}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    <Collapsible defaultOpen={isDocumentCenterOpen} className="group">
                      <SidebarMenuItem>
                        <CollapsibleTrigger asChild>
                          <SidebarMenuButton
                            tooltip="ศูนย์เอกสาร (Document Center)"
                            className={`transition-all duration-200`}
                          >
                            <FolderOpen className="h-4 w-4 text-muted-foreground" />
                            <span className={SIDEBAR_MAIN_ITEM_TEXT}>ศูนย์เอกสาร (Document Center)</span>
                            <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                          </SidebarMenuButton>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <SidebarMenuSub>
                            {visibleItems.map((item) => {
                              const active = pathMatches(pathname, item.href);
                              return (
                                <SidebarMenuSubItem key={`${item.key}-${item.href}`}>
                                  <SidebarMenuSubButton asChild isActive={active} size="sm">
                                    <Link href={item.href}>
                                      <item.icon
                                        className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-muted-foreground'}`}
                                      />
                                      <span>{item.title}</span>
                                    </Link>
                                  </SidebarMenuSubButton>
                                </SidebarMenuSubItem>
                              );
                            })}
                          </SidebarMenuSub>
                        </CollapsibleContent>
                      </SidebarMenuItem>
                    </Collapsible>
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          }

          if (group.label === 'การจัดการระบบ (Administration)') {
            return (
              <SidebarGroup key={group.label} className="py-2">
                <SidebarGroupLabel className={SIDEBAR_GROUP_LABEL}>
                  {group.label}
                </SidebarGroupLabel>

                <SidebarGroupContent>
                  <SidebarMenu>
                    {restItems.map((item) => (
                      <SidebarMenuItem key={`${item.key}-${item.href}`}>
                        <SidebarMenuButton
                          asChild
                          isActive={pathMatches(pathname, item.href)}
                          tooltip={item.title}
                          className={`transition-all duration-200`}
                        >
                          <Link href={item.href}>
                            <item.icon
                              className={`h-4 w-4 ${pathMatches(pathname, item.href) ? 'text-primary' : 'text-muted-foreground'}`}
                            />
                            <span className={SIDEBAR_MAIN_ITEM_TEXT}>{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          }

          return (
            <SidebarGroup key={group.label} className="py-2">
              <SidebarGroupLabel className={SIDEBAR_GROUP_LABEL}>
                {group.label}
              </SidebarGroupLabel>

              <SidebarGroupContent>
                <SidebarMenu>
                  {restItems.map((item) => (
                    <SidebarMenuItem key={`${item.key}-${item.href}`}>
                      <SidebarMenuButton
                        asChild
                        isActive={pathMatches(pathname, item.href)}
                        tooltip={item.title}
                        className={`transition-all duration-200`}
                      >
                        <Link href={item.href}>
                          <item.icon
                            className={`h-4 w-4 ${pathMatches(pathname, item.href) ? 'text-primary' : 'text-muted-foreground'}`}
                          />
                          <span className={SIDEBAR_MAIN_ITEM_TEXT}>{item.title}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
    </Sidebar>
  );
}
