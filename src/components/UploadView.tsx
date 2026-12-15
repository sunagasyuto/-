import React, { useState } from 'react';
import { FileUp, Sparkles, CheckCircle2, AlertCircle, ArrowRight } from 'lucide-react';
import type { Invoice, PaymentCycle } from '../types/domain';
import { apiFetch, branchLabel, formatYen } from '../lib/api';

interface UploadViewProps {
  cycle: PaymentCycle | undefined;
  samplePdfAvailable: boolean;
  onUploaded: (invoice: Invoice) => void;
  onOpenInvoice: (id: string) => void;
}

export function UploadView({
  cycle,
  samplePdfAvailable,
  onUploaded,
  onOpenInvoice,
}: UploadViewProps) {
  const [branchMode, setBranchMode] = useState<'AUTO' | 'SAITAMA' | 'NIIGATA'>('AUTO');
  const [processing, setProcessing] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [recentResults, setRecentResults] = useState<Invoice[]>([]);

  async function fileToBase64(file: File): Promise<string> {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || !cycle) return;
    setErrorMsg('');
    setProcessing(true);

    const files = Array.from(fileList).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (files.length === 0) {
      setErrorMsg('PDFファイル（.pdf）を選択してください。');
      setProcessing(false);
      return;
    }

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setStatusMsg(`Gemini で請求書を読み取り中 (${i + 1} / ${files.length}): ${file.name}`);
        const base64Pdf = await fileToBase64(file);
        const res = await apiFetch<{ invoice: Invoice }>('/api/invoices/upload', {
          method: 'POST',
          body: JSON.stringify({
            paymentCycleId: cycle.id,
            fileName: file.name,
            base64Pdf,
            branchOverride: branchMode === 'AUTO' ? undefined : branchMode,
          }),
        });
        setRecentResults((prev) => [res.invoice, ...prev]);
        onUploaded(res.invoice);
      }
      setStatusMsg(`${files.length} 件の請求書読み取り・プログラム検算が完了しました。`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF処理に失敗しました');
    } finally {
      setProcessing(false);
    }
  }

  async function handleImportSample() {
    if (!cycle) return;
    setErrorMsg('');
    setProcessing(true);
    setStatusMsg('添付サンプルPDF（フジテック株式会社・90度回転スキャン）を Gemini で解析中...');
    try {
      const res = await apiFetch<{ invoice: Invoice }>('/api/invoices/import-sample', {
        method: 'POST',
        body: JSON.stringify({ paymentCycleId: cycle.id }),
      });
      setRecentResults((prev) => [res.invoice, ...prev]);
      onUploaded(res.invoice);
      setStatusMsg('サンプルPDFのAI読取・回転補正・検算が完了しました。');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'サンプル読込に失敗しました');
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">請求書PDFアップロード・AI構造化抽出</h2>
            <p className="text-xs text-slate-600 mt-1">
              対象支払回: <span className="font-semibold text-slate-800">{cycle?.label}</span>
              <span className="mx-2 text-slate-300">|</span>
              指定様式（総括表＋内訳）および業者独自様式の両方を読み取ります。
            </p>
          </div>
          {samplePdfAvailable && (
            <button
              type="button"
              disabled={processing}
              onClick={handleImportSample}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-slate-50 text-slate-800 rounded-lg hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-slate-700" />
              <span>添付サンプルPDF（フジテック㈱）をAI読取テスト</span>
            </button>
          )}
        </div>

        <div className="mb-5">
          <p className="text-xs font-semibold text-slate-700 mb-1">拠点判定モード</p>
          <p className="text-[11px] text-slate-500 mb-2">
            あて名が「㈱埼玉丸山工務所」なら埼玉、「㈱丸山工務所」なら新潟として自動判定します。
          </p>
          <div className="inline-flex p-1 bg-slate-100 rounded-lg gap-1">
            {(
              [
                { id: 'AUTO', label: 'AI＋あて名 自動判定（推奨）' },
                { id: 'SAITAMA', label: '埼玉丸山建設として登録' },
                { id: 'NIIGATA', label: '新潟丸山建設として登録' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBranchMode(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  branchMode === opt.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }}
          className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl px-6 py-12 cursor-pointer transition-colors ${
            processing
              ? 'border-slate-300 bg-slate-50 cursor-wait'
              : 'border-slate-300 hover:border-slate-500 hover:bg-slate-50/70'
          }`}
        >
          <FileUp className="w-8 h-8 text-slate-500 mb-3" />
          <p className="text-sm font-semibold text-slate-800">
            請求書PDFをここにドラッグ＆ドロップ、またはクリックして選択
          </p>
          <p className="text-xs text-slate-500 mt-1">
            複数PDFの一括アップロード・90度回転スキャン・手書き※訂正値にも対応
          </p>
          <input
            type="file"
            accept="application/pdf,.pdf"
            multiple
            disabled={processing}
            onChange={(e) => handleFiles(e.target.files)}
            className="hidden"
          />
        </label>

        {processing && statusMsg && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            {statusMsg}
          </div>
        )}

        {!processing && statusMsg && !errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {recentResults.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">今回取り込んだ請求書</h3>
          </div>
          <div className="divide-y divide-slate-200">
            {recentResults.map((inv) => (
              <div key={inv.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {inv.vendorNameRaw || inv.fileName}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {branchLabel(inv.branch)}（あて名: {inv.recipientName || '未抽出'}） · {inv.fileName} · 税込{' '}
                    <span className="font-mono-num font-semibold text-slate-800">
                      {formatYen(inv.totalIncTax)}
                    </span>{' '}
                    · 警告/確認事項 {inv.validationWarnings.length}件
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenInvoice(inv.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <span>原本と並べて確認</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
