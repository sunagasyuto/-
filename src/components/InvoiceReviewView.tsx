import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Unlock,
  Plus,
  Trash2,
  Save,
  Code2,
  AlertCircle,
} from 'lucide-react';
import type { BudgetItem, Invoice, InvoiceLine, Project, Vendor } from '../types/domain';
import { apiFetch, branchLabel, formatYen, statusLabel } from '../lib/api';
import { PdfViewer } from './PdfViewer';

interface InvoiceReviewViewProps {
  invoices: Invoice[];
  selectedInvoiceId: string | null;
  projects: Project[];
  vendors: Vendor[];
  budgetItems: BudgetItem[];
  onSelectInvoice: (id: string | null) => void;
  onInvoiceUpdated: (invoice: Invoice) => void;
  onInvoiceDeleted: (id: string) => void;
  onVendorQuickCreated: (vendors: Vendor[]) => void;
}

export function InvoiceReviewView({
  invoices,
  selectedInvoiceId,
  projects,
  vendors,
  budgetItems,
  onSelectInvoice,
  onInvoiceUpdated,
  onInvoiceDeleted,
  onVendorQuickCreated,
}: InvoiceReviewViewProps) {
  const selected = invoices.find((i) => i.id === selectedInvoiceId) ?? invoices[0] ?? null;

  const [draft, setDraft] = useState<Invoice | null>(selected);
  const [editReason, setEditReason] = useState('');
  const [unconfirmReason, setUnconfirmReason] = useState('');
  const [showUnconfirmBox, setShowUnconfirmBox] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showRawAi, setShowRawAi] = useState(false);
  const [ignoreDupOnConfirm, setIgnoreDupOnConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setDraft(selected ? JSON.parse(JSON.stringify(selected)) : null);
    setEditReason('');
    setUnconfirmReason('');
    setShowUnconfirmBox(false);
    setShowDeleteConfirm(false);
    setIgnoreDupOnConfirm(false);
    setFeedback(null);
  }, [selected?.id, selected?.updatedAt]);

  if (!draft) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
        <p className="text-sm text-slate-600">確認対象の請求書がありません。PDFを取り込んでください。</p>
      </div>
    );
  }

  const isLocked = draft.accountingStatus === 'CONFIRMED';
  const lines = draft.lines || [];
  const activeLines = lines.filter((l) => !l.isExcluded);
  const linesClaimedSum = activeLines.reduce((s, l) => s + Number(l.claimedAmountExTax || 0), 0);
  const linesAssessedSum = activeLines.reduce((s, l) => s + Number(l.assessedAmountExTax || 0), 0);
  const computedTotal = Number(draft.subtotalExTax || 0) + Number(draft.tax8 || 0) + Number(draft.tax10 || 0);
  const isSubtotalMatch = lines.length === 0 || linesClaimedSum === Number(draft.subtotalExTax || 0);
  const isTotalMatch = computedTotal === Number(draft.totalIncTax || 0);

  function updateLine(idx: number, patch: Partial<InvoiceLine>) {
    if (!draft) return;
    const nextLines = [...(draft.lines || [])];
    const current = { ...nextLines[idx], ...patch };
    if (patch.assessedAmountExTax !== undefined || patch.taxRate !== undefined) {
      current.taxIncludedAmount = Math.round(
        Number(current.assessedAmountExTax || 0) * (1 + Number(current.taxRate || 0.1))
      );
    }
    if (patch.projectId !== undefined) {
      const p = projects.find((pr) => pr.id === patch.projectId);
      if (p) {
        current.projectNameRaw = p.projectName;
        if (p.defaultBranch !== 'MIXED') {
          current.contractBranch = p.defaultBranch;
        }
      }
    }
    if (patch.budgetItemId !== undefined && patch.budgetItemId) {
      const b = budgetItems.find((bi) => bi.id === patch.budgetItemId);
      if (b) {
        current.contractBranch = b.contractBranch;
        if (!current.workCategory) current.workCategory = b.costCategory;
      }
    }
    nextLines[idx] = current;
    setDraft({ ...draft, lines: nextLines });
  }

  function addLine() {
    if (!draft) return;
    const newLine: InvoiceLine = {
      id: '',
      invoiceId: draft.id,
      lineOrder: lines.length,
      projectId: null,
      projectNameRaw: '',
      budgetItemId: null,
      orderNo: '',
      workCategory: '',
      description: '',
      contractBranch: draft.branch,
      claimedAmountExTax: 0,
      assessedAmountExTax: 0,
      taxRate: 0.1,
      taxIncludedAmount: 0,
      previousPaidAmount: 0,
      progressAmount: 0,
      remainingAmountExTax: 0,
      serialNo: '',
      isExcluded: false,
      exclusionReason: '',
    };
    setDraft({ ...draft, lines: [...lines, newLine] });
  }

  function removeLine(idx: number) {
    if (!draft) return;
    setDraft({ ...draft, lines: lines.filter((_, i) => i !== idx) });
  }

  async function handleSaveChanges() {
    if (!draft) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payload = isLocked
        ? {
            externalApprovalMemo: draft.externalApprovalMemo,
            externalDirectorCheckDate: draft.externalDirectorCheckDate,
            externalPresidentCheckDate: draft.externalPresidentCheckDate,
            editReason: editReason || '社外承認メモ更新',
          }
        : {
            branch: draft.branch,
            formatType: draft.formatType,
            pageRotation: draft.pageRotation,
            recipientName: draft.recipientName,
            invoiceDate: draft.invoiceDate,
            closingType: draft.closingType,
            paymentMethod: draft.paymentMethod,
            paymentMethodNote: draft.paymentMethodNote,
            vendorId: draft.vendorId,
            vendorNameRaw: draft.vendorNameRaw,
            invoiceRegNo: draft.invoiceRegNo,
            subtotalExTax: Number(draft.subtotalExTax || 0),
            tax8: Number(draft.tax8 || 0),
            tax10: Number(draft.tax10 || 0),
            totalIncTax: Number(draft.totalIncTax || 0),
            externalApprovalMemo: draft.externalApprovalMemo,
            externalDirectorCheckDate: draft.externalDirectorCheckDate,
            externalPresidentCheckDate: draft.externalPresidentCheckDate,
            lines: draft.lines,
            editReason: editReason || '経理確認による編集',
          };

      const res = await apiFetch<{ invoice: Invoice }>(`/api/invoices/${draft.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      onInvoiceUpdated(res.invoice);
      setFeedback({ type: 'ok', text: '変更内容と監査履歴を保存しました。' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '保存エラー' });
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirm() {
    if (!draft) return;
    setSaving(true);
    setFeedback(null);
    try {
      // Save latest draft first, then confirm
      const saved = await apiFetch<{ invoice: Invoice }>(`/api/invoices/${draft.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          branch: draft.branch,
          formatType: draft.formatType,
          pageRotation: draft.pageRotation,
          recipientName: draft.recipientName,
          invoiceDate: draft.invoiceDate,
          closingType: draft.closingType,
          paymentMethod: draft.paymentMethod,
          paymentMethodNote: draft.paymentMethodNote,
          vendorId: draft.vendorId,
          vendorNameRaw: draft.vendorNameRaw,
          invoiceRegNo: draft.invoiceRegNo,
          subtotalExTax: Number(draft.subtotalExTax || 0),
          tax8: Number(draft.tax8 || 0),
          tax10: Number(draft.tax10 || 0),
          totalIncTax: Number(draft.totalIncTax || 0),
          externalApprovalMemo: draft.externalApprovalMemo,
          externalDirectorCheckDate: draft.externalDirectorCheckDate,
          externalPresidentCheckDate: draft.externalPresidentCheckDate,
          lines: draft.lines,
          editReason: editReason || '確定前保存',
        }),
      });
      onInvoiceUpdated(saved.invoice);

      const confirmed = await apiFetch<{ invoice: Invoice }>(
        `/api/invoices/${draft.id}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({ forceIgnoreDuplicate: ignoreDupOnConfirm }),
        }
      );
      onInvoiceUpdated(confirmed.invoice);
      setFeedback({ type: 'ok', text: '経理確定を完了し、支払管理データへ反映しました。' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '確定エラー' });
    } finally {
      setSaving(false);
    }
  }

  async function handleUnconfirm() {
    if (!draft) return;
    if (!unconfirmReason.trim()) {
      setFeedback({ type: 'err', text: '確定解除の理由を入力してください。' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ invoice: Invoice }>(`/api/invoices/${draft.id}/unconfirm`, {
        method: 'POST',
        body: JSON.stringify({ reason: unconfirmReason.trim() }),
      });
      onInvoiceUpdated(res.invoice);
      setShowUnconfirmBox(false);
      setFeedback({ type: 'ok', text: '確定を解除しました。修正後に再度確定してください。' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '確定解除エラー' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!draft) return;
    setSaving(true);
    try {
      await apiFetch(`/api/invoices/${draft.id}`, { method: 'DELETE' });
      onInvoiceDeleted(draft.id);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '削除エラー' });
      setSaving(false);
    }
  }

  async function handleQuickCreateVendor() {
    if (!draft || !draft.vendorNameRaw.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ vendors: Vendor[] }>('/api/vendors', {
        method: 'POST',
        body: JSON.stringify({
          name: draft.vendorNameRaw.trim(),
          invoiceRegNo: draft.invoiceRegNo.trim(),
          bankTag: 'S',
        }),
      });
      onVendorQuickCreated(res.vendors);
      const created = res.vendors.find((v) => v.name === draft.vendorNameRaw.trim());
      if (created) {
        setDraft({ ...draft, vendorId: created.id });
      }
      setFeedback({ type: 'ok', text: `取引先「${draft.vendorNameRaw.trim()}」をマスタ登録しました。` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'マスタ登録エラー' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Invoice Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">請求書選択:</label>
          <select
            value={draft.id}
            onChange={(e) => onSelectInvoice(e.target.value)}
            className="text-sm font-medium border border-slate-300 rounded-md px-2.5 py-1.5 bg-white max-w-md"
          >
            {invoices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                [{statusLabel(inv.accountingStatus)}] {inv.vendorNameRaw || inv.fileName} (
                {formatYen(inv.totalIncTax)})
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            {branchLabel(draft.branch)} · {draft.fileName}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRawAi((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700 whitespace-nowrap"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{showRawAi ? 'AI生データを隠す' : 'AI生抽出JSON'}</span>
          </button>
          {!isLocked && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-red-200 text-red-700 rounded-md hover:bg-red-50 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>削除</span>
            </button>
          )}
        </div>
      </div>

      {showDeleteConfirm && !isLocked && (
        <div className="flex items-center justify-between gap-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-900">
          <span>この請求書と抽出明細を削除してもよろしいですか？</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(false)}
              className="px-3 py-1 text-xs font-medium bg-white border border-slate-300 rounded-md"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving}
              className="px-3 py-1 text-xs font-semibold bg-red-700 text-white rounded-md hover:bg-red-800"
            >
              削除を実行
            </button>
          </div>
        </div>
      )}

      {showRawAi && (
        <div className="bg-slate-900 text-slate-100 rounded-lg p-4 text-xs font-mono overflow-auto max-h-60">
          <pre>{JSON.stringify(draft.rawAiExtraction, null, 2)}</pre>
        </div>
      )}

      {/* 2-Pane Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Pane: PDF Viewer */}
        <div className="lg:col-span-5 h-[760px]">
          <PdfViewer
            invoiceId={draft.id}
            rotation={draft.pageRotation}
            onRotationChange={(deg) => setDraft({ ...draft, pageRotation: deg })}
          />
        </div>

        {/* Right Pane: Structured Form & Deterministic Check */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Status & Lock Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2 text-xs">
              {isLocked ? (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <Lock className="w-3.5 h-3.5" />
                  <span>経理確定済（確定者: {draft.confirmedBy}）</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{statusLabel(draft.accountingStatus)} · 編集中</span>
                </span>
              )}
            </div>

            {isLocked && (
              <button
                type="button"
                onClick={() => setShowUnconfirmBox((v) => !v)}
                className="text-xs font-semibold text-slate-700 underline hover:text-slate-900"
              >
                確定解除して修正する
              </button>
            )}
          </div>

          {showUnconfirmBox && isLocked && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p className="text-xs font-semibold text-amber-900">確定解除の理由（監査ログに必須記録）</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={unconfirmReason}
                  onChange={(e) => setUnconfirmReason(e.target.value)}
                  placeholder="例：査定金額の修正のため"
                  className="flex-1 text-xs border border-amber-300 rounded px-2.5 py-1.5 bg-white"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleUnconfirm}
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-700 text-white rounded hover:bg-amber-800 whitespace-nowrap"
                >
                  解除実行
                </button>
              </div>
            </div>
          )}

          {/* Deterministic Warnings */}
          {draft.validationWarnings.length > 0 && (
            <div className="space-y-1.5">
              {draft.validationWarnings.map((w, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                    w.severity === 'ERROR'
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : w.severity === 'WARNING'
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold mr-1.5">
                      [{w.severity === 'ERROR' ? 'エラー' : w.severity === 'WARNING' ? '要確認' : '情報'}]
                    </span>
                    <span>{w.message}</span>
                  </div>
                </div>
              ))}
              {draft.validationWarnings.some((w) => w.code === 'DUP_PDF_HASH') && !isLocked && (
                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={ignoreDupOnConfirm}
                    onChange={(e) => setIgnoreDupOnConfirm(e.target.checked)}
                  />
                  <span>同一PDF重複警告を確認済み（再登録・別支払回として確定を許可する）</span>
                </label>
              )}
            </div>
          )}

          {/* Header Metadata Form */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">拠点区分（処理ルール）</label>
              <select
                disabled={isLocked}
                value={draft.branch}
                onChange={(e) =>
                  setDraft({ ...draft, branch: e.target.value as 'SAITAMA' | 'NIIGATA' })
                }
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
              >
                <option value="SAITAMA">埼玉丸山建設（㈱埼玉丸山工務所宛）</option>
                <option value="NIIGATA">新潟丸山建設（㈱丸山工務所宛）</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">請求書あて名（AI読取）</label>
              <input
                type="text"
                disabled={isLocked}
                value={draft.recipientName}
                onChange={(e) => setDraft({ ...draft, recipientName: e.target.value })}
                placeholder="㈱埼玉丸山工務所 / ㈱丸山工務所"
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">支払方法</label>
              <select
                disabled={isLocked}
                value={draft.paymentMethod}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    paymentMethod: e.target.value as Invoice['paymentMethod'],
                  })
                }
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
              >
                <option value="BANK_TRANSFER">銀行振込（通常支払対象）</option>
                <option value="DIRECT_DEBIT">口座引落（振込・FB除外）</option>
                <option value="EXCLUDED">対象外（管理・別支払）</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">締日条件</label>
              <select
                disabled={isLocked}
                value={draft.closingType}
                onChange={(e) =>
                  setDraft({ ...draft, closingType: e.target.value as Invoice['closingType'] })
                }
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
              >
                <option value="5TH">5日締・7日必着</option>
                <option value="20TH">20日締・23日必着</option>
                <option value="OTHER">その他</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">取引先マスタ紐付け</label>
                {!draft.vendorId && !isLocked && draft.vendorNameRaw && (
                  <button
                    type="button"
                    onClick={handleQuickCreateVendor}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    +「{draft.vendorNameRaw}」をマスタ新規登録
                  </button>
                )}
              </div>
              <select
                disabled={isLocked}
                value={draft.vendorId || ''}
                onChange={(e) => setDraft({ ...draft, vendorId: e.target.value || null })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
              >
                <option value="">（未紐付け：AI読取名「{draft.vendorNameRaw}」）</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.bankTag})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">請求日</label>
              <input
                type="text"
                disabled={isLocked}
                value={draft.invoiceDate}
                onChange={(e) => setDraft({ ...draft, invoiceDate: e.target.value })}
                placeholder="YYYY-MM-DD"
                className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">インボイス登録番号</label>
              <input
                type="text"
                disabled={isLocked}
                value={draft.invoiceRegNo}
                onChange={(e) => setDraft({ ...draft, invoiceRegNo: e.target.value })}
                placeholder="T5010401190459"
                className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5 disabled:bg-slate-100"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                宛先 / 支払条件メモ（AI抽出）
              </label>
              <input
                type="text"
                disabled={isLocked}
                value={draft.paymentMethodNote}
                onChange={(e) => setDraft({ ...draft, paymentMethodNote: e.target.value })}
                placeholder="例：11/13 口座引落"
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 disabled:bg-slate-100"
              />
            </div>
          </div>

          {/* Amounts & Deterministic Verification Bar */}
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">小計(税抜)</label>
                <input
                  type="number"
                  disabled={isLocked}
                  value={draft.subtotalExTax}
                  onChange={(e) => setDraft({ ...draft, subtotalExTax: Number(e.target.value) })}
                  className="w-full font-mono-num text-right border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
                />
                {draft.handwrittenSubtotalExTax !== null && (
                  <p className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                    手書き※: {formatYen(draft.handwrittenSubtotalExTax)}
                  </p>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">消費税(10%)</label>
                <input
                  type="number"
                  disabled={isLocked}
                  value={draft.tax10}
                  onChange={(e) => setDraft({ ...draft, tax10: Number(e.target.value) })}
                  className="w-full font-mono-num text-right border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">消費税(8%)</label>
                <input
                  type="number"
                  disabled={isLocked}
                  value={draft.tax8}
                  onChange={(e) => setDraft({ ...draft, tax8: Number(e.target.value) })}
                  className="w-full font-mono-num text-right border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">税込請求合計</label>
                <input
                  type="number"
                  disabled={isLocked}
                  value={draft.totalIncTax}
                  onChange={(e) => setDraft({ ...draft, totalIncTax: Number(e.target.value) })}
                  className="w-full font-mono-num text-right font-bold border border-slate-300 rounded px-2.5 py-1.5 bg-white disabled:bg-slate-100"
                />
                {draft.handwrittenTotalIncTax !== null && (
                  <p className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                    手書き※: {formatYen(draft.handwrittenTotalIncTax)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
              <div className="flex flex-wrap items-center gap-4 font-mono-num">
                <span className={isSubtotalMatch ? 'text-emerald-700' : 'text-red-700 font-semibold'}>
                  明細請求計: {formatYen(linesClaimedSum)}（{isSubtotalMatch ? '小計一致' : '小計不一致'}）
                </span>
                <span className="text-slate-700">査定計(税抜): {formatYen(linesAssessedSum)}</span>
                <span className={isTotalMatch ? 'text-emerald-700' : 'text-red-700 font-semibold'}>
                  検算税込: {formatYen(computedTotal)}（{isTotalMatch ? '一致' : '不一致'}）
                </span>
              </div>
            </div>
          </div>

          {/* Line Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800">
                工事現場別請求明細（1現場内で埼玉・新潟契約を明細単位で分離可能）
              </h3>
              {!isLocked && (
                <button
                  type="button"
                  onClick={addLine}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded bg-white hover:bg-slate-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>明細追加</span>
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {lines.map((line, idx) => {
                const projectBudgets = line.projectId
                  ? budgetItems.filter((b) => b.projectId === line.projectId)
                  : [];
                return (
                  <div
                    key={line.id || idx}
                    className="border border-slate-200 rounded-lg p-3 bg-white space-y-2 text-xs"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                      <div className="md:col-span-4">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          工事現場紐付け（読取: {line.projectNameRaw || '未記載'}）
                        </label>
                        <select
                          disabled={isLocked}
                          value={line.projectId || ''}
                          onChange={(e) =>
                            updateLine(idx, { projectId: e.target.value || null, budgetItemId: null })
                          }
                          className="w-full border border-slate-300 rounded px-2 py-1 bg-white disabled:bg-slate-100"
                        >
                          <option value="">（未紐付け）</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.projectName}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-3">
                        <label className="block text-[11px] text-slate-500 mb-0.5">契約拠点区分</label>
                        <select
                          disabled={isLocked}
                          value={line.contractBranch}
                          onChange={(e) =>
                            updateLine(idx, {
                              contractBranch: e.target.value as 'SAITAMA' | 'NIIGATA',
                            })
                          }
                          className="w-full border border-slate-300 rounded px-2 py-1 bg-white disabled:bg-slate-100"
                        >
                          <option value="SAITAMA">埼玉契約（別途埼玉含）</option>
                          <option value="NIIGATA">新潟契約</option>
                        </select>
                      </div>

                      <div className="md:col-span-5">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          支払予測表（予算・取極）紐付け
                        </label>
                        <select
                          disabled={isLocked || !line.projectId}
                          value={line.budgetItemId || ''}
                          onChange={(e) =>
                            updateLine(idx, { budgetItemId: e.target.value || null })
                          }
                          className="w-full border border-slate-300 rounded px-2 py-1 bg-white disabled:bg-slate-100"
                        >
                          <option value="">（取極台帳未紐付け）</option>
                          {projectBudgets.map((b) => (
                            <option key={b.id} value={b.id}>
                              [{b.costCode}] {b.costCategory} - {b.vendorName || b.itemName} (
                              {b.contractBranch === 'SAITAMA' ? '埼玉' : '新潟'})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-12 gap-2 items-end">
                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 mb-0.5">注文番号</label>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={line.orderNo}
                          onChange={(e) => updateLine(idx, { orderNo: e.target.value })}
                          className="w-full font-mono-num border border-slate-300 rounded px-2 py-1 disabled:bg-slate-100"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="block text-[11px] text-slate-500 mb-0.5">工種・摘要</label>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={line.workCategory || line.description}
                          onChange={(e) =>
                            updateLine(idx, { workCategory: e.target.value, description: e.target.value })
                          }
                          className="w-full border border-slate-300 rounded px-2 py-1 disabled:bg-slate-100"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 mb-0.5">請求額(税抜)</label>
                        <input
                          type="number"
                          disabled={isLocked}
                          value={line.claimedAmountExTax}
                          onChange={(e) =>
                            updateLine(idx, { claimedAmountExTax: Number(e.target.value) })
                          }
                          className="w-full font-mono-num text-right border border-slate-300 rounded px-2 py-1 disabled:bg-slate-100"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 mb-0.5">査定決定額(税抜)</label>
                        <input
                          type="number"
                          disabled={isLocked}
                          value={line.assessedAmountExTax}
                          onChange={(e) =>
                            updateLine(idx, { assessedAmountExTax: Number(e.target.value) })
                          }
                          className="w-full font-mono-num text-right font-semibold border border-slate-300 rounded px-2 py-1 disabled:bg-slate-100"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 mb-0.5">税込額</label>
                        <input
                          type="number"
                          disabled={isLocked}
                          value={line.taxIncludedAmount}
                          onChange={(e) =>
                            updateLine(idx, { taxIncludedAmount: Number(e.target.value) })
                          }
                          className="w-full font-mono-num text-right border border-slate-300 rounded px-2 py-1 disabled:bg-slate-100"
                        />
                      </div>
                      <div className="md:col-span-1 flex justify-end">
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            className="p-1.5 text-slate-400 hover:text-red-600"
                            title="明細削除"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <label className="inline-flex items-center gap-1.5 text-slate-700">
                        <input
                          type="checkbox"
                          disabled={isLocked}
                          checked={line.isExcluded}
                          onChange={(e) => updateLine(idx, { isExcluded: e.target.checked })}
                        />
                        <span>支払対象外にする（立替・別処理）</span>
                      </label>
                      {line.isExcluded && (
                        <input
                          type="text"
                          disabled={isLocked}
                          value={line.exclusionReason}
                          onChange={(e) => updateLine(idx, { exclusionReason: e.target.value })}
                          placeholder="除外理由（例：管理にて支払、臨時支払対応済）"
                          className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* External Approval Memo (outside app workflow tracking) */}
          <div className="border-t border-slate-200 pt-4 space-y-2 text-xs">
            <p className="font-bold text-slate-800">
              社外承認・回覧記録メモ（常務・社長確認の追跡用／確定後も追記可能）
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">常務確認日</label>
                <input
                  type="date"
                  value={draft.externalDirectorCheckDate}
                  onChange={(e) =>
                    setDraft({ ...draft, externalDirectorCheckDate: e.target.value })
                  }
                  className="w-full font-mono-num border border-slate-300 rounded px-2 py-1.5"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">社長確認日</label>
                <input
                  type="date"
                  value={draft.externalPresidentCheckDate}
                  onChange={(e) =>
                    setDraft({ ...draft, externalPresidentCheckDate: e.target.value })
                  }
                  className="w-full font-mono-num border border-slate-300 rounded px-2 py-1.5"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">修正理由（任意）</label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="監査ログに残すメモ"
                  className="w-full border border-slate-300 rounded px-2 py-1.5"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={draft.externalApprovalMemo}
              onChange={(e) => setDraft({ ...draft, externalApprovalMemo: e.target.value })}
              placeholder="紙回覧での指示コメント、押印確認、新潟予測表コピー保管メモなど"
              className="w-full border border-slate-300 rounded px-2.5 py-1.5"
            />
          </div>

          {/* Action Footer */}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveChanges}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isLocked ? '承認記録メモを保存' : '修正内容を保存'}</span>
            </button>

            {!isLocked && (
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirm}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>経理確定して支払表へ反映</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
