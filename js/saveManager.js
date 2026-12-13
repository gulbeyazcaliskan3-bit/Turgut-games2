/**
 * PRISMA SLICE — Save Manager & JSON Backup System
 * Persists all progress under localStorage key: TURGUT_PRISMA_SAVE_V1
 * @module saveManager
 */

import {
  ONE_SLICE_MASTER_DUST,
  SAVE_STORAGE_KEY,
  TOTAL_LEVELS,
} from './config.js';

export function generateLocalPlayerId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `TG-${code}`;
}

function sanitizeLocalPlayerId(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  return /^TG-[A-Z0-9]{4,12}$/.test(clean) ? clean : null;
}

export function createDefaultSave() {
  return {
    version: 1,
    studio: 'TURGUT_GAMES',
    playerId: generateLocalPlayerId(),
    nickname: 'Oyuncu',
    account: {
      accountId: null,
      username: null,
    },
    highestUnlockedLevel: 1,
    unlockAllOverride: false,
    prismDust: 35,
    levels: {
      // [levelId]: { stars: number, bestScore: number, completed: boolean, oneSliceMaster?: boolean }
    },
    powerups: {
      quake: 2,
      chroma: 2,
      blade: 2,
    },
    workshop: {
      unlockedTrails: ['gold_standard'],
      equippedTrail: 'gold_standard',
      unlockedFinishes: ['quartz'],
      equippedFinish: 'quartz',
      unlockedBlockThemes: ['crystal'],
      equippedBlockTheme: 'crystal',
    },
    stats: {
      totalSlices: 0,
      crystalsShattered: 0,
      highestCombo: 1,
      totalScore: 0,
      iceBroken: 0,
      portalWarps: 0,
      powerupsUsed: 0,
      playTimeSec: 0,
      oneSliceClears: 0,
    },
    achievements: [],
    settings: {
      language: 'tr',
      masterVolume: 0.75,
      sfxVolume: 0.85,
      musicVolume: 0.55,
      musicEnabled: true,
      muted: false,
      ambientEnabled: true,
      screenShake: true,
      haptics: true,
      reduceMotion: false,
    },
  };
}

function mergeSaveWithDefaults(raw) {
  const def = createDefaultSave();
  if (!raw || typeof raw !== 'object') return def;

  const merged = {
    ...def,
    version: 1,
    studio: 'TURGUT_GAMES',
    playerId: sanitizeLocalPlayerId(raw.playerId) || def.playerId,
    nickname:
      typeof raw.nickname === 'string' && raw.nickname.trim()
        ? raw.nickname.replace(/[<>]/g, '').trim().slice(0, 24)
        : def.nickname,
    account: {
      accountId: typeof raw.account?.accountId === 'string' ? raw.account.accountId : null,
      username: typeof raw.account?.username === 'string' ? raw.account.username : null,
    },
    highestUnlockedLevel: Math.max(1, Math.min(999, Number(raw.highestUnlockedLevel) || 1)),
    unlockAllOverride: Boolean(raw.unlockAllOverride),
    prismDust: Math.max(0, Math.floor(Number(raw.prismDust) || 0)),
    levels: {},
    powerups: {
      quake: Math.max(0, Math.floor(Number(raw.powerups?.quake ?? def.powerups.quake))),
      chroma: Math.max(0, Math.floor(Number(raw.powerups?.chroma ?? def.powerups.chroma))),
      blade: Math.max(0, Math.floor(Number(raw.powerups?.blade ?? def.powerups.blade))),
    },
    workshop: {
      unlockedTrails: Array.isArray(raw.workshop?.unlockedTrails)
        ? Array.from(new Set(['gold_standard', ...raw.workshop.unlockedTrails]))
        : def.workshop.unlockedTrails,
      equippedTrail: typeof raw.workshop?.equippedTrail === 'string'
        ? raw.workshop.equippedTrail
        : 'gold_standard',
      unlockedFinishes: Array.isArray(raw.workshop?.unlockedFinishes)
        ? Array.from(new Set(['quartz', ...raw.workshop.unlockedFinishes]))
        : def.workshop.unlockedFinishes,
      equippedFinish: typeof raw.workshop?.equippedFinish === 'string'
        ? raw.workshop.equippedFinish
        : 'quartz',
      unlockedBlockThemes: Array.isArray(raw.workshop?.unlockedBlockThemes)
        ? Array.from(new Set(['crystal', ...raw.workshop.unlockedBlockThemes.filter((id) => typeof id === 'string')]))
        : def.workshop.unlockedBlockThemes,
      equippedBlockTheme: typeof raw.workshop?.equippedBlockTheme === 'string'
        ? raw.workshop.equippedBlockTheme
        : 'crystal',
    },
    stats: {
      totalSlices: Math.max(0, Math.floor(Number(raw.stats?.totalSlices) || 0)),
      crystalsShattered: Math.max(0, Math.floor(Number(raw.stats?.crystalsShattered) || 0)),
      highestCombo: Math.max(1, Math.floor(Number(raw.stats?.highestCombo) || 1)),
      totalScore: Math.max(0, Math.floor(Number(raw.stats?.totalScore) || 0)),
      iceBroken: Math.max(0, Math.floor(Number(raw.stats?.iceBroken) || 0)),
      portalWarps: Math.max(0, Math.floor(Number(raw.stats?.portalWarps) || 0)),
      powerupsUsed: Math.max(0, Math.floor(Number(raw.stats?.powerupsUsed) || 0)),
      playTimeSec: Math.max(0, Math.floor(Number(raw.stats?.playTimeSec) || 0)),
      oneSliceClears: Math.max(0, Math.floor(Number(raw.stats?.oneSliceClears) || 0)),
    },
    achievements: Array.isArray(raw.achievements)
      ? Array.from(new Set(raw.achievements.filter((a) => typeof a === 'string')))
      : [],
    settings: {
      language: raw.settings?.language === 'en' ? 'en' : 'tr',
      masterVolume: clamp01(raw.settings?.masterVolume, def.settings.masterVolume),
      sfxVolume: clamp01(raw.settings?.sfxVolume, def.settings.sfxVolume),
      musicVolume: clamp01(raw.settings?.musicVolume, def.settings.musicVolume),
      musicEnabled: raw.settings?.musicEnabled !== false,
      muted: Boolean(raw.settings?.muted),
      ambientEnabled: raw.settings?.ambientEnabled !== false,
      screenShake: raw.settings?.screenShake !== false,
      haptics: raw.settings?.haptics !== false,
      reduceMotion: Boolean(raw.settings?.reduceMotion),
    },
  };

  let oneSliceCountFromLevels = 0;
  if (raw.levels && typeof raw.levels === 'object') {
    for (const [lvlKey, data] of Object.entries(raw.levels)) {
      const id = Number(lvlKey);
      if (id >= 1 && id <= 999 && data && typeof data === 'object') {
        const oneSliceMaster = Boolean(data.oneSliceMaster);
        if (oneSliceMaster) oneSliceCountFromLevels += 1;
        merged.levels[id] = {
          stars: Math.max(0, Math.min(3, Math.floor(Number(data.stars) || 0))),
          bestScore: Math.max(0, Math.floor(Number(data.bestScore) || 0)),
          completed: Boolean(data.completed),
          oneSliceMaster,
        };
      }
    }
  }

  if (merged.levels[25]?.completed && merged.highestUnlockedLevel < 26) {
    merged.highestUnlockedLevel = 26;
  }
  if (merged.stats.oneSliceClears < oneSliceCountFromLevels) {
    merged.stats.oneSliceClears = oneSliceCountFromLevels;
  }

  return merged;
}

function clamp01(val, fallback) {
  const num = Number(val);
  if (Number.isNaN(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

export class SaveManager {
  constructor(storage = null) {
    this.storage = storage || (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
    this.data = this.load();
    // Ensure newly generated playerId persists immediately across reloads
    if (this.storage && !this.storage.getItem(SAVE_STORAGE_KEY)) {
      this.save();
    }
  }

  load() {
    if (!this.storage) return createDefaultSave();
    try {
      const rawStr = this.storage.getItem(SAVE_STORAGE_KEY);
      if (!rawStr) return createDefaultSave();
      const parsed = JSON.parse(rawStr);
      return mergeSaveWithDefaults(parsed);
    } catch {
      return createDefaultSave();
    }
  }

  save() {
    if (!this.storage) return;
    try {
      this.storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Ignore storage quota restrictions gracefully
    }
  }

  getTotalStars() {
    let total = 0;
    for (const lvl of Object.values(this.data.levels)) {
      total += lvl.stars || 0;
    }
    return total;
  }

  getCompletedLevelsCount() {
    let count = 0;
    for (const lvl of Object.values(this.data.levels)) {
      if (lvl.completed) count++;
    }
    return count;
  }

  applyServerSyncGrant(grant) {
    if (!grant || typeof grant !== 'object') return false;
    let changed = false;

    if (grant.forcedDust !== null && grant.forcedDust !== undefined && Number.isFinite(Number(grant.forcedDust))) {
      const nextDust = Math.max(0, Math.floor(Number(grant.forcedDust)));
      if (nextDust !== this.data.prismDust) {
        this.data.prismDust = nextDust;
        changed = true;
      }
    } else if (Number.isFinite(Number(grant.dustDelta)) && Number(grant.dustDelta) !== 0) {
      const nextDust = Math.max(0, this.data.prismDust + Math.round(Number(grant.dustDelta)));
      if (nextDust !== this.data.prismDust) {
        this.data.prismDust = nextDust;
        changed = true;
      }
    }

    if (typeof grant.unlockAllOverride === 'boolean' && grant.unlockAllOverride !== this.data.unlockAllOverride) {
      this.data.unlockAllOverride = grant.unlockAllOverride;
      changed = true;
    }

    if (Number.isFinite(Number(grant.highestUnlockedLevel))) {
      const serverHigh = Math.max(1, Math.floor(Number(grant.highestUnlockedLevel)));
      if (serverHigh > this.data.highestUnlockedLevel) {
        this.data.highestUnlockedLevel = serverHigh;
        changed = true;
      }
    }

    if (changed) {
      this.save();
    }
    return changed;
  }

  exportSyncableSlice() {
    const d = this.data;
    return {
      highestUnlockedLevel: d.highestUnlockedLevel,
      unlockAllOverride: Boolean(d.unlockAllOverride),
      prismDust: d.prismDust,
      levels: d.levels,
      powerups: d.powerups,
      workshop: d.workshop,
      stats: {
        ...d.stats,
        completedLevels: this.getCompletedLevelsCount(),
        totalStars: this.getTotalStars(),
      },
      achievements: d.achievements,
      settings: d.settings,
    };
  }

  applyFullAccountSave(account, grant = null) {
    if (!account || typeof account !== 'object') return false;
    const slice = account.games?.prismaSlice;
    if (!slice || typeof slice !== 'object') return false;

    const merged = mergeSaveWithDefaults({
      ...slice,
      playerId: account.playerId,
      nickname: account.username,
      account: {
        accountId: account.accountId,
        username: account.username,
      },
      unlockAllOverride: Boolean(account.unlockAllOverride || slice.unlockAllOverride),
    });

    this.data = merged;
    if (grant) {
      this.applyServerSyncGrant(grant);
    } else {
      this.save();
    }
    return true;
  }

  resetForLogout() {
    const prevSettings = { ...this.data.settings };
    this.data = createDefaultSave();
    this.data.settings = prevSettings;
    this.save();
  }

  recordLevelClear(levelId, score, stars, options = {}) {
    const {
      isOneSliceMaster = false,
      comboBonusDust = 0,
      maxLevels = TOTAL_LEVELS,
    } = options;
    const prev = this.data.levels[levelId] || {
      stars: 0,
      bestScore: 0,
      completed: false,
      oneSliceMaster: false,
    };
    const newStars = Math.max(prev.stars, stars);
    const starDelta = Math.max(0, newStars - prev.stars);
    const firstClearBonus = prev.completed ? 0 : 12;
    const isNewOneSliceMaster = Boolean(isOneSliceMaster && !prev.oneSliceMaster);
    const oneSliceDust = isNewOneSliceMaster
      ? ONE_SLICE_MASTER_DUST
      : isOneSliceMaster
      ? 8
      : 0;
    const chainDust = Math.max(0, Math.floor(Number(comboBonusDust) || 0));
    const dustEarned =
      firstClearBonus +
      starDelta * 10 +
      Math.max(4, Math.floor(score / 180)) +
      oneSliceDust +
      chainDust;

    this.data.levels[levelId] = {
      stars: newStars,
      bestScore: Math.max(prev.bestScore, score),
      completed: true,
      oneSliceMaster: Boolean(prev.oneSliceMaster || isOneSliceMaster),
    };

    if (isNewOneSliceMaster) {
      this.data.stats.oneSliceClears = (this.data.stats.oneSliceClears || 0) + 1;
    }

    const levelCap = Math.max(TOTAL_LEVELS, Number(maxLevels) || TOTAL_LEVELS);
    if (levelId >= this.data.highestUnlockedLevel && levelId < levelCap) {
      this.data.highestUnlockedLevel = levelId + 1;
    }

    this.data.prismDust += dustEarned;
    this.data.stats.totalScore += score;
    this.save();

    return {
      dustEarned,
      starDelta,
      isFirstClear: !prev.completed,
      isNewOneSliceMaster,
      oneSliceDust,
      chainDust,
    };
  }

  exportBackupJSON() {
    const payload = {
      signature: SAVE_STORAGE_KEY,
      exportedAt: new Date().toISOString(),
      payload: this.data,
    };
    return JSON.stringify(payload, null, 2);
  }

  importBackupJSON(jsonString) {
    try {
      const parsed = JSON.parse(jsonString);
      const source = parsed && parsed.signature === SAVE_STORAGE_KEY && parsed.payload
        ? parsed.payload
        : parsed;

      if (!source || typeof source !== 'object' || source.studio !== 'TURGUT_GAMES') {
        return false;
      }

      this.data = mergeSaveWithDefaults(source);
      this.save();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Consumes 1 stored power-up if available, or directly spends `cost` Prism Dust
   * when inventory is 0 so buttons stay actionable in-game.
   */
  buyAndConsumePowerup(key, cost = 50) {
    if (!this.data.powerups || !(key in this.data.powerups)) {
      return { ok: false, usedDust: false, cost: 0 };
    }
    if (this.data.powerups[key] > 0) {
      this.data.powerups[key] -= 1;
      this.data.stats.powerupsUsed += 1;
      this.save();
      return { ok: true, usedDust: false, cost: 0 };
    }
    if (this.data.prismDust >= cost) {
      this.data.prismDust -= cost;
      this.data.stats.powerupsUsed += 1;
      this.save();
      return { ok: true, usedDust: true, cost };
    }
    return { ok: false, usedDust: false, cost };
  }

  addDust(amount) {
    const delta = Math.round(Number(amount) || 0);
    if (delta === 0) return this.data.prismDust;
    this.data.prismDust = Math.max(0, this.data.prismDust + delta);
    this.save();
    return this.data.prismDust;
  }

  resetAll() {
    const lang = this.data.settings.language;
    this.data = createDefaultSave();
    this.data.settings.language = lang;
    this.save();
  }
}
