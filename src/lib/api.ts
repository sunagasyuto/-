let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let msg = `通信エラー (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore parse errors
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchAuthorizedBytes(url: string): Promise<ArrayBuffer> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`ファイルの取得に失敗しました (${res.status})`);
  }
  return res.arrayBuffer();
}

export async function downloadAuthorizedFile(url: string, fallbackName: string): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    let msg = `ダウンロードに失敗しました (${res.status})`;
    try {
      const d = (await res.json()) as { error?: string };
      if (d.error) msg = d.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  let fileName = fallbackName;
  const utf8Match = disp.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    fileName = decodeURIComponent(utf8Match[1]);
  }
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

export function formatYen(amount: number): string {
  const rounded = Math.round(amount || 0);
  if (rounded < 0) {
    return `▲¥${Math.abs(rounded).toLocaleString('ja-JP')}`;
  }
  return `¥${rounded.toLocaleString('ja-JP')}`;
}

export function branchLabel(branch: 'SAITAMA' | 'NIIGATA' | 'MIXED'): string {
  if (branch === 'SAITAMA') return '埼玉丸山建設';
  if (branch === 'NIIGATA') return '新潟丸山建設';
  return '埼玉・新潟混在';
}

export function statusLabel(status: 'UNCONFIRMED' | 'NEEDS_FIX' | 'CONFIRMED'): string {
  if (status === 'CONFIRMED') return '経理確定済';
  if (status === 'NEEDS_FIX') return '要確認・修正';
  return '未確認';
}
