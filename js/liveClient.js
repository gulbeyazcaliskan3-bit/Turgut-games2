/**
 * PRISMA SLICE — Client Live-Ops Sync, Offline Config Cache & In-Memory Admin Token Manager
 * Keeps gameSpeed, shopPrices, dynamic chambers, and Player ID in sync with the Express server
 * while guaranteeing 100% offline playability via cached localStorage fallback.
 * @module liveClient
 */

import {
  BASE_SIM_SPEED,
  CHAPTERS,
  INGAME_POWERUP_DUST_COST,
  LEVELS,
  POWERUP_SHOP_COSTS,
  WORKSHOP_BLOCK_THEMES,
  WORKSHOP_FINISHES,
  WORKSHOP_TRAILS,
} from './config.js';

export const LIVE_CONFIG_CACHE_KEY = 'TURGUT_PRISMA_LIVE_CONFIG_V1';
export const PLAYER_SESSION_KEY = 'TURGUT_PRISMA_SESSION_V1';

export function buildDefaultClientLiveConfig() {
  return {
    revision: 1,
    updatedAt: null,
    gameSpeed: BASE_SIM_SPEED,
    shopPrices: {
      ingamePowerupCost: INGAME_POWERUP_DUST_COST,
      adRewardDust: 50,
      adCooldownSec: 30,
      powerups: { ...POWERUP_SHOP_COSTS },
      themes: Object.fromEntries(WORKSHOP_BLOCK_THEMES.map((t) => [t.id, t.cost])),
      trails: Object.fromEntries(WORKSHOP_TRAILS.map((t) => [t.id, t.cost])),
      finishes: Object.fromEntries(WORKSHOP_FINISHES.map((f) => [f.id, f.cost])),
    },
    levelOverrides: {},
    customLevels: [],
    deletedLevelIds: [],
  };
}

export function mergeLevelsWithLiveConfig(baseLevels, liveConfig) {
  const overrides = liveConfig?.levelOverrides || {};
  const customLevels = Array.isArray(liveConfig?.customLevels) ? liveConfig.customLevels : [];
  const deletedSet = new Set(Array.isArray(liveConfig?.deletedLevelIds) ? liveConfig.deletedLevelIds : []);

  const byId = new Map();
  for (const lvl of baseLevels) {
    const ov = overrides[String(lvl.id)];
    byId.set(lvl.id, ov ? structuredClone(ov) : lvl);
  }
  for (const cust of customLevels) {
    if (cust && cust.id > 30 && !deletedSet.has(cust.id)) {
      byId.set(cust.id, structuredClone(cust));
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.id - b.id);
}

export function computeChaptersForLevels(baseChapters, mergedLevels) {
  const out = baseChapters.map((c) => ({ ...c, range: [...c.range] }));
  const maxId = mergedLevels.reduce((m, l) => Math.max(m, l.id), 30);
  if (maxId > 30) {
    let start = 31;
    let chId = 7;
    while (start <= maxId) {
      const end = start + 4;
      out.push({
        id: chId,
        nameTr: `${chId}. Özel Odalar`,
        nameEn: `${chId}. Custom Chambers`,
        range: [start, end],
      });
      start += 5;
      chId += 1;
    }
  }
  return out;
}

export class LiveClient {
  constructor(storage = null) {
    this.storage =
      storage || (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
    this.liveConfig = this._loadCachedConfig();
    this._playerToken = this._loadSessionToken();
    // Strictly kept in JS memory (never written to localStorage/sessionStorage)
    this._adminToken = null;
    this.serverStatus = null;
    this.onConfigChanged = null;
  }

  _loadSessionToken() {
    if (!this.storage) return null;
    try {
      const t = this.storage.getItem(PLAYER_SESSION_KEY);
      return t && typeof t === 'string' ? t : null;
    } catch {
      return null;
    }
  }

  setSessionToken(token) {
    this._playerToken = token || null;
    if (!this.storage) return;
    try {
      if (this._playerToken) {
        this.storage.setItem(PLAYER_SESSION_KEY, this._playerToken);
      } else {
        this.storage.removeItem(PLAYER_SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  hasSessionToken() {
    return Boolean(this._playerToken);
  }

  _loadCachedConfig() {
    const def = buildDefaultClientLiveConfig();
    if (!this.storage) return def;
    try {
      const raw = this.storage.getItem(LIVE_CONFIG_CACHE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      return {
        ...def,
        ...parsed,
        shopPrices: {
          ...def.shopPrices,
          ...(parsed?.shopPrices || {}),
          powerups: { ...def.shopPrices.powerups, ...(parsed?.shopPrices?.powerups || {}) },
          themes: { ...def.shopPrices.themes, ...(parsed?.shopPrices?.themes || {}) },
          trails: { ...def.shopPrices.trails, ...(parsed?.shopPrices?.trails || {}) },
          finishes: { ...def.shopPrices.finishes, ...(parsed?.shopPrices?.finishes || {}) },
        },
      };
    } catch {
      return def;
    }
  }

  _saveCachedConfig(cfg) {
    this.liveConfig = cfg;
    if (!this.storage) return;
    try {
      this.storage.setItem(LIVE_CONFIG_CACHE_KEY, JSON.stringify(cfg));
    } catch {
      // Ignore quota failures
    }
  }

  applyLiveConfig(cfg) {
    const def = buildDefaultClientLiveConfig();
    const merged = {
      ...def,
      ...(cfg || {}),
      shopPrices: {
        ...def.shopPrices,
        ...(cfg?.shopPrices || {}),
        powerups: { ...def.shopPrices.powerups, ...(cfg?.shopPrices?.powerups || {}) },
        themes: { ...def.shopPrices.themes, ...(cfg?.shopPrices?.themes || {}) },
        trails: { ...def.shopPrices.trails, ...(cfg?.shopPrices?.trails || {}) },
        finishes: { ...def.shopPrices.finishes, ...(cfg?.shopPrices?.finishes || {}) },
      },
    };
    const prevRev = this.liveConfig?.revision || 0;
    this._saveCachedConfig(merged);
    if (merged.revision !== prevRev && typeof this.onConfigChanged === 'function') {
      this.onConfigChanged(merged);
    }
    return merged;
  }

  getGameSpeed() {
    const sp = Number(this.liveConfig?.gameSpeed);
    return Number.isFinite(sp) ? Math.max(0.45, Math.min(1.4, sp)) : BASE_SIM_SPEED;
  }

  getIngamePowerupCost() {
    const c = Number(this.liveConfig?.shopPrices?.ingamePowerupCost);
    return Number.isFinite(c) && c >= 0 ? Math.round(c) : INGAME_POWERUP_DUST_COST;
  }

  getAdRewardDust() {
    const c = Number(this.liveConfig?.shopPrices?.adRewardDust);
    return Number.isFinite(c) && c >= 0 ? Math.round(c) : 50;
  }

  getAdCooldownSec() {
    const c = Number(this.liveConfig?.shopPrices?.adCooldownSec);
    return Number.isFinite(c) && c >= 5 ? Math.round(c) : 30;
  }

  getPowerupShopCosts() {
    return {
      ...POWERUP_SHOP_COSTS,
      ...(this.liveConfig?.shopPrices?.powerups || {}),
    };
  }

  getThemeCost(id, fallback) {
    const map = this.liveConfig?.shopPrices?.themes || {};
    return typeof map[id] === 'number' ? map[id] : fallback;
  }

  getTrailCost(id, fallback) {
    const map = this.liveConfig?.shopPrices?.trails || {};
    return typeof map[id] === 'number' ? map[id] : fallback;
  }

  getFinishCost(id, fallback) {
    const map = this.liveConfig?.shopPrices?.finishes || {};
    return typeof map[id] === 'number' ? map[id] : fallback;
  }

  getLevels() {
    return mergeLevelsWithLiveConfig(LEVELS, this.liveConfig);
  }

  getLevelById(id) {
    const list = this.getLevels();
    return list.find((l) => l.id === id) || list[0];
  }

  getChapters() {
    return computeChaptersForLevels(CHAPTERS, this.getLevels());
  }

  getTotalLevelsCount() {
    return this.getLevels().length;
  }

  getMaxStars() {
    return this.getLevels().length * 3;
  }

  async fetchLiveConfig() {
    try {
      const res = await fetch('/api/live-config', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      return this.applyLiveConfig(data);
    } catch {
      return null;
    }
  }

  async checkUsername(username) {
    try {
      const res = await fetch(`/api/auth/check-username?username=${encodeURIComponent(username)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return { valid: false, available: false };
      return await res.json();
    } catch {
      return { valid: true, available: true, offline: true };
    }
  }

  async registerAccount(username, password, saveManager = null) {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        password,
        seedSave: saveManager ? { settings: saveManager.data.settings } : undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Hesap oluşturulamadı.');
    }
    if (data.token) {
      this.setSessionToken(data.token);
    }
    if (saveManager && data.account) {
      saveManager.applyFullAccountSave(data.account);
    }
    return data;
  }

  async loginAccount(username, password, saveManager = null) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Giriş yapılamadı.');
    }
    if (data.token) {
      this.setSessionToken(data.token);
    }
    if (saveManager && data.account) {
      saveManager.applyFullAccountSave(data.account);
    }
    return data;
  }

  async restoreSession(saveManager = null) {
    const headers = {};
    if (this._playerToken) {
      headers.Authorization = `Bearer ${this._playerToken}`;
    }
    try {
      const res = await fetch('/api/auth/session', {
        cache: 'no-store',
        headers,
      });
      if (!res.ok) {
        return {
          authenticated: Boolean(this._playerToken && saveManager?.data?.account?.username),
          offline: true,
          account: null,
        };
      }
      const data = await res.json();
      if (!data.authenticated || !data.account) {
        this.setSessionToken(null);
        return { authenticated: false, offline: false, account: null };
      }
      if (data.token && !this._playerToken) {
        this.setSessionToken(data.token);
      }
      if (saveManager && data.account) {
        saveManager.applyFullAccountSave(data.account);
      }
      return { authenticated: true, offline: false, account: data.account };
    } catch {
      // Offline fallback if session token + local account cache already exist
      return {
        authenticated: Boolean(this._playerToken && saveManager?.data?.account?.username),
        offline: true,
        account: null,
      };
    }
  }

  async syncAccount(saveManager) {
    if (!saveManager || !this._playerToken) return null;
    try {
      const res = await fetch('/api/auth/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this._playerToken}`,
        },
        body: JSON.stringify({ prismaSlice: saveManager.exportSyncableSlice() }),
      });
      if (res.status === 401) {
        this.setSessionToken(null);
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.account) {
        saveManager.applyFullAccountSave(data.account, data.grant);
      }
      return data;
    } catch {
      return null;
    }
  }

  async logoutAccount(saveManager = null) {
    try {
      if (saveManager && this._playerToken) {
        await this.syncAccount(saveManager);
      }
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore offline logout network error
    }
    this.setSessionToken(null);
    if (saveManager) {
      saveManager.resetForLogout();
    }
  }

  async deleteAccount(saveManager = null) {
    const headers = {};
    if (this._playerToken) {
      headers.Authorization = `Bearer ${this._playerToken}`;
    }
    try {
      const res = await fetch('/api/auth/account', {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Hesap silinemedi.');
      }
    } finally {
      this.setSessionToken(null);
      if (saveManager) {
        saveManager.reset();
      }
    }
    return { ok: true };
  }

  async syncPlayer(saveManager) {
    if (!saveManager) return null;
    if (this._playerToken) {
      return this.syncAccount(saveManager);
    }
    const d = saveManager.data;
    try {
      const res = await fetch('/api/player/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: d.playerId,
          nickname: d.nickname || 'Oyuncu',
          prismDust: d.prismDust,
          highestUnlockedLevel: d.highestUnlockedLevel,
          unlockAllOverride: Boolean(d.unlockAllOverride),
          stats: {
            totalSlices: d.stats.totalSlices,
            crystalsShattered: d.stats.crystalsShattered,
            highestCombo: d.stats.highestCombo,
            totalScore: d.stats.totalScore,
            completedLevels: saveManager.getCompletedLevelsCount(),
            totalStars: saveManager.getTotalStars(),
            playTimeSec: d.stats.playTimeSec,
          },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.player?.playerId && data.player.playerId !== d.playerId) {
        d.playerId = data.player.playerId;
        saveManager.save();
      }
      const changed = saveManager.applyServerSyncGrant(data?.grant);
      return { ...data, changed };
    } catch {
      return null;
    }
  }

  // =========================================================================
  // ADMIN AUTH & LIVE-OPS API (In-Memory Bearer Token Only)
  // =========================================================================
  isAdminAuthenticated() {
    return Boolean(this._adminToken);
  }

  logoutAdmin() {
    this._adminToken = null;
  }

  async _adminFetch(url, options = {}) {
    if (!this._adminToken) {
      throw new Error('Yönetici oturumu aktif değil.');
    }
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
      Authorization: `Bearer ${this._adminToken}`,
    };
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      this._adminToken = null;
      throw new Error(data.error || 'Oturum süresi doldu, tekrar giriş yapın.');
    }
    if (!res.ok) {
      throw new Error(data.error || 'İşlem başarısız oldu.');
    }
    return data;
  }

  async getAdminStatus() {
    const res = await fetch('/api/admin/status', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sunucu durumu alınamadı.');
    this.serverStatus = data;
    return data;
  }

  async setupAdmin(password) {
    const res = await fetch('/api/admin/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Kurulum başarısız oldu.');
    this._adminToken = data.token;
    this.serverStatus = data.status;
    return data;
  }

  async loginAdmin(password) {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Giriş başarısız.');
    this._adminToken = data.token;
    this.serverStatus = data.status;
    return data;
  }

  async fetchAdminConfig() {
    const data = await this._adminFetch('/api/admin/config', { cache: 'no-store' });
    this.serverStatus = {
      persistenceMode: data.persistenceMode,
      isDurable: data.isDurable,
      ephemeralWarning: data.ephemeralWarning,
    };
    if (data.liveConfig) this.applyLiveConfig(data.liveConfig);
    return data;
  }

  async publishConfig(payload) {
    const data = await this._adminFetch('/api/admin/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    if (data.liveConfig) this.applyLiveConfig(data.liveConfig);
    return data.liveConfig;
  }

  async publishLevel(level) {
    const data = await this._adminFetch('/api/admin/levels', {
      method: 'PUT',
      body: JSON.stringify({ level }),
    });
    if (data.config) this.applyLiveConfig(data.config);
    return data;
  }

  async deleteLevel(levelId) {
    const data = await this._adminFetch(`/api/admin/levels/${encodeURIComponent(levelId)}`, {
      method: 'DELETE',
    });
    if (data.liveConfig) this.applyLiveConfig(data.liveConfig);
    return data.liveConfig;
  }

  async fetchPlayers(q = '') {
    const query = q ? `?q=${encodeURIComponent(q)}` : '';
    const data = await this._adminFetch(`/api/admin/players${query}`, { cache: 'no-store' });
    return Array.isArray(data.players) ? data.players : [];
  }

  async updatePlayer(playerId, patch) {
    const data = await this._adminFetch(`/api/admin/players/${encodeURIComponent(playerId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return data.player;
  }

  async deletePlayer(targetKey) {
    const data = await this._adminFetch(`/api/admin/players/${encodeURIComponent(targetKey)}`, {
      method: 'DELETE',
    });
    return data;
  }

  async exportLiveOpsBackup() {
    return this._adminFetch('/api/admin/backup', { cache: 'no-store' });
  }

  async importLiveOpsBackup(backupPayload) {
    const data = await this._adminFetch('/api/admin/backup/restore', {
      method: 'POST',
      body: JSON.stringify(backupPayload),
    });
    if (data.liveConfig) this.applyLiveConfig(data.liveConfig);
    return data;
  }
}
