/**
 * PRISMA SLICE — Server-Side Admin Authentication & Bearer Token Signing
 * Passcode is never embedded in client code. Verification runs strictly on the server
 * via process.env.ADMIN_PASSCODE or a one-time scrypt-hashed claim stored in the server DB/disk.
 */

import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const PLAYER_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const PLAYER_SESSION_COOKIE = 'prisma_player_session';

export interface PlayerTokenPayload {
  accountId: string;
  username: string;
  exp: number;
}

export interface AuthenticatedPlayerRequest extends Request {
  playerAuth?: PlayerTokenPayload;
}

// Simple brute-force protection for admin passcode attempts
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS_PER_WINDOW = 12;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function getSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_SIGNING_SECRET;
}

export function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hexKey] = storedHash.split(':');
  if (!salt || !hexKey) return false;
  try {
    const keyBuf = Buffer.from(hexKey, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function verifyPlaintextPasscode(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function issueAdminToken(ttlMs = TOKEN_TTL_MS): string {
  const payload = {
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + ttlMs,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAdminToken(token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [body, sig] = parts;
  if (!body || !sig) return false;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(body)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return false;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    if (payload.role !== 'admin') return false;
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function checkLoginRateLimit(clientKey: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttempts.get(clientKey);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(clientKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > MAX_ATTEMPTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function resetLoginRateLimit(clientKey: string): void {
  loginAttempts.delete(clientKey);
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match || !verifyAdminToken(match[1])) {
    res.status(401).json({ error: 'Yetkisiz erişim. Lütfen yönetici şifresiyle giriş yapın.' });
    return;
  }
  next();
}

export function issuePlayerToken(accountId: string, username: string, ttlMs = PLAYER_TOKEN_TTL_MS): string {
  const payload = {
    role: 'player',
    sub: accountId,
    username,
    iat: Date.now(),
    exp: Date.now() + ttlMs,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyPlayerToken(token: string): PlayerTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(body)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      role?: string;
      sub?: string;
      username?: string;
      exp?: number;
    };
    if (payload.role !== 'player' || !payload.sub || !payload.username) return null;
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) return null;
    return {
      accountId: payload.sub,
      username: payload.username,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractPlayerToken(req: Request): string | null {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (match && match[1]) {
    return match[1].trim();
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  return cookies[PLAYER_SESSION_COOKIE] || null;
}

export function requirePlayerAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractPlayerToken(req);
  const verified = token ? verifyPlayerToken(token) : null;
  if (!verified) {
    res.status(401).json({ error: 'Oturum geçersiz veya süresi dolmuş. Lütfen tekrar giriş yapın.' });
    return;
  }
  (req as AuthenticatedPlayerRequest).playerAuth = verified;
  next();
}
