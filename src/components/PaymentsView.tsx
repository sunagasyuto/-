import React, { useEffect, useState } from 'react';
import {
  Download,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Info,
  Building2,
} from 'lucide-react';
import type {
  AppRules,
  BankTag,
  NiigataAllocationRow,
  NiigataRemittanceProjectRow,
  PaymentCycle,
  Project,
  ProjectReconRow,
  SaitamaVendorSummaryRow,
} from '../types/domain';
import { apiFetch, downloadAuthorizedFile, formatYen } from '../lib/api';

interface SaitamaSummaryResponse {
  vendorRows: SaitamaVendorSummaryRow[];
  projectRecons: ProjectReconRow[];
  bankTotals: Record<
    BankTag,
    { bankName: string; count: number; gross: number; fee: number; net: number }
  >;
  totalGross: number;
  totalFee: number;
  totalNet: number;
}

interface NiigataSummaryResponse {
  allocationRows: NiigataAllocationRow[];
  remittanceProjectRows: NiigataRemittanceProjectRow[];
  projectRecons: ProjectReconRow[];
  totalMaturingDeferred: number;
  totalCurrentCash: number;
  totalRemittance: number;
  totalNewDeferred: number;
  totalSafetyMutualAid: number;
}

interface PaymentsViewProps {
  cycle: PaymentCycle | undefined;
  cycles: PaymentCycle[];
  projects: Project[];
  rules: AppRules;
  initialTab?: 'SAITAMA' | 'NIIGATA';
  onGoSettings: () => void;
}

export function PaymentsView({
  cycle,
  cycles,
  projects,
  rules,
  initialTab = 'SAITAMA',
  onGoSettings,
}: PaymentsViewProps) {
  const [activeTab, setActiveTab] = useState<'SAITAMA' | 'NIIGATA'>(initialTab);
  const [includeUnconfirmed, setIncludeUnconfirmed] = useState(true);
  const [saitama, setSaitama] = useState<SaitamaSummaryResponse | null>(null);
  const [niigata, setNiigata] = useState<NiigataSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refEdits, setRefEdits] = useState<Record<string, string>>({});
  const [showPriorForm, setShowPriorForm] = useState(false);
  const [priorEntry, setPriorEntry] = useState({
    sourcePaymentCycleId: cycles[0]?.id || '',
    duePaymentCycleId: cycle?.id || '',
    projectId: projects[0]?.id || '',
    vendorName: '',
    deferredAmount: 0,
  });

  async function loadSummaries() {
    if (!cycle) return;
    setLoading(true);
    setError('');
    try {
      const qs = `paymentCycleId=${encodeURIComponent(cycle.id)}&includeUnconfirmed=${includeUnconfirmed}`;
      const [sRes, nRes] = await Promise.all([
        apiFetch<SaitamaSummaryResponse>(`/api/summary/saitama?${qs}`),
        apiFetch<NiigataSummaryResponse>(`/api/summary/niigata?${qs}`),
      ]);
      setSaitama(sRes);
      setNiigata(nRes);
      const refs: Record<string, string> = {};
      for (const r of sRes.vendorRows) {
        const key = `${r.vendorId || 'RAW'}::${r.effectiveBankTag}`;
        refs[key] = r.transferRefNo;
      }
      setRefEdits(refs);
    } catch (err) {
      setError(err instanceof Error ? err.message : '集計データの取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSummaries();
  }, [cycle?.id, includeUnconfirmed]);

  async function saveTransferRef(row: SaitamaVendorSummaryRow) {
    if (!cycle) return;
    const vendorKey = row.vendorId || `RAW:${row.vendorName}`;
    const refKey = `${row.vendorId || 'RAW'}::${row.effectiveBankTag}`;
    try {
      await apiFetch('/api/summary/transfer-ref', {
        method: 'PUT',
        body: JSON.stringify({
          paymentCycleId: cycle.id,
          vendorKey,
          bankTag: row.effectiveBankTag,
          transferRefNo: refEdits[refKey] || '',
        }),
      });
      await loadSummaries();
    } catch (err) {
      setError(err instanceof Error ? err.message : '振込番号の保存に失敗しました');
    }
  }

  async function handleAddPriorLedger(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/niigata-ledgers', {
        method: 'POST',
        body: JSON.stringify({
          ...priorEntry,
          duePaymentCycleId: priorEntry.duePaymentCycleId || cycle?.id,
        }),
      });
      setShowPriorForm(false);
      await loadSummaries();
    } catch (err) {
      setError(err instanceof Error ? err.message : '過去未払い残高の登録エラー');
    }
  }

  return (
    <div className="space-y-5">
      {/* Control & Export Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('SAITAMA')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'SAITAMA'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              埼玉丸山建設（総括表・銀行振込）
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('NIIGATA')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'NIIGATA'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              新潟丸山建設（支払内訳・送金額）
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeUnconfirmed}
              onChange={(e) => setIncludeUnconfirmed(e.target.checked)}
            />
            <span>未確定データも集計プレビューに含める</span>
          </label>
        </div>

        {cycle && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadAuthorizedFile(
                  `/api/export/summary.xlsx?paymentCycleId=${encodeURIComponent(cycle.id)}&includeUnconfirmed=${includeUnconfirmed}`,
                  `支払総括表_${cycle.closingDate}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>支払総括表 Excel（埼玉・新潟）</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadAuthorizedFile(
                  `/api/export/bank-confirm.xlsx?paymentCycleId=${encodeURIComponent(cycle.id)}&includeUnconfirmed=${includeUnconfirmed}`,
                  `銀行別振込確認表_${cycle.closingDate}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>銀行別振込確認表 Excel</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading && <div className="text-sm text-slate-500 p-6">集計データを計算中...</div>}

      {/* SAITAMA VIEW */}
      {!loading && activeTab === 'SAITAMA' && saitama && (
        <div className="space-y-5">
          {/* Bank 4-column Strip */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {(['S', 'A', 'B', 'M'] as BankTag[]).map((tag) => {
              const bt = saitama.bankTotals[tag];
              return (
                <div key={tag} className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-semibold text-slate-700">
                      [{tag}] {bt.bankName}
                    </span>
                    <span className="font-mono-num">{bt.count}件</span>
                  </div>
                  <p className="mt-1.5 text-xl font-bold font-mono-num text-slate-900">
                    {formatYen(bt.net)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 font-mono-num">
                    決定額 {formatYen(bt.gross)} · 手数料 {formatYen(bt.fee)}
                  </p>
                </div>
              );
            })}
          </div>

          {/* FB Spec Notice */}
          <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <div className="flex items-start gap-2.5">
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-slate-600" />
              <div>
                <p className="font-semibold text-slate-900">
                  銀行別FBデータ生成・事前検証について
                </p>
                <p className="mt-0.5 text-slate-600">
                  全銀FBファイル出力は各銀行（S/A/B/M）の仕様書・サンプル確認後に有効化する設計です。現在は口座コード桁数・カナ名義等の事前検証およびWebバンキング確認用Excel出力が利用できます。
                </p>
              </div>
            </div>
            {!rules.rulesConfirmedByUser && (
              <button
                type="button"
                onClick={onGoSettings}
                className="px-3 py-1.5 font-semibold border border-slate-300 bg-white rounded-md hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                手数料ルールを設定
              </button>
            )}
          </div>

          {/* Saitama Vendor Remittance Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                埼玉支払総括表（業者別 送金決定額・手数料・FB事前検証）
              </h3>
              <span className="text-xs font-mono-num font-semibold text-slate-800">
                差引送金合計: {formatYen(saitama.totalNet)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">業者名</th>
                    <th className="px-3 py-2.5 font-semibold">銀行区分</th>
                    <th className="px-3 py-2.5 font-semibold text-right">査定後(税抜)</th>
                    <th className="px-3 py-2.5 font-semibold text-right">送金決定額(税込)</th>
                    <th className="px-3 py-2.5 font-semibold text-right">振込手数料</th>
                    <th className="px-3 py-2.5 font-semibold text-right">差引送金額</th>
                    <th className="px-3 py-2.5 font-semibold">振込番号（PCA控用）</th>
                    <th className="px-3 py-2.5 font-semibold">FB事前検証</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {saitama.vendorRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        該当する埼玉側の銀行振込明細がありません（口座引落案件は自動除外されます）。
                      </td>
                    </tr>
                  ) : (
                    saitama.vendorRows.map((r, i) => {
                      const refKey = `${r.vendorId || 'RAW'}::${r.effectiveBankTag}`;
                      return (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-medium text-slate-900">
                            {r.vendorName}
                            <span className="ml-1.5 text-[11px] text-slate-400">
                              ({r.lineCount}明細)
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                            {r.bankLabel}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num">
                            {formatYen(r.assessedExTax)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num">
                            {formatYen(r.grossIncTax)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num">
                            {formatYen(r.transferFee)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-bold text-slate-900">
                            {formatYen(r.netRemittance)}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={refEdits[refKey] ?? ''}
                                onChange={(e) =>
                                  setRefEdits({ ...refEdits, [refKey]: e.target.value })
                                }
                                placeholder="振込後に入力"
                                className="w-28 font-mono-num border border-slate-300 rounded px-2 py-1 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => saveTransferRef(r)}
                                className="px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white hover:bg-slate-100"
                              >
                                保存
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            {r.fbReady ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>FB出力可</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-700">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>{r.fbIssues.join(' / ')}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Saitama Project Reconciliation */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                【埼玉支払分】工事現場明細支払一覧（突合検証）
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">工事現場名</th>
                    <th className="px-4 py-2.5 font-semibold text-right">明細税込合計</th>
                    <th className="px-4 py-2.5 font-semibold text-right">総括表税込額</th>
                    <th className="px-4 py-2.5 font-semibold text-right">差異</th>
                    <th className="px-4 py-2.5 font-semibold">突合判定</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {saitama.projectRecons.map((p, idx) => (
                    <tr key={idx}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{p.projectName}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">
                        {formatYen(p.lineTotalIncTax)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num">
                        {formatYen(p.summaryTotalIncTax)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{p.diff}</td>
                      <td className="px-4 py-2.5 font-semibold text-emerald-700">{p.statusText}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* NIIGATA VIEW */}
      {!loading && activeTab === 'NIIGATA' && niigata && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">3ヶ月前未払い期日分</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(niigata.totalMaturingDeferred)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">当月請求現金分</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(niigata.totalCurrentCash)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">埼玉丸山よりの送金額計</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(niigata.totalRemittance)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">当月新規未払い繰延分</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(niigata.totalNewDeferred)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">安全互助会費(参考0.1%)</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(niigata.totalSafetyMutualAid)}
              </p>
            </div>
          </div>

          {/* Remittance Schedule Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  埼玉丸山よりの送金額（期日到来未払い分＋当月現金分・未払い残高推移）
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  過去3ヶ月分の未払い繰延がある場合は「過去未払い残高を追加」から初期登録できます
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPriorForm((v) => !v)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>過去未払い残高を追加</span>
              </button>
            </div>

            {showPriorForm && (
              <form
                onSubmit={handleAddPriorLedger}
                className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-3 text-xs items-end"
              >
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">工事現場</label>
                  <select
                    value={priorEntry.projectId}
                    onChange={(e) => setPriorEntry({ ...priorEntry, projectId: e.target.value })}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.projectName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">決済予定支払回</label>
                  <select
                    value={priorEntry.duePaymentCycleId}
                    onChange={(e) =>
                      setPriorEntry({ ...priorEntry, duePaymentCycleId: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                  >
                    {cycles.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">備考・業者名</label>
                  <input
                    type="text"
                    value={priorEntry.vendorName}
                    onChange={(e) => setPriorEntry({ ...priorEntry, vendorName: e.target.value })}
                    placeholder="例：9/11振出繰越分"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">未払い額(円)</label>
                  <input
                    type="number"
                    value={priorEntry.deferredAmount}
                    onChange={(e) =>
                      setPriorEntry({ ...priorEntry, deferredAmount: Number(e.target.value) })
                    }
                    className="w-full font-mono-num border border-slate-300 rounded px-2 py-1.5 bg-white"
                    required
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-slate-900 text-white font-semibold rounded"
                  >
                    登録
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPriorForm(false)}
                    className="px-3 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    閉じる
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">工事現場名</th>
                    <th className="px-3 py-2.5 font-semibold text-right">期日到来未払い分</th>
                    <th className="px-3 py-2.5 font-semibold text-right">当月請求現金分</th>
                    <th className="px-3 py-2.5 font-semibold text-right">合計振込額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">翌1ヶ月残</th>
                    <th className="px-3 py-2.5 font-semibold text-right">翌2ヶ月残</th>
                    <th className="px-3 py-2.5 font-semibold text-right">翌3ヶ月(当月)</th>
                    <th className="px-3 py-2.5 font-semibold text-right">未払い残高計</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {niigata.remittanceProjectRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        新潟側の当月請求および未払い繰延残高はまだありません。
                      </td>
                    </tr>
                  ) : (
                    niigata.remittanceProjectRows.map((r, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-medium text-slate-900">{r.projectName}</td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.maturingDeferredAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.currentCashAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-bold text-slate-900">
                          {formatYen(r.totalRemittanceAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-600">
                          {formatYen(r.upcomingMonth1Amount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-600">
                          {formatYen(r.upcomingMonth2Amount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-600">
                          {formatYen(r.upcomingMonth3Amount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-semibold">
                          {formatYen(r.totalDeferredBalance)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Allocation Details Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-slate-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                支払内訳明細（現金分・未払い[旧手形]分 按分計算結果）
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">業者名</th>
                    <th className="px-3 py-2.5 font-semibold">工事現場名</th>
                    <th className="px-3 py-2.5 font-semibold">工種</th>
                    <th className="px-3 py-2.5 font-semibold">割合</th>
                    <th className="px-3 py-2.5 font-semibold text-right">税込請求額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">当月現金分</th>
                    <th className="px-3 py-2.5 font-semibold text-right">未払い繰延分</th>
                    <th className="px-3 py-2.5 font-semibold text-right">注文金額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">安全互助会費(参考)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {niigata.allocationRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        新潟契約の請求明細はまだありません。
                      </td>
                    </tr>
                  ) : (
                    niigata.allocationRows.map((r) => (
                      <tr key={r.lineId} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-medium text-slate-900">{r.vendorName}</td>
                        <td className="px-3 py-2.5">{r.projectName}</td>
                        <td className="px-3 py-2.5 text-slate-600">{r.workCategory || '—'}</td>
                        <td className="px-3 py-2.5 font-mono-num">{r.splitRatio}</td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-semibold">
                          {formatYen(r.taxIncludedAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.cashAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.deferredAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-600">
                          {formatYen(r.orderAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-600">
                          {formatYen(r.safetyMutualAidFee)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
