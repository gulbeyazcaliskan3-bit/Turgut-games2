/**
 * PRISMA SLICE — 3-Layer Persistent Store (PostgreSQL -> Atomic Disk -> Recovery)
 * Guarantees Player IDs, Dust balances, unlock overrides, live config, custom levels,
 * and admin credential hash survive Render server sleep & cold restarts.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import {
  createDefaultLiveConfig,
  createDefaultPrismaSliceSave,
  generateAccountId,
  generatePlayerId,
  reconcileAccountSync,
  reconcilePlayerSync,
  sanitizeAccountId,
  sanitizeAccountRecord,
  sanitizeGameSliceSave,
  sanitizeLevelDef,
  sanitizeLiveConfig,
  sanitizePlayerId,
  sanitizePlayerRecord,
  sanitizeShopPrices,
  sanitizeUsername,
  clampInt,
  clampNumber,
  type AccountRecord,
  type LiveConfig,
  type LiveLevelDef,
  type PlayerRecord,
  type SyncPayloadInput,
} from './validation.ts';

export type PersistenceMode = 'postgres' | 'disk';

export interface PersistentSnapshot {
  version: number;
  adminPasswordHash: string | null;
  liveConfig: LiveConfig;
  players: Record<string, PlayerRecord>;
  accounts: Record<string, AccountRecord>;
}

function resolveDataDir(): { dir: string; explicit: boolean } {
  const envDir = (process.env.DATA_DIR || '').trim();
  const baseRoot = path.resolve(process.cwd());
  if (!envDir) {
    return { dir: path.resolve(baseRoot, '.prisma_data'), explicit: false };
  }
  const resolved = path.resolve(envDir);
  return { dir: resolved, explicit: true };
}

function createEmptySnapshot(): PersistentSnapshot {
  return {
    version: 1,
    adminPasswordHash: null,
    liveConfig: createDefaultLiveConfig(),
    players: {},
    accounts: {},
  };
}

export class PersistenceStore {
  private pool: Pool | null = null;
  private mode: PersistenceMode = 'disk';
  private explicitDisk = false;
  private dataDir = '';
  private dataFilePath = '';
  private memorySnapshot: PersistentSnapshot = createEmptySnapshot();
  private writeLock: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    const dbUrl = (process.env.DATABASE_URL || '').trim();
    if (dbUrl) {
      try {
        const isLocal =
          dbUrl.includes('localhost') ||
          dbUrl.includes('127.0.0.1') ||
          dbUrl.includes('::1');
        this.pool = new Pool({
          connectionString: dbUrl,
          ssl: isLocal ? false : { rejectUnauthorized: false },
          max: 5,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 8000,
        });
        this.pool.on('error', (poolErr) => {
          console.error('[PrismaStore] PostgreSQL pool idle error (recovering):', poolErr?.message || poolErr);
        });
        await this.ensurePostgresSchema();
        this.mode = 'postgres';
        return;
      } catch (err) {
        console.warn('[PrismaStore] PostgreSQL connection failed, falling back to atomic disk store:', err);
        const failedPool = this.pool;
        this.pool = null;
        if (failedPool) failedPool.end().catch(() => {});
      }
    }

    const { dir, explicit } = resolveDataDir();
    this.dataDir = dir;
    this.explicitDisk = explicit;
    this.dataFilePath = path.resolve(dir, 'store.json');
    if (!this.dataFilePath.startsWith(this.dataDir + path.sep)) {
      throw new Error('Invalid DATA_DIR path confinement');
    }
    this.mode = 'disk';
    await fs.mkdir(this.dataDir, { recursive: true });
    await this.loadDiskSnapshot();
  }

  private async ensurePostgresSchema(): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS prisma_admin_state (
        id INTEGER PRIMARY KEY,
        password_hash TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS prisma_live_config (
        id INTEGER PRIMARY KEY,
        revision INTEGER NOT NULL DEFAULT 1,
        config_json JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS prisma_players (
        player_id TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        prism_dust INTEGER NOT NULL DEFAULT 35,
        pending_dust_delta INTEGER NOT NULL DEFAULT 0,
        forced_dust INTEGER,
        highest_unlocked_level INTEGER NOT NULL DEFAULT 1,
        unlock_all_override BOOLEAN NOT NULL DEFAULT FALSE,
        stats_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS prisma_accounts (
        account_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        player_id TEXT UNIQUE NOT NULL,
        pending_dust_delta INTEGER NOT NULL DEFAULT 0,
        forced_dust INTEGER,
        unlock_all_override BOOLEAN NOT NULL DEFAULT FALSE,
        games_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const cfgCheck = await this.pool.query('SELECT id FROM prisma_live_config WHERE id = 1');
    if (cfgCheck.rowCount === 0) {
      const def = createDefaultLiveConfig();
      await this.pool.query(
        'INSERT INTO prisma_live_config (id, revision, config_json, updated_at) VALUES (1, $1, $2::jsonb, NOW())',
        [def.revision, JSON.stringify(def)]
      );
    }

    const adminCheck = await this.pool.query('SELECT id FROM prisma_admin_state WHERE id = 1');
    if (adminCheck.rowCount === 0) {
      await this.pool.query(
        'INSERT INTO prisma_admin_state (id, password_hash, updated_at) VALUES (1, NULL, NOW())'
      );
    }
  }

  private async loadDiskSnapshot(): Promise<void> {
    try {
      const raw = await fs.readFile(this.dataFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistentSnapshot>;
      const players: Record<string, PlayerRecord> = {};
      if (parsed.players && typeof parsed.players === 'object') {
        for (const v of Object.values(parsed.players)) {
          const rec = sanitizePlayerRecord(v);
          if (rec) players[rec.playerId] = rec;
        }
      }
      const accounts: Record<string, AccountRecord> = {};
      if (parsed.accounts && typeof parsed.accounts === 'object') {
        for (const v of Object.values(parsed.accounts)) {
          const acc = sanitizeAccountRecord(v);
          if (acc) accounts[acc.accountId] = acc;
        }
      }
      this.memorySnapshot = {
        version: 1,
        adminPasswordHash:
          typeof parsed.adminPasswordHash === 'string' ? parsed.adminPasswordHash : null,
        liveConfig: sanitizeLiveConfig(parsed.liveConfig),
        players,
        accounts,
      };
    } catch {
      this.memorySnapshot = createEmptySnapshot();
      await this.saveDiskSnapshot();
    }
  }

  private async saveDiskSnapshot(): Promise<void> {
    const tmpPath = path.resolve(this.dataDir, `store.json.tmp.${process.pid}`);
    if (!tmpPath.startsWith(this.dataDir + path.sep)) {
      throw new Error('Unsafe temp path');
    }
    const payload = JSON.stringify(this.memorySnapshot, null, 2);
    await fs.writeFile(tmpPath, payload, 'utf8');
    await fs.rename(tmpPath, this.dataFilePath);
  }

  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeLock.then(fn, fn);
    this.writeLock = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  getStatusInfo(): {
    persistenceMode: PersistenceMode;
    isDurable: boolean;
    ephemeralWarning: boolean;
  } {
    if (this.mode === 'postgres') {
      return {
        persistenceMode: 'postgres',
        isDurable: true,
        ephemeralWarning: false,
      };
    }
    const isRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID);
    const ephemeralWarning = isRender && !this.explicitDisk;
    return {
      persistenceMode: 'disk',
      isDurable: !ephemeralWarning,
      ephemeralWarning,
    };
  }

  async getAdminPasswordHash(): Promise<string | null> {
    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query<{ password_hash: string | null }>(
        'SELECT password_hash FROM prisma_admin_state WHERE id = 1'
      );
      return res.rows[0]?.password_hash || null;
    }
    return this.memorySnapshot.adminPasswordHash;
  }

  async claimAdminPasswordHash(hash: string): Promise<boolean> {
    return this.withWriteLock(async () => {
      if (this.mode === 'postgres' && this.pool) {
        const res = await this.pool.query(
          'UPDATE prisma_admin_state SET password_hash = $1, updated_at = NOW() WHERE id = 1 AND password_hash IS NULL',
          [hash]
        );
        return (res.rowCount || 0) > 0;
      }
      if (this.memorySnapshot.adminPasswordHash) {
        return false;
      }
      this.memorySnapshot.adminPasswordHash = hash;
      await this.saveDiskSnapshot();
      return true;
    });
  }

  async getLiveConfig(): Promise<LiveConfig> {
    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query<{ config_json: unknown }>(
        'SELECT config_json FROM prisma_live_config WHERE id = 1'
      );
      if (res.rows[0]) {
        return sanitizeLiveConfig(res.rows[0].config_json);
      }
    }
    return sanitizeLiveConfig(this.memorySnapshot.liveConfig);
  }

  async updateConfigFields(patch: {
    gameSpeed?: unknown;
    shopPrices?: unknown;
  }): Promise<LiveConfig> {
    return this.withWriteLock(async () => {
      const current = await this.getLiveConfig();
      const next: LiveConfig = {
        ...current,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        gameSpeed:
          patch.gameSpeed !== undefined
            ? Math.round(clampNumber(patch.gameSpeed, 0.45, 1.4, current.gameSpeed) * 100) / 100
            : current.gameSpeed,
        shopPrices:
          patch.shopPrices !== undefined
            ? sanitizeShopPrices(patch.shopPrices, current.shopPrices)
            : current.shopPrices,
      };

      await this.saveLiveConfig(next);
      return next;
    });
  }

  async upsertLevel(rawLevel: unknown): Promise<{ config: LiveConfig; level: LiveLevelDef } | null> {
    const level = sanitizeLevelDef(rawLevel);
    if (!level) return null;

    return this.withWriteLock(async () => {
      const current = await this.getLiveConfig();
      const next: LiveConfig = {
        ...current,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        levelOverrides: { ...current.levelOverrides },
        customLevels: [...current.customLevels],
        deletedLevelIds: current.deletedLevelIds.filter((d) => d !== level.id),
      };

      if (level.id <= 30) {
        next.levelOverrides[String(level.id)] = level;
      } else {
        const idx = next.customLevels.findIndex((c) => c.id === level.id);
        if (idx >= 0) {
          next.customLevels[idx] = level;
        } else {
          next.customLevels.push(level);
          next.customLevels.sort((a, b) => a.id - b.id);
        }
      }

      await this.saveLiveConfig(next);
      return { config: next, level };
    });
  }

  async deleteLevelOverrideOrCustom(levelId: number): Promise<LiveConfig> {
    return this.withWriteLock(async () => {
      const current = await this.getLiveConfig();
      const next: LiveConfig = {
        ...current,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        levelOverrides: { ...current.levelOverrides },
        customLevels: [...current.customLevels],
        deletedLevelIds: [...current.deletedLevelIds],
      };

      if (levelId <= 30) {
        delete next.levelOverrides[String(levelId)];
      } else {
        next.customLevels = next.customLevels.filter((c) => c.id !== levelId);
        if (!next.deletedLevelIds.includes(levelId)) {
          next.deletedLevelIds.push(levelId);
        }
      }

      await this.saveLiveConfig(next);
      return next;
    });
  }

  private async saveLiveConfig(cfg: LiveConfig): Promise<void> {
    if (this.mode === 'postgres' && this.pool) {
      await this.pool.query(
        'UPDATE prisma_live_config SET revision = $1, config_json = $2::jsonb, updated_at = NOW() WHERE id = 1',
        [cfg.revision, JSON.stringify(cfg)]
      );
      return;
    }
    this.memorySnapshot.liveConfig = cfg;
    await this.saveDiskSnapshot();
  }

  // =========================================================================
  // HUB-READY PLAYER ACCOUNTS (UNIQUE USERNAME + PASSWORD)
  // =========================================================================
  async checkUsernameAvailability(rawUsername: unknown): Promise<{
    valid: boolean;
    available: boolean;
    username?: string;
    reason?: 'invalid' | 'taken';
  }> {
    const clean = sanitizeUsername(rawUsername);
    if (!clean) {
      return { valid: false, available: false, reason: 'invalid' };
    }
    const existing = await this.getAccountByUsername(clean.username);
    if (existing) {
      return { valid: true, available: false, username: clean.username, reason: 'taken' };
    }
    return { valid: true, available: true, username: clean.username };
  }

  private rowToAccount(row: Record<string, unknown>): AccountRecord | null {
    return sanitizeAccountRecord({
      accountId: row.account_id,
      username: row.username,
      usernameLower: row.username_lower,
      passwordHash: row.password_hash,
      playerId: row.player_id,
      pendingDustDelta: row.pending_dust_delta,
      forcedDust: row.forced_dust,
      unlockAllOverride: row.unlock_all_override,
      games: row.games_json,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      lastLoginAt: row.last_login_at instanceof Date ? row.last_login_at.toISOString() : String(row.last_login_at),
      lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at),
    });
  }

  async getAccountByUsername(rawUsername: string): Promise<AccountRecord | null> {
    const clean = sanitizeUsername(rawUsername);
    if (!clean) return null;

    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM prisma_accounts WHERE username_lower = $1 LIMIT 1',
        [clean.usernameLower]
      );
      return res.rows[0] ? this.rowToAccount(res.rows[0]) : null;
    }

    for (const acc of Object.values(this.memorySnapshot.accounts)) {
      if (acc.usernameLower === clean.usernameLower) return acc;
    }
    return null;
  }

  async getAccountById(rawAccountId: string): Promise<AccountRecord | null> {
    const accountId = sanitizeAccountId(rawAccountId);
    if (!accountId) return null;

    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM prisma_accounts WHERE account_id = $1 LIMIT 1',
        [accountId]
      );
      return res.rows[0] ? this.rowToAccount(res.rows[0]) : null;
    }

    return this.memorySnapshot.accounts[accountId] || null;
  }

  async getAccountByPlayerId(rawPlayerId: string): Promise<AccountRecord | null> {
    const playerId = sanitizePlayerId(rawPlayerId);
    if (!playerId) return null;

    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM prisma_accounts WHERE player_id = $1 LIMIT 1',
        [playerId]
      );
      return res.rows[0] ? this.rowToAccount(res.rows[0]) : null;
    }

    for (const acc of Object.values(this.memorySnapshot.accounts)) {
      if (acc.playerId === playerId) return acc;
    }
    return null;
  }

  private async upsertAccountRecord(account: AccountRecord): Promise<void> {
    if (this.mode === 'postgres' && this.pool) {
      await this.pool.query(
        `INSERT INTO prisma_accounts (
           account_id, username, username_lower, password_hash, player_id,
           pending_dust_delta, forced_dust, unlock_all_override, games_json,
           created_at, last_login_at, last_seen_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz, $11::timestamptz, $12::timestamptz)
         ON CONFLICT (account_id) DO UPDATE SET
           username = EXCLUDED.username,
           username_lower = EXCLUDED.username_lower,
           password_hash = EXCLUDED.password_hash,
           player_id = EXCLUDED.player_id,
           pending_dust_delta = EXCLUDED.pending_dust_delta,
           forced_dust = EXCLUDED.forced_dust,
           unlock_all_override = EXCLUDED.unlock_all_override,
           games_json = EXCLUDED.games_json,
           last_login_at = EXCLUDED.last_login_at,
           last_seen_at = EXCLUDED.last_seen_at`,
        [
          account.accountId,
          account.username,
          account.usernameLower,
          account.passwordHash,
          account.playerId,
          account.pendingDustDelta,
          account.forcedDust,
          account.unlockAllOverride,
          JSON.stringify(account.games),
          account.createdAt,
          account.lastLoginAt,
          account.lastSeenAt,
        ]
      );
      return;
    }

    this.memorySnapshot.accounts[account.accountId] = account;
    await this.saveDiskSnapshot();
  }

  private accountToPlayerRecord(account: AccountRecord): PlayerRecord {
    const slice = account.games.prismaSlice;
    return {
      playerId: account.playerId,
      nickname: account.username,
      username: account.username,
      accountId: account.accountId,
      prismDust: slice.prismDust,
      pendingDustDelta: account.pendingDustDelta,
      forcedDust: account.forcedDust,
      highestUnlockedLevel: slice.highestUnlockedLevel,
      unlockAllOverride: account.unlockAllOverride,
      stats: {
        totalSlices: slice.stats.totalSlices,
        crystalsShattered: slice.stats.crystalsShattered,
        highestCombo: slice.stats.highestCombo,
        totalScore: slice.stats.totalScore,
        completedLevels: slice.stats.completedLevels,
        totalStars: slice.stats.totalStars,
        playTimeSec: slice.stats.playTimeSec,
      },
      createdAt: account.createdAt,
      lastSeenAt: account.lastSeenAt,
    };
  }

  async registerAccount(
    rawUsername: unknown,
    passwordHash: string,
    seedSliceRaw?: unknown
  ): Promise<
    | { ok: true; account: AccountRecord }
    | { ok: false; reason: 'invalid' | 'taken' }
  > {
    const clean = sanitizeUsername(rawUsername);
    if (!clean) return { ok: false, reason: 'invalid' };

    return this.withWriteLock(async () => {
      const existing = await this.getAccountByUsername(clean.username);
      if (existing) {
        return { ok: false, reason: 'taken' };
      }

      let accountId = generateAccountId();
      while (await this.getAccountById(accountId)) {
        accountId = generateAccountId();
      }

      let playerId = generatePlayerId();
      while ((await this.getPlayer(playerId)) || (await this.getAccountByPlayerId(playerId))) {
        playerId = generatePlayerId();
      }

      const seedSlice =
        seedSliceRaw && typeof seedSliceRaw === 'object'
          ? sanitizeGameSliceSave(seedSliceRaw, createDefaultPrismaSliceSave())
          : createDefaultPrismaSliceSave();
      const nowIso = new Date().toISOString();

      const account: AccountRecord = {
        accountId,
        username: clean.username,
        usernameLower: clean.usernameLower,
        passwordHash,
        playerId,
        pendingDustDelta: 0,
        forcedDust: null,
        unlockAllOverride: Boolean(seedSlice.unlockAllOverride),
        games: {
          prismaSlice: seedSlice,
        },
        createdAt: nowIso,
        lastLoginAt: nowIso,
        lastSeenAt: nowIso,
      };

      try {
        await this.upsertAccountRecord(account);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('duplicate')) {
          return { ok: false, reason: 'taken' };
        }
        throw err;
      }

      await this.upsertPlayerRecord(this.accountToPlayerRecord(account));
      return { ok: true, account };
    });
  }

  async touchAccountLogin(accountId: string): Promise<AccountRecord | null> {
    return this.withWriteLock(async () => {
      const acc = await this.getAccountById(accountId);
      if (!acc) return null;
      const nowIso = new Date().toISOString();
      const next: AccountRecord = {
        ...acc,
        lastLoginAt: nowIso,
        lastSeenAt: nowIso,
      };
      await this.upsertAccountRecord(next);
      return next;
    });
  }

  async syncAccount(accountId: string, incomingSlice: unknown) {
    return this.withWriteLock(async () => {
      const existing = await this.getAccountById(accountId);
      if (!existing) return null;
      const { account, grant } = reconcileAccountSync(existing, incomingSlice);
      await this.upsertAccountRecord(account);
      await this.upsertPlayerRecord(this.accountToPlayerRecord(account));
      return { account, grant };
    });
  }

  async syncPlayer(input: SyncPayloadInput) {
    return this.withWriteLock(async () => {
      const validId = sanitizePlayerId(input.playerId);
      const existing = validId ? await this.getPlayer(validId) : null;
      const { record, grant } = reconcilePlayerSync(existing, {
        ...input,
        playerId: validId || undefined,
      });

      await this.upsertPlayerRecord(record);
      return { player: record, grant };
    });
  }

  async getPlayer(playerId: string): Promise<PlayerRecord | null> {
    const cleanId = sanitizePlayerId(playerId);
    if (!cleanId) return null;

    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query<{
        player_id: string;
        nickname: string;
        prism_dust: number;
        pending_dust_delta: number;
        forced_dust: number | null;
        highest_unlocked_level: number;
        unlock_all_override: boolean;
        stats_json: unknown;
        created_at: Date;
        last_seen_at: Date;
      }>('SELECT * FROM prisma_players WHERE player_id = $1', [cleanId]);
      const row = res.rows[0];
      if (!row) return null;
      return sanitizePlayerRecord({
        playerId: row.player_id,
        nickname: row.nickname,
        prismDust: row.prism_dust,
        pendingDustDelta: row.pending_dust_delta,
        forcedDust: row.forced_dust,
        highestUnlockedLevel: row.highest_unlocked_level,
        unlockAllOverride: row.unlock_all_override,
        stats: row.stats_json,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at),
      });
    }

    return this.memorySnapshot.players[cleanId] || null;
  }

  async listPlayers(searchQuery = ''): Promise<PlayerRecord[]> {
    const q = searchQuery.trim().replace(/^@/, '').toLowerCase();
    if (this.mode === 'postgres' && this.pool) {
      const res = q
        ? await this.pool.query(
            `SELECT
               COALESCE(p.player_id, a.player_id) AS player_id,
               COALESCE(p.nickname, a.username, 'Oyuncu') AS nickname,
               COALESCE(p.prism_dust, (a.games_json->'prismaSlice'->>'prismDust')::int, 35) AS prism_dust,
               COALESCE(p.pending_dust_delta, a.pending_dust_delta, 0) AS pending_dust_delta,
               COALESCE(p.forced_dust, a.forced_dust) AS forced_dust,
               COALESCE(p.highest_unlocked_level, (a.games_json->'prismaSlice'->>'highestUnlockedLevel')::int, 1) AS highest_unlocked_level,
               COALESCE(p.unlock_all_override, a.unlock_all_override, false) AS unlock_all_override,
               COALESCE(p.stats_json, a.games_json->'prismaSlice'->'stats', '{}'::jsonb) AS stats_json,
               COALESCE(p.created_at, a.created_at, NOW()) AS created_at,
               COALESCE(p.last_seen_at, a.last_seen_at, a.last_login_at, NOW()) AS last_seen_at,
               a.username AS acc_username,
               a.account_id AS acc_id
             FROM prisma_players p
             FULL OUTER JOIN prisma_accounts a ON a.player_id = p.player_id
             WHERE LOWER(COALESCE(p.player_id, a.player_id, '')) LIKE $1
                OR LOWER(COALESCE(p.nickname, a.username, '')) LIKE $1
                OR LOWER(COALESCE(a.username, '')) LIKE $1
                OR LOWER(COALESCE(a.account_id, '')) LIKE $1
             ORDER BY COALESCE(p.last_seen_at, a.last_seen_at, a.last_login_at, NOW()) DESC
             LIMIT 100`,
            [`%${q}%`]
          )
        : await this.pool.query(
            `SELECT
               COALESCE(p.player_id, a.player_id) AS player_id,
               COALESCE(p.nickname, a.username, 'Oyuncu') AS nickname,
               COALESCE(p.prism_dust, (a.games_json->'prismaSlice'->>'prismDust')::int, 35) AS prism_dust,
               COALESCE(p.pending_dust_delta, a.pending_dust_delta, 0) AS pending_dust_delta,
               COALESCE(p.forced_dust, a.forced_dust) AS forced_dust,
               COALESCE(p.highest_unlocked_level, (a.games_json->'prismaSlice'->>'highestUnlockedLevel')::int, 1) AS highest_unlocked_level,
               COALESCE(p.unlock_all_override, a.unlock_all_override, false) AS unlock_all_override,
               COALESCE(p.stats_json, a.games_json->'prismaSlice'->'stats', '{}'::jsonb) AS stats_json,
               COALESCE(p.created_at, a.created_at, NOW()) AS created_at,
               COALESCE(p.last_seen_at, a.last_seen_at, a.last_login_at, NOW()) AS last_seen_at,
               a.username AS acc_username,
               a.account_id AS acc_id
             FROM prisma_players p
             FULL OUTER JOIN prisma_accounts a ON a.player_id = p.player_id
             ORDER BY COALESCE(p.last_seen_at, a.last_seen_at, a.last_login_at, NOW()) DESC
             LIMIT 100`
          );
      return res.rows
        .map((row) => {
          const rec = sanitizePlayerRecord({
            playerId: row.player_id,
            nickname: row.nickname,
            prismDust: row.prism_dust,
            pendingDustDelta: row.pending_dust_delta,
            forcedDust: row.forced_dust,
            highestUnlockedLevel: row.highest_unlocked_level,
            unlockAllOverride: row.unlock_all_override,
            stats: row.stats_json,
            createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
            lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at),
          });
          if (!rec) return null;
          if (typeof row.acc_username === 'string' && row.acc_username) {
            rec.username = row.acc_username;
          }
          if (typeof row.acc_id === 'string' && row.acc_id) {
            rec.accountId = row.acc_id;
          }
          return rec;
        })
        .filter((x): x is PlayerRecord => x !== null);
    }

    const byPlayerId = new Map<string, PlayerRecord>();
    for (const p of Object.values(this.memorySnapshot.players)) {
      byPlayerId.set(p.playerId, { ...p });
    }
    for (const acc of Object.values(this.memorySnapshot.accounts)) {
      const existing = byPlayerId.get(acc.playerId);
      if (existing) {
        existing.username = acc.username;
        existing.accountId = acc.accountId;
      } else {
        byPlayerId.set(acc.playerId, this.accountToPlayerRecord(acc));
      }
    }

    const all = Array.from(byPlayerId.values());
    const filtered = q
      ? all.filter(
          (p) =>
            p.playerId.toLowerCase().includes(q) ||
            p.nickname.toLowerCase().includes(q) ||
            (p.username && p.username.toLowerCase().includes(q)) ||
            (p.accountId && p.accountId.toLowerCase().includes(q))
        )
      : all;
    return filtered
      .sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || ''))
      .slice(0, 100);
  }

  async deleteAccount(accountId: string): Promise<boolean> {
    const cleanId = sanitizeAccountId(accountId);
    if (!cleanId) return false;

    return this.withWriteLock(async () => {
      const existing = await this.getAccountById(cleanId);
      if (!existing) return false;

      if (this.mode === 'postgres' && this.pool) {
        await this.pool.query('DELETE FROM prisma_accounts WHERE account_id = $1', [cleanId]);
        if (existing.playerId) {
          await this.pool.query('DELETE FROM prisma_players WHERE player_id = $1', [existing.playerId]);
        }
        return true;
      }

      delete this.memorySnapshot.accounts[cleanId];
      if (existing.playerId && this.memorySnapshot.players[existing.playerId]) {
        delete this.memorySnapshot.players[existing.playerId];
      }
      await this.saveDiskSnapshot();
      return true;
    });
  }

  async adminDeletePlayer(target: string): Promise<{
    deleted: boolean;
    target: string;
    playerId?: string;
    username?: string;
    accountId?: string;
  }> {
    const rawTarget = String(target || '').trim();
    const cleanId = sanitizePlayerId(rawTarget);
    const cleanUser = sanitizeUsername(rawTarget.replace(/^@/, ''));
    const isAccountId = /^ACC-[A-Z0-9]{6,16}$/i.test(rawTarget);

    return this.withWriteLock(async () => {
      let linkedAcc: AccountRecord | null = null;
      let linkedPlayer: PlayerRecord | null = null;

      if (cleanId) {
        linkedPlayer = await this.getPlayer(cleanId);
        linkedAcc = await this.getAccountByPlayerId(cleanId);
      } else if (isAccountId) {
        linkedAcc = await this.getAccountById(rawTarget);
        if (linkedAcc) {
          linkedPlayer = await this.getPlayer(linkedAcc.playerId);
        }
      } else if (cleanUser) {
        linkedAcc = await this.getAccountByUsername(cleanUser.username);
        if (linkedAcc) {
          linkedPlayer = await this.getPlayer(linkedAcc.playerId);
        }
      }

      if (!linkedAcc && !linkedPlayer) {
        return { deleted: false, target: rawTarget };
      }

      const pId = linkedPlayer?.playerId || linkedAcc?.playerId;
      const accId = linkedAcc?.accountId;
      const uName = linkedAcc?.username;

      if (this.mode === 'postgres' && this.pool) {
        if (accId) {
          await this.pool.query('DELETE FROM prisma_accounts WHERE account_id = $1', [accId]);
        }
        if (pId) {
          await this.pool.query('DELETE FROM prisma_players WHERE player_id = $1', [pId]);
        }
        return {
          deleted: true,
          target: rawTarget,
          playerId: pId,
          username: uName,
          accountId: accId,
        };
      }

      if (accId && this.memorySnapshot.accounts[accId]) {
        delete this.memorySnapshot.accounts[accId];
      }
      if (pId && this.memorySnapshot.players[pId]) {
        delete this.memorySnapshot.players[pId];
      }
      await this.saveDiskSnapshot();

      return {
        deleted: true,
        target: rawTarget,
        playerId: pId,
        username: uName,
        accountId: accId,
      };
    });
  }

  async adminUpdatePlayer(
    target: string,
    patch: {
      addDust?: unknown;
      setDust?: unknown;
      unlockAllOverride?: unknown;
      highestUnlockedLevel?: unknown;
    }
  ): Promise<PlayerRecord | null> {
    const rawTarget = String(target || '').trim();
    const cleanId = sanitizePlayerId(rawTarget);

    return this.withWriteLock(async () => {
      let linkedAcc: AccountRecord | null = null;
      if (cleanId) {
        linkedAcc = await this.getAccountByPlayerId(cleanId);
      } else {
        linkedAcc =
          (await this.getAccountById(rawTarget)) ||
          (await this.getAccountByUsername(rawTarget.replace(/^@/, '')));
      }

      const resolvedPlayerId = cleanId || linkedAcc?.playerId || null;
      if (!resolvedPlayerId) return null;

      let existing = await this.getPlayer(resolvedPlayerId);
      if (!existing && linkedAcc) {
        existing = this.accountToPlayerRecord(linkedAcc);
      }
      if (!existing) return null;

      const next: PlayerRecord = { ...existing };

      if (patch.setDust !== undefined && patch.setDust !== null && patch.setDust !== '') {
        const targetDust = clampInt(patch.setDust, 0, 99999999, existing.prismDust);
        next.prismDust = targetDust;
        next.forcedDust = targetDust;
        next.pendingDustDelta = 0;
      } else if (patch.addDust !== undefined && patch.addDust !== null && patch.addDust !== '') {
        const delta = clampInt(patch.addDust, -999999, 999999, 0);
        next.prismDust = Math.max(0, existing.prismDust + delta);
        if (next.forcedDust !== null) {
          next.forcedDust = Math.max(0, next.forcedDust + delta);
        } else {
          next.pendingDustDelta = existing.pendingDustDelta + delta;
        }
      }

      if (typeof patch.unlockAllOverride === 'boolean') {
        next.unlockAllOverride = patch.unlockAllOverride;
      }

      if (
        patch.highestUnlockedLevel !== undefined &&
        patch.highestUnlockedLevel !== null &&
        patch.highestUnlockedLevel !== ''
      ) {
        next.highestUnlockedLevel = clampInt(
          patch.highestUnlockedLevel,
          1,
          999,
          existing.highestUnlockedLevel
        );
      }

      await this.upsertPlayerRecord(next);

      if (linkedAcc) {
        const nextAcc: AccountRecord = {
          ...linkedAcc,
          pendingDustDelta: next.pendingDustDelta,
          forcedDust: next.forcedDust,
          unlockAllOverride: next.unlockAllOverride,
          games: {
            prismaSlice: {
              ...linkedAcc.games.prismaSlice,
              prismDust: next.prismDust,
              highestUnlockedLevel: next.highestUnlockedLevel,
              unlockAllOverride: next.unlockAllOverride,
            },
          },
        };
        await this.upsertAccountRecord(nextAcc);
        next.username = nextAcc.username;
        next.accountId = nextAcc.accountId;
      }

      return next;
    });
  }

  private async upsertPlayerRecord(record: PlayerRecord): Promise<void> {
    if (this.mode === 'postgres' && this.pool) {
      await this.pool.query(
        `INSERT INTO prisma_players (
           player_id, nickname, prism_dust, pending_dust_delta, forced_dust,
           highest_unlocked_level, unlock_all_override, stats_json, created_at, last_seen_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::timestamptz, $10::timestamptz)
         ON CONFLICT (player_id) DO UPDATE SET
           nickname = EXCLUDED.nickname,
           prism_dust = EXCLUDED.prism_dust,
           pending_dust_delta = EXCLUDED.pending_dust_delta,
           forced_dust = EXCLUDED.forced_dust,
           highest_unlocked_level = EXCLUDED.highest_unlocked_level,
           unlock_all_override = EXCLUDED.unlock_all_override,
           stats_json = EXCLUDED.stats_json,
           last_seen_at = EXCLUDED.last_seen_at`,
        [
          record.playerId,
          record.nickname,
          record.prismDust,
          record.pendingDustDelta,
          record.forcedDust,
          record.highestUnlockedLevel,
          record.unlockAllOverride,
          JSON.stringify(record.stats),
          record.createdAt,
          record.lastSeenAt,
        ]
      );
      return;
    }

    this.memorySnapshot.players[record.playerId] = record;
    await this.saveDiskSnapshot();
  }

  async exportBackup(): Promise<{
    signature: string;
    exportedAt: string;
    liveConfig: LiveConfig;
    players: PlayerRecord[];
    accounts: AccountRecord[];
  }> {
    const liveConfig = await this.getLiveConfig();
    const players = await this.listPlayers('');
    if (this.mode === 'disk') {
      return {
        signature: 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1',
        exportedAt: new Date().toISOString(),
        liveConfig,
        players: Object.values(this.memorySnapshot.players),
        accounts: Object.values(this.memorySnapshot.accounts),
      };
    }
    if (this.pool) {
      const res = await this.pool.query('SELECT * FROM prisma_players ORDER BY last_seen_at DESC LIMIT 10000');
      const all = res.rows
        .map((row) =>
          sanitizePlayerRecord({
            playerId: row.player_id,
            nickname: row.nickname,
            prismDust: row.prism_dust,
            pendingDustDelta: row.pending_dust_delta,
            forcedDust: row.forced_dust,
            highestUnlockedLevel: row.highest_unlocked_level,
            unlockAllOverride: row.unlock_all_override,
            stats: row.stats_json,
            createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
            lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at),
          })
        )
        .filter((x): x is PlayerRecord => x !== null);
      const accRes = await this.pool.query('SELECT * FROM prisma_accounts ORDER BY last_seen_at DESC LIMIT 10000');
      const allAcc = accRes.rows
        .map((row) => this.rowToAccount(row))
        .filter((x): x is AccountRecord => x !== null);
      return {
        signature: 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1',
        exportedAt: new Date().toISOString(),
        liveConfig,
        players: all,
        accounts: allAcc,
      };
    }
    return {
      signature: 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1',
      exportedAt: new Date().toISOString(),
      liveConfig,
      players,
      accounts: [],
    };
  }

  async importBackup(rawBackup: unknown): Promise<{ liveConfig: LiveConfig; restoredPlayers: number } | null> {
    if (!rawBackup || typeof rawBackup !== 'object') return null;
    const obj = rawBackup as Record<string, unknown>;
    if (obj.signature !== 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1') return null;

    const current = await this.getLiveConfig();
    const nextConfig = sanitizeLiveConfig(obj.liveConfig, current);
    nextConfig.revision = Math.max(current.revision + 1, nextConfig.revision + 1);
    nextConfig.updatedAt = new Date().toISOString();

    const restoredList: PlayerRecord[] = [];
    if (Array.isArray(obj.players)) {
      for (const p of obj.players.slice(0, 10000)) {
        const rec = sanitizePlayerRecord(p);
        if (rec) restoredList.push(rec);
      }
    }

    const restoredAccounts: AccountRecord[] = [];
    if (Array.isArray(obj.accounts)) {
      for (const a of obj.accounts.slice(0, 10000)) {
        const acc = sanitizeAccountRecord(a);
        if (acc) restoredAccounts.push(acc);
      }
    }

    return this.withWriteLock(async () => {
      await this.saveLiveConfig(nextConfig);
      for (const rec of restoredList) {
        await this.upsertPlayerRecord(rec);
      }
      for (const acc of restoredAccounts) {
        await this.upsertAccountRecord(acc);
      }
      return { liveConfig: nextConfig, restoredPlayers: restoredList.length };
    });
  }

  async close(): Promise<void> {
    if (this.pool) {
      const p = this.pool;
      this.pool = null;
      await p.end().catch(() => {});
    }
  }
}
