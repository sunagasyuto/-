import React, { useState } from 'react';
import { Lock, UserCheck, AlertCircle } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';

interface AuthGateProps {
  initialized: boolean;
  hasEnvPasscode: boolean;
  onAuthenticated: (staffName: string) => void;
}

export function AuthGate({ initialized, hasEnvPasscode, onAuthenticated }: AuthGateProps) {
  const [staffName, setStaffName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isSetupMode = !initialized && !hasEnvPasscode;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!staffName.trim()) {
      setError('監査ログ記録のため、経理担当者名を入力してください。');
      return;
    }
    if (isSetupMode && passcode.trim().length < 4) {
      setError('初回パスコードは4文字以上で設定してください。');
      return;
    }
    if (isSetupMode && passcode !== confirmPasscode) {
      setError('確認用パスコードが一致しません。');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSetupMode ? '/api/auth/setup' : '/api/auth/login';
      const res = await apiFetch<{ token: string; staffName: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ staffName: staffName.trim(), passcode }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.staffName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ログインに失敗しました');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
        <div className="mb-6">
          <p className="text-xs font-medium text-slate-500">経理担当者専用ポータル</p>
          <h1 className="mt-1 text-xl font-bold text-slate-900 tracking-tight">
            埼玉・新潟丸山建設 工事原価請求書システム
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            {isSetupMode
              ? '初回起動です。経理担当者全員で共有するアクセスパスコードを設定してください（Settings > Secrets の ACCOUNTING_PASSCODE でも上書きできます）。'
              : '担当者名と経理共用パスコードを入力して業務を開始してください。操作・修正履歴はすべて担当者名付きで記録されます。'}
          </p>
        </div>

        {error && (
          <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              経理担当者名（履歴記録用）
            </label>
            <div className="relative">
              <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="例: 須永"
                className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {isSetupMode ? '初回共用パスコード（4文字以上）' : '経理共用パスコード'}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="パスコードを入力"
                className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                required
              />
            </div>
          </div>

          {isSetupMode && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                パスコード（確認用）
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="もう一度入力"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  required
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            {submitting
              ? '確認中...'
              : isSetupMode
                ? 'パスコードを設定して開始'
                : '経理画面にログイン'}
          </button>
        </form>
      </div>
    </div>
  );
}
