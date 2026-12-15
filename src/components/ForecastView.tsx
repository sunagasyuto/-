import React, { useEffect, useState } from 'react';
import { Download, Plus, Trash2, AlertCircle } from 'lucide-react';
import type { BudgetItem, PaymentCycle, Project, Vendor } from '../types/domain';
import { apiFetch, downloadAuthorizedFile, formatYen } from '../lib/api';

interface ForecastResponse {
  project: Project;
  cycle: PaymentCycle;
  rows: (BudgetItem & {
    priorAmount: number;
    currentAmount: number;
    cumulativeAmount: number;
    predictedAmount: number;
    diffFromBudget: number;
  })[];
  unlinkedLines: {
    invoiceId: string;
    vendorName: string;
    contractBranch: string;
    workCategory: string;
    amountExTax: number;
  }[];
  summary: {
    contractAmountExTax: number;
    totalExecution: number;
    totalPredicted: number;
    totalCurrent: number;
    totalCumulative: number;
    expectedGrossProfit: number;
    expectedProfitRate: number;
  };
}

interface ForecastViewProps {
  cycle: PaymentCycle | undefined;
  projects: Project[];
  vendors: Vendor[];
  onBudgetChanged: (items: BudgetItem[]) => void;
}

export function ForecastView({ cycle, projects, vendors, onBudgetChanged }: ForecastViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState(projects[0]?.id || 'proj-wakui');
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const [newItem, setNewItem] = useState({
    costCode: '0100',
    costCategory: '共通仮設工事',
    itemName: '',
    executionBudget: 0,
    contractBranch: 'SAITAMA' as 'SAITAMA' | 'NIIGATA',
    vendorId: '',
    contractAmount: 0,
    contractDate: '',
    exclusionType: 'NONE' as BudgetItem['exclusionType'],
    exclusionNote: '',
  });

  async function loadForecast() {
    if (!selectedProjectId || !cycle) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ForecastResponse>(
        `/api/forecast/${selectedProjectId}?paymentCycleId=${encodeURIComponent(cycle.id)}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '予測表の取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadForecast();
  }, [selectedProjectId, cycle?.id]);

  async function handleAddBudgetItem(e: React.FormEvent) {
    e.preventDefault();
    const vendor = vendors.find((v) => v.id === newItem.vendorId);
    try {
      const res = await apiFetch<{ budgetItems: BudgetItem[] }>('/api/budget-items', {
        method: 'POST',
        body: JSON.stringify({
          ...newItem,
          projectId: selectedProjectId,
          vendorId: vendor?.id ?? null,
          vendorName: vendor?.name ?? '',
        }),
      });
      onBudgetChanged(res.budgetItems);
      setShowAddForm(false);
      await loadForecast();
    } catch (err) {
      setError(err instanceof Error ? err.message : '追加エラー');
    }
  }

  async function handleDeleteItem(id: string) {
    try {
      const res = await apiFetch<{ budgetItems: BudgetItem[] }>(`/api/budget-items/${id}`, {
        method: 'DELETE',
      });
      onBudgetChanged(res.budgetItems);
      await loadForecast();
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除エラー');
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">対象工事現場:</label>
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="text-sm font-medium border border-slate-300 rounded-md px-3 py-1.5 bg-white"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>予算・取極行を追加</span>
          </button>
          {cycle && (
            <>
              <button
                type="button"
                onClick={() =>
                  downloadAuthorizedFile(
                    `/api/export/aggregation.xlsx?paymentCycleId=${encodeURIComponent(cycle.id)}&projectId=${encodeURIComponent(selectedProjectId)}&includeUnconfirmed=true`,
                    `支払分集計表.xlsx`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>支払分集計表 Excel</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadAuthorizedFile(
                    `/api/export/forecast.xlsx?paymentCycleId=${encodeURIComponent(cycle.id)}&projectId=${encodeURIComponent(selectedProjectId)}`,
                    `支払予測表.xlsx`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>支払予測表 Excel</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleAddBudgetItem}
          className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-2 md:grid-cols-5 gap-3 text-xs"
        >
          <div>
            <label className="block font-semibold text-slate-700 mb-1">工種コード</label>
            <input
              type="text"
              value={newItem.costCode}
              onChange={(e) => setNewItem({ ...newItem, costCode: e.target.value })}
              className="w-full font-mono-num border border-slate-300 rounded px-2 py-1.5"
              required
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">工種名</label>
            <input
              type="text"
              value={newItem.costCategory}
              onChange={(e) => setNewItem({ ...newItem, costCategory: e.target.value })}
              className="w-full border border-slate-300 rounded px-2 py-1.5"
              required
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">内訳内容</label>
            <input
              type="text"
              value={newItem.itemName}
              onChange={(e) => setNewItem({ ...newItem, itemName: e.target.value })}
              className="w-full border border-slate-300 rounded px-2 py-1.5"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">契約拠点</label>
            <select
              value={newItem.contractBranch}
              onChange={(e) =>
                setNewItem({ ...newItem, contractBranch: e.target.value as 'SAITAMA' | 'NIIGATA' })
              }
              className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
            >
              <option value="SAITAMA">埼玉契約</option>
              <option value="NIIGATA">新潟契約</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">契約業者</label>
            <select
              value={newItem.vendorId}
              onChange={(e) => setNewItem({ ...newItem, vendorId: e.target.value })}
              className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
            >
              <option value="">（未指定）</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">実行金額(税抜)</label>
            <input
              type="number"
              value={newItem.executionBudget}
              onChange={(e) => setNewItem({ ...newItem, executionBudget: Number(e.target.value) })}
              className="w-full font-mono-num border border-slate-300 rounded px-2 py-1.5"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">取極金額(税抜)</label>
            <input
              type="number"
              value={newItem.contractAmount}
              onChange={(e) => setNewItem({ ...newItem, contractAmount: Number(e.target.value) })}
              className="w-full font-mono-num border border-slate-300 rounded px-2 py-1.5"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">除外区分</label>
            <select
              value={newItem.exclusionType}
              onChange={(e) =>
                setNewItem({
                  ...newItem,
                  exclusionType: e.target.value as BudgetItem['exclusionType'],
                })
              }
              className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
            >
              <option value="NONE">通常支払</option>
              <option value="ADVANCE_PAYMENT">立替金（算出除外）</option>
              <option value="COMPANY_PAID">会社支払（算出除外）</option>
              <option value="DIRECT_DEBIT">口座引落（振込除外）</option>
            </select>
          </div>
          <div className="md:col-span-2 flex items-end gap-2">
            <button
              type="submit"
              className="px-4 py-1.5 bg-slate-900 text-white font-semibold rounded hover:bg-slate-800"
            >
              登録する
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 border border-slate-300 rounded"
            >
              閉じる
            </button>
          </div>
        </form>
      )}

      {loading && <div className="text-sm text-slate-500 p-6">読み込み中...</div>}

      {data && !loading && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">請負金額(税抜)</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(data.summary.contractAmountExTax)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">実行予算合計</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(data.summary.totalExecution)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">当月確定請求計</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(data.summary.totalCurrent)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">予測支払額 合計</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(data.summary.totalPredicted)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">予想粗利額 / 粗利率</p>
              <p className="mt-1 text-lg font-bold font-mono-num text-slate-900">
                {formatYen(data.summary.expectedGrossProfit)}{' '}
                <span className="text-xs font-normal text-slate-500">
                  ({data.summary.expectedProfitRate}%)
                </span>
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                支払予測表（工種別 実行予算・契約拠点・支払進捗）
              </h3>
              <span className="text-xs text-slate-500">{data.project.location}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">№</th>
                    <th className="px-3 py-2.5 font-semibold">工種 / 内容</th>
                    <th className="px-3 py-2.5 font-semibold">契約</th>
                    <th className="px-3 py-2.5 font-semibold">業者名</th>
                    <th className="px-3 py-2.5 font-semibold text-right">実行金額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">取極金額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">前月迄</th>
                    <th className="px-3 py-2.5 font-semibold text-right">今月請求</th>
                    <th className="px-3 py-2.5 font-semibold text-right">累計金額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">実行との差額</th>
                    <th className="px-3 py-2.5 font-semibold text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.rows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                        この物件の予算・取極台帳データはまだ登録されていません。
                      </td>
                    </tr>
                  ) : (
                    data.rows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono-num text-slate-600">{r.costCode}</td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900">{r.costCategory}</p>
                          <p className="text-[11px] text-slate-500">
                            {r.itemName}
                            {r.exclusionType !== 'NONE' && ` (${r.exclusionNote || r.exclusionType})`}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                          {r.contractBranch === 'SAITAMA' ? '埼玉' : '新潟'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-800">{r.vendorName || '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.executionBudget)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.contractAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.priorAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                          {formatYen(r.currentAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num">
                          {formatYen(r.cumulativeAmount)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono-num font-semibold ${
                            r.diffFromBudget < 0 ? 'text-red-700' : 'text-slate-800'
                          }`}
                        >
                          {formatYen(r.diffFromBudget)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(r.id)}
                            className="p-1 text-slate-400 hover:text-red-600"
                            title="削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
