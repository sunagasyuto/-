export type BranchType = 'SAITAMA' | 'NIIGATA';
export type ProjectBranchMode = 'SAITAMA' | 'NIIGATA' | 'MIXED';
export type FormatType = 'STANDARD' | 'CUSTOM';
export type ClosingType = '5TH' | '20TH' | 'OTHER';
export type PaymentMethodType = 'BANK_TRANSFER' | 'DIRECT_DEBIT' | 'EXCLUDED';
export type BankTag = 'S' | 'A' | 'B' | 'M';
export type AccountingStatus = 'UNCONFIRMED' | 'NEEDS_FIX' | 'CONFIRMED';
export type FeePayer = 'VENDOR' | 'COMPANY';
export type SplitRatio = '50/50' | '80/20' | '100/0' | 'G100';
export type BudgetExclusionType = 'NONE' | 'ADVANCE_PAYMENT' | 'COMPANY_PAID' | 'DIRECT_DEBIT';

export interface BankFeeRule {
  bankTag: BankTag;
  bankName: string;
  sameBranchUnder30k: number;
  sameBranchOver30k: number;
  otherBankUnder30k: number;
  otherBankOver30k: number;
  fallbackToSUnder30k: boolean;
}

export interface AppRules {
  rulesConfirmedByUser: boolean;
  bankFeeRules: Record<BankTag, BankFeeRule>;
  niigataDeferredUnit: number; // e.g. 1000
  niigataMinAmountForDeferred: number; // e.g. 0 or 100000
  niigataDeferredMonths: number; // e.g. 3
  safetyMutualAidRate: number; // e.g. 0.001
  safetyMutualAidMode: 'INFO_ONLY' | 'DEDUCT_FROM_PAYMENT';
  defaultTaxRate: number; // 0.10
}

export interface PaymentCycle {
  id: string;
  fiscalTerm: number;
  label: string;
  closingDate: string;
  paymentDate: string;
  status: 'OPEN' | 'CLOSED';
}

export interface Project {
  id: string;
  projectCode: string;
  projectName: string;
  location: string;
  contractAmountExTax: number;
  initialBudgetTotal: number;
  periodStart: string;
  periodEnd: string;
  defaultBranch: ProjectBranchMode;
  status: 'ACTIVE' | 'COMPLETED';
}

export interface Vendor {
  id: string;
  companyCode: string;
  name: string;
  aliases: string[];
  invoiceRegNo: string;
  bankTag: BankTag;
  bankCode: string;
  bankName: string;
  branchCode: string;
  branchName: string;
  accountType: '1' | '2' | ''; // 1=普通, 2=当座
  accountNumber: string;
  accountHolderKana: string;
  recipientNo: string;
  remittanceNo: string;
  feePayer: FeePayer;
  niigataSplitRatio: SplitRatio;
}

export interface BudgetItem {
  id: string;
  projectId: string;
  costCode: string;
  costCategory: string;
  itemName: string;
  executionBudget: number;
  contractBranch: BranchType;
  vendorId: string | null;
  vendorName: string;
  contractAmount: number;
  contractDate: string;
  contractGrossProfit: number;
  exclusionType: BudgetExclusionType;
  exclusionNote: string;
  isCompleted: boolean;
}

export interface ValidationWarning {
  code: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  message: string;
}

export interface InvoiceLine {
  id: string;
  invoiceId: string;
  lineOrder: number;
  projectId: string | null;
  projectNameRaw: string;
  budgetItemId: string | null;
  orderNo: string;
  workCategory: string;
  description: string;
  contractBranch: BranchType;
  claimedAmountExTax: number;
  assessedAmountExTax: number;
  taxRate: number;
  taxIncludedAmount: number;
  previousPaidAmount: number;
  progressAmount: number;
  remainingAmountExTax: number;
  serialNo: string;
  isExcluded: boolean;
  exclusionReason: string;
}

export interface Invoice {
  id: string;
  paymentCycleId: string;
  branch: BranchType;
  formatType: FormatType;
  fileName: string;
  pdfSha256: string;
  pageCount: number;
  pageRotation: number;
  recipientName: string;
  invoiceDate: string;
  closingType: ClosingType;
  paymentMethod: PaymentMethodType;
  paymentMethodNote: string;
  vendorId: string | null;
  vendorNameRaw: string;
  vendorAddress: string;
  vendorPhone: string;
  invoiceRegNo: string;
  subtotalExTax: number;
  handwrittenSubtotalExTax: number | null;
  tax8: number;
  tax10: number;
  totalIncTax: number;
  handwrittenTotalIncTax: number | null;
  rawAiExtraction: Record<string, unknown> | null;
  validationWarnings: ValidationWarning[];
  duplicateOfInvoiceId: string | null;
  accountingStatus: AccountingStatus;
  confirmedBy: string | null;
  confirmedAt: string | null;
  externalApprovalMemo: string;
  externalDirectorCheckDate: string;
  externalPresidentCheckDate: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lines?: InvoiceLine[];
}

export interface NiigataDeferredLedger {
  id: string;
  sourcePaymentCycleId: string;
  sourcePaymentLabel: string;
  duePaymentCycleId: string;
  duePaymentLabel: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  vendorId: string | null;
  vendorName: string;
  splitRatio: SplitRatio;
  totalIncTax: number;
  cashAmount: number;
  deferredAmount: number;
  isSettled: boolean;
}

export interface AuditLog {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  reason: string;
  actorName: string;
  createdAt: string;
}

export interface SaitamaVendorSummaryRow {
  vendorId: string | null;
  companyCode: string;
  vendorName: string;
  bankTag: BankTag;
  effectiveBankTag: BankTag;
  bankLabel: string;
  feePayer: FeePayer;
  recipientNo: string;
  remittanceNo: string;
  subtotalExTax: number;
  assessedExTax: number;
  grossIncTax: number;
  transferFee: number;
  netRemittance: number;
  transferRefNo: string;
  fbReady: boolean;
  fbIssues: string[];
  lineCount: number;
}

export interface ProjectReconRow {
  projectId: string | null;
  projectCode: string;
  projectName: string;
  lineTotalIncTax: number;
  summaryTotalIncTax: number;
  diff: number;
  statusText: string;
}

export interface NiigataAllocationRow {
  lineId: string;
  invoiceId: string;
  vendorId: string | null;
  vendorName: string;
  projectId: string | null;
  projectCode: string;
  projectName: string;
  orderNo: string;
  workCategory: string;
  splitRatio: SplitRatio;
  assessedExTax: number;
  taxIncludedAmount: number;
  cashAmount: number;
  deferredAmount: number;
  orderAmount: number;
  previousRemittance: number;
  remainingExTax: number;
  safetyMutualAidFee: number;
}

export interface NiigataRemittanceProjectRow {
  projectId: string | null;
  projectCode: string;
  projectName: string;
  maturingDeferredAmount: number; // 3ヶ月前振出分
  currentCashAmount: number; // 当月請求現金分
  totalRemittanceAmount: number; // 合計振込額
  upcomingMonth1Amount: number;
  upcomingMonth2Amount: number;
  upcomingMonth3Amount: number; // 当月新規未払い分
  totalDeferredBalance: number;
}

export interface AuthState {
  initialized: boolean;
  hasEnvPasscode: boolean;
  authenticated: boolean;
  staffName: string;
}
