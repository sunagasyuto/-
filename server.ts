import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import {
  db,
  getInvoiceWithLines,
  getRules,
  listAllBudgetItems,
  listAllPaymentCycles,
  listAllProjects,
  listAllVendors,
  listAuditLogs,
  listDeferredLedgers,
  listInvoices,
  recordAuditLog,
  resolveSafePdfPath,
  savePdfBuffer,
  saveRules,
} from './server/db.ts';
import {
  getAuthStatus,
  loginWithPasscode,
  requireAuth,
  setupInitialPasscode,
  type AuthedRequest,
} from './server/auth.ts';
import { extractInvoiceFromPdf } from './server/gemini.ts';
import {
  computeNiigataSummary,
  computeSaitamaSummary,
  computeSplitAmounts,
  detectBranchFromRecipient,
  matchProject,
  matchVendor,
  normalizeName,
  validateInvoiceDeterministically,
} from './server/calculator.ts';
import {
  buildBankConfirmWorkbook,
  buildProjectAggregationWorkbook,
  buildProjectForecastWorkbook,
  buildSummaryWorkbook,
} from './server/excel.ts';
import type {
  AppRules,
  BudgetItem,
  Invoice,
  InvoiceLine,
  Project,
  Vendor,
} from './src/types/domain.ts';

const PORT = 3000;

function computeProjectForecast(projectId: string, paymentCycleId: string) {
  const projects = listAllProjects();
  const project = projects.find((p) => p.id === projectId);
  if (!project) return null;

  const cycles = listAllPaymentCycles().sort((a, b) => a.closingDate.localeCompare(b.closingDate));
  const currentCycle = cycles.find((c) => c.id === paymentCycleId) ?? cycles[0];
  const currentClosing = currentCycle?.closingDate ?? '9999-12-31';

  const budgetItems = listAllBudgetItems(projectId);
  const allInvoices = listInvoices().filter((inv) => inv.paymentMethod !== 'EXCLUDED');
  const cycleById = new Map(cycles.map((c) => [c.id, c]));

  const rows = budgetItems.map((b) => {
    let priorAmount = 0;
    let currentAmount = 0;

    for (const inv of allInvoices) {
      if (inv.accountingStatus !== 'CONFIRMED') continue;
      const invCycle = cycleById.get(inv.paymentCycleId);
      const closing = invCycle?.closingDate ?? '';
      for (const l of inv.lines || []) {
        if (l.isExcluded) continue;
        const matchByBudget = l.budgetItemId === b.id;
        const matchByProjectVendor =
          !l.budgetItemId &&
          l.projectId === projectId &&
          b.vendorId &&
          inv.vendorId === b.vendorId &&
          l.contractBranch === b.contractBranch;
        if (!matchByBudget && !matchByProjectVendor) continue;

        if (inv.paymentCycleId === paymentCycleId) {
          currentAmount += l.assessedAmountExTax;
        } else if (closing && closing < currentClosing) {
          priorAmount += l.assessedAmountExTax;
        }
      }
    }

    const cumulativeAmount = priorAmount + currentAmount;
    const predictedAmount =
      b.exclusionType !== 'NONE'
        ? 0
        : Math.max(b.contractAmount, cumulativeAmount);
    const diffFromBudget = b.executionBudget - predictedAmount;

    return {
      ...b,
      priorAmount,
      currentAmount,
      cumulativeAmount,
      predictedAmount,
      diffFromBudget,
    };
  });

  // Also detect confirmed invoice lines for this project that aren't tied to any budget item
  const unlinkedLines: {
    invoiceId: string;
    vendorName: string;
    contractBranch: string;
    workCategory: string;
    amountExTax: number;
  }[] = [];
  for (const inv of allInvoices) {
    if (inv.paymentCycleId !== paymentCycleId) continue;
    for (const l of inv.lines || []) {
      if (l.projectId === projectId && !l.isExcluded && !l.budgetItemId) {
        unlinkedLines.push({
          invoiceId: inv.id,
          vendorName: inv.vendorNameRaw,
          contractBranch: l.contractBranch,
          workCategory: l.workCategory || l.description,
          amountExTax: l.assessedAmountExTax,
        });
      }
    }
  }

  const totalExecution = rows.reduce((s, r) => s + r.executionBudget, 0);
  const totalPredicted = rows.reduce((s, r) => s + r.predictedAmount, 0);
  const expectedGrossProfit = project.contractAmountExTax - totalPredicted;
  const expectedProfitRate =
    project.contractAmountExTax > 0
      ? Number(((expectedGrossProfit / project.contractAmountExTax) * 100).toFixed(1))
      : 0;

  return {
    project,
    cycle: currentCycle,
    rows,
    unlinkedLines,
    summary: {
      contractAmountExTax: project.contractAmountExTax,
      totalExecution,
      totalPredicted,
      totalCurrent: rows.reduce((s, r) => s + r.currentAmount, 0),
      totalCumulative: rows.reduce((s, r) => s + r.cumulativeAmount, 0),
      expectedGrossProfit,
      expectedProfitRate,
    },
  };
}

function syncNiigataDeferredLedgersForCycle(paymentCycleId: string): void {
  const cycles = listAllPaymentCycles().sort((a, b) => a.closingDate.localeCompare(b.closingDate));
  const rules = getRules();
  const currentIdx = cycles.findIndex((c) => c.id === paymentCycleId);
  const dueCycle =
    currentIdx >= 0
      ? cycles[Math.min(cycles.length - 1, currentIdx + rules.niigataDeferredMonths)]
      : undefined;
  const duePaymentCycleId = dueCycle?.id ?? paymentCycleId;

  db.prepare('DELETE FROM niigata_deferred_ledgers WHERE source_payment_cycle_id = ?').run(
    paymentCycleId
  );

  const vendors = listAllVendors();
  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const invoices = listInvoices(paymentCycleId).filter(
    (inv) => inv.accountingStatus === 'CONFIRMED' && inv.paymentMethod !== 'EXCLUDED'
  );

  const insertStmt = db.prepare(
    `INSERT INTO niigata_deferred_ledgers (
      id, source_payment_cycle_id, due_payment_cycle_id, project_id,
      vendor_id, vendor_name, split_ratio, total_inc_tax,
      cash_amount, deferred_amount, is_settled
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  );

  for (const inv of invoices) {
    const v = inv.vendorId ? vendorById.get(inv.vendorId) : undefined;
    const splitRatio = v?.niigataSplitRatio ?? '50/50';
    for (const line of inv.lines || []) {
      if (line.isExcluded || line.contractBranch !== 'NIIGATA' || !line.projectId) continue;
      const incTax =
        line.taxIncludedAmount > 0
          ? line.taxIncludedAmount
          : Math.round(line.assessedAmountExTax * (1 + (line.taxRate || rules.defaultTaxRate)));
      const { cashAmount, deferredAmount } = computeSplitAmounts({
        totalIncTax: incTax,
        splitRatio,
        rules,
      });
      insertStmt.run(
        crypto.randomUUID(),
        paymentCycleId,
        duePaymentCycleId,
        line.projectId,
        v?.id ?? null,
        v?.name ?? inv.vendorNameRaw,
        splitRatio,
        incTax,
        cashAmount,
        deferredAmount
      );
    }
  }
}

async function processUploadedPdf(params: {
  paymentCycleId: string;
  fileName: string;
  pdfBuffer: Buffer;
  branchOverride?: 'SAITAMA' | 'NIIGATA';
  actorName: string;
}): Promise<Invoice> {
  const { paymentCycleId, fileName, pdfBuffer, branchOverride, actorName } = params;
  const { storedName, sha256 } = savePdfBuffer(pdfBuffer);

  const aiResult = await extractInvoiceFromPdf(pdfBuffer, fileName);

  const vendors = listAllVendors();
  const projects = listAllProjects();
  const rules = getRules();
  const existingInvoices = listInvoices();

  const matchedVendor = matchVendor(
    aiResult.vendorName || '',
    aiResult.invoiceRegNo || '',
    vendors
  );
  const recipientBranch = detectBranchFromRecipient(aiResult.recipientName || '');
  const resolvedBranch =
    branchOverride ?? recipientBranch ?? aiResult.suggestedBranch ?? 'SAITAMA';

  const invoiceId = crypto.randomUUID();
  const now = new Date().toISOString();

  const lines: InvoiceLine[] = (aiResult.items || []).map((item, idx) => {
    const matchedProj = matchProject(item.projectName || '', projects);
    const allBudget = matchedProj ? listAllBudgetItems(matchedProj.id) : [];
    const matchedBudget =
      allBudget.find(
        (b) =>
          b.vendorId &&
          matchedVendor &&
          b.vendorId === matchedVendor.id &&
          b.contractBranch === resolvedBranch
      ) ?? null;

    const claimed = Math.round(Number(item.claimedAmountExTax || 0));
    const assessed =
      item.assessedAmountExTax !== null && item.assessedAmountExTax !== undefined
        ? Math.round(Number(item.assessedAmountExTax))
        : claimed;
    const taxRate = typeof item.taxRate === 'number' && item.taxRate > 0 ? item.taxRate : rules.defaultTaxRate;
    const taxIncluded = Math.round(assessed * (1 + taxRate));

    return {
      id: crypto.randomUUID(),
      invoiceId,
      lineOrder: idx,
      projectId: matchedProj?.id ?? null,
      projectNameRaw: item.projectName || '',
      budgetItemId: matchedBudget?.id ?? null,
      orderNo: item.orderNo || '',
      workCategory: item.workCategory || '',
      description: item.description || item.handwrittenNotes || '',
      contractBranch: matchedBudget?.contractBranch ?? resolvedBranch,
      claimedAmountExTax: claimed,
      assessedAmountExTax: assessed,
      taxRate,
      taxIncludedAmount: taxIncluded,
      previousPaidAmount: Math.round(Number(item.previousPaidAmount || 0)),
      progressAmount: Math.round(Number(item.progressAmount || 0)),
      remainingAmountExTax: Math.round(Number(item.remainingAmountExTax || 0)),
      serialNo: item.serialNo || '',
      isExcluded: false,
      exclusionReason: '',
    };
  });

  const draftInvoice: Invoice = {
    id: invoiceId,
    paymentCycleId,
    branch: resolvedBranch,
    formatType: aiResult.formatType || 'STANDARD',
    fileName,
    pdfSha256: sha256,
    pageCount: Math.max(1, Number(aiResult.pageCountEstimate || 1)),
    pageRotation: [0, 90, 180, 270].includes(aiResult.detectedRotationDegrees)
      ? aiResult.detectedRotationDegrees
      : 0,
    recipientName: aiResult.recipientName || '',
    invoiceDate: aiResult.invoiceDate || '',
    closingType: aiResult.closingType || '5TH',
    paymentMethod: aiResult.paymentMethod || 'BANK_TRANSFER',
    paymentMethodNote: aiResult.paymentMethodNote || '',
    vendorId: matchedVendor?.id ?? null,
    vendorNameRaw: aiResult.vendorName || '',
    vendorAddress: aiResult.vendorAddress || '',
    vendorPhone: aiResult.vendorPhone || '',
    invoiceRegNo: aiResult.invoiceRegNo || '',
    subtotalExTax: Math.round(Number(aiResult.subtotalExTax || 0)),
    handwrittenSubtotalExTax:
      aiResult.handwrittenSubtotalExTax !== null && aiResult.handwrittenSubtotalExTax !== undefined
        ? Math.round(Number(aiResult.handwrittenSubtotalExTax))
        : null,
    tax8: Math.round(Number(aiResult.tax8 || 0)),
    tax10: Math.round(Number(aiResult.tax10 || 0)),
    totalIncTax: Math.round(Number(aiResult.totalIncTax || 0)),
    handwrittenTotalIncTax:
      aiResult.handwrittenTotalIncTax !== null && aiResult.handwrittenTotalIncTax !== undefined
        ? Math.round(Number(aiResult.handwrittenTotalIncTax))
        : null,
    rawAiExtraction: aiResult as unknown as Record<string, unknown>,
    validationWarnings: [],
    duplicateOfInvoiceId: null,
    accountingStatus: 'UNCONFIRMED',
    confirmedBy: null,
    confirmedAt: null,
    externalApprovalMemo:
      aiResult.approvalStampsDetected?.length > 0
        ? `PDF印影検知: ${aiResult.approvalStampsDetected.join(', ')}`
        : '',
    externalDirectorCheckDate: '',
    externalPresidentCheckDate: '',
    createdBy: actorName,
    createdAt: now,
    updatedAt: now,
    lines,
  };

  const { warnings, duplicateOfInvoiceId } = validateInvoiceDeterministically({
    invoice: draftInvoice,
    lines,
    existingInvoices,
    vendors,
  });

  if (aiResult.extractionWarnings?.length) {
    for (const w of aiResult.extractionWarnings) {
      warnings.push({ code: 'AI_NOTE', severity: 'INFO', message: `AI読取メモ: ${w}` });
    }
  }

  draftInvoice.validationWarnings = warnings;
  draftInvoice.duplicateOfInvoiceId = duplicateOfInvoiceId;
  if (warnings.some((w) => w.severity === 'ERROR' || w.severity === 'WARNING')) {
    draftInvoice.accountingStatus = 'NEEDS_FIX';
  }

  db.prepare(
    `INSERT INTO invoices (
      id, payment_cycle_id, branch, format_type, file_name, pdf_stored_name,
      pdf_sha256, page_count, page_rotation, recipient_name, invoice_date,
      closing_type, payment_method, payment_method_note, vendor_id,
      vendor_name_raw, vendor_address, vendor_phone, invoice_reg_no,
      subtotal_ex_tax, handwritten_subtotal_ex_tax, tax_8, tax_10,
      total_inc_tax, handwritten_total_inc_tax, raw_ai_extraction_json,
      validation_warnings_json, duplicate_of_invoice_id, accounting_status,
      confirmed_by, confirmed_at, external_approval_memo,
      external_director_check_date, external_president_check_date,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    draftInvoice.id,
    draftInvoice.paymentCycleId,
    draftInvoice.branch,
    draftInvoice.formatType,
    draftInvoice.fileName,
    storedName,
    draftInvoice.pdfSha256,
    draftInvoice.pageCount,
    draftInvoice.pageRotation,
    draftInvoice.recipientName,
    draftInvoice.invoiceDate,
    draftInvoice.closingType,
    draftInvoice.paymentMethod,
    draftInvoice.paymentMethodNote,
    draftInvoice.vendorId,
    draftInvoice.vendorNameRaw,
    draftInvoice.vendorAddress,
    draftInvoice.vendorPhone,
    draftInvoice.invoiceRegNo,
    draftInvoice.subtotalExTax,
    draftInvoice.handwrittenSubtotalExTax,
    draftInvoice.tax8,
    draftInvoice.tax10,
    draftInvoice.totalIncTax,
    draftInvoice.handwrittenTotalIncTax,
    JSON.stringify(draftInvoice.rawAiExtraction),
    JSON.stringify(draftInvoice.validationWarnings),
    draftInvoice.duplicateOfInvoiceId,
    draftInvoice.accountingStatus,
    null,
    null,
    draftInvoice.externalApprovalMemo,
    '',
    '',
    actorName,
    now,
    now
  );

  const insertLine = db.prepare(
    `INSERT INTO invoice_lines (
      id, invoice_id, line_order, project_id, project_name_raw,
      budget_item_id, order_no, work_category, description,
      contract_branch, claimed_amount_ex_tax, assessed_amount_ex_tax,
      tax_rate, tax_included_amount, previous_paid_amount,
      progress_amount, remaining_amount_ex_tax, serial_no,
      is_excluded, exclusion_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const line of lines) {
    insertLine.run(
      line.id,
      line.invoiceId,
      line.lineOrder,
      line.projectId,
      line.projectNameRaw,
      line.budgetItemId,
      line.orderNo,
      line.workCategory,
      line.description,
      line.contractBranch,
      line.claimedAmountExTax,
      line.assessedAmountExTax,
      line.taxRate,
      line.taxIncludedAmount,
      line.previousPaidAmount,
      line.progressAmount,
      line.remainingAmountExTax,
      line.serialNo,
      line.isExcluded ? 1 : 0,
      line.exclusionReason
    );
  }

  recordAuditLog({
    entityType: 'INVOICE',
    entityId: draftInvoice.id,
    action: 'UPLOAD_AND_AI_EXTRACT',
    afterData: {
      fileName: draftInvoice.fileName,
      branch: draftInvoice.branch,
      totalIncTax: draftInvoice.totalIncTax,
      warningsCount: warnings.length,
    },
    actorName,
  });

  return getInvoiceWithLines(draftInvoice.id)!;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  const authAttempts = new Map<string, { count: number; resetAt: number }>();
  const checkAuthRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const rec = authAttempts.get(ip);
    if (!rec || rec.resetAt < now) {
      authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (rec.count >= 15) return false;
    rec.count += 1;
    return true;
  };

  // Auth routes
  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.post('/api/auth/setup', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: '試行回数が上限に達しました。1分後に再試行してください。' });
      return;
    }
    try {
      const { passcode, staffName } = req.body as { passcode: string; staffName: string };
      const result = setupInitialPasscode(passcode || '', staffName || '');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '初期設定エラー' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'ログイン試行回数が上限に達しました。1分後に再試行してください。' });
      return;
    }
    try {
      const { passcode, staffName } = req.body as { passcode: string; staffName: string };
      const result = loginWithPasscode(passcode || '', staffName || '');
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : '認証エラー' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ authenticated: true, staffName: req.staffName });
  });

  // Bootstrap master data
  app.get('/api/bootstrap', requireAuth, (_req, res) => {
    res.json({
      cycles: listAllPaymentCycles(),
      projects: listAllProjects(),
      vendors: listAllVendors(),
      budgetItems: listAllBudgetItems(),
      rules: getRules(),
      deferredLedgers: listDeferredLedgers(),
      samplePdfAvailable: fs.existsSync(
        path.resolve(process.cwd(), 'public', 'assets', 'aistudio', '_______774b362d.pdf')
      ),
    });
  });

  // Payment Cycles
  app.post('/api/cycles', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as {
      fiscalTerm: number;
      label: string;
      closingDate: string;
      paymentDate: string;
    };
    if (!body.label || !body.closingDate || !body.paymentDate) {
      res.status(400).json({ error: '支払回ラベル・締日・支払日は必須です。' });
      return;
    }
    const id = `cycle-${body.closingDate.slice(0, 7)}-${crypto.randomUUID().slice(0, 4)}`;
    db.prepare(
      `INSERT INTO payment_cycles (id, fiscal_term, label, closing_date, payment_date, status)
       VALUES (?, ?, ?, ?, ?, 'OPEN')`
    ).run(id, Number(body.fiscalTerm || 43), body.label, body.closingDate, body.paymentDate);
    recordAuditLog({
      entityType: 'PAYMENT_CYCLE',
      entityId: id,
      action: 'CREATE',
      afterData: body,
      actorName: req.staffName!,
    });
    res.json({ cycles: listAllPaymentCycles() });
  });

  app.delete('/api/cycles/:id', requireAuth, (req: AuthedRequest, res) => {
    const cycleId = req.params.id;
    const invCountRow = db
      .prepare('SELECT COUNT(*) as cnt FROM invoices WHERE payment_cycle_id = ?')
      .get(cycleId) as { cnt: number };
    if (invCountRow.cnt > 0) {
      res.status(409).json({
        error: 'この支払回には請求書データが存在するため削除できません。',
      });
      return;
    }
    db.prepare(
      'DELETE FROM niigata_deferred_ledgers WHERE source_payment_cycle_id = ? OR due_payment_cycle_id = ?'
    ).run(cycleId, cycleId);
    db.prepare('DELETE FROM bank_transfer_refs WHERE payment_cycle_id = ?').run(cycleId);
    db.prepare('DELETE FROM payment_cycles WHERE id = ?').run(cycleId);
    recordAuditLog({
      entityType: 'PAYMENT_CYCLE',
      entityId: cycleId,
      action: 'DELETE',
      actorName: req.staffName!,
    });
    res.json({ cycles: listAllPaymentCycles() });
  });

  // Projects (工事現場マスタ) CRUD
  app.post('/api/projects', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as Partial<Project>;
    if (!body.projectName || !body.projectName.trim()) {
      res.status(400).json({ error: '工事現場名は必須です。' });
      return;
    }
    const id = `proj-${crypto.randomUUID().slice(0, 8)}`;
    const internalCode = (body.projectCode || '').trim() || `SITE-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO projects (id, project_code, project_name, location, contract_amount_ex_tax, initial_budget_total, period_start, period_end, default_branch, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      internalCode,
      body.projectName.trim(),
      body.location || '',
      Number(body.contractAmountExTax || 0),
      Number(body.initialBudgetTotal || 0),
      body.periodStart || '',
      body.periodEnd || '',
      body.defaultBranch || 'SAITAMA',
      'ACTIVE'
    );
    recordAuditLog({
      entityType: 'PROJECT',
      entityId: id,
      action: 'CREATE',
      afterData: { projectName: body.projectName.trim(), defaultBranch: body.defaultBranch || 'SAITAMA' },
      actorName: req.staffName!,
    });
    res.json({ projects: listAllProjects() });
  });

  app.put('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as Partial<Project>;
    const existing = db
      .prepare('SELECT project_code FROM projects WHERE id = ?')
      .get(req.params.id) as { project_code: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: '工事現場が見つかりません。' });
      return;
    }
    db.prepare(
      `UPDATE projects SET project_code = ?, project_name = ?, location = ?, contract_amount_ex_tax = ?, initial_budget_total = ?, default_branch = ?, status = ? WHERE id = ?`
    ).run(
      (body.projectCode || '').trim() || existing.project_code,
      (body.projectName || '').trim(),
      body.location || '',
      Number(body.contractAmountExTax || 0),
      Number(body.initialBudgetTotal || 0),
      body.defaultBranch || 'SAITAMA',
      body.status || 'ACTIVE',
      req.params.id
    );
    recordAuditLog({
      entityType: 'PROJECT',
      entityId: req.params.id,
      action: 'UPDATE',
      afterData: body,
      actorName: req.staffName!,
    });
    res.json({ projects: listAllProjects() });
  });

  app.delete('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
    const projectId = req.params.id;
    const existing = db
      .prepare('SELECT id, project_name FROM projects WHERE id = ?')
      .get(projectId) as { id: string; project_name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: '工事現場が見つかりません。' });
      return;
    }
    db.exec('BEGIN');
    try {
      db.prepare(
        'UPDATE invoice_lines SET project_id = NULL, budget_item_id = NULL WHERE project_id = ?'
      ).run(projectId);
      db.prepare('DELETE FROM niigata_deferred_ledgers WHERE project_id = ?').run(projectId);
      db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    recordAuditLog({
      entityType: 'PROJECT',
      entityId: projectId,
      action: 'DELETE',
      beforeData: { projectName: existing.project_name },
      actorName: req.staffName!,
    });
    res.json({
      projects: listAllProjects(),
      budgetItems: listAllBudgetItems(),
      deferredLedgers: listDeferredLedgers(),
    });
  });

  // Vendors CRUD
  app.post('/api/vendors', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as Partial<Vendor>;
    if (!body.name) {
      res.status(400).json({ error: '業者名は必須です。' });
      return;
    }
    const id = `vnd-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO vendors (
        id, company_code, name, aliases_json, invoice_reg_no, bank_tag,
        bank_code, bank_name, branch_code, branch_name, account_type,
        account_number, account_holder_kana, recipient_no, remittance_no,
        fee_payer, niigata_split_ratio
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      body.companyCode || '',
      body.name.trim(),
      JSON.stringify(body.aliases || []),
      body.invoiceRegNo || '',
      body.bankTag || 'S',
      body.bankCode || '',
      body.bankName || '',
      body.branchCode || '',
      body.branchName || '',
      body.accountType || '1',
      body.accountNumber || '',
      body.accountHolderKana || '',
      body.recipientNo || '',
      body.remittanceNo || '',
      body.feePayer || 'VENDOR',
      body.niigataSplitRatio || '50/50'
    );
    recordAuditLog({
      entityType: 'VENDOR',
      entityId: id,
      action: 'CREATE',
      afterData: body,
      actorName: req.staffName!,
    });
    res.json({ vendors: listAllVendors() });
  });

  app.put('/api/vendors/:id', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as Partial<Vendor>;
    db.prepare(
      `UPDATE vendors SET
        company_code = ?, name = ?, aliases_json = ?, invoice_reg_no = ?, bank_tag = ?,
        bank_code = ?, bank_name = ?, branch_code = ?, branch_name = ?, account_type = ?,
        account_number = ?, account_holder_kana = ?, recipient_no = ?, remittance_no = ?,
        fee_payer = ?, niigata_split_ratio = ?
       WHERE id = ?`
    ).run(
      body.companyCode || '',
      body.name || '',
      JSON.stringify(body.aliases || []),
      body.invoiceRegNo || '',
      body.bankTag || 'S',
      body.bankCode || '',
      body.bankName || '',
      body.branchCode || '',
      body.branchName || '',
      body.accountType || '1',
      body.accountNumber || '',
      body.accountHolderKana || '',
      body.recipientNo || '',
      body.remittanceNo || '',
      body.feePayer || 'VENDOR',
      body.niigataSplitRatio || '50/50',
      req.params.id
    );
    recordAuditLog({
      entityType: 'VENDOR',
      entityId: req.params.id,
      action: 'UPDATE',
      afterData: body,
      actorName: req.staffName!,
    });
    res.json({ vendors: listAllVendors() });
  });

  app.delete('/api/vendors/:id', requireAuth, (req: AuthedRequest, res) => {
    const vendorId = req.params.id;
    const existing = db
      .prepare('SELECT id, name FROM vendors WHERE id = ?')
      .get(vendorId) as { id: string; name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: '取引先が見つかりません。' });
      return;
    }
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE invoices SET vendor_id = NULL WHERE vendor_id = ?').run(vendorId);
      db.prepare('UPDATE budget_items SET vendor_id = NULL WHERE vendor_id = ?').run(vendorId);
      db.prepare('UPDATE niigata_deferred_ledgers SET vendor_id = NULL WHERE vendor_id = ?').run(
        vendorId
      );
      db.prepare('DELETE FROM vendors WHERE id = ?').run(vendorId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    recordAuditLog({
      entityType: 'VENDOR',
      entityId: vendorId,
      action: 'DELETE',
      beforeData: { name: existing.name },
      actorName: req.staffName!,
    });
    res.json({
      vendors: listAllVendors(),
      budgetItems: listAllBudgetItems(),
    });
  });

  // Budget items CRUD (支払予測表台帳)
  app.post('/api/budget-items', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as Partial<BudgetItem>;
    if (!body.projectId || !body.costCategory) {
      res.status(400).json({ error: '工事現場と工種は必須です。' });
      return;
    }
    const id = `bgt-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO budget_items (
        id, project_id, cost_code, cost_category, item_name, execution_budget,
        contract_branch, vendor_id, vendor_name, contract_amount, contract_date,
        contract_gross_profit, exclusion_type, exclusion_note, is_completed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      body.projectId,
      body.costCode || '0100',
      body.costCategory,
      body.itemName || '',
      Number(body.executionBudget || 0),
      body.contractBranch || 'SAITAMA',
      body.vendorId || null,
      body.vendorName || '',
      Number(body.contractAmount || 0),
      body.contractDate || '',
      Number(body.contractGrossProfit || 0),
      body.exclusionType || 'NONE',
      body.exclusionNote || '',
      body.isCompleted ? 1 : 0
    );
    recordAuditLog({
      entityType: 'BUDGET_ITEM',
      entityId: id,
      action: 'CREATE',
      afterData: body,
      actorName: req.staffName!,
    });
    res.json({ budgetItems: listAllBudgetItems() });
  });

  app.delete('/api/budget-items/:id', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM budget_items WHERE id = ?').run(req.params.id);
    recordAuditLog({
      entityType: 'BUDGET_ITEM',
      entityId: req.params.id,
      action: 'DELETE',
      actorName: req.staffName!,
    });
    res.json({ budgetItems: listAllBudgetItems() });
  });

  // Rules update
  app.put('/api/rules', requireAuth, (req: AuthedRequest, res) => {
    const prev = getRules();
    const next = req.body as AppRules;
    saveRules(next);
    recordAuditLog({
      entityType: 'RULES',
      entityId: 'app_rules',
      action: 'UPDATE',
      beforeData: prev,
      afterData: next,
      actorName: req.staffName!,
    });
    res.json({ rules: getRules() });
  });

  // Invoice routes
  app.get('/api/invoices', requireAuth, (req, res) => {
    const paymentCycleId =
      typeof req.query.paymentCycleId === 'string' ? req.query.paymentCycleId : undefined;
    res.json({ invoices: listInvoices(paymentCycleId) });
  });

  app.get('/api/invoices/:id', requireAuth, (req, res) => {
    const inv = getInvoiceWithLines(req.params.id);
    if (!inv) {
      res.status(404).json({ error: '請求書が見つかりません。' });
      return;
    }
    res.json({ invoice: inv });
  });

  app.get('/api/invoices/:id/pdf', requireAuth, (req, res) => {
    const row = db
      .prepare('SELECT pdf_stored_name, file_name FROM invoices WHERE id = ?')
      .get(req.params.id) as { pdf_stored_name: string; file_name: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'PDFが見つかりません。' });
      return;
    }
    try {
      const safePath = resolveSafePdfPath(row.pdf_stored_name);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'PDFファイルが存在しません。' });
        return;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `inline; filename*=UTF-8''${encodeURIComponent(row.file_name)}`
      );
      res.sendFile(safePath);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'PDF取得エラー' });
    }
  });

  app.post('/api/invoices/upload', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { paymentCycleId, fileName, base64Pdf, branchOverride } = req.body as {
        paymentCycleId: string;
        fileName: string;
        base64Pdf: string;
        branchOverride?: 'SAITAMA' | 'NIIGATA';
      };
      if (!paymentCycleId || !fileName || !base64Pdf) {
        res.status(400).json({ error: '支払回、ファイル名、PDFデータは必須です。' });
        return;
      }
      const cleanB64 = base64Pdf.includes(',') ? base64Pdf.split(',')[1] : base64Pdf;
      const pdfBuffer = Buffer.from(cleanB64, 'base64');
      if (pdfBuffer.length === 0) {
        res.status(400).json({ error: 'PDFデータが空です。' });
        return;
      }

      const created = await processUploadedPdf({
        paymentCycleId,
        fileName,
        pdfBuffer,
        branchOverride,
        actorName: req.staffName!,
      });
      res.json({ invoice: created });
    } catch (err) {
      console.error('Upload/Gemini extraction error:', err);
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gemini による請求書PDF読取処理でエラーが発生しました。',
      });
    }
  });

  app.post('/api/invoices/import-sample', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { paymentCycleId } = req.body as { paymentCycleId: string };
      const samplePath = path.resolve(
        process.cwd(),
        'public',
        'assets',
        'aistudio',
        '_______774b362d.pdf'
      );
      if (!fs.existsSync(samplePath)) {
        res.status(404).json({ error: '添付サンプルPDFが見つかりません。' });
        return;
      }
      const pdfBuffer = fs.readFileSync(samplePath);
      const created = await processUploadedPdf({
        paymentCycleId: paymentCycleId || 'cycle-2026-12',
        fileName: '請求書データ_フジテックサンプル.pdf',
        pdfBuffer,
        actorName: req.staffName!,
      });
      res.json({ invoice: created });
    } catch (err) {
      console.error('Sample PDF extraction error:', err);
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'サンプルPDFの Gemini 読取処理でエラーが発生しました。',
      });
    }
  });

  app.put('/api/invoices/:id', requireAuth, (req: AuthedRequest, res) => {
    const existing = getInvoiceWithLines(req.params.id);
    if (!existing) {
      res.status(404).json({ error: '請求書が見つかりません。' });
      return;
    }

    const body = req.body as Partial<Invoice> & {
      lines?: InvoiceLine[];
      editReason?: string;
    };

    // Allow external approval memo update even after CONFIRMED; lock numeric edits if CONFIRMED
    const onlyMemoUpdate =
      existing.accountingStatus === 'CONFIRMED' &&
      body.subtotalExTax === undefined &&
      body.lines === undefined &&
      body.branch === undefined;

    if (existing.accountingStatus === 'CONFIRMED' && !onlyMemoUpdate) {
      res.status(409).json({
        error: '経理確定済みの請求書です。金額や明細を修正する場合は「確定解除」を行ってください。',
      });
      return;
    }

    const updatedLines: InvoiceLine[] = (body.lines ?? existing.lines ?? []).map((l, idx) => {
      const assessed = Math.round(Number(l.assessedAmountExTax ?? l.claimedAmountExTax ?? 0));
      const rate = Number(l.taxRate ?? 0.1);
      const inc =
        l.taxIncludedAmount && Number(l.taxIncludedAmount) > 0
          ? Math.round(Number(l.taxIncludedAmount))
          : Math.round(assessed * (1 + rate));
      return {
        ...l,
        id: l.id || crypto.randomUUID(),
        invoiceId: existing.id,
        lineOrder: idx,
        claimedAmountExTax: Math.round(Number(l.claimedAmountExTax ?? 0)),
        assessedAmountExTax: assessed,
        taxRate: rate,
        taxIncludedAmount: inc,
      };
    });

    const merged: Invoice = {
      ...existing,
      paymentCycleId: body.paymentCycleId ?? existing.paymentCycleId,
      branch: body.branch ?? existing.branch,
      formatType: body.formatType ?? existing.formatType,
      pageRotation: body.pageRotation ?? existing.pageRotation,
      recipientName: body.recipientName ?? existing.recipientName,
      invoiceDate: body.invoiceDate ?? existing.invoiceDate,
      closingType: body.closingType ?? existing.closingType,
      paymentMethod: body.paymentMethod ?? existing.paymentMethod,
      paymentMethodNote: body.paymentMethodNote ?? existing.paymentMethodNote,
      vendorId: body.vendorId !== undefined ? body.vendorId : existing.vendorId,
      vendorNameRaw: body.vendorNameRaw ?? existing.vendorNameRaw,
      invoiceRegNo: body.invoiceRegNo ?? existing.invoiceRegNo,
      subtotalExTax:
        body.subtotalExTax !== undefined ? Math.round(body.subtotalExTax) : existing.subtotalExTax,
      tax8: body.tax8 !== undefined ? Math.round(body.tax8) : existing.tax8,
      tax10: body.tax10 !== undefined ? Math.round(body.tax10) : existing.tax10,
      totalIncTax:
        body.totalIncTax !== undefined ? Math.round(body.totalIncTax) : existing.totalIncTax,
      externalApprovalMemo: body.externalApprovalMemo ?? existing.externalApprovalMemo,
      externalDirectorCheckDate:
        body.externalDirectorCheckDate ?? existing.externalDirectorCheckDate,
      externalPresidentCheckDate:
        body.externalPresidentCheckDate ?? existing.externalPresidentCheckDate,
      updatedAt: new Date().toISOString(),
    };

    const vendors = listAllVendors();
    const existingInvoices = listInvoices();
    const { warnings, duplicateOfInvoiceId } = validateInvoiceDeterministically({
      invoice: merged,
      lines: updatedLines,
      existingInvoices,
      vendors,
    });
    merged.validationWarnings = warnings;
    merged.duplicateOfInvoiceId = duplicateOfInvoiceId;
    if (existing.accountingStatus !== 'CONFIRMED') {
      merged.accountingStatus = warnings.some(
        (w) => w.severity === 'ERROR' || w.severity === 'WARNING'
      )
        ? 'NEEDS_FIX'
        : 'UNCONFIRMED';
    }

    db.prepare(
      `UPDATE invoices SET
        payment_cycle_id = ?, branch = ?, format_type = ?, page_rotation = ?,
        recipient_name = ?, invoice_date = ?, closing_type = ?, payment_method = ?,
        payment_method_note = ?, vendor_id = ?, vendor_name_raw = ?, invoice_reg_no = ?,
        subtotal_ex_tax = ?, tax_8 = ?, tax_10 = ?, total_inc_tax = ?,
        validation_warnings_json = ?, duplicate_of_invoice_id = ?, accounting_status = ?,
        external_approval_memo = ?, external_director_check_date = ?,
        external_president_check_date = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      merged.paymentCycleId,
      merged.branch,
      merged.formatType,
      merged.pageRotation,
      merged.recipientName,
      merged.invoiceDate,
      merged.closingType,
      merged.paymentMethod,
      merged.paymentMethodNote,
      merged.vendorId,
      merged.vendorNameRaw,
      merged.invoiceRegNo,
      merged.subtotalExTax,
      merged.tax8,
      merged.tax10,
      merged.totalIncTax,
      JSON.stringify(merged.validationWarnings),
      merged.duplicateOfInvoiceId,
      merged.accountingStatus,
      merged.externalApprovalMemo,
      merged.externalDirectorCheckDate,
      merged.externalPresidentCheckDate,
      merged.updatedAt,
      merged.id
    );

    if (body.lines !== undefined) {
      db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(merged.id);
      const insertLine = db.prepare(
        `INSERT INTO invoice_lines (
          id, invoice_id, line_order, project_id, project_name_raw,
          budget_item_id, order_no, work_category, description,
          contract_branch, claimed_amount_ex_tax, assessed_amount_ex_tax,
          tax_rate, tax_included_amount, previous_paid_amount,
          progress_amount, remaining_amount_ex_tax, serial_no,
          is_excluded, exclusion_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const l of updatedLines) {
        insertLine.run(
          l.id,
          merged.id,
          l.lineOrder,
          l.projectId,
          l.projectNameRaw,
          l.budgetItemId,
          l.orderNo,
          l.workCategory,
          l.description,
          l.contractBranch,
          l.claimedAmountExTax,
          l.assessedAmountExTax,
          l.taxRate,
          l.taxIncludedAmount,
          l.previousPaidAmount,
          l.progressAmount,
          l.remainingAmountExTax,
          l.serialNo,
          l.isExcluded ? 1 : 0,
          l.exclusionReason
        );
      }
    }

    recordAuditLog({
      entityType: 'INVOICE',
      entityId: merged.id,
      action: onlyMemoUpdate ? 'EXTERNAL_APPROVAL_NOTE' : 'EDIT',
      beforeData: {
        subtotalExTax: existing.subtotalExTax,
        totalIncTax: existing.totalIncTax,
        branch: existing.branch,
        externalApprovalMemo: existing.externalApprovalMemo,
      },
      afterData: {
        subtotalExTax: merged.subtotalExTax,
        totalIncTax: merged.totalIncTax,
        branch: merged.branch,
        externalApprovalMemo: merged.externalApprovalMemo,
      },
      reason: body.editReason || '',
      actorName: req.staffName!,
    });

    res.json({ invoice: getInvoiceWithLines(merged.id) });
  });

  app.post('/api/invoices/:id/confirm', requireAuth, (req: AuthedRequest, res) => {
    const existing = getInvoiceWithLines(req.params.id);
    if (!existing) {
      res.status(404).json({ error: '請求書が見つかりません。' });
      return;
    }

    const errors = existing.validationWarnings.filter((w) => w.severity === 'ERROR');
    const forceIgnoreDuplicate = Boolean((req.body as { forceIgnoreDuplicate?: boolean })?.forceIgnoreDuplicate);
    const blockingErrors = errors.filter(
      (e) => !(forceIgnoreDuplicate && e.code === 'DUP_PDF_HASH')
    );
    if (blockingErrors.length > 0) {
      res.status(400).json({
        error: `検算エラーが残っているため確定できません: ${blockingErrors.map((e) => e.message).join(' / ')}`,
      });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE invoices SET accounting_status = 'CONFIRMED', confirmed_by = ?, confirmed_at = ?, updated_at = ? WHERE id = ?`
    ).run(req.staffName!, now, now, existing.id);

    syncNiigataDeferredLedgersForCycle(existing.paymentCycleId);

    recordAuditLog({
      entityType: 'INVOICE',
      entityId: existing.id,
      action: 'CONFIRM',
      afterData: { confirmedBy: req.staffName, confirmedAt: now },
      actorName: req.staffName!,
    });

    res.json({ invoice: getInvoiceWithLines(existing.id) });
  });

  app.post('/api/invoices/:id/unconfirm', requireAuth, (req: AuthedRequest, res) => {
    const existing = getInvoiceWithLines(req.params.id);
    if (!existing) {
      res.status(404).json({ error: '請求書が見つかりません。' });
      return;
    }
    const reason = ((req.body as { reason?: string })?.reason || '').trim();
    if (!reason) {
      res.status(400).json({ error: '確定解除を行うには理由の入力が必須です。' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE invoices SET accounting_status = 'NEEDS_FIX', confirmed_by = NULL, confirmed_at = NULL, updated_at = ? WHERE id = ?`
    ).run(now, existing.id);

    syncNiigataDeferredLedgersForCycle(existing.paymentCycleId);

    recordAuditLog({
      entityType: 'INVOICE',
      entityId: existing.id,
      action: 'UNCONFIRM',
      reason,
      actorName: req.staffName!,
    });

    res.json({ invoice: getInvoiceWithLines(existing.id) });
  });

  app.delete('/api/invoices/:id', requireAuth, (req: AuthedRequest, res) => {
    const existing = getInvoiceWithLines(req.params.id);
    if (!existing) {
      res.status(404).json({ error: '請求書が見つかりません。' });
      return;
    }
    if (existing.accountingStatus === 'CONFIRMED') {
      res.status(409).json({ error: '確定済みの請求書は削除できません。先に確定解除してください。' });
      return;
    }
    db.prepare('DELETE FROM invoices WHERE id = ?').run(existing.id);
    recordAuditLog({
      entityType: 'INVOICE',
      entityId: existing.id,
      action: 'DELETE',
      beforeData: { fileName: existing.fileName, totalIncTax: existing.totalIncTax },
      actorName: req.staffName!,
    });
    res.json({ ok: true });
  });

  // Payment Summary endpoints
  app.get('/api/summary/saitama', requireAuth, (req, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const includeUnconfirmed = req.query.includeUnconfirmed === 'true';

    const invoices = listInvoices(paymentCycleId);
    const vendors = listAllVendors();
    const projects = listAllProjects();
    const rules = getRules();
    const refRows = db
      .prepare(
        'SELECT vendor_key, bank_tag, transfer_ref_no FROM bank_transfer_refs WHERE payment_cycle_id = ? AND branch = ?'
      )
      .all(paymentCycleId, 'SAITAMA') as { vendor_key: string; bank_tag: string; transfer_ref_no: string }[];
    const transferRefsMap = new Map(
      refRows.map((r) => [`${r.vendor_key}::${r.bank_tag}`, r.transfer_ref_no])
    );

    res.json(
      computeSaitamaSummary({
        invoices,
        vendors,
        projects,
        rules,
        transferRefsMap,
        includeUnconfirmed,
      })
    );
  });

  app.get('/api/summary/niigata', requireAuth, (req, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const includeUnconfirmed = req.query.includeUnconfirmed === 'true';

    res.json(
      computeNiigataSummary({
        paymentCycleId,
        cycles: listAllPaymentCycles(),
        invoices: listInvoices(paymentCycleId),
        vendors: listAllVendors(),
        projects: listAllProjects(),
        budgetItems: listAllBudgetItems(),
        deferredLedgers: listDeferredLedgers(),
        rules: getRules(),
        includeUnconfirmed,
      })
    );
  });

  app.put('/api/summary/transfer-ref', requireAuth, (req: AuthedRequest, res) => {
    const { paymentCycleId, vendorKey, bankTag, transferRefNo } = req.body as {
      paymentCycleId: string;
      vendorKey: string;
      bankTag: string;
      transferRefNo: string;
    };
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO bank_transfer_refs (id, payment_cycle_id, branch, vendor_key, bank_tag, transfer_ref_no, updated_by, updated_at)
       VALUES (?, ?, 'SAITAMA', ?, ?, ?, ?, ?)
       ON CONFLICT(payment_cycle_id, branch, vendor_key)
       DO UPDATE SET bank_tag = excluded.bank_tag, transfer_ref_no = excluded.transfer_ref_no, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    ).run(
      crypto.randomUUID(),
      paymentCycleId,
      vendorKey,
      bankTag,
      transferRefNo || '',
      req.staffName!,
      now
    );
    recordAuditLog({
      entityType: 'BANK_TRANSFER_REF',
      entityId: `${paymentCycleId}:${vendorKey}`,
      action: 'UPDATE',
      afterData: { bankTag, transferRefNo },
      actorName: req.staffName!,
    });
    res.json({ ok: true });
  });

  app.post('/api/niigata-ledgers', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as {
      sourcePaymentCycleId: string;
      duePaymentCycleId: string;
      projectId: string;
      vendorId?: string | null;
      vendorName: string;
      deferredAmount: number;
    };
    if (!body.projectId || !body.duePaymentCycleId || !body.deferredAmount) {
      res.status(400).json({ error: '工事現場、期日支払回、未払い額は必須です。' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO niigata_deferred_ledgers (
        id, source_payment_cycle_id, due_payment_cycle_id, project_id,
        vendor_id, vendor_name, split_ratio, total_inc_tax,
        cash_amount, deferred_amount, is_settled
      ) VALUES (?, ?, ?, ?, ?, ?, '50/50', ?, 0, ?, 0)`
    ).run(
      id,
      body.sourcePaymentCycleId || body.duePaymentCycleId,
      body.duePaymentCycleId,
      body.projectId,
      body.vendorId ?? null,
      body.vendorName || '',
      Math.round(body.deferredAmount),
      Math.round(body.deferredAmount)
    );
    recordAuditLog({
      entityType: 'NIIGATA_DEFERRED_LEDGER',
      entityId: id,
      action: 'CREATE_PRIOR_BALANCE',
      afterData: body,
      actorName: req.staffName!,
    });
    res.json({ deferredLedgers: listDeferredLedgers() });
  });

  // Forecast endpoint
  app.get('/api/forecast/:projectId', requireAuth, (req, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const data = computeProjectForecast(req.params.projectId, paymentCycleId);
    if (!data) {
      res.status(404).json({ error: '工事現場が見つかりません。' });
      return;
    }
    res.json(data);
  });

  // Excel Exports
  app.get('/api/export/summary.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const includeUnconfirmed = req.query.includeUnconfirmed === 'true';
    const cycles = listAllPaymentCycles();
    const cycle = cycles.find((c) => c.id === paymentCycleId) ?? cycles[0];
    const invoices = listInvoices(paymentCycleId);
    const vendors = listAllVendors();
    const projects = listAllProjects();
    const rules = getRules();

    const refRows = db
      .prepare(
        'SELECT vendor_key, bank_tag, transfer_ref_no FROM bank_transfer_refs WHERE payment_cycle_id = ? AND branch = ?'
      )
      .all(paymentCycleId, 'SAITAMA') as { vendor_key: string; bank_tag: string; transfer_ref_no: string }[];
    const transferRefsMap = new Map(
      refRows.map((r) => [`${r.vendor_key}::${r.bank_tag}`, r.transfer_ref_no])
    );

    const saitama = computeSaitamaSummary({
      invoices,
      vendors,
      projects,
      rules,
      transferRefsMap,
      includeUnconfirmed,
    });
    const niigata = computeNiigataSummary({
      paymentCycleId,
      cycles,
      invoices,
      vendors,
      projects,
      budgetItems: listAllBudgetItems(),
      deferredLedgers: listDeferredLedgers(),
      rules,
      includeUnconfirmed,
    });

    const buf = await buildSummaryWorkbook({ cycle, saitama, niigata, rules });
    recordAuditLog({
      entityType: 'EXPORT',
      entityId: paymentCycleId,
      action: 'EXPORT_SUMMARY_EXCEL',
      actorName: req.staffName!,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`支払総括表_${cycle.closingDate}.xlsx`)}`
    );
    res.send(buf);
  });

  app.get('/api/export/aggregation.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const projectId = String(req.query.projectId || 'proj-wakui');
    const includeUnconfirmed = req.query.includeUnconfirmed === 'true';

    const cycles = listAllPaymentCycles();
    const cycle = cycles.find((c) => c.id === paymentCycleId) ?? cycles[0];
    const project = listAllProjects().find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ error: '工事現場が見つかりません。' });
      return;
    }

    const buf = await buildProjectAggregationWorkbook({
      cycle,
      project,
      invoices: listInvoices(paymentCycleId),
      vendors: listAllVendors(),
      budgetItems: listAllBudgetItems(projectId),
      rules: getRules(),
      includeUnconfirmed,
    });
    recordAuditLog({
      entityType: 'EXPORT',
      entityId: projectId,
      action: 'EXPORT_AGGREGATION_EXCEL',
      actorName: req.staffName!,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`支払分集計表_${project.projectName}_${cycle.closingDate}.xlsx`)}`
    );
    res.send(buf);
  });

  app.get('/api/export/forecast.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const projectId = String(req.query.projectId || 'proj-wakui');
    const forecast = computeProjectForecast(projectId, paymentCycleId);
    if (!forecast) {
      res.status(404).json({ error: '物件が見つかりません。' });
      return;
    }
    const buf = await buildProjectForecastWorkbook({
      project: forecast.project,
      cycle: forecast.cycle,
      forecastRows: forecast.rows,
    });
    recordAuditLog({
      entityType: 'EXPORT',
      entityId: projectId,
      action: 'EXPORT_FORECAST_EXCEL',
      actorName: req.staffName!,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`支払予測表_${forecast.project.projectName}.xlsx`)}`
    );
    res.send(buf);
  });

  app.get('/api/export/bank-confirm.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    const paymentCycleId = String(req.query.paymentCycleId || 'cycle-2026-12');
    const includeUnconfirmed = req.query.includeUnconfirmed === 'true';
    const cycles = listAllPaymentCycles();
    const cycle = cycles.find((c) => c.id === paymentCycleId) ?? cycles[0];
    const invoices = listInvoices(paymentCycleId);
    const vendors = listAllVendors();
    const projects = listAllProjects();
    const rules = getRules();

    const refRows = db
      .prepare(
        'SELECT vendor_key, bank_tag, transfer_ref_no FROM bank_transfer_refs WHERE payment_cycle_id = ? AND branch = ?'
      )
      .all(paymentCycleId, 'SAITAMA') as { vendor_key: string; bank_tag: string; transfer_ref_no: string }[];
    const transferRefsMap = new Map(
      refRows.map((r) => [`${r.vendor_key}::${r.bank_tag}`, r.transfer_ref_no])
    );

    const saitama = computeSaitamaSummary({
      invoices,
      vendors,
      projects,
      rules,
      transferRefsMap,
      includeUnconfirmed,
    });
    const buf = await buildBankConfirmWorkbook({
      cycle,
      vendorRows: saitama.vendorRows,
      rules,
    });
    recordAuditLog({
      entityType: 'EXPORT',
      entityId: paymentCycleId,
      action: 'EXPORT_BANK_CONFIRM_EXCEL',
      actorName: req.staffName!,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`銀行別振込確認表_${cycle.closingDate}.xlsx`)}`
    );
    res.send(buf);
  });

  app.get('/api/audit-logs', requireAuth, (req, res) => {
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType : undefined;
    const entityId = typeof req.query.entityId === 'string' ? req.query.entityId : undefined;
    res.json({ logs: listAuditLogs(entityType, entityId) });
  });

  app.get('/api/backup/export', requireAuth, (req: AuthedRequest, res) => {
    const snapshot = {
      exportedAt: new Date().toISOString(),
      exportedBy: req.staffName,
      cycles: listAllPaymentCycles(),
      projects: listAllProjects(),
      vendors: listAllVendors(),
      budgetItems: listAllBudgetItems(),
      rules: getRules(),
      invoices: listInvoices(),
      deferredLedgers: listDeferredLedgers(),
      auditLogs: listAuditLogs(),
    };
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`丸山建設経理データバックアップ_${new Date().toISOString().slice(0, 10)}.json`)}`
    );
    res.send(JSON.stringify(snapshot, null, 2));
  });

  // Vite / Static middleware
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Maruyama Accounting Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
