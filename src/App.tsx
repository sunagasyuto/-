import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  FileUp,
  FileCheck2,
  TrendingUp,
  Landmark,
  Settings,
  LogOut,
} from 'lucide-react';
import type {
  AppRules,
  BudgetItem,
  Invoice,
  PaymentCycle,
  Project,
  Vendor,
} from './types/domain';
import { apiFetch, setAuthToken } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { UploadView } from './components/UploadView';
import { InvoiceReviewView } from './components/InvoiceReviewView';
import { ForecastView } from './components/ForecastView';
import { PaymentsView } from './components/PaymentsView';
import { MasterSettingsView } from './components/MasterSettingsView';

type NavTab = 'DASHBOARD' | 'UPLOAD' | 'REVIEW' | 'FORECAST' | 'PAYMENTS' | 'SETTINGS';

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    initialized: boolean;
    hasEnvPasscode: boolean;
    authenticated: boolean;
    staffName: string;
  }>({
    loaded: false,
    initialized: false,
    hasEnvPasscode: false,
    authenticated: false,
    staffName: '',
  });

  const [activeNav, setActiveNav] = useState<NavTab>('DASHBOARD');
  const [branchFilter, setBranchFilter] = useState<'ALL' | 'SAITAMA' | 'NIIGATA'>('ALL');
  const [selectedCycleId, setSelectedCycleId] = useState<string>('cycle-2026-12');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);

  const [cycles, setCycles] = useState<PaymentCycle[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [budgetItems, setBudgetItems] = useState<BudgetItem[]>([]);
  const [rules, setRules] = useState<AppRules | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [samplePdfAvailable, setSamplePdfAvailable] = useState(false);

  useEffect(() => {
    apiFetch<{ initialized: boolean; hasEnvPasscode: boolean }>('/api/auth/status')
      .then((res) => {
        setAuthStatus((prev) => ({
          ...prev,
          loaded: true,
          initialized: res.initialized,
          hasEnvPasscode: res.hasEnvPasscode,
        }));
      })
      .catch(() => {
        setAuthStatus((prev) => ({ ...prev, loaded: true }));
      });
  }, []);

  async function loadAllData(cycleId: string) {
    const boot = await apiFetch<{
      cycles: PaymentCycle[];
      projects: Project[];
      vendors: Vendor[];
      budgetItems: BudgetItem[];
      rules: AppRules;
      samplePdfAvailable: boolean;
    }>('/api/bootstrap');

    setCycles(boot.cycles);
    setProjects(boot.projects);
    setVendors(boot.vendors);
    setBudgetItems(boot.budgetItems);
    setRules(boot.rules);
    setSamplePdfAvailable(boot.samplePdfAvailable);

    const effectiveCycleId = boot.cycles.some((c) => c.id === cycleId)
      ? cycleId
      : boot.cycles[0]?.id || cycleId;
    setSelectedCycleId(effectiveCycleId);

    const invRes = await apiFetch<{ invoices: Invoice[] }>(
      `/api/invoices?paymentCycleId=${encodeURIComponent(effectiveCycleId)}`
    );
    setInvoices(invRes.invoices);
  }

  useEffect(() => {
    if (authStatus.authenticated) {
      loadAllData(selectedCycleId);
    }
  }, [authStatus.authenticated]);

  async function handleCycleChange(nextCycleId: string) {
    setSelectedCycleId(nextCycleId);
    setSelectedInvoiceId(null);
    const invRes = await apiFetch<{ invoices: Invoice[] }>(
      `/api/invoices?paymentCycleId=${encodeURIComponent(nextCycleId)}`
    );
    setInvoices(invRes.invoices);
  }

  if (!authStatus.loaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        システムを読み込み中...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <AuthGate
        initialized={authStatus.initialized}
        hasEnvPasscode={authStatus.hasEnvPasscode}
        onAuthenticated={(staffName) =>
          setAuthStatus((prev) => ({
            ...prev,
            authenticated: true,
            initialized: true,
            staffName,
          }))
        }
      />
    );
  }

  const currentCycle = cycles.find((c) => c.id === selectedCycleId) ?? cycles[0];

  const navItems: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'DASHBOARD', label: 'ダッシュボード', icon: LayoutDashboard },
    { id: 'UPLOAD', label: 'PDF取込・AI読取', icon: FileUp },
    { id: 'REVIEW', label: '請求書確認・確定', icon: FileCheck2 },
    { id: 'FORECAST', label: '支払予測表・予算', icon: TrendingUp },
    { id: 'PAYMENTS', label: '支払管理・帳票出力', icon: Landmark },
    { id: 'SETTINGS', label: 'マスタ・設定・履歴', icon: Settings },
  ];

  const pageTitleMap: Record<NavTab, string> = {
    DASHBOARD: '月次処理ダッシュボード',
    UPLOAD: '請求書PDFアップロード・AI構造化抽出',
    REVIEW: '請求書 原本比較・確認・経理確定',
    FORECAST: '工事現場別 支払予測表・実行予算管理',
    PAYMENTS: '埼玉・新潟 支払管理表・帳票出力・FB事前検証',
    SETTINGS: 'マスタ管理・ルール設定・監査履歴',
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Left Sidebar (256px) */}
      <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between">
        <div>
          <div className="px-5 py-4 border-b border-slate-200">
            <p className="text-sm font-bold text-slate-900 tracking-tight whitespace-nowrap">
              丸山建設 工事原価経理
            </p>
            <p className="text-xs text-slate-500 mt-0.5">埼玉 · 新潟 統合管理</p>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveNav(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="px-4 py-3 border-t border-slate-200 mt-2">
            <p className="text-[11px] font-semibold text-slate-500 mb-2">拠点表示フィルタ</p>
            <div className="flex flex-col gap-1">
              {(
                [
                  { id: 'ALL', label: 'すべて表示' },
                  { id: 'SAITAMA', label: '埼玉丸山建設のみ' },
                  { id: 'NIIGATA', label: '新潟丸山建設のみ' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBranchFilter(b.id)}
                  className={`text-left px-2.5 py-1.5 text-xs rounded-md transition-colors ${
                    branchFilter === b.id
                      ? 'bg-slate-100 font-semibold text-slate-900'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-slate-900 truncate">{authStatus.staffName}</p>
            <p className="text-[11px] text-slate-500">経理担当</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setAuthToken(null);
              setAuthStatus((prev) => ({ ...prev, authenticated: false, staffName: '' }));
            }}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
            title="ログアウト"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Header */}
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900 truncate">
              {pageTitleMap[activeNav]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <select
              value={selectedCycleId}
              onChange={(e) => handleCycleChange(e.target.value)}
              className="text-xs font-semibold border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800"
            >
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setActiveNav('UPLOAD')}
              className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              請求書PDF取込
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full">
          {activeNav === 'DASHBOARD' && rules && (
            <DashboardView
              cycle={currentCycle}
              invoices={invoices}
              rules={rules}
              branchFilter={branchFilter}
              onGoUpload={() => setActiveNav('UPLOAD')}
              onSelectInvoice={(id) => {
                setSelectedInvoiceId(id);
                setActiveNav('REVIEW');
              }}
              onGoPayments={() => setActiveNav('PAYMENTS')}
              onGoSettings={() => setActiveNav('SETTINGS')}
            />
          )}

          {activeNav === 'UPLOAD' && (
            <UploadView
              cycle={currentCycle}
              samplePdfAvailable={samplePdfAvailable}
              onUploaded={(inv) => {
                setInvoices((prev) => [inv, ...prev]);
                setSelectedInvoiceId(inv.id);
              }}
              onOpenInvoice={(id) => {
                setSelectedInvoiceId(id);
                setActiveNav('REVIEW');
              }}
            />
          )}

          {activeNav === 'REVIEW' && (
            <InvoiceReviewView
              invoices={invoices}
              selectedInvoiceId={selectedInvoiceId}
              projects={projects}
              vendors={vendors}
              budgetItems={budgetItems}
              onSelectInvoice={(id) => setSelectedInvoiceId(id)}
              onInvoiceUpdated={(updated) => {
                setInvoices((prev) =>
                  prev.map((inv) => (inv.id === updated.id ? updated : inv))
                );
              }}
              onInvoiceDeleted={(deletedId) => {
                setInvoices((prev) => prev.filter((inv) => inv.id !== deletedId));
                setSelectedInvoiceId(null);
              }}
              onVendorQuickCreated={(nextVendors) => setVendors(nextVendors)}
            />
          )}

          {activeNav === 'FORECAST' && (
            <ForecastView
              cycle={currentCycle}
              projects={projects}
              vendors={vendors}
              onBudgetChanged={(items) => setBudgetItems(items)}
            />
          )}

          {activeNav === 'PAYMENTS' && rules && (
            <PaymentsView
              cycle={currentCycle}
              cycles={cycles}
              projects={projects}
              rules={rules}
              initialTab={branchFilter === 'NIIGATA' ? 'NIIGATA' : 'SAITAMA'}
              onGoSettings={() => setActiveNav('SETTINGS')}
            />
          )}

          {activeNav === 'SETTINGS' && rules && (
            <MasterSettingsView
              cycles={cycles}
              projects={projects}
              vendors={vendors}
              rules={rules}
              onCyclesChanged={setCycles}
              onProjectsChanged={setProjects}
              onVendorsChanged={setVendors}
              onBudgetItemsChanged={setBudgetItems}
              onRefreshInvoices={() => handleCycleChange(selectedCycleId)}
              onRulesChanged={setRules}
            />
          )}
        </main>
      </div>
    </div>
  );
}
