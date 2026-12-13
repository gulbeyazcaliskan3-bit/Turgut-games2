// server.ts
import "dotenv/config";
import express from "express";
import fs2 from "node:fs";
import path2 from "node:path";
import { pathToFileURL } from "node:url";

// server/auth.ts
import crypto from "node:crypto";
var EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString("hex");
var TOKEN_TTL_MS = 12 * 60 * 60 * 1e3;
var LOGIN_WINDOW_MS = 5 * 60 * 1e3;
var MAX_ATTEMPTS_PER_WINDOW = 12;
var loginAttempts = /* @__PURE__ */ new Map();
function getSigningSecret() {
  const envSecret = process.env.SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_SIGNING_SECRET;
}
function getEnvPasscode() {
  return (process.env.ADMIN_PASSCODE || "").trim();
}
function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPasswordScrypt(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, hexKey] = storedHash.split(":");
  if (!salt || !hexKey) return false;
  try {
    const keyBuf = Buffer.from(hexKey, "hex");
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}
function verifyPlaintextPasscode(candidate, expected) {
  if (!candidate || !expected) return false;
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
function issueAdminToken(ttlMs = TOKEN_TTL_MS) {
  const payload = {
    role: "admin",
    iat: Date.now(),
    exp: Date.now() + ttlMs,
    nonce: crypto.randomBytes(8).toString("hex")
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifyAdminToken(token) {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [body, sig] = parts;
  if (!body || !sig) return false;
  try {
    const expectedSig = crypto.createHmac("sha256", getSigningSecret()).update(body).digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return false;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.role !== "admin") return false;
    if (typeof payload.exp !== "number" || Date.now() > payload.exp) return false;
    return true;
  } catch {
    return false;
  }
}
function checkLoginRateLimit(clientKey) {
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
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1e3))
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}
function resetLoginRateLimit(clientKey) {
  loginAttempts.delete(clientKey);
}
function requireAdminAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match || !verifyAdminToken(match[1])) {
    res.status(401).json({ error: "Yetkisiz eri\u015Fim. L\xFCtfen y\xF6netici \u015Fifresiyle giri\u015F yap\u0131n." });
    return;
  }
  next();
}

// server/store.ts
import fs from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

// server/validation.ts
var VALID_COLORS = /* @__PURE__ */ new Set(["amber", "cyan", "emerald", "ruby", "violet"]);
var VALID_BLOCK_TYPES = /* @__PURE__ */ new Set([
  "steel",
  "ice",
  "splitter",
  "bumper",
  "portal",
  "wind",
  "gravity_zone",
  "tint"
]);
function createDefaultLiveConfig() {
  return {
    revision: 1,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    gameSpeed: 0.84,
    shopPrices: {
      ingamePowerupCost: 50,
      adRewardDust: 50,
      adCooldownSec: 30,
      powerups: {
        quake: 25,
        chroma: 30,
        blade: 35
      },
      themes: {
        crystal: 0,
        fruit_edition: 250
      },
      trails: {
        gold_standard: 0,
        azure_plasma: 40,
        emerald_arc: 75,
        ruby_forge: 120
      },
      finishes: {
        quartz: 0,
        obsidian_edge: 60,
        prism_royal: 110
      }
    },
    levelOverrides: {},
    customLevels: [],
    deletedLevelIds: []
  };
}
function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}
function clampInt(val, min, max, fallback) {
  return Math.round(clampNumber(val, min, max, fallback));
}
function sanitizeText(val, maxLen = 40, fallback = "") {
  if (typeof val !== "string") return fallback;
  const cleaned = val.replace(/[<>]/g, "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, maxLen);
  return cleaned || fallback;
}
function sanitizePlayerId(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toUpperCase();
  if (!/^TG-[A-Z0-9]{4,12}$/.test(normalized)) {
    return null;
  }
  return normalized;
}
function generatePlayerId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `TG-${code}`;
}
function sanitizeShopPrices(raw, base = createDefaultLiveConfig().shopPrices) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawPowerups = src.powerups && typeof src.powerups === "object" ? src.powerups : {};
  const rawThemes = src.themes && typeof src.themes === "object" ? src.themes : {};
  const rawTrails = src.trails && typeof src.trails === "object" ? src.trails : {};
  const rawFinishes = src.finishes && typeof src.finishes === "object" ? src.finishes : {};
  const sanitizeCostMap = (incoming, defaults) => {
    const out = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (key in incoming) {
        out[key] = clampInt(incoming[key], 0, 5e4, defaults[key]);
      }
    }
    return out;
  };
  return {
    ingamePowerupCost: clampInt(src.ingamePowerupCost, 0, 1e4, base.ingamePowerupCost),
    adRewardDust: clampInt(src.adRewardDust, 0, 5e3, base.adRewardDust),
    adCooldownSec: clampInt(src.adCooldownSec, 5, 600, base.adCooldownSec),
    powerups: {
      quake: clampInt(rawPowerups.quake, 0, 1e4, base.powerups.quake),
      chroma: clampInt(rawPowerups.chroma, 0, 1e4, base.powerups.chroma),
      blade: clampInt(rawPowerups.blade, 0, 1e4, base.powerups.blade)
    },
    themes: sanitizeCostMap(rawThemes, base.themes),
    trails: sanitizeCostMap(rawTrails, base.trails),
    finishes: sanitizeCostMap(rawFinishes, base.finishes)
  };
}
function sanitizeLevelDef(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  const id = clampInt(obj.id, 1, 999, 0);
  if (id < 1) return null;
  const chapter = clampInt(obj.chapter, 1, 99, Math.ceil(id / 5));
  const nameTr = sanitizeText(obj.nameTr, 48, `\xD6zel B\xF6l\xFCm ${id}`);
  const nameEn = sanitizeText(obj.nameEn, 48, `Custom Chamber ${id}`);
  const blades = clampInt(obj.blades, 1, 25, 3);
  const basin = obj.basin === "flat" ? "flat" : "funnel";
  let s1 = 400;
  let s2 = 800;
  let s3 = 1200;
  if (Array.isArray(obj.starScores) && obj.starScores.length >= 3) {
    s1 = clampInt(obj.starScores[0], 50, 5e5, 400);
    s2 = clampInt(obj.starScores[1], s1 + 50, 6e5, Math.max(s1 + 100, 800));
    s3 = clampInt(obj.starScores[2], s2 + 50, 8e5, Math.max(s2 + 100, 1200));
  }
  const crystals = [];
  if (Array.isArray(obj.crystals)) {
    for (const c of obj.crystals.slice(0, 24)) {
      if (!c || typeof c !== "object") continue;
      const cr = c;
      const color = VALID_COLORS.has(String(cr.color)) ? String(cr.color) : "amber";
      const crystalType = cr.crystalType === "resonance" ? "resonance" : "normal";
      const pinned = cr.pinned !== false;
      if (!Array.isArray(cr.points) || cr.points.length < 3 || cr.points.length > 24) continue;
      const pts = [];
      let validPts = true;
      for (const p of cr.points) {
        let px = NaN;
        let py = NaN;
        if (Array.isArray(p) && p.length >= 2) {
          px = Number(p[0]);
          py = Number(p[1]);
        } else if (p && typeof p === "object") {
          const ptObj = p;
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
          y: Math.round(clampNumber(py, 40, 600, 200) * 100) / 100
        });
      }
      if (!validPts || pts.length < 3) continue;
      crystals.push({ color, pinned, crystalType, points: pts });
    }
  }
  const blocks = [];
  if (Array.isArray(obj.blocks)) {
    for (const b of obj.blocks.slice(0, 32)) {
      if (!b || typeof b !== "object") continue;
      const blk = b;
      const type = String(blk.type || "");
      if (!VALID_BLOCK_TYPES.has(type)) continue;
      const x = Math.round(clampNumber(blk.x, 80, 820, 450) * 10) / 10;
      const y = Math.round(clampNumber(blk.y, 40, 580, 320) * 10) / 10;
      if (type === "steel") {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 12, 650, 140),
          h: clampInt(blk.h, 12, 480, 18),
          angle: Math.round(clampNumber(blk.angle, -Math.PI, Math.PI, 0) * 1e3) / 1e3
        });
      } else if (type === "ice") {
        const sanitized = {
          type,
          x,
          y,
          w: clampInt(blk.w, 24, 520, 180),
          h: clampInt(blk.h, 18, 220, 24),
          angle: Math.round(clampNumber(blk.angle, -Math.PI, Math.PI, 0) * 1e3) / 1e3,
          hp: clampInt(blk.hp, 1, 4, 2)
        };
        if (blk.pinned === true) sanitized.pinned = true;
        if (VALID_COLORS.has(String(blk.containsColor))) {
          sanitized.containsColor = String(blk.containsColor);
        }
        if (blk.containsType === "resonance") {
          sanitized.containsType = "resonance";
        }
        blocks.push(sanitized);
      } else if (type === "splitter") {
        blocks.push({
          type,
          x,
          y,
          r: clampInt(blk.r, 14, 64, 26),
          angle: Math.round(clampNumber(blk.angle, -Math.PI, Math.PI, 0) * 1e3) / 1e3
        });
      } else if (type === "bumper") {
        const sanitized = {
          type,
          x,
          y,
          r: clampInt(blk.r, 16, 60, 28),
          power: clampInt(blk.power, 8, 30, 17)
        };
        if (blk.aimX !== void 0 && blk.aimX !== null && Number.isFinite(Number(blk.aimX))) {
          sanitized.aimX = clampInt(blk.aimX, 130, 770, 450);
        }
        blocks.push(sanitized);
      } else if (type === "portal") {
        blocks.push({
          type,
          x,
          y,
          targetX: clampInt(blk.targetX, 130, 770, 620),
          targetY: clampInt(blk.targetY, 70, 540, 200),
          r: clampInt(blk.r, 18, 54, 30),
          pairId: sanitizeText(blk.pairId, 8, "P1"),
          color: /^#[0-9A-Fa-f]{6}$/.test(String(blk.color || "")) ? String(blk.color) : "#38BDF8"
        });
      } else if (type === "wind") {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 60, 460, 200),
          h: clampInt(blk.h, 50, 320, 110),
          fx: Math.round(clampNumber(blk.fx, -0.01, 0.01, 22e-4) * 1e4) / 1e4,
          fy: Math.round(clampNumber(blk.fy, -0.01, 0.01, -5e-4) * 1e4) / 1e4
        });
      } else if (type === "gravity_zone") {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 60, 420, 180),
          h: clampInt(blk.h, 60, 360, 180),
          mode: blk.mode === "hyper" ? "hyper" : "anti",
          fx: Math.round(clampNumber(blk.fx, -8e-3, 8e-3, 12e-4) * 1e4) / 1e4
        });
      } else if (type === "tint") {
        blocks.push({
          type,
          x,
          y,
          w: clampInt(blk.w, 50, 360, 140),
          h: clampInt(blk.h, 20, 120, 36),
          color: VALID_COLORS.has(String(blk.color)) ? String(blk.color) : "cyan"
        });
      }
    }
  }
  const hasEncased = blocks.some((b) => b.type === "ice" && typeof b.containsColor === "string");
  if (crystals.length === 0 && !hasEncased) {
    return null;
  }
  const out = {
    id,
    chapter,
    nameTr,
    nameEn,
    blades,
    starScores: [s1, s2, s3],
    basin,
    crystals,
    blocks
  };
  if (typeof obj.tutorialKey === "string" && /^tut_l\d+$/.test(obj.tutorialKey)) {
    out.tutorialKey = obj.tutorialKey;
  }
  return out;
}
function sanitizeLiveConfig(raw, fallback = createDefaultLiveConfig()) {
  if (!raw || typeof raw !== "object") return fallback;
  const src = raw;
  const levelOverrides = {};
  if (src.levelOverrides && typeof src.levelOverrides === "object") {
    for (const [k, v] of Object.entries(src.levelOverrides)) {
      const parsed = sanitizeLevelDef(v);
      if (parsed && String(parsed.id) === k) {
        levelOverrides[k] = parsed;
      }
    }
  }
  const customLevels = [];
  const seenCustomIds = /* @__PURE__ */ new Set();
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
  const deletedLevelIds = Array.isArray(src.deletedLevelIds) ? Array.from(
    new Set(
      src.deletedLevelIds.map((id) => clampInt(id, 31, 999, 0)).filter((id) => id >= 31)
    )
  ) : [];
  return {
    revision: clampInt(src.revision, 1, 1e7, fallback.revision),
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : (/* @__PURE__ */ new Date()).toISOString(),
    gameSpeed: Math.round(clampNumber(src.gameSpeed, 0.45, 1.4, fallback.gameSpeed) * 100) / 100,
    shopPrices: sanitizeShopPrices(src.shopPrices, fallback.shopPrices),
    levelOverrides,
    customLevels,
    deletedLevelIds
  };
}
function sanitizeStats(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    totalSlices: clampInt(s.totalSlices, 0, 1e7, 0),
    crystalsShattered: clampInt(s.crystalsShattered, 0, 1e7, 0),
    highestCombo: clampInt(s.highestCombo, 1, 999, 1),
    totalScore: clampInt(s.totalScore, 0, 1e9, 0),
    completedLevels: clampInt(s.completedLevels, 0, 999, 0),
    totalStars: clampInt(s.totalStars, 0, 3e3, 0),
    playTimeSec: clampInt(s.playTimeSec, 0, 1e8, 0)
  };
}
function sanitizePlayerRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const r = raw;
  const playerId = sanitizePlayerId(r.playerId);
  if (!playerId) return null;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return {
    playerId,
    nickname: sanitizeText(r.nickname, 24, "Oyuncu"),
    prismDust: clampInt(r.prismDust, 0, 99999999, 35),
    pendingDustDelta: clampInt(r.pendingDustDelta, -999999, 999999, 0),
    forcedDust: r.forcedDust === null || r.forcedDust === void 0 ? null : clampInt(r.forcedDust, 0, 99999999, 0),
    highestUnlockedLevel: clampInt(r.highestUnlockedLevel, 1, 999, 1),
    unlockAllOverride: Boolean(r.unlockAllOverride),
    stats: sanitizeStats(r.stats),
    createdAt: typeof r.createdAt === "string" ? r.createdAt : now,
    lastSeenAt: typeof r.lastSeenAt === "string" ? r.lastSeenAt : now
  };
}
function reconcilePlayerSync(existing, input, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  const validId = sanitizePlayerId(input.playerId) || generatePlayerId();
  const nickname = sanitizeText(input.nickname, 24, existing?.nickname || "Oyuncu");
  const clientDust = clampInt(input.prismDust, 0, 99999999, 35);
  const clientHighest = clampInt(input.highestUnlockedLevel, 1, 999, 1);
  const clientUnlockAll = Boolean(input.unlockAllOverride);
  const clientStats = sanitizeStats(input.stats);
  if (!existing) {
    const created = {
      playerId: validId,
      nickname,
      prismDust: clientDust,
      pendingDustDelta: 0,
      forcedDust: null,
      highestUnlockedLevel: clientHighest,
      unlockAllOverride: clientUnlockAll,
      stats: clientStats,
      createdAt: nowIso,
      lastSeenAt: nowIso
    };
    return {
      record: created,
      grant: {
        forcedDust: null,
        dustDelta: 0,
        unlockAllOverride: created.unlockAllOverride,
        highestUnlockedLevel: created.highestUnlockedLevel
      }
    };
  }
  const forcedDustToApply = existing.forcedDust;
  const deltaToApply = existing.pendingDustDelta;
  let nextDust;
  if (forcedDustToApply !== null) {
    nextDust = Math.max(0, forcedDustToApply);
  } else {
    nextDust = Math.max(0, clientDust + deltaToApply);
  }
  const nextHighest = Math.max(existing.highestUnlockedLevel, clientHighest);
  const updated = {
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
      playTimeSec: Math.max(existing.stats.playTimeSec, clientStats.playTimeSec)
    },
    lastSeenAt: nowIso
  };
  return {
    record: updated,
    grant: {
      forcedDust: forcedDustToApply,
      dustDelta: deltaToApply,
      unlockAllOverride: updated.unlockAllOverride,
      highestUnlockedLevel: updated.highestUnlockedLevel
    }
  };
}

// server/store.ts
function resolveDataDir() {
  const envDir = (process.env.DATA_DIR || "").trim();
  const baseRoot = path.resolve(process.cwd());
  if (!envDir) {
    return { dir: path.resolve(baseRoot, ".prisma_data"), explicit: false };
  }
  const resolved = path.resolve(envDir);
  return { dir: resolved, explicit: true };
}
function createEmptySnapshot() {
  return {
    version: 1,
    adminPasswordHash: null,
    liveConfig: createDefaultLiveConfig(),
    players: {}
  };
}
var PersistenceStore = class {
  constructor() {
    this.pool = null;
    this.mode = "disk";
    this.explicitDisk = false;
    this.dataDir = "";
    this.dataFilePath = "";
    this.memorySnapshot = createEmptySnapshot();
    this.writeLock = Promise.resolve();
  }
  async init() {
    const dbUrl = (process.env.DATABASE_URL || "").trim();
    if (dbUrl) {
      try {
        const isLocal = dbUrl.includes("localhost") || dbUrl.includes("127.0.0.1") || dbUrl.includes("::1");
        this.pool = new Pool({
          connectionString: dbUrl,
          ssl: isLocal ? false : { rejectUnauthorized: false },
          max: 5,
          idleTimeoutMillis: 3e4,
          connectionTimeoutMillis: 8e3
        });
        this.pool.on("error", (poolErr) => {
          console.error("[PrismaStore] PostgreSQL pool idle error (recovering):", poolErr?.message || poolErr);
        });
        await this.ensurePostgresSchema();
        this.mode = "postgres";
        return;
      } catch (err) {
        console.warn("[PrismaStore] PostgreSQL connection failed, falling back to atomic disk store:", err);
        this.pool = null;
      }
    }
    const { dir, explicit } = resolveDataDir();
    this.dataDir = dir;
    this.explicitDisk = explicit;
    this.dataFilePath = path.resolve(dir, "store.json");
    if (!this.dataFilePath.startsWith(this.dataDir + path.sep)) {
      throw new Error("Invalid DATA_DIR path confinement");
    }
    this.mode = "disk";
    await fs.mkdir(this.dataDir, { recursive: true });
    await this.loadDiskSnapshot();
  }
  async ensurePostgresSchema() {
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
    const cfgCheck = await this.pool.query("SELECT id FROM prisma_live_config WHERE id = 1");
    if (cfgCheck.rowCount === 0) {
      const def = createDefaultLiveConfig();
      await this.pool.query(
        "INSERT INTO prisma_live_config (id, revision, config_json, updated_at) VALUES (1, $1, $2::jsonb, NOW())",
        [def.revision, JSON.stringify(def)]
      );
    }
    const adminCheck = await this.pool.query("SELECT id FROM prisma_admin_state WHERE id = 1");
    if (adminCheck.rowCount === 0) {
      await this.pool.query(
        "INSERT INTO prisma_admin_state (id, password_hash, updated_at) VALUES (1, NULL, NOW())"
      );
    }
  }
  async loadDiskSnapshot() {
    try {
      const raw = await fs.readFile(this.dataFilePath, "utf8");
      const parsed = JSON.parse(raw);
      const players = {};
      if (parsed.players && typeof parsed.players === "object") {
        for (const v of Object.values(parsed.players)) {
          const rec = sanitizePlayerRecord(v);
          if (rec) players[rec.playerId] = rec;
        }
      }
      this.memorySnapshot = {
        version: 1,
        adminPasswordHash: typeof parsed.adminPasswordHash === "string" ? parsed.adminPasswordHash : null,
        liveConfig: sanitizeLiveConfig(parsed.liveConfig),
        players
      };
    } catch {
      this.memorySnapshot = createEmptySnapshot();
      await this.saveDiskSnapshot();
    }
  }
  async saveDiskSnapshot() {
    const tmpPath = path.resolve(this.dataDir, `store.json.tmp.${process.pid}`);
    if (!tmpPath.startsWith(this.dataDir + path.sep)) {
      throw new Error("Unsafe temp path");
    }
    const payload = JSON.stringify(this.memorySnapshot, null, 2);
    await fs.writeFile(tmpPath, payload, "utf8");
    await fs.rename(tmpPath, this.dataFilePath);
  }
  withWriteLock(fn) {
    const run = this.writeLock.then(fn, fn);
    this.writeLock = run.then(
      () => void 0,
      () => void 0
    );
    return run;
  }
  getStatusInfo() {
    if (this.mode === "postgres") {
      return {
        persistenceMode: "postgres",
        isDurable: true,
        ephemeralWarning: false
      };
    }
    const isRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID);
    const ephemeralWarning = isRender && !this.explicitDisk;
    return {
      persistenceMode: "disk",
      isDurable: !ephemeralWarning,
      ephemeralWarning
    };
  }
  async getAdminPasswordHash() {
    if (this.mode === "postgres" && this.pool) {
      const res = await this.pool.query(
        "SELECT password_hash FROM prisma_admin_state WHERE id = 1"
      );
      return res.rows[0]?.password_hash || null;
    }
    return this.memorySnapshot.adminPasswordHash;
  }
  async claimAdminPasswordHash(hash) {
    return this.withWriteLock(async () => {
      if (this.mode === "postgres" && this.pool) {
        const res = await this.pool.query(
          "UPDATE prisma_admin_state SET password_hash = $1, updated_at = NOW() WHERE id = 1 AND password_hash IS NULL",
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
  async getLiveConfig() {
    if (this.mode === "postgres" && this.pool) {
      const res = await this.pool.query(
        "SELECT config_json FROM prisma_live_config WHERE id = 1"
      );
      if (res.rows[0]) {
        return sanitizeLiveConfig(res.rows[0].config_json);
      }
    }
    return sanitizeLiveConfig(this.memorySnapshot.liveConfig);
  }
  async updateConfigFields(patch) {
    return this.withWriteLock(async () => {
      const current = await this.getLiveConfig();
      const next = {
        ...current,
        revision: current.revision + 1,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        gameSpeed: patch.gameSpeed !== void 0 ? Math.round(clampNumber(patch.gameSpeed, 0.45, 1.4, current.gameSpeed) * 100) / 100 : current.gameSpeed,
        shopPrices: patch.shopPrices !== void 0 ? sanitizeShopPrices(patch.shopPrices, current.shopPrices) : current.shopPrices
      };
      await this.saveLiveConfig(next);
      return next;
    });
  }
  async upsertLevel(rawLevel) {
    const level = sanitizeLevelDef(rawLevel);
    if (!level) return null;
    return this.withWriteLock(async () => {
      const current = await this.getLiveConfig();
      const next = {
        ...current,
        revision: current.revision + 1,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        levelOverrides: { ...current.levelOverrides },
        customLevels: [...current.customLevels],
        deletedLevelIds: current.deletedLevelIds.filter((d) => d !== level.id)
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
  async deleteLevelOverrideOrCustom(levelId) {
    return this.withWriteLock(async () => {
      const current = await this.getLiveConfig();
      const next = {
        ...current,
        revision: current.revision + 1,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        levelOverrides: { ...current.levelOverrides },
        customLevels: [...current.customLevels],
        deletedLevelIds: [...current.deletedLevelIds]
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
  async saveLiveConfig(cfg) {
    if (this.mode === "postgres" && this.pool) {
      await this.pool.query(
        "UPDATE prisma_live_config SET revision = $1, config_json = $2::jsonb, updated_at = NOW() WHERE id = 1",
        [cfg.revision, JSON.stringify(cfg)]
      );
      return;
    }
    this.memorySnapshot.liveConfig = cfg;
    await this.saveDiskSnapshot();
  }
  async syncPlayer(input) {
    return this.withWriteLock(async () => {
      const validId = sanitizePlayerId(input.playerId);
      const existing = validId ? await this.getPlayer(validId) : null;
      const { record, grant } = reconcilePlayerSync(existing, {
        ...input,
        playerId: validId || void 0
      });
      await this.upsertPlayerRecord(record);
      return { player: record, grant };
    });
  }
  async getPlayer(playerId) {
    const cleanId = sanitizePlayerId(playerId);
    if (!cleanId) return null;
    if (this.mode === "postgres" && this.pool) {
      const res = await this.pool.query("SELECT * FROM prisma_players WHERE player_id = $1", [cleanId]);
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
        lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at)
      });
    }
    return this.memorySnapshot.players[cleanId] || null;
  }
  async listPlayers(searchQuery = "") {
    const q = searchQuery.trim().toLowerCase();
    if (this.mode === "postgres" && this.pool) {
      const res = q ? await this.pool.query(
        `SELECT * FROM prisma_players
             WHERE LOWER(player_id) LIKE $1 OR LOWER(nickname) LIKE $1
             ORDER BY last_seen_at DESC
             LIMIT 100`,
        [`%${q}%`]
      ) : await this.pool.query(
        "SELECT * FROM prisma_players ORDER BY last_seen_at DESC LIMIT 100"
      );
      return res.rows.map(
        (row) => sanitizePlayerRecord({
          playerId: row.player_id,
          nickname: row.nickname,
          prismDust: row.prism_dust,
          pendingDustDelta: row.pending_dust_delta,
          forcedDust: row.forced_dust,
          highestUnlockedLevel: row.highest_unlocked_level,
          unlockAllOverride: row.unlock_all_override,
          stats: row.stats_json,
          createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
          lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at)
        })
      ).filter((x) => x !== null);
    }
    const all = Object.values(this.memorySnapshot.players);
    const filtered = q ? all.filter(
      (p) => p.playerId.toLowerCase().includes(q) || p.nickname.toLowerCase().includes(q)
    ) : all;
    return filtered.sort((a, b) => (b.lastSeenAt || "").localeCompare(a.lastSeenAt || "")).slice(0, 100);
  }
  async adminUpdatePlayer(playerId, patch) {
    const cleanId = sanitizePlayerId(playerId);
    if (!cleanId) return null;
    return this.withWriteLock(async () => {
      const existing = await this.getPlayer(cleanId);
      if (!existing) return null;
      const next = { ...existing };
      if (patch.setDust !== void 0 && patch.setDust !== null && patch.setDust !== "") {
        const target = clampInt(patch.setDust, 0, 99999999, existing.prismDust);
        next.prismDust = target;
        next.forcedDust = target;
        next.pendingDustDelta = 0;
      } else if (patch.addDust !== void 0 && patch.addDust !== null && patch.addDust !== "") {
        const delta = clampInt(patch.addDust, -999999, 999999, 0);
        next.prismDust = Math.max(0, existing.prismDust + delta);
        if (next.forcedDust !== null) {
          next.forcedDust = Math.max(0, next.forcedDust + delta);
        } else {
          next.pendingDustDelta = existing.pendingDustDelta + delta;
        }
      }
      if (typeof patch.unlockAllOverride === "boolean") {
        next.unlockAllOverride = patch.unlockAllOverride;
      }
      if (patch.highestUnlockedLevel !== void 0 && patch.highestUnlockedLevel !== null && patch.highestUnlockedLevel !== "") {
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
  async upsertPlayerRecord(record) {
    if (this.mode === "postgres" && this.pool) {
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
          record.lastSeenAt
        ]
      );
      return;
    }
    this.memorySnapshot.players[record.playerId] = record;
    await this.saveDiskSnapshot();
  }
  async exportBackup() {
    const liveConfig = await this.getLiveConfig();
    const players = await this.listPlayers("");
    if (this.mode === "disk") {
      return {
        signature: "TURGUT_PRISMA_LIVEOPS_BACKUP_V1",
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        liveConfig,
        players: Object.values(this.memorySnapshot.players)
      };
    }
    if (this.pool) {
      const res = await this.pool.query("SELECT * FROM prisma_players ORDER BY last_seen_at DESC LIMIT 10000");
      const all = res.rows.map(
        (row) => sanitizePlayerRecord({
          playerId: row.player_id,
          nickname: row.nickname,
          prismDust: row.prism_dust,
          pendingDustDelta: row.pending_dust_delta,
          forcedDust: row.forced_dust,
          highestUnlockedLevel: row.highest_unlocked_level,
          unlockAllOverride: row.unlock_all_override,
          stats: row.stats_json,
          createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
          lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : String(row.last_seen_at)
        })
      ).filter((x) => x !== null);
      return {
        signature: "TURGUT_PRISMA_LIVEOPS_BACKUP_V1",
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        liveConfig,
        players: all
      };
    }
    return {
      signature: "TURGUT_PRISMA_LIVEOPS_BACKUP_V1",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      liveConfig,
      players
    };
  }
  async importBackup(rawBackup) {
    if (!rawBackup || typeof rawBackup !== "object") return null;
    const obj = rawBackup;
    if (obj.signature !== "TURGUT_PRISMA_LIVEOPS_BACKUP_V1") return null;
    const current = await this.getLiveConfig();
    const nextConfig = sanitizeLiveConfig(obj.liveConfig, current);
    nextConfig.revision = Math.max(current.revision + 1, nextConfig.revision + 1);
    nextConfig.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    const restoredList = [];
    if (Array.isArray(obj.players)) {
      for (const p of obj.players.slice(0, 1e4)) {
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
  async close() {
    if (this.pool) {
      const p = this.pool;
      this.pool = null;
      await p.end().catch(() => {
      });
    }
  }
};

// server.ts
function createApiApp(store) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "2mb" }));
  app.use((err, _req, res, next) => {
    if (err instanceof SyntaxError && "status" in err && err.status === 400 && "body" in err) {
      res.status(400).json({ error: "Ge\xE7ersiz JSON veri format\u0131." });
      return;
    }
    next(err);
  });
  app.get("/api/health", (_req, res) => {
    const status = store.getStatusInfo();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      ...status,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.get("/api/live-config", async (_req, res) => {
    try {
      const liveConfig = await store.getLiveConfig();
      res.setHeader("Cache-Control", "no-store");
      res.json(liveConfig);
    } catch (err) {
      console.error("[API] Failed to read live-config:", err);
      res.status(500).json({ error: "Canl\u0131 yap\u0131land\u0131rma okunamad\u0131." });
    }
  });
  app.post("/api/player/sync", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const result = await store.syncPlayer(body);
      res.setHeader("Cache-Control", "no-store");
      res.json(result);
    } catch (err) {
      console.error("[API] Player sync failed:", err);
      res.status(500).json({ error: "Oyuncu senkronizasyonu ba\u015Far\u0131s\u0131z oldu." });
    }
  });
  app.get("/api/admin/status", async (_req, res) => {
    try {
      const envPass = getEnvPasscode();
      const storedHash = await store.getAdminPasswordHash();
      const source = envPass ? "env" : storedHash ? "claimed" : "unconfigured";
      res.setHeader("Cache-Control", "no-store");
      res.json({
        configured: source !== "unconfigured",
        source,
        ...store.getStatusInfo()
      });
    } catch (err) {
      console.error("[API] Admin status error:", err);
      res.status(500).json({ error: "Durum kontrol edilemedi." });
    }
  });
  app.post("/api/admin/setup", async (req, res) => {
    try {
      const envPass = getEnvPasscode();
      if (envPass) {
        res.status(409).json({
          error: "Y\xF6netici \u015Fifresi sunucu ortam ayarlar\u0131ndan tan\u0131mlanm\u0131\u015F. Mevcut \u015Fifrenizle giri\u015F yap\u0131n."
        });
        return;
      }
      const existingHash = await store.getAdminPasswordHash();
      if (existingHash) {
        res.status(409).json({
          error: "Y\xF6netici \u015Fifresi zaten olu\u015Fturulmu\u015F. Giri\u015F ekran\u0131n\u0131 kullan\u0131n."
        });
        return;
      }
      const password = typeof req.body?.password === "string" ? req.body.password.trim() : "";
      if (password.length < 4 || password.length > 128) {
        res.status(400).json({ error: "\u015Eifre en az 4, en fazla 128 karakter olmal\u0131d\u0131r." });
        return;
      }
      const hash = hashPasswordScrypt(password);
      const claimed = await store.claimAdminPasswordHash(hash);
      if (!claimed) {
        res.status(409).json({ error: "Y\xF6netici \u015Fifresi zaten olu\u015Fturulmu\u015F." });
        return;
      }
      const token = issueAdminToken();
      res.json({
        token,
        status: {
          configured: true,
          source: "claimed",
          ...store.getStatusInfo()
        }
      });
    } catch (err) {
      console.error("[API] Admin setup failed:", err);
      res.status(500).json({ error: "Y\xF6netici kurulumu ba\u015Far\u0131s\u0131z oldu." });
    }
  });
  app.post("/api/admin/login", async (req, res) => {
    try {
      const clientKey = req.ip || "unknown";
      const limit = checkLoginRateLimit(clientKey);
      if (!limit.allowed) {
        res.status(429).json({
          error: `\xC7ok fazla hatal\u0131 deneme. L\xFCtfen ${limit.retryAfterSec} saniye bekleyin.`
        });
        return;
      }
      const password = typeof req.body?.password === "string" ? req.body.password.trim() : "";
      if (!password) {
        res.status(400).json({ error: "\u015Eifre bo\u015F b\u0131rak\u0131lamaz." });
        return;
      }
      const envPass = getEnvPasscode();
      let valid = false;
      let source = "env";
      if (envPass) {
        valid = verifyPlaintextPasscode(password, envPass);
        source = "env";
      } else {
        const storedHash = await store.getAdminPasswordHash();
        if (!storedHash) {
          res.status(409).json({ error: "Hen\xFCz y\xF6netici \u015Fifresi olu\u015Fturulmam\u0131\u015F." });
          return;
        }
        valid = verifyPasswordScrypt(password, storedHash);
        source = "claimed";
      }
      if (!valid) {
        res.status(401).json({ error: "Hatal\u0131 y\xF6netici \u015Fifresi." });
        return;
      }
      resetLoginRateLimit(clientKey);
      const token = issueAdminToken();
      res.json({
        token,
        status: {
          configured: true,
          source,
          ...store.getStatusInfo()
        }
      });
    } catch (err) {
      console.error("[API] Admin login error:", err);
      res.status(500).json({ error: "Giri\u015F do\u011Frulamas\u0131 ba\u015Far\u0131s\u0131z oldu." });
    }
  });
  app.get("/api/admin/config", requireAdminAuth, async (_req, res) => {
    const liveConfig = await store.getLiveConfig();
    res.json({
      liveConfig,
      ...store.getStatusInfo()
    });
  });
  app.put("/api/admin/config", requireAdminAuth, async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const liveConfig = await store.updateConfigFields({
        gameSpeed: body.gameSpeed,
        shopPrices: body.shopPrices
      });
      res.json({ liveConfig });
    } catch (err) {
      console.error("[API] Admin config update failed:", err);
      res.status(400).json({ error: "Ayarlar g\xFCncellenemedi." });
    }
  });
  app.put("/api/admin/levels", requireAdminAuth, async (req, res) => {
    try {
      const result = await store.upsertLevel(req.body?.level ?? req.body);
      if (!result) {
        res.status(400).json({
          error: "Ge\xE7ersiz b\xF6l\xFCm verisi. En az 1 kristal veya kristalli buz blo\u011Fu bulunmal\u0131d\u0131r."
        });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error("[API] Admin level upsert failed:", err);
      res.status(500).json({ error: "B\xF6l\xFCm kaydedilemedi." });
    }
  });
  app.delete("/api/admin/levels/:id", requireAdminAuth, async (req, res) => {
    try {
      const id = clampInt(req.params.id, 1, 999, 0);
      if (id < 1) {
        res.status(400).json({ error: "Ge\xE7ersiz b\xF6l\xFCm numaras\u0131." });
        return;
      }
      const liveConfig = await store.deleteLevelOverrideOrCustom(id);
      res.json({ liveConfig });
    } catch (err) {
      console.error("[API] Admin level delete failed:", err);
      res.status(500).json({ error: "B\xF6l\xFCm silinemedi." });
    }
  });
  app.get("/api/admin/players", requireAdminAuth, async (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : "";
      const players = await store.listPlayers(q);
      res.json({ players });
    } catch (err) {
      console.error("[API] Admin players list failed:", err);
      res.status(500).json({ error: "Oyuncu listesi al\u0131namad\u0131." });
    }
  });
  app.patch("/api/admin/players/:playerId", requireAdminAuth, async (req, res) => {
    try {
      const cleanId = sanitizePlayerId(req.params.playerId);
      if (!cleanId) {
        res.status(400).json({ error: "Ge\xE7ersiz Oyuncu ID format\u0131." });
        return;
      }
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const updated = await store.adminUpdatePlayer(cleanId, {
        addDust: body.addDust,
        setDust: body.setDust,
        unlockAllOverride: body.unlockAllOverride,
        highestUnlockedLevel: body.highestUnlockedLevel
      });
      if (!updated) {
        res.status(404).json({ error: "Bu Oyuncu ID sunucuda bulunamad\u0131." });
        return;
      }
      res.json({ player: updated });
    } catch (err) {
      console.error("[API] Admin player update failed:", err);
      res.status(500).json({ error: "Oyuncu g\xFCncellenemedi." });
    }
  });
  app.get("/api/admin/backup", requireAdminAuth, async (_req, res) => {
    try {
      const backup = await store.exportBackup();
      res.json(backup);
    } catch (err) {
      console.error("[API] Backup export failed:", err);
      res.status(500).json({ error: "Yedek olu\u015Fturulamad\u0131." });
    }
  });
  app.post("/api/admin/backup/restore", requireAdminAuth, async (req, res) => {
    try {
      const result = await store.importBackup(req.body);
      if (!result) {
        res.status(400).json({ error: "Ge\xE7ersiz Live-Ops yedek dosyas\u0131." });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error("[API] Backup restore failed:", err);
      res.status(500).json({ error: "Yedek geri y\xFCklenemedi." });
    }
  });
  return app;
}
async function startServer() {
  const store = new PersistenceStore();
  await store.init();
  const app = createApiApp(store);
  const isProd = process.env.NODE_ENV === "production";
  const rootDir = path2.resolve(process.cwd());
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(rootDir, "dist");
    app.use(express.static(distDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      const indexFile = path2.resolve(distDir, "index.html");
      if (fs2.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build output not found. Run npm run build first.");
      }
    });
  }
  const port = Number(process.env.PORT) || 3e3;
  const httpServer = app.listen(port, "0.0.0.0", () => {
    const status = store.getStatusInfo();
    console.log(
      `[PRISMA SLICE] Server running on port ${port} (${isProd ? "production" : "dev"}, store=${status.persistenceMode})`
    );
  });
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PRISMA SLICE] Received ${signal}, shutting down gracefully...`);
    const forceTimer = setTimeout(() => process.exit(0), 5e3);
    forceTimer.unref();
    httpServer.close(async () => {
      await store.close();
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
var isEntryPoint = typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(path2.resolve(process.argv[1])).href;
if (isEntryPoint) {
  startServer().catch((err) => {
    console.error("[PRISMA SLICE] Fatal startup error:", err);
    process.exit(1);
  });
}
export {
  createApiApp
};
