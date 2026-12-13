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
  reconcilePlayerSync,
  sanitizeLevelDef,
  sanitizeLiveConfig,
  sanitizePlayerId,
  sanitizePlayerRecord,
  sanitizeShopPrices,
  clampInt,
  clampNumber,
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
      this.memorySnapshot = {
        version: 1,
        adminPasswordHash:
          typeof parsed.adminPasswordHash === 'string' ? parsed.adminPasswordHash : null,
        liveConfig: sanitizeLiveConfig(parsed.liveConfig),
        players,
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
    const q = searchQuery.trim().toLowerCase();
    if (this.mode === 'postgres' && this.pool) {
      const res = q
        ? await this.pool.query(
            `SELECT * FROM prisma_players
             WHERE LOWER(player_id) LIKE $1 OR LOWER(nickname) LIKE $1
             ORDER BY last_seen_at DESC
             LIMIT 100`,
            [`%${q}%`]
          )
        : await this.pool.query(
            'SELECT * FROM prisma_players ORDER BY last_seen_at DESC LIMIT 100'
          );
      return res.rows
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
    }

    const all = Object.values(this.memorySnapshot.players);
    const filtered = q
      ? all.filter(
          (p) =>
            p.playerId.toLowerCase().includes(q) ||
            p.nickname.toLowerCase().includes(q)
        )
      : all;
    return filtered
      .sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || ''))
      .slice(0, 100);
  }

  async adminUpdatePlayer(
    playerId: string,
    patch: {
      addDust?: unknown;
      setDust?: unknown;
      unlockAllOverride?: unknown;
      highestUnlockedLevel?: unknown;
    }
  ): Promise<PlayerRecord | null> {
    const cleanId = sanitizePlayerId(playerId);
    if (!cleanId) return null;

    return this.withWriteLock(async () => {
      const existing = await this.getPlayer(cleanId);
      if (!existing) return null;

      const next: PlayerRecord = { ...existing };

      if (patch.setDust !== undefined && patch.setDust !== null && patch.setDust !== '') {
        const target = clampInt(patch.setDust, 0, 99999999, existing.prismDust);
        next.prismDust = target;
        next.forcedDust = target;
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
  }> {
    const liveConfig = await this.getLiveConfig();
    const players = await this.listPlayers('');
    if (this.mode === 'disk') {
      return {
        signature: 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1',
        exportedAt: new Date().toISOString(),
        liveConfig,
        players: Object.values(this.memorySnapshot.players),
      };
    }
    // In Postgres, fetch full players table up to 10,000 rows for full backup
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
      return {
        signature: 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1',
        exportedAt: new Date().toISOString(),
        liveConfig,
        players: all,
      };
    }
    return {
      signature: 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1',
      exportedAt: new Date().toISOString(),
      liveConfig,
      players,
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

    return this.withWriteLock(async () => {
      await this.saveLiveConfig(nextConfig);
      for (const rec of restoredList) {
        await this.upsertPlayerRecord(rec);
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
