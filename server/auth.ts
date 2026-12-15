import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getSetting, setSetting, recordAuditLog } from './db.ts';

let cachedSecret: string | null = null;

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) {
    return process.env.SESSION_SECRET;
  }
  if (cachedSecret) return cachedSecret;
  const stored = getSetting('session_secret');
  if (stored && stored.length >= 32) {
    cachedSecret = stored;
    return stored;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  setSetting('session_secret', generated);
  cachedSecret = generated;
  return generated;
}

function hashPasscode(passcode: string, saltHex?: string): string {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyScryptHash(passcode: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(passcode, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function getAuthStatus(): { initialized: boolean; hasEnvPasscode: boolean } {
  const envPasscode = (process.env.ACCOUNTING_PASSCODE || '').trim();
  const dbHash = getSetting('passcode_hash');
  return {
    initialized: Boolean(envPasscode || dbHash),
    hasEnvPasscode: Boolean(envPasscode),
  };
}

export function setupInitialPasscode(passcode: string, staffName: string): { token: string; staffName: string } {
  const status = getAuthStatus();
  if (status.initialized) {
    throw new Error('経理共用パスコードは既に設定されています。');
  }
  const cleanPass = passcode.trim();
  const cleanStaff = staffName.trim();
  if (cleanPass.length < 4) {
    throw new Error('パスコードは4文字以上で設定してください。');
  }
  if (!cleanStaff) {
    throw new Error('経理担当者名を入力してください。');
  }
  const hashed = hashPasscode(cleanPass);
  setSetting('passcode_hash', hashed);
  recordAuditLog({
    entityType: 'AUTH',
    entityId: 'passcode',
    action: 'INITIAL_SETUP',
    reason: '初回共用パスコード設定',
    actorName: cleanStaff,
  });
  const token = issueToken(cleanStaff);
  return { token, staffName: cleanStaff };
}

export function loginWithPasscode(passcode: string, staffName: string): { token: string; staffName: string } {
  const cleanPass = passcode.trim();
  const cleanStaff = staffName.trim();
  if (!cleanStaff) {
    throw new Error('経理担当者名を入力してください。');
  }
  const envPasscode = (process.env.ACCOUNTING_PASSCODE || '').trim();
  if (envPasscode) {
    const a = Buffer.from(cleanPass, 'utf8');
    const b = Buffer.from(envPasscode, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('パスコードが正しくありません。');
    }
  } else {
    const storedHash = getSetting('passcode_hash');
    if (!storedHash) {
      throw new Error('初期設定が未完了です。初回パスコードを設定してください。');
    }
    if (!verifyScryptHash(cleanPass, storedHash)) {
      throw new Error('パスコードが正しくありません。');
    }
  }
  recordAuditLog({
    entityType: 'AUTH',
    entityId: 'session',
    action: 'LOGIN',
    actorName: cleanStaff,
  });
  return { token: issueToken(cleanStaff), staffName: cleanStaff };
}

export interface TokenPayload {
  staffName: string;
  exp: number;
}

export function issueToken(staffName: string): string {
  const payload: TokenPayload = {
    staffName,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.staffName || typeof payload.exp !== 'number' || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  staffName?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: '認証が必要です。ログインしてください。' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'セッションが期限切れまたは無効です。再ログインしてください。' });
    return;
  }
  req.staffName = payload.staffName;
  next();
}
