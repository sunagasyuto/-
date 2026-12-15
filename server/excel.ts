import ExcelJS from 'exceljs';
import type {
  AppRules,
  BudgetItem,
  Invoice,
  NiigataAllocationRow,
  NiigataRemittanceProjectRow,
  PaymentCycle,
  Project,
  ProjectReconRow,
  SaitamaVendorSummaryRow,
} from '../src/types/domain.ts';

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  row.height = 24;
  row.eachCell((cell) => {
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FF94A3B8' } },
      bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
      right: { style: 'thin', color: { argb: 'FF94A3B8' } },
    };
  });
}

function styleDataRow(row: ExcelJS.Row, currencyCols: number[]): void {
  row.font = { size: 10 };
  row.alignment = { vertical: 'middle', wrapText: true };
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    if (currencyCols.includes(colNumber)) {
      cell.numFmt = '#,##0;(#,##0);0';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
}

export async function buildSummaryWorkbook(params: {
  cycle: PaymentCycle;
  saitama: {
    vendorRows: SaitamaVendorSummaryRow[];
    projectRecons: ProjectReconRow[];
    bankTotals: Record<string, { bankName: string; count: number; gross: number; fee: number; net: number }>;
    totalGross: number;
    totalFee: number;
    totalNet: number;
  };
  niigata: {
    allocationRows: NiigataAllocationRow[];
    remittanceProjectRows: NiigataRemittanceProjectRow[];
    projectRecons: ProjectReconRow[];
    totalMaturingDeferred: number;
    totalCurrentCash: number;
    totalRemittance: number;
    totalNewDeferred: number;
    totalSafetyMutualAid: number;
  };
  rules: AppRules;
}): Promise<Buffer> {
  const { cycle, saitama, niigata, rules } = params;
  const wb = new ExcelJS.Workbook();
  wb.creator = '埼玉・新潟丸山建設 経理システム';
  wb.created = new Date();

  // Sheet 1: 埼玉支払総括表
  const wsSaitama = wb.addWorksheet('埼玉支払総括表');
  wsSaitama.addRow([`第${cycle.fiscalTerm}期 埼玉支払総括表`, cycle.label]);
  wsSaitama.getRow(1).font = { bold: true, size: 13 };
  wsSaitama.addRow([
    rules.rulesConfirmedByUser
      ? '手数料ルール：設定確定済'
      : '※手数料ルール未確定（マスタ設定値で計算）',
  ]);
  const sHeader = wsSaitama.addRow([
    '業者名',
    '請求額(税抜)',
    '査定後(税抜)',
    '税込支払額',
    '銀行区分',
    '振込銀行',
    '送金決定額',
    '振込手数料',
    '差引送金額',
    '受取人番号',
    '送金番号',
    '振込番号',
    'FB事前検証',
  ]);
  styleHeaderRow(sHeader);

  for (const r of saitama.vendorRows) {
    const row = wsSaitama.addRow([
      r.vendorName,
      r.subtotalExTax,
      r.assessedExTax,
      r.grossIncTax,
      r.effectiveBankTag,
      r.bankLabel,
      r.grossIncTax,
      r.transferFee,
      r.netRemittance,
      r.recipientNo,
      r.remittanceNo,
      r.transferRefNo,
      r.fbReady ? 'OK' : r.fbIssues.join(' / '),
    ]);
    styleDataRow(row, [2, 3, 4, 7, 8, 9]);
  }
  const sTotalRow = wsSaitama.addRow([
    '埼玉支払 合計',
    saitama.vendorRows.reduce((s, r) => s + r.subtotalExTax, 0),
    saitama.vendorRows.reduce((s, r) => s + r.assessedExTax, 0),
    saitama.totalGross,
    '',
    '',
    saitama.totalGross,
    saitama.totalFee,
    saitama.totalNet,
    '',
    '',
    '',
    '',
  ]);
  sTotalRow.font = { bold: true };
  styleDataRow(sTotalRow, [2, 3, 4, 7, 8, 9]);

  wsSaitama.addRow([]);
  const bankHeader = wsSaitama.addRow(['銀行区分', '銀行名', '件数', '送金決定額', '手数料', '差引送金額']);
  styleHeaderRow(bankHeader);
  for (const tag of ['S', 'A', 'B', 'M']) {
    const bt = saitama.bankTotals[tag];
    const row = wsSaitama.addRow([tag, bt.bankName, bt.count, bt.gross, bt.fee, bt.net]);
    styleDataRow(row, [3, 4, 5, 6]);
  }
  wsSaitama.columns = [
    { width: 28 },
    { width: 15 },
    { width: 15 },
    { width: 15 },
    { width: 10 },
    { width: 20 },
    { width: 15 },
    { width: 12 },
    { width: 15 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
    { width: 28 },
  ];

  // Sheet 2: 埼玉_工事現場明細支払一覧
  const wsSaitamaProj = wb.addWorksheet('埼玉_工事現場明細支払一覧');
  wsSaitamaProj.addRow(['【埼玉支払分】工事現場明細支払一覧', cycle.label]);
  wsSaitamaProj.getRow(1).font = { bold: true, size: 12 };
  styleHeaderRow(
    wsSaitamaProj.addRow(['工事現場名', '明細税込合計', '総括表税込額', '差異', '突合判定'])
  );
  for (const p of saitama.projectRecons) {
    styleDataRow(
      wsSaitamaProj.addRow([
        p.projectName,
        p.lineTotalIncTax,
        p.summaryTotalIncTax,
        p.diff,
        p.statusText,
      ]),
      [2, 3, 4]
    );
  }
  wsSaitamaProj.columns = [
    { width: 30 },
    { width: 16 },
    { width: 16 },
    { width: 12 },
    { width: 12 },
  ];

  // Sheet 3: 新潟支払明細
  const wsNiigata = wb.addWorksheet('新潟支払明細');
  wsNiigata.addRow([`第${cycle.fiscalTerm}期 新潟支払明細`, cycle.label]);
  wsNiigata.getRow(1).font = { bold: true, size: 13 };
  styleHeaderRow(
    wsNiigata.addRow([
      '注文番号',
      '業者名',
      '工事現場名',
      '工種',
      '割合',
      '査定後(税抜)',
      '税込支払額',
      '当月現金分',
      '未払い繰延分',
      '注文金額',
      '前回までの送金',
      '税抜残高',
      '安全互助会費(参考)',
    ])
  );
  for (const r of niigata.allocationRows) {
    styleDataRow(
      wsNiigata.addRow([
        r.orderNo,
        r.vendorName,
        r.projectName,
        r.workCategory,
        r.splitRatio,
        r.assessedExTax,
        r.taxIncludedAmount,
        r.cashAmount,
        r.deferredAmount,
        r.orderAmount,
        r.previousRemittance,
        r.remainingExTax,
        r.safetyMutualAidFee,
      ]),
      [6, 7, 8, 9, 10, 11, 12, 13]
    );
  }
  wsNiigata.columns = [
    { width: 14 },
    { width: 26 },
    { width: 26 },
    { width: 20 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
  ];

  // Sheet 4: 支払内訳（新潟）
  const wsAlloc = wb.addWorksheet('支払内訳_新潟');
  wsAlloc.addRow(['支 払 内 訳（新潟分）', cycle.label]);
  wsAlloc.getRow(1).font = { bold: true, size: 12 };
  const uniqueProjects = Array.from(
    new Map(
      niigata.allocationRows.map((r) => [r.projectId || r.projectName, r.projectName])
    ).entries()
  );
  const allocHeaders = ['業者名', '工種', '割合', '税抜額', '税込請求額'];
  for (const [, pName] of uniqueProjects) {
    allocHeaders.push(`${pName}(現金分)`, `${pName}(未払い分)`);
  }
  allocHeaders.push('計(現金分)', '計(未払い分)', '合計', '検算');
  styleHeaderRow(wsAlloc.addRow(allocHeaders));

  for (const r of niigata.allocationRows) {
    const pKey = r.projectId || r.projectName;
    const rowValues: (string | number)[] = [
      r.vendorName,
      r.workCategory,
      r.splitRatio,
      r.assessedExTax,
      r.taxIncludedAmount,
    ];
    for (const [key] of uniqueProjects) {
      if (key === pKey) {
        rowValues.push(r.cashAmount, r.deferredAmount);
      } else {
        rowValues.push(0, 0);
      }
    }
    const checkOk = r.cashAmount + r.deferredAmount === r.taxIncludedAmount ? 'OK' : 'NG';
    rowValues.push(r.cashAmount, r.deferredAmount, r.cashAmount + r.deferredAmount, checkOk);
    const currencyCols = Array.from({ length: rowValues.length - 4 }, (_, i) => i + 4);
    styleDataRow(wsAlloc.addRow(rowValues), currencyCols);
  }
  wsAlloc.columns = allocHeaders.map((_, idx) => ({ width: idx < 2 ? 22 : 14 }));

  // Sheet 5: 埼玉丸山よりの送金額
  const wsRemit = wb.addWorksheet('埼玉丸山よりの送金額');
  wsRemit.addRow(['埼玉丸山よりの送金額', cycle.label]);
  wsRemit.getRow(1).font = { bold: true, size: 12 };
  styleHeaderRow(
    wsRemit.addRow([
      '工事現場名',
      '3ヶ月前未払い期日分',
      '当月請求現金分',
      '合計振込額',
      '翌1ヶ月未払い残高',
      '翌2ヶ月未払い残高',
      '翌3ヶ月(当月新規)未払い',
      '未払い支払残高計',
    ])
  );
  for (const r of niigata.remittanceProjectRows) {
    styleDataRow(
      wsRemit.addRow([
        r.projectName,
        r.maturingDeferredAmount,
        r.currentCashAmount,
        r.totalRemittanceAmount,
        r.upcomingMonth1Amount,
        r.upcomingMonth2Amount,
        r.upcomingMonth3Amount,
        r.totalDeferredBalance,
      ]),
      [2, 3, 4, 5, 6, 7, 8]
    );
  }
  const rTotal = wsRemit.addRow([
    '合 計',
    niigata.totalMaturingDeferred,
    niigata.totalCurrentCash,
    niigata.totalRemittance,
    niigata.remittanceProjectRows.reduce((s, r) => s + r.upcomingMonth1Amount, 0),
    niigata.remittanceProjectRows.reduce((s, r) => s + r.upcomingMonth2Amount, 0),
    niigata.remittanceProjectRows.reduce((s, r) => s + r.upcomingMonth3Amount, 0),
    niigata.remittanceProjectRows.reduce((s, r) => s + r.totalDeferredBalance, 0),
  ]);
  rTotal.font = { bold: true };
  styleDataRow(rTotal, [2, 3, 4, 5, 6, 7, 8]);
  wsRemit.columns = [
    { width: 28 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 20 },
    { width: 18 },
  ];

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function buildProjectAggregationWorkbook(params: {
  cycle: PaymentCycle;
  project: Project;
  invoices: Invoice[];
  vendors: { id: string; name: string; niigataSplitRatio: string }[];
  budgetItems: BudgetItem[];
  rules: AppRules;
  includeUnconfirmed: boolean;
}): Promise<Buffer> {
  const { cycle, project, invoices, vendors, budgetItems, includeUnconfirmed } = params;
  const wb = new ExcelJS.Workbook();
  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const budgetById = new Map(budgetItems.map((b) => [b.id, b]));

  const activeInvoices = invoices.filter(
    (inv) =>
      inv.paymentCycleId === cycle.id &&
      inv.paymentMethod !== 'EXCLUDED' &&
      (includeUnconfirmed || inv.accountingStatus === 'CONFIRMED')
  );

  const projectLines = activeInvoices.flatMap((inv) =>
    (inv.lines || [])
      .filter((l) => l.projectId === project.id && !l.isExcluded)
      .map((l) => ({ inv, line: l }))
  );

  const niigataLines = projectLines.filter((x) => x.line.contractBranch === 'NIIGATA');
  const saitamaLines = projectLines.filter((x) => x.line.contractBranch === 'SAITAMA');

  // Sheet 1: 新潟分集計表
  const wsNiigata = wb.addWorksheet('支払分集計表_新潟分');
  wsNiigata.addRow([`・${project.projectName}`, `${cycle.label} 集計表（新潟分）`]);
  wsNiigata.getRow(1).font = { bold: true, size: 12 };
  styleHeaderRow(
    wsNiigata.addRow([
      '相手先',
      '工種名',
      '割合',
      '税抜請求額',
      '税抜累計',
      '税込請求額',
      '備考',
      '税抜発注額',
    ])
  );
  let nExTotal = 0;
  let nIncTotal = 0;
  for (const { inv, line } of niigataLines) {
    const v = inv.vendorId ? vendorById.get(inv.vendorId) : undefined;
    const b = line.budgetItemId ? budgetById.get(line.budgetItemId) : undefined;
    const ratio = v?.niigataSplitRatio ?? '50/50';
    const cumEx = line.previousPaidAmount + line.assessedAmountExTax;
    const inc = line.taxIncludedAmount || Math.round(line.assessedAmountExTax * (1 + line.taxRate));
    nExTotal += line.assessedAmountExTax;
    nIncTotal += inc;
    styleDataRow(
      wsNiigata.addRow([
        v?.name ?? inv.vendorNameRaw,
        line.workCategory || line.description,
        ratio,
        line.assessedAmountExTax,
        cumEx,
        inc,
        line.exclusionReason || '',
        b?.contractAmount ?? 0,
      ]),
      [4, 5, 6, 8]
    );
  }
  const nTotalRow = wsNiigata.addRow(['小 計', '', '', nExTotal, '', nIncTotal, '', '']);
  nTotalRow.font = { bold: true };
  styleDataRow(nTotalRow, [4, 5, 6, 8]);
  wsNiigata.columns = [
    { width: 26 },
    { width: 22 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 20 },
    { width: 14 },
  ];

  // Sheet 2: 別途埼玉支払い
  const wsSaitama = wb.addWorksheet('支払分集計表_別途埼玉支払い');
  wsSaitama.addRow([`・${project.projectName}`, `${cycle.label} 集計表`, '別途埼玉支払い']);
  wsSaitama.getRow(1).font = { bold: true, size: 12 };
  styleHeaderRow(
    wsSaitama.addRow([
      '相手先',
      '工種名',
      '割合',
      '税抜請求額',
      '税抜累計',
      '税込請求額',
      '備考',
      '税抜発注額',
    ])
  );
  let sExTotal = 0;
  let sIncTotal = 0;
  for (const { inv, line } of saitamaLines) {
    const v = inv.vendorId ? vendorById.get(inv.vendorId) : undefined;
    const b = line.budgetItemId ? budgetById.get(line.budgetItemId) : undefined;
    const cumEx = line.previousPaidAmount + line.assessedAmountExTax;
    const inc = line.taxIncludedAmount || Math.round(line.assessedAmountExTax * (1 + line.taxRate));
    sExTotal += line.assessedAmountExTax;
    sIncTotal += inc;
    styleDataRow(
      wsSaitama.addRow([
        v?.name ?? inv.vendorNameRaw,
        line.workCategory || line.description,
        'G100',
        line.assessedAmountExTax,
        cumEx,
        inc,
        line.exclusionReason || '',
        b?.contractAmount ?? 0,
      ]),
      [4, 5, 6, 8]
    );
  }
  const sTotalRow = wsSaitama.addRow(['合 計', '', '', sExTotal, '', sIncTotal, '', '']);
  sTotalRow.font = { bold: true };
  styleDataRow(sTotalRow, [4, 5, 6, 8]);
  wsSaitama.columns = [
    { width: 26 },
    { width: 22 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 20 },
    { width: 14 },
  ];

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function buildProjectForecastWorkbook(params: {
  project: Project;
  cycle: PaymentCycle;
  forecastRows: {
    costCode: string;
    costCategory: string;
    itemName: string;
    executionBudget: number;
    contractBranch: string;
    vendorName: string;
    contractAmount: number;
    contractDate: string;
    exclusionType: string;
    priorAmount: number;
    currentAmount: number;
    cumulativeAmount: number;
    predictedAmount: number;
    diffFromBudget: number;
  }[];
}): Promise<Buffer> {
  const { project, cycle, forecastRows } = params;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('支払予測表');
  ws.addRow([`【支払予測表】${project.projectName}`, `対象支払回: ${cycle.label}`]);
  ws.getRow(1).font = { bold: true, size: 13 };
  ws.addRow([`工事場所: ${project.location}`, `請負金額(税抜): ¥${project.contractAmountExTax.toLocaleString()}`]);
  styleHeaderRow(
    ws.addRow([
      '工種№',
      '工種',
      '内訳内容',
      '実行金額',
      '契約拠点',
      '業者名',
      '取極金額',
      '取極日',
      '区分/除外',
      '前月迄',
      '今月請求',
      '累計金額',
      '予測支払額',
      '実行との差額',
    ])
  );
  for (const r of forecastRows) {
    styleDataRow(
      ws.addRow([
        r.costCode,
        r.costCategory,
        r.itemName,
        r.executionBudget,
        r.contractBranch === 'SAITAMA' ? '埼玉' : '新潟',
        r.vendorName,
        r.contractAmount,
        r.contractDate,
        r.exclusionType === 'NONE' ? '通常' : r.exclusionType,
        r.priorAmount,
        r.currentAmount,
        r.cumulativeAmount,
        r.predictedAmount,
        r.diffFromBudget,
      ]),
      [4, 7, 10, 11, 12, 13, 14]
    );
  }
  ws.columns = [
    { width: 10 },
    { width: 16 },
    { width: 22 },
    { width: 14 },
    { width: 10 },
    { width: 24 },
    { width: 14 },
    { width: 10 },
    { width: 16 },
    { width: 13 },
    { width: 13 },
    { width: 13 },
    { width: 14 },
    { width: 14 },
  ];
  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function buildBankConfirmWorkbook(params: {
  cycle: PaymentCycle;
  vendorRows: SaitamaVendorSummaryRow[];
  rules: AppRules;
}): Promise<Buffer> {
  const { cycle, vendorRows, rules } = params;
  const wb = new ExcelJS.Workbook();
  for (const tag of ['S', 'A', 'B', 'M'] as const) {
    const bankName = rules.bankFeeRules[tag].bankName;
    const ws = wb.addWorksheet(`${tag}_${bankName}`);
    ws.addRow([`${bankName} 振込確認一覧（Webバンキング入力・PCA控用）`, cycle.label]);
    ws.getRow(1).font = { bold: true, size: 12 };
    styleHeaderRow(
      ws.addRow([
        '業者名',
        '送金決定額',
        '振込手数料',
        '差引送金額',
        '受取人番号',
        '送金番号',
        '振込番号(実行後記入)',
        'FB検証ステータス',
      ])
    );
    const filtered = vendorRows.filter((r) => r.effectiveBankTag === tag);
    for (const r of filtered) {
      styleDataRow(
        ws.addRow([
          r.vendorName,
          r.grossIncTax,
          r.transferFee,
          r.netRemittance,
          r.recipientNo,
          r.remittanceNo,
          r.transferRefNo,
          r.fbReady ? 'OK' : r.fbIssues.join(' / '),
        ]),
        [2, 3, 4]
      );
    }
    const tot = ws.addRow([
      '小 計',
      filtered.reduce((s, r) => s + r.grossIncTax, 0),
      filtered.reduce((s, r) => s + r.transferFee, 0),
      filtered.reduce((s, r) => s + r.netRemittance, 0),
      '',
      '',
      '',
      '',
    ]);
    tot.font = { bold: true };
    styleDataRow(tot, [2, 3, 4]);
    ws.columns = [
      { width: 28 },
      { width: 15 },
      { width: 13 },
      { width: 15 },
      { width: 14 },
      { width: 14 },
      { width: 20 },
      { width: 28 },
    ];
  }
  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
