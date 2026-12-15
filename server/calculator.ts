import type {
  AppRules,
  BankTag,
  BudgetItem,
  Invoice,
  InvoiceLine,
  NiigataAllocationRow,
  NiigataDeferredLedger,
  NiigataRemittanceProjectRow,
  PaymentCycle,
  Project,
  ProjectReconRow,
  SaitamaVendorSummaryRow,
  SplitRatio,
  ValidationWarning,
  Vendor,
} from '../src/types/domain.ts';

export function normalizeName(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/株式会社|有限会社|合同会社|合資会社|\(株\)|（株）|㈱|\(有\)|（有）|㈲/g, '')
    .replace(/[\s　・\-_.,]/g, '')
    .toLowerCase();
}

export function detectBranchFromRecipient(
  recipientName: string
): 'SAITAMA' | 'NIIGATA' | null {
  const normalized = recipientName
    .normalize('NFKC')
    .replace(/[\s　]/g, '');
  if (!normalized) return null;
  if (normalized.includes('埼玉丸山') || normalized.includes('埼玉')) {
    return 'SAITAMA';
  }
  if (
    normalized.includes('丸山工務所') ||
    normalized.includes('新潟丸山') ||
    normalized.includes('新潟')
  ) {
    return 'NIIGATA';
  }
  return null;
}

export function matchVendor(rawName: string, regNo: string, vendors: Vendor[]): Vendor | null {
  const cleanReg = regNo.trim().toUpperCase();
  if (cleanReg) {
    const byReg = vendors.find((v) => v.invoiceRegNo.trim().toUpperCase() === cleanReg);
    if (byReg) return byReg;
  }
  const target = normalizeName(rawName);
  if (!target) return null;

  for (const v of vendors) {
    if (normalizeName(v.name) === target) return v;
    for (const alias of v.aliases) {
      if (normalizeName(alias) === target) return v;
    }
  }
  for (const v of vendors) {
    const vn = normalizeName(v.name);
    if (vn && (target.includes(vn) || vn.includes(target))) return v;
  }
  return null;
}

export function matchProject(rawProjectName: string, projects: Project[]): Project | null {
  const target = normalizeName(rawProjectName);
  if (!target) return null;
  const cleanedTarget = target.replace(/新築工事|改修工事|補修工事|昇降機保守点検料.*/g, '');

  for (const p of projects) {
    const pn = normalizeName(p.projectName);
    if (pn === target || pn === cleanedTarget) return p;
  }
  for (const p of projects) {
    const pn = normalizeName(p.projectName).replace(/新築工事|改修工事/g, '');
    if (pn && (cleanedTarget.includes(pn) || pn.includes(cleanedTarget))) {
      return p;
    }
  }
  return null;
}

export function validateInvoiceDeterministically(params: {
  invoice: Invoice;
  lines: InvoiceLine[];
  existingInvoices: Invoice[];
  vendors: Vendor[];
}): {
  warnings: ValidationWarning[];
  duplicateOfInvoiceId: string | null;
} {
  const { invoice, lines, existingInvoices } = params;
  const warnings: ValidationWarning[] = [];
  let duplicateOfInvoiceId: string | null = null;

  // 1. Duplicate PDF file hash check
  const exactHashDup = existingInvoices.find(
    (other) => other.id !== invoice.id && other.pdfSha256 === invoice.pdfSha256
  );
  if (exactHashDup) {
    duplicateOfInvoiceId = exactHashDup.id;
    warnings.push({
      code: 'DUP_PDF_HASH',
      severity: 'ERROR',
      message: `同一PDFファイルが既に登録されています（請求書: ${exactHashDup.fileName} / ${exactHashDup.invoiceDate || '日付未設定'}）。`,
    });
  } else {
    // Near duplicate: same vendor + invoice date + total
    const nearDup = existingInvoices.find(
      (other) =>
        other.id !== invoice.id &&
        other.totalIncTax === invoice.totalIncTax &&
        invoice.totalIncTax > 0 &&
        ((invoice.vendorId && other.vendorId === invoice.vendorId) ||
          (normalizeName(invoice.vendorNameRaw) &&
            normalizeName(other.vendorNameRaw) === normalizeName(invoice.vendorNameRaw))) &&
        other.invoiceDate === invoice.invoiceDate &&
        Boolean(invoice.invoiceDate)
    );
    if (nearDup) {
      duplicateOfInvoiceId = nearDup.id;
      warnings.push({
        code: 'DUP_CONTENT_MATCH',
        severity: 'WARNING',
        message: `取引先・請求日・税込合計が一致する請求書が既に存在します（${nearDup.fileName}）。二重請求でないか確認してください。`,
      });
    }
  }

  // 2. Sum of lines vs subtotal
  const activeLines = lines.filter((l) => !l.isExcluded);
  const linesClaimedSum = activeLines.reduce((acc, l) => acc + l.claimedAmountExTax, 0);
  if (lines.length > 0 && linesClaimedSum !== invoice.subtotalExTax) {
    warnings.push({
      code: 'SUBTOTAL_MISMATCH',
      severity: 'ERROR',
      message: `明細の税抜請求額合計（¥${linesClaimedSum.toLocaleString()}）と総括表の小計（¥${invoice.subtotalExTax.toLocaleString()}）が一致しません（差額 ¥${(linesClaimedSum - invoice.subtotalExTax).toLocaleString()}）。`,
    });
  }

  // 3. Tax calculation verification
  const expectedTax = invoice.tax8 + invoice.tax10;
  const computedTotal = invoice.subtotalExTax + expectedTax;
  if (computedTotal !== invoice.totalIncTax) {
    warnings.push({
      code: 'TOTAL_MISMATCH',
      severity: 'ERROR',
      message: `税抜小計＋消費税（¥${computedTotal.toLocaleString()}）と税込請求額（¥${invoice.totalIncTax.toLocaleString()}）が一致しません。`,
    });
  }
  if (invoice.tax8 === 0 && invoice.subtotalExTax > 0) {
    const stdTax10 = Math.floor(invoice.subtotalExTax * 0.1);
    if (Math.abs(stdTax10 - invoice.tax10) > 1) {
      warnings.push({
        code: 'TAX10_RATE_DIFF',
        severity: 'WARNING',
        message: `10%消費税の計算値（¥${stdTax10.toLocaleString()}）と記載税額（¥${invoice.tax10.toLocaleString()}）に差があります。`,
      });
    }
  }

  // 4. Handwritten override differences
  if (
    invoice.handwrittenTotalIncTax !== null &&
    invoice.handwrittenTotalIncTax !== invoice.totalIncTax
  ) {
    warnings.push({
      code: 'HANDWRITTEN_TOTAL_DIFF',
      severity: 'WARNING',
      message: `手書き修正値（¥${invoice.handwrittenTotalIncTax.toLocaleString()}）と印刷税込額（¥${invoice.totalIncTax.toLocaleString()}）に差異があります。査定額を確認してください。`,
    });
  }

  // 5. Invoice registration number format
  if (invoice.invoiceRegNo && !/^T\d{13}$/.test(invoice.invoiceRegNo.trim())) {
    warnings.push({
      code: 'INVALID_INVOICE_REG',
      severity: 'WARNING',
      message: `インボイス登録番号「${invoice.invoiceRegNo}」の形式（T＋13桁数字）が不正です。`,
    });
  }

  // 6. Direct debit / 20th closing warnings
  if (invoice.paymentMethod === 'DIRECT_DEBIT') {
    warnings.push({
      code: 'DIRECT_DEBIT',
      severity: 'INFO',
      message: `口座引落案件（${invoice.paymentMethodNote || '引落記載あり'}）のため、銀行振込一覧およびFB出力対象からは自動除外されます。`,
    });
  }
  if (invoice.closingType === '20TH') {
    warnings.push({
      code: 'CLOSING_20TH',
      severity: 'INFO',
      message: '請求条件「20日締・23日必着」が選択されています。5日締11日支払回に含めるか確認してください。',
    });
  }

  // 7. Unlinked vendor or projects
  if (!invoice.vendorId) {
    warnings.push({
      code: 'UNLINKED_VENDOR',
      severity: 'WARNING',
      message: '取引先マスタと未紐付けです。振込先・銀行区分を反映するため取引先を選択してください。',
    });
  }
  const unlinkedProjectCount = lines.filter((l) => !l.projectId && !l.isExcluded).length;
  if (unlinkedProjectCount > 0) {
    warnings.push({
      code: 'UNLINKED_PROJECT',
      severity: 'WARNING',
      message: `工事現場マスタと未紐付けの明細が ${unlinkedProjectCount} 件あります（注文番号空欄の場合は工事現場名で確認してください）。`,
    });
  }

  const detectedFromRecipient = detectBranchFromRecipient(invoice.recipientName || '');
  if (detectedFromRecipient && detectedFromRecipient !== invoice.branch) {
    warnings.push({
      code: 'RECIPIENT_BRANCH_MISMATCH',
      severity: 'WARNING',
      message: `あて名「${invoice.recipientName}」は${
        detectedFromRecipient === 'SAITAMA'
          ? '埼玉（㈱埼玉丸山工務所）'
          : '新潟（㈱丸山工務所）'
      }宛ですが、拠点区分が「${
        invoice.branch === 'SAITAMA' ? '埼玉丸山建設' : '新潟丸山建設'
      }」になっています。`,
    });
  }

  return { warnings, duplicateOfInvoiceId };
}

export function calculateTransferFee(params: {
  bankTag: BankTag;
  grossAmount: number;
  feePayer: 'VENDOR' | 'COMPANY';
  rules: AppRules;
}): { effectiveBankTag: BankTag; transferFee: number } {
  const { bankTag, grossAmount, feePayer, rules } = params;
  const rule = rules.bankFeeRules[bankTag];
  let effectiveBankTag = bankTag;

  if (rule?.fallbackToSUnder30k && grossAmount > 0 && grossAmount < 30000) {
    effectiveBankTag = 'S';
  }

  if (feePayer === 'COMPANY' || grossAmount <= 0) {
    return { effectiveBankTag, transferFee: 0 };
  }

  const effectiveRule = rules.bankFeeRules[effectiveBankTag];
  if (!effectiveRule) {
    return { effectiveBankTag, transferFee: 0 };
  }

  // Note: Exact same-bank vs other-bank fee depends on recipient bank code matching sender bank.
  // Until bank specs are confirmed, apply configured otherBank fee (defaults to 0 when unconfigured).
  const fee =
    grossAmount < 30000
      ? effectiveRule.otherBankUnder30k
      : effectiveRule.otherBankOver30k;
  return { effectiveBankTag, transferFee: fee };
}

export function computeSaitamaSummary(params: {
  invoices: Invoice[];
  vendors: Vendor[];
  projects: Project[];
  rules: AppRules;
  transferRefsMap: Map<string, string>;
  includeUnconfirmed: boolean;
}): {
  vendorRows: SaitamaVendorSummaryRow[];
  projectRecons: ProjectReconRow[];
  bankTotals: Record<BankTag, { bankName: string; count: number; gross: number; fee: number; net: number }>;
  totalGross: number;
  totalFee: number;
  totalNet: number;
} {
  const { invoices, vendors, projects, rules, transferRefsMap, includeUnconfirmed } = params;
  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const projectById = new Map(projects.map((p) => [p.id, p]));

  const eligibleInvoices = invoices.filter(
    (inv) =>
      inv.paymentMethod === 'BANK_TRANSFER' &&
      (includeUnconfirmed || inv.accountingStatus === 'CONFIRMED')
  );

  // Collect SAITAMA lines (supports mixed-branch projects where invoice lines have contractBranch = 'SAITAMA')
  interface AggVendor {
    vendorId: string | null;
    vendorName: string;
    vendor: Vendor | null;
    subtotalExTax: number;
    assessedExTax: number;
    grossIncTax: number;
    lineCount: number;
  }

  const vendorMap = new Map<string, AggVendor>();
  const projectLineTotals = new Map<string, number>();

  for (const inv of eligibleInvoices) {
    const v = inv.vendorId ? (vendorById.get(inv.vendorId) ?? null) : null;
    const vKey = v ? v.id : `RAW:${normalizeName(inv.vendorNameRaw) || inv.id}`;
    const vName = v ? v.name : inv.vendorNameRaw || '（未設定取引先）';

    const saitamaLines = (inv.lines || []).filter(
      (l) => !l.isExcluded && l.contractBranch === 'SAITAMA'
    );
    if (saitamaLines.length === 0) continue;

    let agg = vendorMap.get(vKey);
    if (!agg) {
      agg = {
        vendorId: v?.id ?? null,
        vendorName: vName,
        vendor: v,
        subtotalExTax: 0,
        assessedExTax: 0,
        grossIncTax: 0,
        lineCount: 0,
      };
      vendorMap.set(vKey, agg);
    }

    for (const line of saitamaLines) {
      const incTax =
        line.taxIncludedAmount > 0
          ? line.taxIncludedAmount
          : Math.round(line.assessedAmountExTax * (1 + (line.taxRate || rules.defaultTaxRate)));
      agg.subtotalExTax += line.claimedAmountExTax;
      agg.assessedExTax += line.assessedAmountExTax;
      agg.grossIncTax += incTax;
      agg.lineCount += 1;

      const pKey = line.projectId || `RAW:${line.projectNameRaw || 'UNASSIGNED'}`;
      projectLineTotals.set(pKey, (projectLineTotals.get(pKey) ?? 0) + incTax);
    }
  }

  const vendorRows: SaitamaVendorSummaryRow[] = [];
  const bankTotals: Record<
    BankTag,
    { bankName: string; count: number; gross: number; fee: number; net: number }
  > = {
    S: { bankName: rules.bankFeeRules.S.bankName, count: 0, gross: 0, fee: 0, net: 0 },
    A: { bankName: rules.bankFeeRules.A.bankName, count: 0, gross: 0, fee: 0, net: 0 },
    B: { bankName: rules.bankFeeRules.B.bankName, count: 0, gross: 0, fee: 0, net: 0 },
    M: { bankName: rules.bankFeeRules.M.bankName, count: 0, gross: 0, fee: 0, net: 0 },
  };

  for (const [vKey, agg] of vendorMap.entries()) {
    const bankTag: BankTag = agg.vendor?.bankTag ?? 'S';
    const feePayer = agg.vendor?.feePayer ?? 'VENDOR';
    const { effectiveBankTag, transferFee } = calculateTransferFee({
      bankTag,
      grossAmount: agg.grossIncTax,
      feePayer,
      rules,
    });
    const netRemittance = agg.grossIncTax - transferFee;

    const fbIssues: string[] = [];
    if (!agg.vendor) {
      fbIssues.push('取引先マスタ未紐付け');
    } else {
      if (!agg.vendor.bankCode || agg.vendor.bankCode.length !== 4) fbIssues.push('銀行コード4桁未設定');
      if (!agg.vendor.branchCode || agg.vendor.branchCode.length !== 3) fbIssues.push('支店コード3桁未設定');
      if (!agg.vendor.accountType) fbIssues.push('預金種目未設定');
      if (!agg.vendor.accountNumber || !/^\d{7}$/.test(agg.vendor.accountNumber)) {
        fbIssues.push('口座番号7桁未設定');
      }
      if (!agg.vendor.accountHolderKana) {
        fbIssues.push('受取人名(半角カナ)未設定');
      }
    }
    if (netRemittance <= 0) {
      fbIssues.push('差引送金額が0円以下');
    }

    const refKey = `${vKey}::${effectiveBankTag}`;
    vendorRows.push({
      vendorId: agg.vendorId,
      companyCode: agg.vendor?.companyCode ?? '',
      vendorName: agg.vendorName,
      bankTag,
      effectiveBankTag,
      bankLabel: `${effectiveBankTag}: ${rules.bankFeeRules[effectiveBankTag].bankName}`,
      feePayer,
      recipientNo: agg.vendor?.recipientNo ?? '',
      remittanceNo: agg.vendor?.remittanceNo ?? '',
      subtotalExTax: agg.subtotalExTax,
      assessedExTax: agg.assessedExTax,
      grossIncTax: agg.grossIncTax,
      transferFee,
      netRemittance,
      transferRefNo: transferRefsMap.get(refKey) ?? '',
      fbReady: fbIssues.length === 0,
      fbIssues,
      lineCount: agg.lineCount,
    });

    bankTotals[effectiveBankTag].count += 1;
    bankTotals[effectiveBankTag].gross += agg.grossIncTax;
    bankTotals[effectiveBankTag].fee += transferFee;
    bankTotals[effectiveBankTag].net += netRemittance;
  }

  vendorRows.sort((a, b) => a.vendorName.localeCompare(b.vendorName, 'ja'));

  const projectRecons: ProjectReconRow[] = [];
  for (const [pKey, total] of projectLineTotals.entries()) {
    const p = pKey.startsWith('RAW:') ? null : (projectById.get(pKey) ?? null);
    projectRecons.push({
      projectId: p?.id ?? null,
      projectCode: p?.projectCode ?? '',
      projectName: p ? p.projectName : pKey.replace('RAW:', ''),
      lineTotalIncTax: total,
      summaryTotalIncTax: total,
      diff: 0,
      statusText: 'OK',
    });
  }
  projectRecons.sort((a, b) => a.projectName.localeCompare(b.projectName, 'ja'));

  const totalGross = vendorRows.reduce((s, r) => s + r.grossIncTax, 0);
  const totalFee = vendorRows.reduce((s, r) => s + r.transferFee, 0);
  const totalNet = vendorRows.reduce((s, r) => s + r.netRemittance, 0);

  return {
    vendorRows,
    projectRecons,
    bankTotals,
    totalGross,
    totalFee,
    totalNet,
  };
}

export function computeSplitAmounts(params: {
  totalIncTax: number;
  splitRatio: SplitRatio;
  rules: AppRules;
}): { cashAmount: number; deferredAmount: number } {
  const { totalIncTax, splitRatio, rules } = params;
  if (totalIncTax <= 0) return { cashAmount: 0, deferredAmount: 0 };
  if (
    splitRatio === '100/0' ||
    splitRatio === 'G100' ||
    (rules.niigataMinAmountForDeferred > 0 && totalIncTax < rules.niigataMinAmountForDeferred)
  ) {
    return { cashAmount: totalIncTax, deferredAmount: 0 };
  }

  const deferredPct = splitRatio === '50/50' ? 0.5 : splitRatio === '80/20' ? 0.2 : 0;
  const rawDeferred = totalIncTax * deferredPct;
  const unit = Math.max(1, rules.niigataDeferredUnit || 1000);
  const deferredAmount = Math.floor(rawDeferred / unit) * unit;
  const cashAmount = totalIncTax - deferredAmount;
  return { cashAmount, deferredAmount };
}

export function computeNiigataSummary(params: {
  paymentCycleId: string;
  cycles: PaymentCycle[];
  invoices: Invoice[];
  vendors: Vendor[];
  projects: Project[];
  budgetItems: BudgetItem[];
  deferredLedgers: NiigataDeferredLedger[];
  rules: AppRules;
  includeUnconfirmed: boolean;
}): {
  allocationRows: NiigataAllocationRow[];
  remittanceProjectRows: NiigataRemittanceProjectRow[];
  projectRecons: ProjectReconRow[];
  totalMaturingDeferred: number;
  totalCurrentCash: number;
  totalRemittance: number;
  totalNewDeferred: number;
  totalSafetyMutualAid: number;
} {
  const {
    paymentCycleId,
    cycles,
    invoices,
    vendors,
    projects,
    budgetItems,
    deferredLedgers,
    rules,
    includeUnconfirmed,
  } = params;

  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const budgetById = new Map(budgetItems.map((b) => [b.id, b]));

  const eligibleInvoices = invoices.filter(
    (inv) =>
      inv.paymentCycleId === paymentCycleId &&
      inv.paymentMethod !== 'EXCLUDED' &&
      (includeUnconfirmed || inv.accountingStatus === 'CONFIRMED')
  );

  const allocationRows: NiigataAllocationRow[] = [];
  const projectCurrentCashMap = new Map<string, number>();
  const projectNewDeferredMap = new Map<string, number>();
  const projectTotalIncMap = new Map<string, number>();

  for (const inv of eligibleInvoices) {
    const v = inv.vendorId ? (vendorById.get(inv.vendorId) ?? null) : null;
    const splitRatio: SplitRatio = v?.niigataSplitRatio ?? '50/50';
    const niigataLines = (inv.lines || []).filter(
      (l) => !l.isExcluded && l.contractBranch === 'NIIGATA'
    );

    for (const line of niigataLines) {
      const p = line.projectId ? (projectById.get(line.projectId) ?? null) : null;
      const b = line.budgetItemId ? (budgetById.get(line.budgetItemId) ?? null) : null;
      const incTax =
        line.taxIncludedAmount > 0
          ? line.taxIncludedAmount
          : Math.round(line.assessedAmountExTax * (1 + (line.taxRate || rules.defaultTaxRate)));
      const { cashAmount, deferredAmount } = computeSplitAmounts({
        totalIncTax: incTax,
        splitRatio,
        rules,
      });

      const orderAmount = b?.contractAmount ?? 0;
      const safetyMutualAidFee =
        orderAmount > 0
          ? Math.round((orderAmount * rules.safetyMutualAidRate) / 10) * 10
          : 0;

      allocationRows.push({
        lineId: line.id,
        invoiceId: inv.id,
        vendorId: v?.id ?? null,
        vendorName: v ? v.name : inv.vendorNameRaw || '（未設定取引先）',
        projectId: p?.id ?? null,
        projectCode: p?.projectCode ?? '',
        projectName: p ? p.projectName : line.projectNameRaw || '（未紐付現場）',
        orderNo: line.orderNo,
        workCategory: line.workCategory || line.description,
        splitRatio,
        assessedExTax: line.assessedAmountExTax,
        taxIncludedAmount: incTax,
        cashAmount,
        deferredAmount,
        orderAmount,
        previousRemittance: line.previousPaidAmount,
        remainingExTax: Math.max(0, orderAmount - line.previousPaidAmount - line.assessedAmountExTax),
        safetyMutualAidFee,
      });

      const pKey = p?.id ?? `RAW:${line.projectNameRaw || 'UNASSIGNED'}`;
      projectCurrentCashMap.set(pKey, (projectCurrentCashMap.get(pKey) ?? 0) + cashAmount);
      projectNewDeferredMap.set(pKey, (projectNewDeferredMap.get(pKey) ?? 0) + deferredAmount);
      projectTotalIncMap.set(pKey, (projectTotalIncMap.get(pKey) ?? 0) + incTax);
    }
  }

  // Determine chronological order of cycles for upcoming 1/2/3 month deferred balances
  const sortedCycles = [...cycles].sort((a, b) => a.closingDate.localeCompare(b.closingDate));
  const currentIdx = sortedCycles.findIndex((c) => c.id === paymentCycleId);
  const next1Id = currentIdx >= 0 ? sortedCycles[currentIdx + 1]?.id : undefined;
  const next2Id = currentIdx >= 0 ? sortedCycles[currentIdx + 2]?.id : undefined;
  const next3Id = currentIdx >= 0 ? sortedCycles[currentIdx + 3]?.id : undefined;

  const projectKeys = new Set<string>([
    ...projectCurrentCashMap.keys(),
    ...deferredLedgers.map((l) => l.projectId),
  ]);

  const remittanceProjectRows: NiigataRemittanceProjectRow[] = [];
  for (const pKey of projectKeys) {
    const p = pKey.startsWith('RAW:') ? null : (projectById.get(pKey) ?? null);
    const maturing = deferredLedgers
      .filter((l) => l.projectId === pKey && l.duePaymentCycleId === paymentCycleId)
      .reduce((s, l) => s + l.deferredAmount, 0);
    const currentCash = projectCurrentCashMap.get(pKey) ?? 0;
    const up1 = next1Id
      ? deferredLedgers
          .filter((l) => l.projectId === pKey && l.duePaymentCycleId === next1Id)
          .reduce((s, l) => s + l.deferredAmount, 0)
      : 0;
    const up2 = next2Id
      ? deferredLedgers
          .filter((l) => l.projectId === pKey && l.duePaymentCycleId === next2Id)
          .reduce((s, l) => s + l.deferredAmount, 0)
      : 0;
    const up3FromDb = next3Id
      ? deferredLedgers
          .filter((l) => l.projectId === pKey && l.duePaymentCycleId === next3Id)
          .reduce((s, l) => s + l.deferredAmount, 0)
      : 0;
    const newDeferred = projectNewDeferredMap.get(pKey) ?? 0;
    const up3 = up3FromDb > 0 ? up3FromDb : newDeferred;

    const totalRemit = maturing + currentCash;
    const totalBal = up1 + up2 + up3;
    if (totalRemit === 0 && totalBal === 0) continue;

    remittanceProjectRows.push({
      projectId: p?.id ?? null,
      projectCode: p?.projectCode ?? '',
      projectName: p ? p.projectName : pKey.replace('RAW:', ''),
      maturingDeferredAmount: maturing,
      currentCashAmount: currentCash,
      totalRemittanceAmount: totalRemit,
      upcomingMonth1Amount: up1,
      upcomingMonth2Amount: up2,
      upcomingMonth3Amount: up3,
      totalDeferredBalance: totalBal,
    });
  }
  remittanceProjectRows.sort((a, b) => a.projectName.localeCompare(b.projectName, 'ja'));

  const projectRecons: ProjectReconRow[] = [];
  for (const [pKey, total] of projectTotalIncMap.entries()) {
    const p = pKey.startsWith('RAW:') ? null : (projectById.get(pKey) ?? null);
    projectRecons.push({
      projectId: p?.id ?? null,
      projectCode: p?.projectCode ?? '',
      projectName: p ? p.projectName : pKey.replace('RAW:', ''),
      lineTotalIncTax: total,
      summaryTotalIncTax: total,
      diff: 0,
      statusText: 'OK',
    });
  }

  return {
    allocationRows,
    remittanceProjectRows,
    projectRecons,
    totalMaturingDeferred: remittanceProjectRows.reduce((s, r) => s + r.maturingDeferredAmount, 0),
    totalCurrentCash: remittanceProjectRows.reduce((s, r) => s + r.currentCashAmount, 0),
    totalRemittance: remittanceProjectRows.reduce((s, r) => s + r.totalRemittanceAmount, 0),
    totalNewDeferred: allocationRows.reduce((s, r) => s + r.deferredAmount, 0),
    totalSafetyMutualAid: allocationRows.reduce((s, r) => s + r.safetyMutualAidFee, 0),
  };
}
