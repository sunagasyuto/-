import React from 'react';
import { AlertTriangle, CheckCircle2, FileUp, ArrowRight, FileSpreadsheet } from 'lucide-react';
import type { AppRules, Invoice, PaymentCycle } from '../types/domain';
import { branchLabel, formatYen, statusLabel } from '../lib/api';

interface DashboardViewProps {
  cycle: PaymentCycle | undefined;
  invoices: Invoice[];
  rules: AppRules;
  branchFilter: 'ALL' | 'SAITAMA' | 'NIIGATA';
  onGoUpload: () => void;
  onSelectInvoice: (id: string) => void;
  onGoPayments: () => void;
  onGoSettings: () => void;
}

export function DashboardView({
  cycle,
  invoices,
  rules,
  branchFilter,
  onGoUpload,
  onSelectInvoice,
  onGoPayments,
  onGoSettings,
}: DashboardViewProps) {
  const filtered = invoices.filter((inv) =>
    branchFilter === 'ALL' ? true : inv.branch === branchFilter
  );

  const confirmed = filtered.filter((i) => i.accountingStatus === 'CONFIRMED');
  const needsFix = filtered.filter((i) => i.accountingStatus === 'NEEDS_FIX');
  const unconfirmed = filtered.filter((i) => i.accountingStatus === 'UNCONFIRMED');

  let saitamaTotalInc = 0;
  let niigataTotalInc = 0;
  for (const inv of filtered) {
    if (inv.paymentMethod === 'EXCLUDED') continue;
    for (const l of inv.lines || []) {
      if (l.isExcluded) continue;
      const amt = l.taxIncludedAmount || Math.round(l.assessedAmountExTax * (1 + l.taxRate));
      if (l.contractBranch === 'SAITAMA') saitamaTotalInc += amt;
      else niigataTotalInc += amt;
    }
  }

  return (
    <div className="space-y-6">
      {!rules.rulesConfirmedByUser && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">銀行振込手数料および新潟按分ルールは暫定設定です</p>
              <p className="text-xs text-amber-800 mt-0.5">
                未確定の銀行手数料やFB仕様を推測で固定しない設計となっています。「マスタ・ルール設定」から実務条件に合わせて設定できます。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoSettings}
            className="px-3 py-1.5 text-xs font-semibold bg-white border border-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap shrink-0"
          >
            ルール設定へ
          </button>
        </div>
      )}

      {/* KPI Grid - single clean row */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">対象支払回 · 登録請求書</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-num">
            {filtered.length} <span className="text-sm font-normal text-slate-500">件</span>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            確定 {confirmed.length} · 要確認 {needsFix.length} · 未確認 {unconfirmed.length}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">埼玉丸山建設 支払合計(税込)</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-num">
            {formatYen(saitamaTotalInc)}
          </p>
          <p className="mt-1 text-xs text-slate-500">埼玉契約明細の集計</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">新潟丸山建設 支払合計(税込)</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-num">
            {formatYen(niigataTotalInc)}
          </p>
          <p className="mt-1 text-xs text-slate-500">新潟契約明細の集計</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
          <div>
            <p className="text-xs text-slate-500">対象締・支払スケジュール</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {cycle?.label || '未選択'}
            </p>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onGoUpload}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>PDF取込</span>
            </button>
            <button
              type="button"
              onClick={onGoPayments}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>支払表</span>
            </button>
          </div>
        </div>
      </div>

      {/* Invoice Queue Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              当月請求書 処理一覧（確認・補正キュー）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              AI抽出とプログラム検算の結果を確認し、経理確定を行ってください
            </p>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-slate-600">
              この支払回にはまだ請求書PDFが登録されていません。
            </p>
            <button
              type="button"
              onClick={onGoUpload}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              <FileUp className="w-4 h-4" />
              <span>最初の請求書PDFを取り込む</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">拠点</th>
                  <th className="px-4 py-2.5 font-semibold">取引先</th>
                  <th className="px-4 py-2.5 font-semibold">請求日 / 支払方法</th>
                  <th className="px-4 py-2.5 font-semibold text-right">税込合計</th>
                  <th className="px-4 py-2.5 font-semibold">検算・警告</th>
                  <th className="px-4 py-2.5 font-semibold">状態</th>
                  <th className="px-4 py-2.5 font-semibold text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((inv) => {
                  const errorsCount = inv.validationWarnings.filter(
                    (w) => w.severity === 'ERROR'
                  ).length;
                  const warnsCount = inv.validationWarnings.filter(
                    (w) => w.severity === 'WARNING'
                  ).length;
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {branchLabel(inv.branch)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{inv.vendorNameRaw || '不明'}</p>
                        <p className="text-xs text-slate-500">
                          {inv.fileName} · {inv.formatType === 'STANDARD' ? '指定様式' : '独自様式'}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        <span className="font-mono-num">{inv.invoiceDate || '日付未抽出'}</span>
                        <span className="mx-1.5 text-slate-300">/</span>
                        <span>
                          {inv.paymentMethod === 'DIRECT_DEBIT'
                            ? '口座引落'
                            : inv.paymentMethod === 'EXCLUDED'
                              ? '対象外'
                              : '銀行振込'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        {formatYen(inv.totalIncTax)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {errorsCount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>エラー {errorsCount}件</span>
                          </span>
                        ) : warnsCount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>要確認 {warnsCount}件</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>検算OK</span>
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                        {inv.accountingStatus === 'CONFIRMED' ? (
                          <span className="text-emerald-700">
                            {statusLabel(inv.accountingStatus)}（{inv.confirmedBy}）
                          </span>
                        ) : inv.accountingStatus === 'NEEDS_FIX' ? (
                          <span className="text-amber-700">{statusLabel(inv.accountingStatus)}</span>
                        ) : (
                          <span className="text-slate-600">{statusLabel(inv.accountingStatus)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectInvoice(inv.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md bg-white text-slate-800 hover:bg-slate-50"
                        >
                          <span>確認画面</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
