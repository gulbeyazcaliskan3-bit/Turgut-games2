/**
 * PRISMA SLICE — Render-Ready Express Live-Ops Server & Vite Entry Point
 * Serves the game SPA (Vite middlewares in dev, static dist/ in production)
 * alongside persistent Live-Ops, Player Sync, and Secret Admin Studio APIs.
 */

import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PLAYER_SESSION_COOKIE,
  checkLoginRateLimit,
  extractPlayerToken,
  getEnvPasscode,
  hashPasswordScrypt,
  issueAdminToken,
  issuePlayerToken,
  requireAdminAuth,
  requirePlayerAuth,
  resetLoginRateLimit,
  verifyPasswordScrypt,
  verifyPlaintextPasscode,
  verifyPlayerToken,
  type AuthenticatedPlayerRequest,
} from './server/auth.ts';
import { PersistenceStore } from './server/store.ts';
import {
  clampInt,
  sanitizePlayerId,
  sanitizeUsername,
  toPublicAccount,
} from './server/validation.ts';

export function createApiApp(store: PersistenceStore) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400 &&
      'body' in err
    ) {
      res.status(400).json({ error: 'Geçersiz JSON veri formatı.' });
      return;
    }
    next(err);
  });

  // Public health check for Render & monitoring
  app.get('/api/health', (_req, res) => {
    const status = store.getStatusInfo();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ...status,
      timestamp: new Date().toISOString(),
    });
  });

  // Public Live-Ops config (gameSpeed, shopPrices, custom/edited chambers)
  app.get('/api/live-config', async (_req, res) => {
    try {
      const liveConfig = await store.getLiveConfig();
      res.setHeader('Cache-Control', 'no-store');
      res.json(liveConfig);
    } catch (err) {
      console.error('[API] Failed to read live-config:', err);
      res.status(500).json({ error: 'Canlı yapılandırma okunamadı.' });
    }
  });

  // =========================================================================
  // HUB-READY PLAYER ACCOUNT GATE & CLOUD SAVE SYNC
  // =========================================================================
  const setPlayerCookie = (res: express.Response, token: string) => {
    res.cookie(PLAYER_SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  };

  app.get('/api/auth/check-username', async (req, res) => {
    try {
      const username = typeof req.query.username === 'string' ? req.query.username : '';
      const status = await store.checkUsernameAvailability(username);
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      console.error('[API] Check username error:', err);
      res.status(500).json({ valid: false, available: false, error: 'Kullanıcı adı kontrol edilemedi.' });
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const clientKey = `auth:${req.ip || 'unknown'}`;
      const limit = checkLoginRateLimit(clientKey);
      if (!limit.allowed) {
        res.status(429).json({
          error: `Çok fazla deneme yaptınız. Lütfen ${limit.retryAfterSec} saniye bekleyin.`,
        });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const parsedUser = sanitizeUsername(body.username);
      if (!parsedUser) {
        res.status(400).json({
          error: 'Kullanıcı adı 3-24 karakter olmalı ve yalnızca harf, rakam, _, ., - içermelidir.',
        });
        return;
      }

      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 4 || password.length > 128) {
        res.status(400).json({ error: 'Şifre en az 4, en fazla 128 karakter olmalıdır.' });
        return;
      }

      const passwordHash = hashPasswordScrypt(password);
      const reg = await store.registerAccount(parsedUser.username, passwordHash, body.seedSave);
      if (reg.ok === false || 'reason' in reg) {
        if (reg.reason === 'taken') {
          res.status(409).json({ error: 'Bu kullanıcı adı başka bir oyuncu tarafından kullanılıyor.' });
          return;
        }
        res.status(400).json({ error: 'Geçersiz kullanıcı adı.' });
        return;
      }

      resetLoginRateLimit(clientKey);
      const token = issuePlayerToken(reg.account.accountId, reg.account.username);
      setPlayerCookie(res, token);
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        token,
        account: toPublicAccount(reg.account),
      });
    } catch (err) {
      console.error('[API] Register error:', err);
      res.status(500).json({ error: 'Hesap oluşturulamadı.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const clientKey = `auth:${req.ip || 'unknown'}`;
      const limit = checkLoginRateLimit(clientKey);
      if (!limit.allowed) {
        res.status(429).json({
          error: `Çok fazla hatalı giriş. Lütfen ${limit.retryAfterSec} saniye bekleyin.`,
        });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const parsedUser = sanitizeUsername(body.username);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!parsedUser || !password) {
        res.status(400).json({ error: 'Kullanıcı adı ve şifre gereklidir.' });
        return;
      }

      const account = await store.getAccountByUsername(parsedUser.username);
      if (!account || !verifyPasswordScrypt(password, account.passwordHash)) {
        res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
        return;
      }

      resetLoginRateLimit(clientKey);
      const touched = (await store.touchAccountLogin(account.accountId)) || account;
      const token = issuePlayerToken(touched.accountId, touched.username);
      setPlayerCookie(res, token);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        token,
        account: toPublicAccount(touched),
      });
    } catch (err) {
      console.error('[API] Login error:', err);
      res.status(500).json({ error: 'Giriş yapılamadı.' });
    }
  });

  app.get('/api/auth/session', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const token = extractPlayerToken(req);
      const verified = token ? verifyPlayerToken(token) : null;
      if (!verified) {
        res.json({ authenticated: false, account: null });
        return;
      }
      const account = await store.getAccountById(verified.accountId);
      if (!account) {
        res.json({ authenticated: false, account: null });
        return;
      }
      res.json({
        authenticated: true,
        token: token || undefined,
        account: toPublicAccount(account),
      });
    } catch (err) {
      console.error('[API] Auth session error:', err);
      res.status(500).json({ error: 'Oturum kontrol edilemedi.' });
    }
  });

  app.get('/api/auth/me', requirePlayerAuth, async (req, res) => {
    try {
      const auth = (req as AuthenticatedPlayerRequest).playerAuth!;
      const account = await store.getAccountById(auth.accountId);
      if (!account) {
        res.status(401).json({ error: 'Hesap bulunamadı.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ account: toPublicAccount(account) });
    } catch (err) {
      console.error('[API] Auth me error:', err);
      res.status(500).json({ error: 'Hesap bilgisi alınamadı.' });
    }
  });

  app.post('/api/auth/sync', requirePlayerAuth, async (req, res) => {
    try {
      const auth = (req as AuthenticatedPlayerRequest).playerAuth!;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const incomingSlice = 'prismaSlice' in body ? body.prismaSlice : body;
      const result = await store.syncAccount(auth.accountId, incomingSlice);
      if (!result) {
        res.status(401).json({ error: 'Hesap bulunamadı.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        account: toPublicAccount(result.account),
        grant: result.grant,
      });
    } catch (err) {
      console.error('[API] Auth sync error:', err);
      res.status(500).json({ error: 'Hesap senkronizasyonu başarısız oldu.' });
    }
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.clearCookie(PLAYER_SESSION_COOKIE, { path: '/' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.delete('/api/auth/account', requirePlayerAuth, async (req, res) => {
    try {
      const auth = (req as AuthenticatedPlayerRequest).playerAuth!;
      const deleted = await store.deleteAccount(auth.accountId);
      if (!deleted) {
        res.status(404).json({ error: 'Hesap bulunamadı veya zaten silinmiş.' });
        return;
      }
      res.clearCookie(PLAYER_SESSION_COOKIE, { path: '/' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, message: 'Hesap kalıcı olarak silindi.' });
    } catch (err) {
      console.error('[API] Auth delete account error:', err);
      res.status(500).json({ error: 'Hesap silinemedi.' });
    }
  });

  // Player registration, Render wake recovery, and admin Dust/unlock sync
  app.post('/api/player/sync', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await store.syncPlayer(body);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      console.error('[API] Player sync failed:', err);
      res.status(500).json({ error: 'Oyuncu senkronizasyonu başarısız oldu.' });
    }
  });

  // Admin Gate Status (never reveals secrets)
  app.get('/api/admin/status', async (_req, res) => {
    try {
      const envPass = getEnvPasscode();
      const storedHash = await store.getAdminPasswordHash();
      const source = envPass ? 'env' : storedHash ? 'claimed' : 'unconfigured';
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        configured: source !== 'unconfigured',
        source,
        ...store.getStatusInfo(),
      });
    } catch (err) {
      console.error('[API] Admin status error:', err);
      res.status(500).json({ error: 'Durum kontrol edilemedi.' });
    }
  });

  // One-time first-run admin password setup when ADMIN_PASSCODE env is unset
  app.post('/api/admin/setup', async (req, res) => {
    try {
      const envPass = getEnvPasscode();
      if (envPass) {
        res.status(409).json({
          error: 'Yönetici şifresi sunucu ortam ayarlarından tanımlanmış. Mevcut şifrenizle giriş yapın.',
        });
        return;
      }
      const existingHash = await store.getAdminPasswordHash();
      if (existingHash) {
        res.status(409).json({
          error: 'Yönetici şifresi zaten oluşturulmuş. Giriş ekranını kullanın.',
        });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      if (password.length < 4 || password.length > 128) {
        res.status(400).json({ error: 'Şifre en az 4, en fazla 128 karakter olmalıdır.' });
        return;
      }

      const hash = hashPasswordScrypt(password);
      const claimed = await store.claimAdminPasswordHash(hash);
      if (!claimed) {
        res.status(409).json({ error: 'Yönetici şifresi zaten oluşturulmuş.' });
        return;
      }

      const token = issueAdminToken();
      res.json({
        token,
        status: {
          configured: true,
          source: 'claimed',
          ...store.getStatusInfo(),
        },
      });
    } catch (err) {
      console.error('[API] Admin setup failed:', err);
      res.status(500).json({ error: 'Yönetici kurulumu başarısız oldu.' });
    }
  });

  // Admin Login
  app.post('/api/admin/login', async (req, res) => {
    try {
      const clientKey = req.ip || 'unknown';
      const limit = checkLoginRateLimit(clientKey);
      if (!limit.allowed) {
        res.status(429).json({
          error: `Çok fazla hatalı deneme. Lütfen ${limit.retryAfterSec} saniye bekleyin.`,
        });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      if (!password) {
        res.status(400).json({ error: 'Şifre boş bırakılamaz.' });
        return;
      }

      const envPass = getEnvPasscode();
      let valid = false;
      let source: 'env' | 'claimed' = 'env';

      if (envPass) {
        valid = verifyPlaintextPasscode(password, envPass);
        source = 'env';
      } else {
        const storedHash = await store.getAdminPasswordHash();
        if (!storedHash) {
          res.status(409).json({ error: 'Henüz yönetici şifresi oluşturulmamış.' });
          return;
        }
        valid = verifyPasswordScrypt(password, storedHash);
        source = 'claimed';
      }

      if (!valid) {
        res.status(401).json({ error: 'Hatalı yönetici şifresi.' });
        return;
      }

      resetLoginRateLimit(clientKey);
      const token = issueAdminToken();
      res.json({
        token,
        status: {
          configured: true,
          source,
          ...store.getStatusInfo(),
        },
      });
    } catch (err) {
      console.error('[API] Admin login error:', err);
      res.status(500).json({ error: 'Giriş doğrulaması başarısız oldu.' });
    }
  });

  // Protected Admin Routes
  app.get('/api/admin/config', requireAdminAuth, async (_req, res) => {
    const liveConfig = await store.getLiveConfig();
    res.json({
      liveConfig,
      ...store.getStatusInfo(),
    });
  });

  app.put('/api/admin/config', requireAdminAuth, async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const liveConfig = await store.updateConfigFields({
        gameSpeed: body.gameSpeed,
        shopPrices: body.shopPrices,
      });
      res.json({ liveConfig });
    } catch (err) {
      console.error('[API] Admin config update failed:', err);
      res.status(400).json({ error: 'Ayarlar güncellenemedi.' });
    }
  });

  app.put('/api/admin/levels', requireAdminAuth, async (req, res) => {
    try {
      const result = await store.upsertLevel(req.body?.level ?? req.body);
      if (!result) {
        res.status(400).json({
          error: 'Geçersiz bölüm verisi. En az 1 kristal veya kristalli buz bloğu bulunmalıdır.',
        });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('[API] Admin level upsert failed:', err);
      res.status(500).json({ error: 'Bölüm kaydedilemedi.' });
    }
  });

  app.delete('/api/admin/levels/:id', requireAdminAuth, async (req, res) => {
    try {
      const id = clampInt(req.params.id, 1, 999, 0);
      if (id < 1) {
        res.status(400).json({ error: 'Geçersiz bölüm numarası.' });
        return;
      }
      const liveConfig = await store.deleteLevelOverrideOrCustom(id);
      res.json({ liveConfig });
    } catch (err) {
      console.error('[API] Admin level delete failed:', err);
      res.status(500).json({ error: 'Bölüm silinemedi.' });
    }
  });

  app.get('/api/admin/players', requireAdminAuth, async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const players = await store.listPlayers(q);
      res.json({ players });
    } catch (err) {
      console.error('[API] Admin players list failed:', err);
      res.status(500).json({ error: 'Oyuncu listesi alınamadı.' });
    }
  });

  app.patch('/api/admin/players/:playerId', requireAdminAuth, async (req, res) => {
    try {
      const rawTarget = String(req.params.playerId || '').trim();
      const validPlayerId = sanitizePlayerId(rawTarget);
      const validUsername = sanitizeUsername(rawTarget.replace(/^@/, ''));
      if (!validPlayerId && !validUsername && !/^ACC-[A-Z0-9]{6,16}$/i.test(rawTarget)) {
        res.status(400).json({ error: 'Geçersiz Oyuncu ID veya kullanıcı adı formatı.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const updated = await store.adminUpdatePlayer(rawTarget, {
        addDust: body.addDust,
        setDust: body.setDust,
        unlockAllOverride: body.unlockAllOverride,
        highestUnlockedLevel: body.highestUnlockedLevel,
      });
      if (!updated) {
        res.status(404).json({ error: 'Bu oyuncu veya hesap sunucuda bulunamadı.' });
        return;
      }
      res.json({ player: updated });
    } catch (err) {
      console.error('[API] Admin player update failed:', err);
      res.status(500).json({ error: 'Oyuncu güncellenemedi.' });
    }
  });

  app.delete('/api/admin/players/:playerId', requireAdminAuth, async (req, res) => {
    try {
      const rawTarget = String(req.params.playerId || '').trim();
      const validPlayerId = sanitizePlayerId(rawTarget);
      const validUsername = sanitizeUsername(rawTarget.replace(/^@/, ''));
      if (!validPlayerId && !validUsername && !/^ACC-[A-Z0-9]{6,16}$/i.test(rawTarget)) {
        res.status(400).json({ error: 'Geçersiz Oyuncu ID veya kullanıcı adı formatı.' });
        return;
      }
      const result = await store.adminDeletePlayer(rawTarget);
      if (!result.deleted) {
        res.status(404).json({ error: 'Silinecek oyuncu veya hesap sunucuda bulunamadı.' });
        return;
      }
      res.json({ ok: true, deleted: result });
    } catch (err) {
      console.error('[API] Admin player delete failed:', err);
      res.status(500).json({ error: 'Oyuncu veya hesap silinemedi.' });
    }
  });

  app.get('/api/admin/backup', requireAdminAuth, async (_req, res) => {
    try {
      const backup = await store.exportBackup();
      res.json(backup);
    } catch (err) {
      console.error('[API] Backup export failed:', err);
      res.status(500).json({ error: 'Yedek oluşturulamadı.' });
    }
  });

  app.post('/api/admin/backup/restore', requireAdminAuth, async (req, res) => {
    try {
      const result = await store.importBackup(req.body);
      if (!result) {
        res.status(400).json({ error: 'Geçersiz Live-Ops yedek dosyası.' });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('[API] Backup restore failed:', err);
      res.status(500).json({ error: 'Yedek geri yüklenemedi.' });
    }
  });

  return app;
}

async function startServer() {
  const store = new PersistenceStore();
  await store.init();

  const app = createApiApp(store);
  const isProd = process.env.NODE_ENV === 'production';
  const rootDir = path.resolve(process.cwd());

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(rootDir, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(port, '0.0.0.0', () => {
    const status = store.getStatusInfo();
    console.log(
      `[PRISMA SLICE] Server running on port ${port} (${isProd ? 'production' : 'dev'}, store=${status.persistenceMode})`
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PRISMA SLICE] Received ${signal}, shutting down gracefully...`);
    const forceTimer = setTimeout(() => process.exit(0), 5000);
    forceTimer.unref();
    httpServer.close(async () => {
      await store.close();
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

const isEntryPoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryPoint) {
  startServer().catch((err) => {
    console.error('[PRISMA SLICE] Fatal startup error:', err);
    process.exit(1);
  });
}
