/**
 * PRISMA SLICE — Server Validation, Live-Ops Defaults & Level Sanitization
 * Pure, unit-testable functions shared across Express routes and storage layers.
 */

export interface LiveShopPrices {
  ingamePowerupCost: number;
  adRewardDust: number;
  adCooldownSec: number;
  powerups: {
    quake: number;
    chroma: number;
    blade: number;
  };
  themes: Record<string, number>;
  trails: Record<string, number>;
  finishes: Record<string, number>;
}

export interface LiveLevelDef {
  id: number;
  chapter: number;
  nameTr: string;
  nameEn: string;
  blades: number;
  starScores: [number, number, number];
  basin: 'funnel' | 'flat';
  tutorialKey?: string;
  crystals: Array<{
    color: 'amber' | 'cyan' | 'emerald' | 'ruby' | 'violet';
    pinned: boolean;
    crystalType?: 'normal' | 'resonance';
    points: Array<{ x: number; y: number }>;
  }>;
  blocks: Array<Record<string, unknown>>;
}

export interface LiveConfig {
  revision: number;
  updatedAt: string;
  gameSpeed: number;
  shopPrices: LiveShopPrices;
  levelOverrides: Record<string, LiveLevelDef>;
  customLevels: LiveLevelDef[];
  deletedLevelIds: number[];
}

export interface PlayerStatsSummary {
  totalSlices: number;
  crystalsShattered: number;
  highestCombo: number;
  totalScore: number;
  completedLevels: number;
  totalStars: number;
  playTimeSec: number;
}

export interface PlayerRecord {
  playerId: string;
  nickname: string;
  prismDust: number;
  pendingDustDelta: number;
  forcedDust: number | null;
  highestUnlockedLevel: number;
  unlockAllOverride: boolean;
  stats: PlayerStatsSummary;
  createdAt: string;
  lastSeenAt: string;
}

export interface SyncPayloadInput {
  playerId?: unknown;
  nickname?: unknown;
  prismDust?: unknown;
  highestUnlockedLevel?: unknown;
  unlockAllOverride?: unknown;
  stats?: Record<string, unknown>;
}

export const VALID_COLORS = new Set(['amber', 'cyan', 'emerald', 'ruby', 'violet']);
export const VALID_BLOCK_TYPES = new Set([
  'steel',
  'ice',
  'splitter',
  'bumper',
  'portal',
  'wind',
  'gravity_zone',
  'tint',
]);

export function createDefaultLiveConfig(): LiveConfig {
  return {
    revision: 1,
    updatedAt: new Date().toISOString(),
    gameSpeed: 0.84,
    shopPrices: {
      ingamePowerupCost: 50,
      adRewardDust: 50,
      adCooldownSec: 30,
      powerups: {
        quake: 25,
        chroma: 30,
        blade: 35,
      },
      themes: {
        crystal: 0,
        fruit_edition: 250,
      },
      trails: {
        gold_standard: 0,
        azure_plasma: 40,
        emerald_arc: 75,
        ruby_forge: 120,
      },
      finishes: {
        quartz: 0,
        obsidian_edge: 60,
        prism_royal: 110,
      },
    },
    levelOverrides: {},
    customLevels: [],
    deletedLevelIds: [],
  };
}

export function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(val, min, max, fallback));
}

export function sanitizeText(val: unknown, maxLen = 40, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function sanitizePlayerId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  if (!/^TG-[A-Z0-9]{4,12}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function generatePlayerId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `TG-${code}`;
}

export function sanitizeShopPrices(raw: unknown, base = createDefaultLiveConfig().shopPrices): LiveShopPrices {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawPowerups = (src.powerups && typeof src.powerups === 'object' ? src.powerups : {}) as Record<string, unknown>;
  const rawThemes = (src.themes && typeof src.themes === 'object' ? src.themes : {}) as Record<string, unknown>;
  const rawTrails = (src.trails && typeof src.trails === 'object' ? src.trails : {}) as Record<string, unknown>;
  const rawFinishes = (src.finishes && typeof src.finishes === 'object' ? src.finishes : {}) as Record<string, unknown>;

  const sanitizeCostMap = (
    incoming: Record<string, unknown>,
    defaults: Record<string, number>
  ): Record<string, number> => {
    const out: Record<string, number> = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (key in incoming) {
        out[key] = clampInt(incoming[key], 0, 50000, defaults[key]);
      }
    }
    return out;
  };

  return {
    ingamePowerupCost: clampInt(src.ingamePowerupCost, 0, 10000, base.ingamePowerupCost),
    adRewardDust: clampInt(src.adRewardDust, 0, 5000, base.adRewardDust),
    adCooldownSec: clampInt(src.adCooldownSec, 5, 600, base.adCooldownSec),
    powerups: {
      quake: clampInt(rawPowerups.quake, 0, 10000, base.powerups.quake),
      chroma: clampInt(rawPowerups.chroma, 0, 10000, base.powerups.chroma),
      blade: clampInt(rawPowerups.blade, 0, 10000, base.powerups.blade),
    },
    themes: sanitizeCostMap(rawThemes, base.themes),
    trails: sanitizeCostMap(rawTrails, base.trails),
    finishes: sanitizeCostMap(rawFinishes, base.finishes),
  };
}

export function sanitizeLevelDef(raw: unknown): LiveLevelDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = clampInt(obj.id, 1, 999, 0);
  if (id < 1) return null;

  const chapter = clampInt(obj.chapter, 1, 99, Math.ceil(id / 5));
  const nameTr = sanitizeText(obj.nameTr, 48, `Özel Bölüm ${id}`);
  const nameEn = sanitizeText(obj.nameEn, 48, `Custom Chamber ${id}`);
  const blades = clampInt(obj.blades, 1, 25, 3);
  const basin: 'funnel' | 'flat' = obj.basin === 'flat' ? 'flat' : 'funnel';

  let s1 = 400;
  let s2 = 800;
  let s3 = 1200;
  if (Array.isArray(obj.starScores) && obj.starScores.length >= 3) {
    s1 = clampInt(obj.starScores[0], 50, 500000, 400);
    s2 = clampInt(obj.starScores[1], s1 + 50, 600000, Math.max(s1 + 100, 800));
    s3 = clampInt(obj.starScores[2], s2 + 50, 800000, Math.max(s2 + 100, 1200));
  }

  const crystals: LiveLevelDef['crystals'] = [];
  if (Array.isArray(obj.crystals)) {
    for (const c of obj.crystals.slice(0, 24)) {
      if (!c || typeof c !== 'object') continue;
      const cr = c as Record<string, unknown>;
      const color = VALID_COLORS.has(String(cr.color))
        ? (String(cr.color) as LiveLevelDef['crystals'][0]['color'])
        : 'amber';
      const crystalType: 'normal' | 'resonance' =
        cr.crystalType === 'resonance' ? 'resonance' : 'normal';
      const pinned = cr.pinned !== false;
      if (!Array.isArray(cr.points) || cr.points.length < 3 || cr.points.length > 24) continue;
      const pts: Array<{ x: number; y: number }> = [];
      let validPts = true;
      for (const p of cr.points) {
        let px = NaN;
        let py = NaN;
        if (Array.isArray(p) && p.length >= 2) {
          px = Number(p[0]);
          py = Number(p[1]);
        } else if (p && typeof p === 'object') {
          const ptObj = p as Record<string, unknown>;
          px = Number(ptObj.x);
          py = Number(ptObj.y);
        } else {
          validPts = false;
          break;
        }
        if (!Number.isFinite(px) || !Number.isFinite(py)) {
          validPts = false;
          break;
        }
        pts.push({
          x: Math.round(clampNumber(px, 40, 860, 450) * 100) / 100,
          y: Math.round(clampNumber(py, 40, 600, 200) * 100) / 100,
        });
      }
      if (!validPts || pts.length < 3) continue;
      crystals.push({ color, pinned, crystalType, points: pts });
    }
  }

  const blocks: Array<Record<string, unknown>> = [];
  if (Array.isArray(obj.blocks)) {
    for (const b of obj.blocks.slice(0, 32)) {
      if (!b || typeof b !== 'object') continue;
      const blk = b as Record<string, unknown>;
      const type = String(blk.type || '');
      if (!VALID_BLOCK_TYPES.has(type)) continue;

      const x = Math.round(clampNumber(blk.x, 80, 820, 450) * 10) / 10;
      const y = Math.round(clampNumber(blk.y, 40, 580, 320) * 10) / 10;

      if (type === 'steel') {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 12, 650, 140),
          h: clampInt(blk.h, 12, 480, 18),
          angle: Math.round(clampNumber(blk.angle, -Math.PI, Math.PI, 0) * 1000) / 1000,
        });
      } else if (type === 'ice') {
        const sanitized: Record<string, unknown> = {
          type,
          x,
          y,
          w: clampInt(blk.w, 24, 520, 180),
          h: clampInt(blk.h, 18, 220, 24),
          angle: Math.round(clampNumber(blk.angle, -Math.PI, Math.PI, 0) * 1000) / 1000,
          hp: clampInt(blk.hp, 1, 4, 2),
        };
        if (blk.pinned === true) sanitized.pinned = true;
        if (VALID_COLORS.has(String(blk.containsColor))) {
          sanitized.containsColor = String(blk.containsColor);
        }
        if (blk.containsType === 'resonance') {
          sanitized.containsType = 'resonance';
        }
        blocks.push(sanitized);
      } else if (type === 'splitter') {
        blocks.push({
          type,
          x,
          y,
          r: clampInt(blk.r, 14, 64, 26),
          angle: Math.round(clampNumber(blk.angle, -Math.PI, Math.PI, 0) * 1000) / 1000,
        });
      } else if (type === 'bumper') {
        const sanitized: Record<string, unknown> = {
          type,
          x,
          y,
          r: clampInt(blk.r, 16, 60, 28),
          power: clampInt(blk.power, 8, 30, 17),
        };
        if (blk.aimX !== undefined && blk.aimX !== null && Number.isFinite(Number(blk.aimX))) {
          sanitized.aimX = clampInt(blk.aimX, 130, 770, 450);
        }
        blocks.push(sanitized);
      } else if (type === 'portal') {
        blocks.push({
          type,
          x,
          y,
          targetX: clampInt(blk.targetX, 130, 770, 620),
          targetY: clampInt(blk.targetY, 70, 540, 200),
          r: clampInt(blk.r, 18, 54, 30),
          pairId: sanitizeText(blk.pairId, 8, 'P1'),
          color: /^#[0-9A-Fa-f]{6}$/.test(String(blk.color || '')) ? String(blk.color) : '#38BDF8',
        });
      } else if (type === 'wind') {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 60, 460, 200),
          h: clampInt(blk.h, 50, 320, 110),
          fx: Math.round(clampNumber(blk.fx, -0.01, 0.01, 0.0022) * 10000) / 10000,
          fy: Math.round(clampNumber(blk.fy, -0.01, 0.01, -0.0005) * 10000) / 10000,
        });
      } else if (type === 'gravity_zone') {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 60, 420, 180),
          h: clampInt(blk.h, 60, 360, 180),
          mode: blk.mode === 'hyper' ? 'hyper' : 'anti',
          fx: Math.round(clampNumber(blk.fx, -0.008, 0.008, 0.0012) * 10000) / 10000,
        });
      } else if (type === 'tint') {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 50, 360, 140),
          h: clampInt(blk.h, 20, 120, 36),
          color: VALID_COLORS.has(String(blk.color)) ? String(blk.color) : 'cyan',
        });
      }
    }
  }

  // At least one crystal or encased ice crystal is needed for a playable chamber
  const hasEncased = blocks.some((b) => b.type === 'ice' && typeof b.containsColor === 'string');
  if (crystals.length === 0 && !hasEncased) {
    return null;
  }

  const out: LiveLevelDef = {
    id,
    chapter,
    nameTr,
    nameEn,
    blades,
    starScores: [s1, s2, s3],
    basin,
    crystals,
    blocks,
  };
  if (typeof obj.tutorialKey === 'string' && /^tut_l\d+$/.test(obj.tutorialKey)) {
    out.tutorialKey = obj.tutorialKey;
  }
  return out;
}

export function sanitizeLiveConfig(raw: unknown, fallback = createDefaultLiveConfig()): LiveConfig {
  if (!raw || typeof raw !== 'object') return fallback;
  const src = raw as Record<string, unknown>;

  const levelOverrides: Record<string, LiveLevelDef> = {};
  if (src.levelOverrides && typeof src.levelOverrides === 'object') {
    for (const [k, v] of Object.entries(src.levelOverrides as Record<string, unknown>)) {
      const parsed = sanitizeLevelDef(v);
      if (parsed && String(parsed.id) === k) {
        levelOverrides[k] = parsed;
      }
    }
  }

  const customLevels: LiveLevelDef[] = [];
  const seenCustomIds = new Set<number>();
  if (Array.isArray(src.customLevels)) {
    for (const item of src.customLevels.slice(0, 120)) {
      const parsed = sanitizeLevelDef(item);
      if (parsed && parsed.id > 30 && !seenCustomIds.has(parsed.id)) {
        seenCustomIds.add(parsed.id);
        customLevels.push(parsed);
      }
    }
  }
  customLevels.sort((a, b) => a.id - b.id);

  const deletedLevelIds = Array.isArray(src.deletedLevelIds)
    ? Array.from(
        new Set(
          src.deletedLevelIds
            .map((id) => clampInt(id, 31, 999, 0))
            .filter((id) => id >= 31)
        )
      )
    : [];

  return {
    revision: clampInt(src.revision, 1, 10000000, fallback.revision),
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : new Date().toISOString(),
    gameSpeed: Math.round(clampNumber(src.gameSpeed, 0.45, 1.4, fallback.gameSpeed) * 100) / 100,
    shopPrices: sanitizeShopPrices(src.shopPrices, fallback.shopPrices),
    levelOverrides,
    customLevels,
    deletedLevelIds,
  };
}

export function sanitizeStats(raw: unknown): PlayerStatsSummary {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    totalSlices: clampInt(s.totalSlices, 0, 10000000, 0),
    crystalsShattered: clampInt(s.crystalsShattered, 0, 10000000, 0),
    highestCombo: clampInt(s.highestCombo, 1, 999, 1),
    totalScore: clampInt(s.totalScore, 0, 1000000000, 0),
    completedLevels: clampInt(s.completedLevels, 0, 999, 0),
    totalStars: clampInt(s.totalStars, 0, 3000, 0),
    playTimeSec: clampInt(s.playTimeSec, 0, 100000000, 0),
  };
}

export function sanitizePlayerRecord(raw: unknown): PlayerRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const playerId = sanitizePlayerId(r.playerId);
  if (!playerId) return null;
  const now = new Date().toISOString();
  return {
    playerId,
    nickname: sanitizeText(r.nickname, 24, 'Oyuncu'),
    prismDust: clampInt(r.prismDust, 0, 99999999, 35),
    pendingDustDelta: clampInt(r.pendingDustDelta, -999999, 999999, 0),
    forcedDust:
      r.forcedDust === null || r.forcedDust === undefined
        ? null
        : clampInt(r.forcedDust, 0, 99999999, 0),
    highestUnlockedLevel: clampInt(r.highestUnlockedLevel, 1, 999, 1),
    unlockAllOverride: Boolean(r.unlockAllOverride),
    stats: sanitizeStats(r.stats),
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : now,
    lastSeenAt: typeof r.lastSeenAt === 'string' ? r.lastSeenAt : now,
  };
}

/**
 * Reconciles an incoming client sync payload with the authoritative server record.
 * - If the server lost memory/disk (e.g. Render free sleep without DB), it recovers the
 *   player's ID, Dust, unlock progress, and stats from the client payload cleanly.
 * - If the server already holds pending admin adjustments (`forcedDust`, `pendingDustDelta`,
 *   `unlockAllOverride`), it delivers those grants once and zeroes pending queues.
 */
export function reconcilePlayerSync(
  existing: PlayerRecord | null,
  input: SyncPayloadInput,
  nowIso = new Date().toISOString()
): {
  record: PlayerRecord;
  grant: {
    forcedDust: number | null;
    dustDelta: number;
    unlockAllOverride: boolean;
    highestUnlockedLevel: number;
  };
} {
  const validId = sanitizePlayerId(input.playerId) || generatePlayerId();
  const nickname = sanitizeText(input.nickname, 24, existing?.nickname || 'Oyuncu');
  const clientDust = clampInt(input.prismDust, 0, 99999999, 35);
  const clientHighest = clampInt(input.highestUnlockedLevel, 1, 999, 1);
  const clientUnlockAll = Boolean(input.unlockAllOverride);
  const clientStats = sanitizeStats(input.stats);

  if (!existing) {
    // Re-hydrate from client (first visit OR automatic recovery after Render sleep)
    const created: PlayerRecord = {
      playerId: validId,
      nickname,
      prismDust: clientDust,
      pendingDustDelta: 0,
      forcedDust: null,
      highestUnlockedLevel: clientHighest,
      unlockAllOverride: clientUnlockAll,
      stats: clientStats,
      createdAt: nowIso,
      lastSeenAt: nowIso,
    };
    return {
      record: created,
      grant: {
        forcedDust: null,
        dustDelta: 0,
        unlockAllOverride: created.unlockAllOverride,
        highestUnlockedLevel: created.highestUnlockedLevel,
      },
    };
  }

  const forcedDustToApply = existing.forcedDust;
  const deltaToApply = existing.pendingDustDelta;

  let nextDust: number;
  if (forcedDustToApply !== null) {
    nextDust = Math.max(0, forcedDustToApply);
  } else {
    nextDust = Math.max(0, clientDust + deltaToApply);
  }

  const nextHighest = Math.max(existing.highestUnlockedLevel, clientHighest);

  const updated: PlayerRecord = {
    ...existing,
    nickname,
    prismDust: nextDust,
    pendingDustDelta: 0,
    forcedDust: null,
    highestUnlockedLevel: nextHighest,
    unlockAllOverride: existing.unlockAllOverride,
    stats: {
      totalSlices: Math.max(existing.stats.totalSlices, clientStats.totalSlices),
      crystalsShattered: Math.max(existing.stats.crystalsShattered, clientStats.crystalsShattered),
      highestCombo: Math.max(existing.stats.highestCombo, clientStats.highestCombo),
      totalScore: Math.max(existing.stats.totalScore, clientStats.totalScore),
      completedLevels: Math.max(existing.stats.completedLevels, clientStats.completedLevels),
      totalStars: Math.max(existing.stats.totalStars, clientStats.totalStars),
      playTimeSec: Math.max(existing.stats.playTimeSec, clientStats.playTimeSec),
    },
    lastSeenAt: nowIso,
  };

  return {
    record: updated,
    grant: {
      forcedDust: forcedDustToApply,
      dustDelta: deltaToApply,
      unlockAllOverride: updated.unlockAllOverride,
      highestUnlockedLevel: updated.highestUnlockedLevel,
    },
  };
}
