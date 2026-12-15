import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AppRules,
  AuditLog,
  BudgetItem,
  Invoice,
  InvoiceLine,
  NiigataDeferredLedger,
  PaymentCycle,
  Project,
  Vendor,
} from '../src/types/domain.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'maruyama-keiri.db');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS payment_cycles (
    id TEXT PRIMARY KEY,
    fiscal_term INTEGER NOT NULL,
    label TEXT NOT NULL,
    closing_date TEXT NOT NULL,
    payment_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN'
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    project_code TEXT NOT NULL UNIQUE,
    project_name TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    contract_amount_ex_tax INTEGER NOT NULL DEFAULT 0,
    initial_budget_total INTEGER NOT NULL DEFAULT 0,
    period_start TEXT NOT NULL DEFAULT '',
    period_end TEXT NOT NULL DEFAULT '',
    default_branch TEXT NOT NULL DEFAULT 'SAITAMA',
    status TEXT NOT NULL DEFAULT 'ACTIVE'
  );

  CREATE TABLE IF NOT EXISTS vendors (
    id TEXT PRIMARY KEY,
    company_code TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    aliases_json TEXT NOT NULL DEFAULT '[]',
    invoice_reg_no TEXT NOT NULL DEFAULT '',
    bank_tag TEXT NOT NULL DEFAULT 'S',
    bank_code TEXT NOT NULL DEFAULT '',
    bank_name TEXT NOT NULL DEFAULT '',
    branch_code TEXT NOT NULL DEFAULT '',
    branch_name TEXT NOT NULL DEFAULT '',
    account_type TEXT NOT NULL DEFAULT '',
    account_number TEXT NOT NULL DEFAULT '',
    account_holder_kana TEXT NOT NULL DEFAULT '',
    recipient_no TEXT NOT NULL DEFAULT '',
    remittance_no TEXT NOT NULL DEFAULT '',
    fee_payer TEXT NOT NULL DEFAULT 'VENDOR',
    niigata_split_ratio TEXT NOT NULL DEFAULT '50/50'
  );

  CREATE TABLE IF NOT EXISTS budget_items (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    cost_code TEXT NOT NULL,
    cost_category TEXT NOT NULL,
    item_name TEXT NOT NULL,
    execution_budget INTEGER NOT NULL DEFAULT 0,
    contract_branch TEXT NOT NULL DEFAULT 'SAITAMA',
    vendor_id TEXT,
    vendor_name TEXT NOT NULL DEFAULT '',
    contract_amount INTEGER NOT NULL DEFAULT 0,
    contract_date TEXT NOT NULL DEFAULT '',
    contract_gross_profit INTEGER NOT NULL DEFAULT 0,
    exclusion_type TEXT NOT NULL DEFAULT 'NONE',
    exclusion_note TEXT NOT NULL DEFAULT '',
    is_completed INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    payment_cycle_id TEXT NOT NULL,
    branch TEXT NOT NULL,
    format_type TEXT NOT NULL DEFAULT 'STANDARD',
    file_name TEXT NOT NULL,
    pdf_stored_name TEXT NOT NULL,
    pdf_sha256 TEXT NOT NULL,
    page_count INTEGER NOT NULL DEFAULT 1,
    page_rotation INTEGER NOT NULL DEFAULT 0,
    recipient_name TEXT NOT NULL DEFAULT '',
    invoice_date TEXT NOT NULL DEFAULT '',
    closing_type TEXT NOT NULL DEFAULT '5TH',
    payment_method TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
    payment_method_note TEXT NOT NULL DEFAULT '',
    vendor_id TEXT,
    vendor_name_raw TEXT NOT NULL DEFAULT '',
    vendor_address TEXT NOT NULL DEFAULT '',
    vendor_phone TEXT NOT NULL DEFAULT '',
    invoice_reg_no TEXT NOT NULL DEFAULT '',
    subtotal_ex_tax INTEGER NOT NULL DEFAULT 0,
    handwritten_subtotal_ex_tax INTEGER,
    tax_8 INTEGER NOT NULL DEFAULT 0,
    tax_10 INTEGER NOT NULL DEFAULT 0,
    total_inc_tax INTEGER NOT NULL DEFAULT 0,
    handwritten_total_inc_tax INTEGER,
    raw_ai_extraction_json TEXT,
    validation_warnings_json TEXT NOT NULL DEFAULT '[]',
    duplicate_of_invoice_id TEXT,
    accounting_status TEXT NOT NULL DEFAULT 'UNCONFIRMED',
    confirmed_by TEXT,
    confirmed_at TEXT,
    external_approval_memo TEXT NOT NULL DEFAULT '',
    external_director_check_date TEXT NOT NULL DEFAULT '',
    external_president_check_date TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (payment_cycle_id) REFERENCES payment_cycles(id)
  );

  CREATE TABLE IF NOT EXISTS invoice_lines (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL,
    line_order INTEGER NOT NULL DEFAULT 0,
    project_id TEXT,
    project_name_raw TEXT NOT NULL DEFAULT '',
    budget_item_id TEXT,
    order_no TEXT NOT NULL DEFAULT '',
    work_category TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    contract_branch TEXT NOT NULL DEFAULT 'SAITAMA',
    claimed_amount_ex_tax INTEGER NOT NULL DEFAULT 0,
    assessed_amount_ex_tax INTEGER NOT NULL DEFAULT 0,
    tax_rate REAL NOT NULL DEFAULT 0.10,
    tax_included_amount INTEGER NOT NULL DEFAULT 0,
    previous_paid_amount INTEGER NOT NULL DEFAULT 0,
    progress_amount INTEGER NOT NULL DEFAULT 0,
    remaining_amount_ex_tax INTEGER NOT NULL DEFAULT 0,
    serial_no TEXT NOT NULL DEFAULT '',
    is_excluded INTEGER NOT NULL DEFAULT 0,
    exclusion_reason TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS niigata_deferred_ledgers (
    id TEXT PRIMARY KEY,
    source_payment_cycle_id TEXT NOT NULL,
    due_payment_cycle_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    vendor_id TEXT,
    vendor_name TEXT NOT NULL DEFAULT '',
    split_ratio TEXT NOT NULL DEFAULT '50/50',
    total_inc_tax INTEGER NOT NULL DEFAULT 0,
    cash_amount INTEGER NOT NULL DEFAULT 0,
    deferred_amount INTEGER NOT NULL DEFAULT 0,
    is_settled INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS bank_transfer_refs (
    id TEXT PRIMARY KEY,
    payment_cycle_id TEXT NOT NULL,
    branch TEXT NOT NULL,
    vendor_key TEXT NOT NULL,
    bank_tag TEXT NOT NULL,
    transfer_ref_no TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    UNIQUE(payment_cycle_id, branch, vendor_key)
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT,
    reason TEXT NOT NULL DEFAULT '',
    actor_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

export const DEFAULT_RULES: AppRules = {
  rulesConfirmedByUser: false,
  bankFeeRules: {
    S: {
      bankTag: 'S',
      bankName: '三井住友銀行',
      sameBranchUnder30k: 0,
      sameBranchOver30k: 0,
      otherBankUnder30k: 0,
      otherBankOver30k: 0,
      fallbackToSUnder30k: false,
    },
    A: {
      bankTag: 'A',
      bankName: '埼玉りそな銀行',
      sameBranchUnder30k: 0,
      sameBranchOver30k: 0,
      otherBankUnder30k: 0,
      otherBankOver30k: 0,
      fallbackToSUnder30k: false,
    },
    B: {
      bankTag: 'B',
      bankName: '武蔵野銀行',
      sameBranchUnder30k: 0,
      sameBranchOver30k: 0,
      otherBankUnder30k: 0,
      otherBankOver30k: 0,
      fallbackToSUnder30k: false,
    },
    M: {
      bankTag: 'M',
      bankName: '三菱UFJ銀行',
      sameBranchUnder30k: 0,
      sameBranchOver30k: 0,
      otherBankUnder30k: 0,
      otherBankOver30k: 0,
      fallbackToSUnder30k: false,
    },
  },
  niigataDeferredUnit: 1000,
  niigataMinAmountForDeferred: 0,
  niigataDeferredMonths: 3,
  safetyMutualAidRate: 0.001,
  safetyMutualAidMode: 'INFO_ONLY',
  defaultTaxRate: 0.10,
};

export function getRules(): AppRules {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get('app_rules') as { value: string } | undefined;
  if (!row) {
    return DEFAULT_RULES;
  }
  try {
    return JSON.parse(row.value) as AppRules;
  } catch {
    return DEFAULT_RULES;
  }
}

export function saveRules(rules: AppRules): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run('app_rules', JSON.stringify(rules), now);
}

export function getSetting(key: string): string | null {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, now);
}

export function recordAuditLog(params: {
  entityType: string;
  entityId: string;
  action: string;
  beforeData?: unknown;
  afterData?: unknown;
  reason?: string;
  actorName: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (id, entity_type, entity_id, action, before_json, after_json, reason, actor_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.entityType,
    params.entityId,
    params.action,
    params.beforeData !== undefined ? JSON.stringify(params.beforeData) : null,
    params.afterData !== undefined ? JSON.stringify(params.afterData) : null,
    params.reason ?? '',
    params.actorName,
    new Date().toISOString()
  );
}

export function savePdfBuffer(buffer: Buffer): { storedName: string; sha256: string } {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const storedName = `${Date.now()}_${crypto.randomUUID()}.pdf`;
  const targetPath = path.resolve(UPLOADS_DIR, storedName);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload path');
  }
  fs.writeFileSync(targetPath, buffer);
  return { storedName, sha256 };
}

export function resolveSafePdfPath(storedName: string): string {
  const cleanName = path.basename(storedName);
  const resolved = path.resolve(UPLOADS_DIR, cleanName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Access denied: invalid file path');
  }
  return resolved;
}

function seedBaselineData(): void {
  const cycleCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM payment_cycles').get() as { cnt: number }
  ).cnt;
  if (cycleCount > 0) return;

  const insertCycle = db.prepare(
    `INSERT INTO payment_cycles (id, fiscal_term, label, closing_date, payment_date, status)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const cycles: PaymentCycle[] = [
    {
      id: 'cycle-2026-09',
      fiscalTerm: 43,
      label: '2026年8月5日締・9月11日支払',
      closingDate: '2026-08-05',
      paymentDate: '2026-09-11',
      status: 'CLOSED',
    },
    {
      id: 'cycle-2026-10',
      fiscalTerm: 43,
      label: '2026年9月5日締・10月11日支払',
      closingDate: '2026-09-05',
      paymentDate: '2026-10-11',
      status: 'CLOSED',
    },
    {
      id: 'cycle-2026-11',
      fiscalTerm: 43,
      label: '2026年10月5日締・11月11日支払',
      closingDate: '2026-10-05',
      paymentDate: '2026-11-11',
      status: 'CLOSED',
    },
    {
      id: 'cycle-2026-12',
      fiscalTerm: 43,
      label: '2026年11月5日締・12月11日支払',
      closingDate: '2026-11-05',
      paymentDate: '2026-12-11',
      status: 'OPEN',
    },
    {
      id: 'cycle-2027-01',
      fiscalTerm: 43,
      label: '2026年12月5日締・翌1月11日支払',
      closingDate: '2026-12-05',
      paymentDate: '2027-01-11',
      status: 'OPEN',
    },
  ];
  for (const c of cycles) {
    insertCycle.run(c.id, c.fiscalTerm, c.label, c.closingDate, c.paymentDate, c.status);
  }

  saveRules(DEFAULT_RULES);

  // Seed core projects observed across the analyzed documents
  const insertProject = db.prepare(
    `INSERT INTO projects (id, project_code, project_name, location, contract_amount_ex_tax, initial_budget_total, period_start, period_end, default_branch, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const seededProjects: Project[] = [
    {
      id: 'proj-wakui',
      projectCode: '16030005',
      projectName: '和久井アパート新築工事',
      location: '埼玉県さいたま市桜区大字大久保領家道場461-2',
      contractAmountExTax: 37000000,
      initialBudgetTotal: 25872000,
      periodStart: '2016-09-14',
      periodEnd: '2017-02-28',
      defaultBranch: 'MIXED',
      status: 'ACTIVE',
    },
    {
      id: 'proj-nisshin',
      projectCode: '22030001',
      projectName: '日進町GH',
      location: '埼玉県さいたま市北区日進町',
      contractAmountExTax: 0,
      initialBudgetTotal: 0,
      periodStart: '',
      periodEnd: '',
      defaultBranch: 'MIXED',
      status: 'ACTIVE',
    },
    {
      id: 'proj-sakuragi-msk',
      projectCode: '18030001',
      projectName: '桜木-MSK',
      location: '埼玉県さいたま市大宮区桜木町',
      contractAmountExTax: 0,
      initialBudgetTotal: 0,
      periodStart: '',
      periodEnd: '',
      defaultBranch: 'NIIGATA',
      status: 'ACTIVE',
    },
    {
      id: 'proj-la-liberta',
      projectCode: '26010001',
      projectName: 'ラ・リベルタ桜木',
      location: '埼玉県さいたま市大宮区桜木町',
      contractAmountExTax: 0,
      initialBudgetTotal: 0,
      periodStart: '',
      periodEnd: '',
      defaultBranch: 'SAITAMA',
      status: 'ACTIVE',
    },
    {
      id: 'proj-cerezo',
      projectCode: '26010002',
      projectName: 'セレッソ・アクア・三上',
      location: '埼玉県さいたま市',
      contractAmountExTax: 0,
      initialBudgetTotal: 0,
      periodStart: '',
      periodEnd: '',
      defaultBranch: 'SAITAMA',
      status: 'ACTIVE',
    },
    {
      id: 'proj-koguchi',
      projectCode: '99000001',
      projectName: '小口工事',
      location: '',
      contractAmountExTax: 0,
      initialBudgetTotal: 0,
      periodStart: '',
      periodEnd: '',
      defaultBranch: 'SAITAMA',
      status: 'ACTIVE',
    },
    {
      id: 'proj-sga',
      projectCode: '99000002',
      projectName: '販管費',
      location: '',
      contractAmountExTax: 0,
      initialBudgetTotal: 0,
      periodStart: '',
      periodEnd: '',
      defaultBranch: 'SAITAMA',
      status: 'ACTIVE',
    },
  ];
  for (const p of seededProjects) {
    insertProject.run(
      p.id,
      p.projectCode,
      p.projectName,
      p.location,
      p.contractAmountExTax,
      p.initialBudgetTotal,
      p.periodStart,
      p.periodEnd,
      p.defaultBranch,
      p.status
    );
  }

  // Seed vendors observed in 総括表 and 請求書データ.pdf
  const insertVendor = db.prepare(
    `INSERT INTO vendors (
      id, company_code, name, aliases_json, invoice_reg_no, bank_tag,
      bank_code, bank_name, branch_code, branch_name, account_type,
      account_number, account_holder_kana, recipient_no, remittance_no,
      fee_payer, niigata_split_ratio
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const seededVendors: Vendor[] = [
    {
      id: 'vnd-fujitec',
      companyCode: '1062008',
      name: 'フジテック株式会社',
      aliases: ['フジテック㈱', 'フジテック(株)', 'フジテック'],
      invoiceRegNo: 'T5010401190459',
      bankTag: 'M',
      bankCode: '0005',
      bankName: '三菱UFJ銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ﾌｼﾞﾃｯｸ(ｶ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-talk',
      companyCode: '1045008',
      name: '株式会社トーク',
      aliases: ['㈱トーク', '(株)トーク'],
      invoiceRegNo: '',
      bankTag: 'A',
      bankCode: '0017',
      bankName: '埼玉りそな銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ﾄｰｸ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-nafix',
      companyCode: '1051004',
      name: '株式会社ナフィックス',
      aliases: ['㈱ナフィックス', '(株)ナフィックス'],
      invoiceRegNo: '',
      bankTag: 'S',
      bankCode: '0009',
      bankName: '三井住友銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ﾅﾌｨｯｸｽ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-act',
      companyCode: '1011005',
      name: '株式会社アクトコーポレーション',
      aliases: ['㈱アクトコーポレーション', '㈱ｱｸﾄｺｰﾎﾟﾚｰｼｮﾝ', 'クトコーポレーシ'],
      invoiceRegNo: '',
      bankTag: 'S',
      bankCode: '0009',
      bankName: '三井住友銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ｱｸﾄｺｰﾎﾟﾚｰｼｮﾝ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-ueyama',
      companyCode: '1013002',
      name: '株式会社植山工業',
      aliases: ['㈱植山工業', '植山工業'],
      invoiceRegNo: '',
      bankTag: 'A',
      bankCode: '0017',
      bankName: '埼玉りそな銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ｳｴﾔﾏｺｳｷﾞｮｳ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-hinaga',
      companyCode: '1052001',
      name: '株式会社日永電気',
      aliases: ['㈱日永電気', '日永電気'],
      invoiceRegNo: '',
      bankTag: 'S',
      bankCode: '0009',
      bankName: '三井住友銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ﾋﾅｶﾞﾃﾞﾝｷ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-katsumata',
      companyCode: '1021007',
      name: '有限会社勝俣設備工業',
      aliases: ['㈲勝俣設備工業', '勝俣設備工業'],
      invoiceRegNo: '',
      bankTag: 'B',
      bankCode: '0130',
      bankName: '武蔵野銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ﾕ)ｶﾂﾏﾀｾﾂﾋﾞｺｳｷﾞｮｳ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-nakao',
      companyCode: '1051001',
      name: '株式会社中尾住器',
      aliases: ['㈱中尾住器', '中尾住器'],
      invoiceRegNo: '',
      bankTag: 'S',
      bankCode: '0009',
      bankName: '三井住友銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ﾅｶｵｼﾞｭｳｷ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '50/50',
    },
    {
      id: 'vnd-citix',
      companyCode: '1031001',
      name: '株式会社シティックス',
      aliases: ['㈱シティックス', '(株)シティックス'],
      invoiceRegNo: '',
      bankTag: 'S',
      bankCode: '0009',
      bankName: '三井住友銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｶ)ｼﾃｨｯｸｽ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '100/0',
    },
    {
      id: 'vnd-shuto',
      companyCode: '1031002',
      name: '首都圏環境サービス',
      aliases: ['都圏環境サービス'],
      invoiceRegNo: '',
      bankTag: 'A',
      bankCode: '0017',
      bankName: '埼玉りそな銀行',
      branchCode: '',
      branchName: '',
      accountType: '1',
      accountNumber: '',
      accountHolderKana: 'ｼｭﾄｹﾝｶﾝｷｮｳｻｰﾋﾞｽ',
      recipientNo: '',
      remittanceNo: '',
      feePayer: 'VENDOR',
      niigataSplitRatio: '100/0',
    },
  ];
  for (const v of seededVendors) {
    insertVendor.run(
      v.id,
      v.companyCode,
      v.name,
      JSON.stringify(v.aliases),
      v.invoiceRegNo,
      v.bankTag,
      v.bankCode,
      v.bankName,
      v.branchCode,
      v.branchName,
      v.accountType,
      v.accountNumber,
      v.accountHolderKana,
      v.recipientNo,
      v.remittanceNo,
      v.feePayer,
      v.niigataSplitRatio
    );
  }

  // Seed representative budget_items for 和久井アパート新築工事 showing SAITAMA/NIIGATA split
  const insertBudget = db.prepare(
    `INSERT INTO budget_items (
      id, project_id, cost_code, cost_category, item_name, execution_budget,
      contract_branch, vendor_id, vendor_name, contract_amount, contract_date,
      contract_gross_profit, exclusion_type, exclusion_note, is_completed
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const wakuiBudgets: BudgetItem[] = [
    {
      id: 'bgt-wakui-1',
      projectId: 'proj-wakui',
      costCode: '0100',
      costCategory: '共通仮設工事',
      itemName: '清掃費（常用）',
      executionBudget: 40000,
      contractBranch: 'SAITAMA',
      vendorId: 'vnd-talk',
      vendorName: '株式会社トーク',
      contractAmount: 45000,
      contractDate: '',
      contractGrossProfit: 0,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: false,
    },
    {
      id: 'bgt-wakui-2',
      projectId: 'proj-wakui',
      costCode: '0100',
      costCategory: '共通仮設工事',
      itemName: '清掃費（常用・清掃）',
      executionBudget: 0,
      contractBranch: 'SAITAMA',
      vendorId: 'vnd-act',
      vendorName: '株式会社アクトコーポレーション',
      contractAmount: 18000,
      contractDate: '',
      contractGrossProfit: 0,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: false,
    },
    {
      id: 'bgt-wakui-3',
      projectId: 'proj-wakui',
      costCode: '0100',
      costCategory: '共通仮設工事',
      itemName: 'ハウスクリーニング',
      executionBudget: 90000,
      contractBranch: 'SAITAMA',
      vendorId: 'vnd-shuto',
      vendorName: '首都圏環境サービス',
      contractAmount: 70000,
      contractDate: '',
      contractGrossProfit: 0,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: false,
    },
    {
      id: 'bgt-wakui-4',
      projectId: 'proj-wakui',
      costCode: '0100',
      costCategory: '共通仮設工事',
      itemName: '仮設光熱費',
      executionBudget: 60000,
      contractBranch: 'SAITAMA',
      vendorId: null,
      vendorName: '',
      contractAmount: 40614,
      contractDate: '',
      contractGrossProfit: 0,
      exclusionType: 'DIRECT_DEBIT',
      exclusionNote: '口座引落・立替区分のため振込除外',
      isCompleted: false,
    },
    {
      id: 'bgt-wakui-5',
      projectId: 'proj-wakui',
      costCode: '0400',
      costCategory: '基礎工事',
      itemName: '一式工事',
      executionBudget: 1506000,
      contractBranch: 'NIIGATA',
      vendorId: 'vnd-ueyama',
      vendorName: '株式会社植山工業',
      contractAmount: 1450000,
      contractDate: '9/20',
      contractGrossProfit: 350000,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: true,
    },
    {
      id: 'bgt-wakui-6',
      projectId: 'proj-wakui',
      costCode: '1100',
      costCategory: '鋼製建具工事',
      itemName: '鋼製建具工事',
      executionBudget: 887000,
      contractBranch: 'NIIGATA',
      vendorId: 'vnd-nakao',
      vendorName: '株式会社中尾住器',
      contractAmount: 830000,
      contractDate: '9/20',
      contractGrossProfit: 57000,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: true,
    },
    {
      id: 'bgt-wakui-7',
      projectId: 'proj-wakui',
      costCode: '1300',
      costCategory: '内装工事',
      itemName: '一式工事',
      executionBudget: 940000,
      contractBranch: 'NIIGATA',
      vendorId: 'vnd-talk',
      vendorName: '株式会社トーク',
      contractAmount: 940000,
      contractDate: '11/5',
      contractGrossProfit: 0,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: true,
    },
    {
      id: 'bgt-wakui-8',
      projectId: 'proj-wakui',
      costCode: '1500',
      costCategory: '電気設備工事',
      itemName: '一式工事',
      executionBudget: 2600000,
      contractBranch: 'NIIGATA',
      vendorId: 'vnd-hinaga',
      vendorName: '株式会社日永電気',
      contractAmount: 2400000,
      contractDate: '9/20',
      contractGrossProfit: 200000,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: true,
    },
    {
      id: 'bgt-wakui-9',
      projectId: 'proj-wakui',
      costCode: '1600',
      costCategory: '給排水設備工事',
      itemName: '一式工事',
      executionBudget: 2200000,
      contractBranch: 'NIIGATA',
      vendorId: 'vnd-katsumata',
      vendorName: '有限会社勝俣設備工業',
      contractAmount: 2100000,
      contractDate: '9/20',
      contractGrossProfit: 100000,
      exclusionType: 'NONE',
      exclusionNote: '',
      isCompleted: true,
    },
    {
      id: 'bgt-wakui-10',
      projectId: 'proj-wakui',
      costCode: '5600',
      costCategory: '間接経費',
      itemName: '給水取り出し工事',
      executionBudget: 0,
      contractBranch: 'SAITAMA',
      vendorId: 'vnd-katsumata',
      vendorName: '有限会社勝俣設備工業',
      contractAmount: -1050000,
      contractDate: '',
      contractGrossProfit: 0,
      exclusionType: 'ADVANCE_PAYMENT',
      exclusionNote: '立替金1,050,000（算出除外）',
      isCompleted: true,
    },
  ];
  for (const b of wakuiBudgets) {
    insertBudget.run(
      b.id,
      b.projectId,
      b.costCode,
      b.costCategory,
      b.itemName,
      b.executionBudget,
      b.contractBranch,
      b.vendorId,
      b.vendorName,
      b.contractAmount,
      b.contractDate,
      b.contractGrossProfit,
      b.exclusionType,
      b.exclusionNote,
      b.isCompleted ? 1 : 0
    );
  }
}

seedBaselineData();

export function mapPaymentCycle(row: Record<string, unknown>): PaymentCycle {
  return {
    id: String(row.id),
    fiscalTerm: Number(row.fiscal_term),
    label: String(row.label),
    closingDate: String(row.closing_date),
    paymentDate: String(row.payment_date),
    status: String(row.status) as 'OPEN' | 'CLOSED',
  };
}

export function mapProject(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    projectCode: String(row.project_code),
    projectName: String(row.project_name),
    location: String(row.location ?? ''),
    contractAmountExTax: Number(row.contract_amount_ex_tax ?? 0),
    initialBudgetTotal: Number(row.initial_budget_total ?? 0),
    periodStart: String(row.period_start ?? ''),
    periodEnd: String(row.period_end ?? ''),
    defaultBranch: String(row.default_branch) as Project['defaultBranch'],
    status: String(row.status) as Project['status'],
  };
}

export function mapVendor(row: Record<string, unknown>): Vendor {
  let aliases: string[] = [];
  try {
    aliases = JSON.parse(String(row.aliases_json ?? '[]')) as string[];
  } catch {
    aliases = [];
  }
  return {
    id: String(row.id),
    companyCode: String(row.company_code ?? ''),
    name: String(row.name),
    aliases,
    invoiceRegNo: String(row.invoice_reg_no ?? ''),
    bankTag: (String(row.bank_tag ?? 'S') as Vendor['bankTag']),
    bankCode: String(row.bank_code ?? ''),
    bankName: String(row.bank_name ?? ''),
    branchCode: String(row.branch_code ?? ''),
    branchName: String(row.branch_name ?? ''),
    accountType: (String(row.account_type ?? '') as Vendor['accountType']),
    accountNumber: String(row.account_number ?? ''),
    accountHolderKana: String(row.account_holder_kana ?? ''),
    recipientNo: String(row.recipient_no ?? ''),
    remittanceNo: String(row.remittance_no ?? ''),
    feePayer: (String(row.fee_payer ?? 'VENDOR') as Vendor['feePayer']),
    niigataSplitRatio: (String(row.niigata_split_ratio ?? '50/50') as Vendor['niigataSplitRatio']),
  };
}

export function mapBudgetItem(row: Record<string, unknown>): BudgetItem {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    costCode: String(row.cost_code),
    costCategory: String(row.cost_category),
    itemName: String(row.item_name),
    executionBudget: Number(row.execution_budget ?? 0),
    contractBranch: String(row.contract_branch) as BudgetItem['contractBranch'],
    vendorId: row.vendor_id ? String(row.vendor_id) : null,
    vendorName: String(row.vendor_name ?? ''),
    contractAmount: Number(row.contract_amount ?? 0),
    contractDate: String(row.contract_date ?? ''),
    contractGrossProfit: Number(row.contract_gross_profit ?? 0),
    exclusionType: String(row.exclusion_type ?? 'NONE') as BudgetItem['exclusionType'],
    exclusionNote: String(row.exclusion_note ?? ''),
    isCompleted: Boolean(row.is_completed),
  };
}

export function mapInvoiceLine(row: Record<string, unknown>): InvoiceLine {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    lineOrder: Number(row.line_order ?? 0),
    projectId: row.project_id ? String(row.project_id) : null,
    projectNameRaw: String(row.project_name_raw ?? ''),
    budgetItemId: row.budget_item_id ? String(row.budget_item_id) : null,
    orderNo: String(row.order_no ?? ''),
    workCategory: String(row.work_category ?? ''),
    description: String(row.description ?? ''),
    contractBranch: (String(row.contract_branch ?? 'SAITAMA') as InvoiceLine['contractBranch']),
    claimedAmountExTax: Number(row.claimed_amount_ex_tax ?? 0),
    assessedAmountExTax: Number(row.assessed_amount_ex_tax ?? 0),
    taxRate: Number(row.tax_rate ?? 0.1),
    taxIncludedAmount: Number(row.tax_included_amount ?? 0),
    previousPaidAmount: Number(row.previous_paid_amount ?? 0),
    progressAmount: Number(row.progress_amount ?? 0),
    remainingAmountExTax: Number(row.remaining_amount_ex_tax ?? 0),
    serialNo: String(row.serial_no ?? ''),
    isExcluded: Boolean(row.is_excluded),
    exclusionReason: String(row.exclusion_reason ?? ''),
  };
}

export function mapInvoice(row: Record<string, unknown>, lines?: InvoiceLine[]): Invoice {
  let rawAi: Record<string, unknown> | null = null;
  let warnings: Invoice['validationWarnings'] = [];
  try {
    rawAi = row.raw_ai_extraction_json
      ? (JSON.parse(String(row.raw_ai_extraction_json)) as Record<string, unknown>)
      : null;
  } catch {
    rawAi = null;
  }
  try {
    warnings = JSON.parse(String(row.validation_warnings_json ?? '[]')) as Invoice['validationWarnings'];
  } catch {
    warnings = [];
  }
  return {
    id: String(row.id),
    paymentCycleId: String(row.payment_cycle_id),
    branch: String(row.branch) as Invoice['branch'],
    formatType: String(row.format_type) as Invoice['formatType'],
    fileName: String(row.file_name),
    pdfSha256: String(row.pdf_sha256),
    pageCount: Number(row.page_count ?? 1),
    pageRotation: Number(row.page_rotation ?? 0),
    recipientName: String(row.recipient_name ?? ''),
    invoiceDate: String(row.invoice_date ?? ''),
    closingType: String(row.closing_type ?? '5TH') as Invoice['closingType'],
    paymentMethod: String(row.payment_method ?? 'BANK_TRANSFER') as Invoice['paymentMethod'],
    paymentMethodNote: String(row.payment_method_note ?? ''),
    vendorId: row.vendor_id ? String(row.vendor_id) : null,
    vendorNameRaw: String(row.vendor_name_raw ?? ''),
    vendorAddress: String(row.vendor_address ?? ''),
    vendorPhone: String(row.vendor_phone ?? ''),
    invoiceRegNo: String(row.invoice_reg_no ?? ''),
    subtotalExTax: Number(row.subtotal_ex_tax ?? 0),
    handwrittenSubtotalExTax:
      row.handwritten_subtotal_ex_tax !== null && row.handwritten_subtotal_ex_tax !== undefined
        ? Number(row.handwritten_subtotal_ex_tax)
        : null,
    tax8: Number(row.tax_8 ?? 0),
    tax10: Number(row.tax_10 ?? 0),
    totalIncTax: Number(row.total_inc_tax ?? 0),
    handwrittenTotalIncTax:
      row.handwritten_total_inc_tax !== null && row.handwritten_total_inc_tax !== undefined
        ? Number(row.handwritten_total_inc_tax)
        : null,
    rawAiExtraction: rawAi,
    validationWarnings: warnings,
    duplicateOfInvoiceId: row.duplicate_of_invoice_id ? String(row.duplicate_of_invoice_id) : null,
    accountingStatus: String(row.accounting_status ?? 'UNCONFIRMED') as Invoice['accountingStatus'],
    confirmedBy: row.confirmed_by ? String(row.confirmed_by) : null,
    confirmedAt: row.confirmed_at ? String(row.confirmed_at) : null,
    externalApprovalMemo: String(row.external_approval_memo ?? ''),
    externalDirectorCheckDate: String(row.external_director_check_date ?? ''),
    externalPresidentCheckDate: String(row.external_president_check_date ?? ''),
    createdBy: String(row.created_by ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lines,
  };
}

export function listAllProjects(): Project[] {
  const rows = db.prepare('SELECT * FROM projects ORDER BY project_code ASC').all() as Record<
    string,
    unknown
  >[];
  return rows.map(mapProject);
}

export function listAllVendors(): Vendor[] {
  const rows = db.prepare('SELECT * FROM vendors ORDER BY company_code ASC, name ASC').all() as Record<
    string,
    unknown
  >[];
  return rows.map(mapVendor);
}

export function listAllPaymentCycles(): PaymentCycle[] {
  const rows = db.prepare('SELECT * FROM payment_cycles ORDER BY closing_date DESC').all() as Record<
    string,
    unknown
  >[];
  return rows.map(mapPaymentCycle);
}

export function listAllBudgetItems(projectId?: string): BudgetItem[] {
  if (projectId) {
    const rows = db
      .prepare('SELECT * FROM budget_items WHERE project_id = ? ORDER BY cost_code ASC, id ASC')
      .all(projectId) as Record<string, unknown>[];
    return rows.map(mapBudgetItem);
  }
  const rows = db
    .prepare('SELECT * FROM budget_items ORDER BY project_id ASC, cost_code ASC, id ASC')
    .all() as Record<string, unknown>[];
  return rows.map(mapBudgetItem);
}

export function getInvoiceWithLines(invoiceId: string): Invoice | null {
  const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const lineRows = db
    .prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY line_order ASC')
    .all(invoiceId) as Record<string, unknown>[];
  return mapInvoice(row, lineRows.map(mapInvoiceLine));
}

export function listInvoices(paymentCycleId?: string): Invoice[] {
  const invRows = (
    paymentCycleId
      ? db
          .prepare('SELECT * FROM invoices WHERE payment_cycle_id = ? ORDER BY created_at DESC')
          .all(paymentCycleId)
      : db.prepare('SELECT * FROM invoices ORDER BY created_at DESC').all()
  ) as Record<string, unknown>[];

  return invRows.map((row) => {
    const lineRows = db
      .prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY line_order ASC')
      .all(String(row.id)) as Record<string, unknown>[];
    return mapInvoice(row, lineRows.map(mapInvoiceLine));
  });
}

export function listAuditLogs(entityType?: string, entityId?: string): AuditLog[] {
  let rows: Record<string, unknown>[];
  if (entityType && entityId) {
    rows = db
      .prepare(
        'SELECT * FROM audit_logs WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC LIMIT 200'
      )
      .all(entityType, entityId) as Record<string, unknown>[];
  } else {
    rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 300')
      .all() as Record<string, unknown>[];
  }
  return rows.map((r) => ({
    id: String(r.id),
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    action: String(r.action),
    beforeData: r.before_json ? (JSON.parse(String(r.before_json)) as Record<string, unknown>) : null,
    afterData: r.after_json ? (JSON.parse(String(r.after_json)) as Record<string, unknown>) : null,
    reason: String(r.reason ?? ''),
    actorName: String(r.actor_name ?? ''),
    createdAt: String(r.created_at),
  }));
}

export function listDeferredLedgers(): NiigataDeferredLedger[] {
  const rows = db
    .prepare(
      `SELECT l.*, sc.label as source_label, dc.label as due_label, p.project_code, p.project_name
       FROM niigata_deferred_ledgers l
       LEFT JOIN payment_cycles sc ON l.source_payment_cycle_id = sc.id
       LEFT JOIN payment_cycles dc ON l.due_payment_cycle_id = dc.id
       LEFT JOIN projects p ON l.project_id = p.id
       ORDER BY l.due_payment_cycle_id ASC, p.project_code ASC`
    )
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    sourcePaymentCycleId: String(r.source_payment_cycle_id),
    sourcePaymentLabel: String(r.source_label ?? r.source_payment_cycle_id),
    duePaymentCycleId: String(r.due_payment_cycle_id),
    duePaymentLabel: String(r.due_label ?? r.due_payment_cycle_id),
    projectId: String(r.project_id),
    projectCode: String(r.project_code ?? ''),
    projectName: String(r.project_name ?? ''),
    vendorId: r.vendor_id ? String(r.vendor_id) : null,
    vendorName: String(r.vendor_name ?? ''),
    splitRatio: String(r.split_ratio ?? '50/50') as NiigataDeferredLedger['splitRatio'],
    totalIncTax: Number(r.total_inc_tax ?? 0),
    cashAmount: Number(r.cash_amount ?? 0),
    deferredAmount: Number(r.deferred_amount ?? 0),
    isSettled: Boolean(r.is_settled),
  }));
}
