import React, { useEffect, useState } from 'react';
import { Download, Plus, Save, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';
import type {
  AppRules,
  AuditLog,
  BankTag,
  BudgetItem,
  PaymentCycle,
  Project,
  Vendor,
} from '../types/domain';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';

interface MasterSettingsViewProps {
  cycles: PaymentCycle[];
  projects: Project[];
  vendors: Vendor[];
  rules: AppRules;
  onCyclesChanged: (cycles: PaymentCycle[]) => void;
  onProjectsChanged: (projects: Project[]) => void;
  onVendorsChanged: (vendors: Vendor[]) => void;
  onBudgetItemsChanged: (items: BudgetItem[]) => void;
  onRefreshInvoices: () => Promise<void>;
  onRulesChanged: (rules: AppRules) => void;
}

export function MasterSettingsView({
  cycles,
  projects,
  vendors,
  rules,
  onCyclesChanged,
  onProjectsChanged,
  onVendorsChanged,
  onBudgetItemsChanged,
  onRefreshInvoices,
  onRulesChanged,
}: MasterSettingsViewProps) {
  const [tab, setTab] = useState<'VENDORS' | 'PROJECTS' | 'RULES' | 'AUDIT'>('VENDORS');
  const [rulesDraft, setRulesDraft] = useState<AppRules>(rules);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [confirmDeleteCycleId, setConfirmDeleteCycleId] = useState<string | null>(null);

  // Quick new vendor state
  const [newVendor, setNewVendor] = useState<Partial<Vendor>>({
    name: '',
    invoiceRegNo: '',
    bankTag: 'S',
    bankCode: '0009',
    bankName: '三井住友銀行',
    branchCode: '',
    accountType: '1',
    accountNumber: '',
    accountHolderKana: '',
    feePayer: 'VENDOR',
    niigataSplitRatio: '50/50',
  });

  // Quick new project (工事現場) state
  const [newProject, setNewProject] = useState<Partial<Project>>({
    projectName: '',
    location: '',
    contractAmountExTax: 0,
    defaultBranch: 'SAITAMA',
  });

  // Quick new cycle state
  const [newCycle, setNewCycle] = useState({
    fiscalTerm: 43,
    label: '',
    closingDate: '',
    paymentDate: '',
  });

  useEffect(() => {
    setRulesDraft(rules);
  }, [rules]);

  useEffect(() => {
    if (tab === 'AUDIT') {
      apiFetch<{ logs: AuditLog[] }>('/api/audit-logs')
        .then((res) => setAuditLogs(res.logs))
        .catch(() => {});
    }
  }, [tab]);

  async function handleSaveVendor(v: Vendor) {
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ vendors: Vendor[] }>(`/api/vendors/${v.id}`, {
        method: 'PUT',
        body: JSON.stringify(v),
      });
      onVendorsChanged(res.vendors);
      setMsg(`取引先「${v.name}」を更新しました。`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '更新エラー');
    }
  }

  async function handleCreateVendor(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ vendors: Vendor[] }>('/api/vendors', {
        method: 'POST',
        body: JSON.stringify(newVendor),
      });
      onVendorsChanged(res.vendors);
      setNewVendor({
        name: '',
        invoiceRegNo: '',
        bankTag: 'S',
        bankCode: '0009',
        bankName: '三井住友銀行',
        branchCode: '',
        accountType: '1',
        accountNumber: '',
        accountHolderKana: '',
        feePayer: 'VENDOR',
        niigataSplitRatio: '50/50',
      });
      setMsg('取引先を新規登録しました。');
    } catch (e) {
      setErr(e instanceof Error ? e.message : '登録エラー');
    }
  }

  async function handleDeleteVendor(v: Vendor) {
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ vendors: Vendor[]; budgetItems: BudgetItem[] }>(
        `/api/vendors/${v.id}`,
        { method: 'DELETE' }
      );
      onVendorsChanged(res.vendors);
      onBudgetItemsChanged(res.budgetItems);
      await onRefreshInvoices();
      setMsg(`取引先「${v.name}」を削除しました。`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '削除エラー');
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ projects: Project[] }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(newProject),
      });
      onProjectsChanged(res.projects);
      setNewProject({
        projectName: '',
        location: '',
        contractAmountExTax: 0,
        defaultBranch: 'SAITAMA',
      });
      setMsg('工事現場を新規登録しました。');
    } catch (e) {
      setErr(e instanceof Error ? e.message : '登録エラー');
    }
  }

  async function handleSaveProject(p: Project) {
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ projects: Project[] }>(`/api/projects/${p.id}`, {
        method: 'PUT',
        body: JSON.stringify(p),
      });
      onProjectsChanged(res.projects);
      setMsg(`工事現場「${p.projectName}」を更新しました。`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '更新エラー');
    }
  }

  async function handleDeleteProject(p: Project) {
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ projects: Project[]; budgetItems: BudgetItem[] }>(
        `/api/projects/${p.id}`,
        { method: 'DELETE' }
      );
      onProjectsChanged(res.projects);
      onBudgetItemsChanged(res.budgetItems);
      await onRefreshInvoices();
      setMsg(`工事現場「${p.projectName}」を削除しました。`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '削除エラー');
    }
  }

  async function handleCreateCycle(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ cycles: PaymentCycle[] }>('/api/cycles', {
        method: 'POST',
        body: JSON.stringify(newCycle),
      });
      onCyclesChanged(res.cycles);
      setNewCycle({ fiscalTerm: 43, label: '', closingDate: '', paymentDate: '' });
      setMsg('新しい支払回を作成しました。');
    } catch (e) {
      setErr(e instanceof Error ? e.message : '支払回作成エラー');
    }
  }

  async function handleDeleteCycle(c: PaymentCycle) {
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ cycles: PaymentCycle[] }>(`/api/cycles/${c.id}`, {
        method: 'DELETE',
      });
      onCyclesChanged(res.cycles);
      setConfirmDeleteCycleId(null);
      setMsg(`支払回「${c.label}」を削除しました。`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '削除エラー');
    }
  }

  async function handleSaveRules(markConfirmed: boolean) {
    setMsg('');
    setErr('');
    try {
      const payload = { ...rulesDraft, rulesConfirmedByUser: markConfirmed };
      const res = await apiFetch<{ rules: AppRules }>('/api/rules', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      onRulesChanged(res.rules);
      setMsg('銀行手数料・新潟按分ルールを保存しました。');
    } catch (e) {
      setErr(e instanceof Error ? e.message : '設定保存エラー');
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-100 rounded-lg gap-1">
          {(
            [
              { id: 'VENDORS', label: '取引先・口座マスタ' },
              { id: 'PROJECTS', label: '工事現場・支払回マスタ' },
              { id: 'RULES', label: '手数料・新潟按分ルール' },
              { id: 'AUDIT', label: '監査履歴・バックアップ' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() =>
            downloadAuthorizedFile('/api/backup/export', '丸山建設経理バックアップ.json')
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-md hover:bg-slate-50 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>全データJSONバックアップ</span>
        </button>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* VENDORS TAB */}
      {tab === 'VENDORS' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateVendor}
            className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs items-end"
          >
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">取引先正式名称</label>
              <input
                type="text"
                value={newVendor.name || ''}
                onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })}
                placeholder="株式会社〇〇"
                className="w-full border border-slate-300 rounded px-2 py-1.5"
                required
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">銀行区分</label>
              <select
                value={newVendor.bankTag}
                onChange={(e) =>
                  setNewVendor({ ...newVendor, bankTag: e.target.value as BankTag })
                }
                className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
              >
                <option value="S">S: 三井住友銀行</option>
                <option value="A">A: 埼玉りそな銀行</option>
                <option value="B">B: 武蔵野銀行</option>
                <option value="M">M: 三菱UFJ銀行</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">新潟按分</label>
              <select
                value={newVendor.niigataSplitRatio}
                onChange={(e) =>
                  setNewVendor({
                    ...newVendor,
                    niigataSplitRatio: e.target.value as Vendor['niigataSplitRatio'],
                  })
                }
                className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
              >
                <option value="50/50">50/50</option>
                <option value="80/20">80/20</option>
                <option value="100/0">100/0</option>
              </select>
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-slate-900 text-white font-semibold rounded hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>取引先追加</span>
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">業者名</th>
                  <th className="px-3 py-2.5 font-semibold">登録番号</th>
                  <th className="px-3 py-2.5 font-semibold">銀行区分</th>
                  <th className="px-3 py-2.5 font-semibold">銀行/支店/口座7桁</th>
                  <th className="px-3 py-2.5 font-semibold">受取人カナ</th>
                  <th className="px-3 py-2.5 font-semibold">手数料</th>
                  <th className="px-3 py-2.5 font-semibold">新潟割合</th>
                  <th className="px-3 py-2.5 font-semibold text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {vendors.map((v) => (
                  <VendorRow
                    key={v.id}
                    vendor={v}
                    onSave={handleSaveVendor}
                    onDelete={handleDeleteVendor}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PROJECTS (工事現場マスタ) & CYCLES TAB */}
      {tab === 'PROJECTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">工事現場マスタ</h3>
            <form onSubmit={handleCreateProject} className="grid grid-cols-2 gap-2.5 text-xs">
              <input
                type="text"
                placeholder="工事現場名 (例: ○○様邸新築工事)"
                value={newProject.projectName || ''}
                onChange={(e) => setNewProject({ ...newProject, projectName: e.target.value })}
                className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5"
                required
              />
              <select
                value={newProject.defaultBranch}
                onChange={(e) =>
                  setNewProject({
                    ...newProject,
                    defaultBranch: e.target.value as Project['defaultBranch'],
                  })
                }
                className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
              >
                <option value="SAITAMA">埼玉中心</option>
                <option value="NIIGATA">新潟中心</option>
                <option value="MIXED">埼玉・新潟混在</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-slate-900 text-white font-semibold rounded hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>工事現場を追加</span>
              </button>
            </form>
            <div className="divide-y divide-slate-200 border-t border-slate-200">
              {projects.length === 0 ? (
                <p className="py-4 text-xs text-slate-500 text-center">工事現場が登録されていません。</p>
              ) : (
                projects.map((p) => (
                  <ProjectRow
                    key={p.id}
                    project={p}
                    onSave={handleSaveProject}
                    onDelete={handleDeleteProject}
                  />
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">支払回（締・支払スケジュール）</h3>
            <form onSubmit={handleCreateCycle} className="grid grid-cols-2 gap-2.5 text-xs">
              <input
                type="text"
                placeholder="表示名 (例: 2027年1月5日締・2月11日支払)"
                value={newCycle.label}
                onChange={(e) => setNewCycle({ ...newCycle, label: e.target.value })}
                className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5"
                required
              />
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">締日</label>
                <input
                  type="date"
                  value={newCycle.closingDate}
                  onChange={(e) => setNewCycle({ ...newCycle, closingDate: e.target.value })}
                  className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">支払日</label>
                <input
                  type="date"
                  value={newCycle.paymentDate}
                  onChange={(e) => setNewCycle({ ...newCycle, paymentDate: e.target.value })}
                  className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5"
                  required
                />
              </div>
              <button
                type="submit"
                className="col-span-2 px-3 py-1.5 bg-slate-900 text-white font-semibold rounded hover:bg-slate-800"
              >
                支払回を追加
              </button>
            </form>
            <div className="divide-y divide-slate-200 border-t border-slate-200">
              {cycles.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900">{c.label}</span>
                    <span className="font-mono-num text-slate-500 ml-2">第{c.fiscalTerm}期</span>
                  </div>
                  <div className="shrink-0">
                    {confirmDeleteCycleId === c.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteCycle(c)}
                          className="px-2 py-1 text-[11px] font-semibold bg-red-600 text-white rounded hover:bg-red-700"
                        >
                          削除確定
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCycleId(null)}
                          className="px-2 py-1 text-[11px] border border-slate-300 rounded bg-white hover:bg-slate-50"
                        >
                          戻す
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCycleId(c.id)}
                        className="p-1 text-slate-400 hover:text-red-600 rounded"
                        title="支払回を削除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* RULES TAB */}
      {tab === 'RULES' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              銀行別振込手数料・3万円未満振替ルール（S/A/B/M）
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              銀行資料の確認状況に応じて実務の手数料・振替条件を設定してください（初期値は未確定のため0円に設定されています）。
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-semibold">区分</th>
                  <th className="px-3 py-2 font-semibold">銀行名</th>
                  <th className="px-3 py-2 font-semibold">他行宛(3万円未満)</th>
                  <th className="px-3 py-2 font-semibold">他行宛(3万円以上)</th>
                  <th className="px-3 py-2 font-semibold">3万未満時はS(三井住友)へ振替</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(['S', 'A', 'B', 'M'] as BankTag[]).map((tag) => {
                  const rule = rulesDraft.bankFeeRules[tag];
                  return (
                    <tr key={tag}>
                      <td className="px-3 py-2.5 font-mono-num font-bold">{tag}</td>
                      <td className="px-3 py-2.5 font-medium">{rule.bankName}</td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          value={rule.otherBankUnder30k}
                          onChange={(e) =>
                            setRulesDraft({
                              ...rulesDraft,
                              bankFeeRules: {
                                ...rulesDraft.bankFeeRules,
                                [tag]: { ...rule, otherBankUnder30k: Number(e.target.value) },
                              },
                            })
                          }
                          className="w-28 font-mono-num border border-slate-300 rounded px-2 py-1"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          value={rule.otherBankOver30k}
                          onChange={(e) =>
                            setRulesDraft({
                              ...rulesDraft,
                              bankFeeRules: {
                                ...rulesDraft.bankFeeRules,
                                [tag]: { ...rule, otherBankOver30k: Number(e.target.value) },
                              },
                            })
                          }
                          className="w-28 font-mono-num border border-slate-300 rounded px-2 py-1"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            disabled={tag === 'S'}
                            checked={rule.fallbackToSUnder30k}
                            onChange={(e) =>
                              setRulesDraft({
                                ...rulesDraft,
                                bankFeeRules: {
                                  ...rulesDraft.bankFeeRules,
                                  [tag]: { ...rule, fallbackToSUnder30k: e.target.checked },
                                },
                              })
                            }
                          />
                          <span>{tag === 'S' ? '—' : '3万未満はSを使用'}</span>
                        </label>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-slate-200 pt-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                新潟 未払い分（旧手形）丸め単位（円）
              </label>
              <input
                type="number"
                value={rulesDraft.niigataDeferredUnit}
                onChange={(e) =>
                  setRulesDraft({ ...rulesDraft, niigataDeferredUnit: Number(e.target.value) })
                }
                className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                全額現金払いとする下限税込額（0＝制限なし）
              </label>
              <input
                type="number"
                value={rulesDraft.niigataMinAmountForDeferred}
                onChange={(e) =>
                  setRulesDraft({
                    ...rulesDraft,
                    niigataMinAmountForDeferred: Number(e.target.value),
                  })
                }
                className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                未払い繰延サイト（ヶ月後）
              </label>
              <input
                type="number"
                value={rulesDraft.niigataDeferredMonths}
                onChange={(e) =>
                  setRulesDraft({ ...rulesDraft, niigataDeferredMonths: Number(e.target.value) })
                }
                className="w-full font-mono-num border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => handleSaveRules(false)}
              className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              暫定設定として保存
            </button>
            <button
              type="button"
              onClick={() => handleSaveRules(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              <Save className="w-3.5 h-3.5" />
              <span>ルール確定として保存</span>
            </button>
          </div>
        </div>
      )}

      {/* AUDIT TAB */}
      {tab === 'AUDIT' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              監査ログ（AI抽出・手動修正・確定・Excel出力履歴）
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">日時</th>
                  <th className="px-3 py-2.5 font-semibold">担当者</th>
                  <th className="px-3 py-2.5 font-semibold">対象</th>
                  <th className="px-3 py-2.5 font-semibold">操作</th>
                  <th className="px-3 py-2.5 font-semibold">理由・詳細</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono-num text-slate-600 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('ja-JP')}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                      {log.actorName}
                    </td>
                    <td className="px-3 py-2 font-mono-num text-slate-600">{log.entityType}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800">{log.action}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {log.reason || (log.afterData ? JSON.stringify(log.afterData) : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectRow({
  project,
  onSave,
  onDelete,
}: {
  project: Project;
  onSave: (p: Project) => void;
  onDelete: (p: Project) => void;
}) {
  const [p, setP] = useState<Project>(project);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setP(project);
    setConfirmDelete(false);
  }, [project]);

  const branchLabels: Record<Project['defaultBranch'], string> = {
    SAITAMA: '埼玉中心',
    NIIGATA: '新潟中心',
    MIXED: '埼玉・新潟混在',
  };

  return (
    <div className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex-1 min-w-[160px]">
        <input
          type="text"
          value={p.projectName}
          onChange={(e) => setP({ ...p, projectName: e.target.value })}
          className="w-full font-semibold text-slate-900 border border-slate-200 rounded px-2 py-1 focus:border-slate-400"
        />
      </div>
      <select
        value={p.defaultBranch}
        onChange={(e) => setP({ ...p, defaultBranch: e.target.value as Project['defaultBranch'] })}
        className="border border-slate-200 rounded px-2 py-1 bg-white text-slate-700"
        title={branchLabels[p.defaultBranch]}
      >
        <option value="SAITAMA">埼玉中心</option>
        <option value="NIIGATA">新潟中心</option>
        <option value="MIXED">埼玉・新潟混在</option>
      </select>
      <div className="inline-flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onSave(p)}
          className="px-2 py-1 text-[11px] font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 whitespace-nowrap"
        >
          保存
        </button>
        {confirmDelete ? (
          <>
            <button
              type="button"
              onClick={() => onDelete(project)}
              className="px-2 py-1 text-[11px] font-semibold bg-red-600 text-white rounded hover:bg-red-700 whitespace-nowrap"
            >
              削除確定
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="px-2 py-1 text-[11px] border border-slate-300 rounded bg-white hover:bg-slate-50 whitespace-nowrap"
            >
              戻す
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="p-1 text-slate-400 hover:text-red-600 rounded"
            title="工事現場を削除"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

function VendorRow({
  vendor,
  onSave,
  onDelete,
}: {
  vendor: Vendor;
  onSave: (v: Vendor) => void;
  onDelete: (v: Vendor) => void;
}) {
  const [v, setV] = useState<Vendor>(vendor);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setV(vendor);
    setConfirmDelete(false);
  }, [vendor]);

  return (
    <tr className="hover:bg-slate-50">
      <td className="px-3 py-2 font-medium text-slate-900">
        <input
          type="text"
          value={v.name}
          onChange={(e) => setV({ ...v, name: e.target.value })}
          className="w-40 border border-slate-200 rounded px-1.5 py-1 font-medium text-slate-900"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="text"
          value={v.invoiceRegNo}
          onChange={(e) => setV({ ...v, invoiceRegNo: e.target.value })}
          placeholder="T+13桁"
          className="w-32 font-mono-num border border-slate-300 rounded px-1.5 py-1"
        />
      </td>
      <td className="px-3 py-2">
        <select
          value={v.bankTag}
          onChange={(e) => setV({ ...v, bankTag: e.target.value as BankTag })}
          className="border border-slate-300 rounded px-1.5 py-1 bg-white"
        >
          <option value="S">S:三井住友</option>
          <option value="A">A:埼玉りそな</option>
          <option value="B">B:武蔵野</option>
          <option value="M">M:三菱UFJ</option>
        </select>
      </td>
      <td className="px-3 py-2">
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={v.bankCode}
            onChange={(e) => setV({ ...v, bankCode: e.target.value })}
            placeholder="銀行4"
            maxLength={4}
            className="w-14 font-mono-num border border-slate-300 rounded px-1 py-1"
          />
          <input
            type="text"
            value={v.branchCode}
            onChange={(e) => setV({ ...v, branchCode: e.target.value })}
            placeholder="支店3"
            maxLength={3}
            className="w-12 font-mono-num border border-slate-300 rounded px-1 py-1"
          />
          <input
            type="text"
            value={v.accountNumber}
            onChange={(e) => setV({ ...v, accountNumber: e.target.value })}
            placeholder="口座7桁"
            maxLength={7}
            className="w-20 font-mono-num border border-slate-300 rounded px-1 py-1"
          />
        </div>
      </td>
      <td className="px-3 py-2">
        <input
          type="text"
          value={v.accountHolderKana}
          onChange={(e) => setV({ ...v, accountHolderKana: e.target.value })}
          className="w-28 font-mono-num border border-slate-300 rounded px-1.5 py-1"
        />
      </td>
      <td className="px-3 py-2">
        <select
          value={v.feePayer}
          onChange={(e) => setV({ ...v, feePayer: e.target.value as Vendor['feePayer'] })}
          className="border border-slate-300 rounded px-1.5 py-1 bg-white"
        >
          <option value="VENDOR">先方負担</option>
          <option value="COMPANY">当社負担</option>
        </select>
      </td>
      <td className="px-3 py-2">
        <select
          value={v.niigataSplitRatio}
          onChange={(e) =>
            setV({ ...v, niigataSplitRatio: e.target.value as Vendor['niigataSplitRatio'] })
          }
          className="border border-slate-300 rounded px-1.5 py-1 bg-white"
        >
          <option value="50/50">50/50</option>
          <option value="80/20">80/20</option>
          <option value="100/0">100/0</option>
        </select>
      </td>
      <td className="px-3 py-2 text-right whitespace-nowrap">
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSave(v)}
            className="px-2.5 py-1 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 whitespace-nowrap"
          >
            保存
          </button>
          {confirmDelete ? (
            <>
              <button
                type="button"
                onClick={() => onDelete(vendor)}
                className="px-2 py-1 text-[11px] font-semibold bg-red-600 text-white rounded hover:bg-red-700 whitespace-nowrap"
              >
                削除確定
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 text-[11px] border border-slate-300 rounded bg-white hover:bg-slate-50 whitespace-nowrap"
              >
                戻す
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="p-1.5 text-slate-400 hover:text-red-600 rounded"
              title="取引先を削除"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}
