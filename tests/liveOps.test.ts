import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import {
  createDefaultLiveConfig,
  reconcilePlayerSync,
  sanitizeLevelDef,
  sanitizePlayerId,
  sanitizeShopPrices,
  sanitizeUsername,
} from '../server/validation.ts';
import {
  checkLoginRateLimit,
  hashPasswordScrypt,
  issueAdminToken,
  resetLoginRateLimit,
  verifyAdminToken,
  verifyPasswordScrypt,
} from '../server/auth.ts';
import { PersistenceStore } from '../server/store.ts';
import { createApiApp } from '../server.ts';
import { CHAPTERS, LEVELS } from '../js/config.js';
import { computeChaptersForLevels, mergeLevelsWithLiveConfig } from '../js/liveClient.js';
import { SaveManager } from '../js/saveManager.js';

test('Server validation: sanitizePlayerId, sanitizeShopPrices, and sanitizeLevelDef', () => {
  assert.equal(sanitizePlayerId(' tg-ab1234 '), 'TG-AB1234');
  assert.equal(sanitizePlayerId('bad-id!'), null);

  const prices = sanitizeShopPrices({
    ingamePowerupCost: 75,
    powerups: { quake: -10, chroma: 45, blade: 999999 },
    themes: { fruit_edition: 320, unknown_key: 999 },
  });
  assert.equal(prices.ingamePowerupCost, 75);
  assert.equal(prices.powerups.quake, 0);
  assert.equal(prices.powerups.chroma, 45);
  assert.equal(prices.powerups.blade, 10000);
  assert.equal(prices.themes.fruit_edition, 320);
  assert.equal('unknown_key' in prices.themes, false);

  // Rejects level without any crystals or encased ice
  assert.equal(sanitizeLevelDef({ id: 31, crystals: [], blocks: [] }), null);

  // Sanitizes valid custom level and strips HTML angle brackets from names
  const validLevel = sanitizeLevelDef({
    id: 31,
    nameTr: '<b>Test Oda</b>',
    nameEn: 'Test <script>Chamber',
    blades: 4,
    starScores: [400, 900, 1400],
    basin: 'flat',
    crystals: [
      {
        color: 'cyan',
        pinned: true,
        crystalType: 'resonance',
        points: [
          { x: 400, y: 140 },
          { x: 500, y: 140 },
          { x: 450, y: 240 },
        ],
      },
    ],
    blocks: [{ type: 'steel', x: 450, y: 360, w: 180, h: 18, angle: 0 }],
  });
  assert.ok(validLevel);
  assert.equal(validLevel.id, 31);
  assert.equal(validLevel.chapter, 7);
  assert.equal(validLevel.nameTr, 'bTest Oda/b');
  assert.equal(validLevel.crystals[0].crystalType, 'resonance');
  assert.deepEqual(validLevel.crystals[0].points[0], { x: 400, y: 140 });
  assert.equal(validLevel.blocks[0].type, 'steel');
});

test('Server auth: scrypt hashing, HMAC Bearer tokens, tamper rejection, and rate limit', () => {
  const hash = hashPasswordScrypt('secret-admin-pass');
  assert.equal(verifyPasswordScrypt('secret-admin-pass', hash), true);
  assert.equal(verifyPasswordScrypt('wrong-pass', hash), false);

  const token = issueAdminToken(60_000);
  assert.equal(verifyAdminToken(token), true);

  // Tamper payload
  const [body, sig] = token.split('.');
  const tamperedBody = Buffer.from(JSON.stringify({ role: 'admin', exp: Date.now() + 999_999 })).toString('base64url');
  assert.equal(verifyAdminToken(`${tamperedBody}.${sig}`), false);
  assert.equal(verifyAdminToken(`${body}.invalidsig`), false);

  // Expired token rejected
  const expired = issueAdminToken(-1000);
  assert.equal(verifyAdminToken(expired), false);

  // Rate limit blocks after 12 attempts and resets cleanly
  const ip = '127.0.0.99';
  resetLoginRateLimit(ip);
  for (let i = 0; i < 12; i++) {
    assert.equal(checkLoginRateLimit(ip).allowed, true);
  }
  assert.equal(checkLoginRateLimit(ip).allowed, false);
  resetLoginRateLimit(ip);
  assert.equal(checkLoginRateLimit(ip).allowed, true);
});

test('reconcilePlayerSync recovers lost server record after Render sleep and delivers pending admin grants once', () => {
  // 1. Server lost state -> client sync re-hydrates record immediately
  const recovered = reconcilePlayerSync(null, {
    playerId: 'TG-99KLM2',
    nickname: 'Turgut',
    prismDust: 420,
    highestUnlockedLevel: 14,
    unlockAllOverride: false,
    stats: { totalSlices: 88 },
  });
  assert.equal(recovered.record.playerId, 'TG-99KLM2');
  assert.equal(recovered.record.prismDust, 420);
  assert.equal(recovered.record.highestUnlockedLevel, 14);
  assert.equal(recovered.grant.dustDelta, 0);

  // 2. Admin adds +250 pendingDustDelta & unlockAllOverride
  const withGrant = {
    ...recovered.record,
    pendingDustDelta: 250,
    unlockAllOverride: true,
  };
  const synced = reconcilePlayerSync(withGrant, {
    playerId: 'TG-99KLM2',
    nickname: 'Turgut',
    prismDust: 420,
    highestUnlockedLevel: 14,
  });
  assert.equal(synced.grant.dustDelta, 250);
  assert.equal(synced.grant.unlockAllOverride, true);
  assert.equal(synced.record.prismDust, 670);
  assert.equal(synced.record.pendingDustDelta, 0);

  // 3. Forced Dust overrides client Dust once
  const forced = reconcilePlayerSync(
    { ...synced.record, forcedDust: 1500 },
    { playerId: 'TG-99KLM2', prismDust: 670, highestUnlockedLevel: 15 }
  );
  assert.equal(forced.grant.forcedDust, 1500);
  assert.equal(forced.record.prismDust, 1500);
  assert.equal(forced.record.forcedDust, null);
});

test('Express Live-Ops API: auth, speed/prices, custom level, player grants, backup/restore, and Render sleep recovery', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'prisma-liveops-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevPass = process.env.ADMIN_PASSCODE;

  process.env.DATA_DIR = tempDir;
  delete process.env.DATABASE_URL;
  delete process.env.ADMIN_PASSCODE;

  let server: import('node:http').Server | null = null;
  let server2: import('node:http').Server | null = null;

  try {
    const store = new PersistenceStore();
    await store.init();
    const app = createApiApp(store);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Health & initial live-config
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.persistenceMode, 'disk');

    const cfg0 = await fetch(`${base}/api/live-config`).then((r) => r.json());
    assert.equal(cfg0.gameSpeed, 0.84);

    // Protected route rejects unauthenticated calls
    const unauth = await fetch(`${base}/api/admin/config`);
    assert.equal(unauth.status, 401);

    // First-run setup claims passcode once, then rejects second setup
    const status0 = await fetch(`${base}/api/admin/status`).then((r) => r.json());
    assert.equal(status0.configured, false);

    const setupRes = await fetch(`${base}/api/admin/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-passcode-123' }),
    });
    assert.equal(setupRes.status, 200);
    const { token } = await setupRes.json();
    assert.ok(token);

    const repeatSetup = await fetch(`${base}/api/admin/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'other-password' }),
    });
    assert.equal(repeatSetup.status, 409);

    // Wrong login fails, correct login succeeds
    const badLogin = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-passcode-123' }),
    });
    assert.equal(goodLogin.status, 200);
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // Update speed & shop prices
    const putCfg = await fetch(`${base}/api/admin/config`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        gameSpeed: 0.92,
        shopPrices: {
          ingamePowerupCost: 65,
          themes: { fruit_edition: 190 },
        },
      }),
    }).then((r) => r.json());
    assert.equal(putCfg.liveConfig.gameSpeed, 0.92);
    assert.equal(putCfg.liveConfig.shopPrices.ingamePowerupCost, 65);
    assert.equal(putCfg.liveConfig.shopPrices.themes.fruit_edition, 190);

    // Create custom level 31
    const putLevel = await fetch(`${base}/api/admin/levels`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        level: {
          id: 31,
          nameTr: 'Canlı Test Odası',
          nameEn: 'Live Test Chamber',
          blades: 3,
          starScores: [450, 900, 1400],
          basin: 'funnel',
          crystals: [
            {
              color: 'amber',
              pinned: true,
              points: [
                { x: 400, y: 150 },
                { x: 500, y: 150 },
                { x: 450, y: 250 },
              ],
            },
          ],
          blocks: [],
        },
      }),
    }).then((r) => r.json());
    assert.equal(putLevel.level.id, 31);
    assert.equal(putLevel.config.customLevels.length, 1);

    // Malformed JSON returns clean HTTP 400 JSON response
    const badJsonRes = await fetch(`${base}/api/player/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"playerId":',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.equal(typeof badJsonBody.error, 'string');

    // Sync player, then grant +500 Dust & unlockAllOverride from admin
    await fetch(`${base}/api/player/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: 'TG-PLAY77',
        nickname: 'Deneme',
        prismDust: 100,
        highestUnlockedLevel: 4,
      }),
    });

    const playersList = await fetch(`${base}/api/admin/players?q=PLAY77`, {
      headers: authHeaders,
    }).then((r) => r.json());
    assert.equal(playersList.players.length, 1);
    assert.equal(playersList.players[0].playerId, 'TG-PLAY77');

    await fetch(`${base}/api/admin/players/TG-PLAY77`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ addDust: 500, unlockAllOverride: true }),
    }).then((r) => r.json());

    // Client sync receives +500 Dust & unlockAllOverride once
    const playerSync2 = await fetch(`${base}/api/player/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: 'TG-PLAY77',
        nickname: 'Deneme',
        prismDust: 100,
        highestUnlockedLevel: 4,
      }),
    }).then((r) => r.json());
    assert.equal(playerSync2.grant.dustDelta, 500);
    assert.equal(playerSync2.grant.unlockAllOverride, true);
    assert.equal(playerSync2.player.prismDust, 600);

    // Export backup, delete level 31, then restore backup
    const backup = await fetch(`${base}/api/admin/backup`, { headers: authHeaders }).then((r) =>
      r.json()
    );
    assert.equal(backup.signature, 'TURGUT_PRISMA_LIVEOPS_BACKUP_V1');
    assert.equal(backup.players.length, 1);

    const afterDelete = await fetch(`${base}/api/admin/levels/31`, {
      method: 'DELETE',
      headers: authHeaders,
    }).then((r) => r.json());
    assert.equal(afterDelete.liveConfig.customLevels.length, 0);

    const afterRestore = await fetch(`${base}/api/admin/backup/restore`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(backup),
    }).then((r) => r.json());
    assert.equal(afterRestore.liveConfig.customLevels.length, 1);
    assert.equal(afterRestore.restoredPlayers, 1);

    server.close();
    server = null;

    // Simulate Render sleep wipe (fresh empty DATA_DIR) -> client sync re-hydrates player ID
    const freshDir = await fs.mkdtemp(path.join(os.tmpdir(), 'prisma-wake-'));
    process.env.DATA_DIR = freshDir;
    const store2 = new PersistenceStore();
    await store2.init();
    const app2 = createApiApp(store2);
    server2 = app2.listen(0, '127.0.0.1');
    await once(server2, 'listening');
    const port2 = (server2.address() as AddressInfo).port;

    const wakeSync = await fetch(`http://127.0.0.1:${port2}/api/player/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: 'TG-PLAY77',
        nickname: 'Deneme',
        prismDust: 600,
        highestUnlockedLevel: 4,
        unlockAllOverride: true,
      }),
    }).then((r) => r.json());
    assert.equal(wakeSync.player.playerId, 'TG-PLAY77');
    assert.equal(wakeSync.player.prismDust, 600);
    assert.equal(wakeSync.player.unlockAllOverride, true);

    await fs.rm(freshDir, { recursive: true, force: true });
  } finally {
    if (server) server.close();
    if (server2) server2.close();
    if (prevDataDir !== undefined) process.env.DATA_DIR = prevDataDir;
    else delete process.env.DATA_DIR;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    if (prevPass !== undefined) process.env.ADMIN_PASSCODE = prevPass;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Client LiveClient helpers & SaveManager applyServerSyncGrant merge custom chapters cleanly', () => {
  const cfg = createDefaultLiveConfig();
  cfg.customLevels = [
    {
      id: 31,
      chapter: 7,
      nameTr: 'Özel 31',
      nameEn: 'Custom 31',
      blades: 3,
      starScores: [400, 800, 1200],
      basin: 'funnel',
      crystals: [
        {
          color: 'amber',
          pinned: true,
          points: [
            { x: 400, y: 140 },
            { x: 500, y: 140 },
            { x: 450, y: 240 },
          ],
        },
      ],
      blocks: [],
    },
  ];
  const merged = mergeLevelsWithLiveConfig(LEVELS, cfg);
  assert.equal(merged.length, 31);
  assert.equal(merged[30].id, 31);

  const chapters = computeChaptersForLevels(CHAPTERS, merged);
  assert.equal(chapters.length, 7);
  assert.deepEqual(chapters[6].range, [31, 35]);

  const sm = new SaveManager(null);
  assert.match(sm.data.playerId, /^TG-[A-Z0-9]{4,12}$/);
  const initialDust = sm.data.prismDust;
  const changed = sm.applyServerSyncGrant({
    forcedDust: null,
    dustDelta: 300,
    unlockAllOverride: true,
    highestUnlockedLevel: 12,
  });
  assert.equal(changed, true);
  assert.equal(sm.data.prismDust, initialDust + 300);
  assert.equal(sm.data.unlockAllOverride, true);
  assert.equal(sm.data.highestUnlockedLevel, 12);

  // Full hub account hydration updates SaveManager state cleanly
  const hydrated = sm.applyFullAccountSave({
    accountId: 'ACC-TEST1234',
    username: 'TurgutPro',
    playerId: 'TG-PRO777',
    unlockAllOverride: false,
    games: {
      prismaSlice: {
        prismDust: 950,
        highestUnlockedLevel: 18,
        levels: { '1': { stars: 3, bestScore: 1420, oneSliceMaster: true } },
        workshop: {
          equippedBlockTheme: 'fruit_edition',
          unlockedBlockThemes: ['crystal', 'fruit_edition'],
        },
        stats: { totalScore: 1420, completedLevels: 1, totalStars: 3 },
      },
    },
  });
  assert.equal(hydrated, true);
  assert.equal(sm.data.account?.username, 'TurgutPro');
  assert.equal(sm.data.playerId, 'TG-PRO777');
  assert.equal(sm.data.prismDust, 950);
  assert.equal(sm.data.highestUnlockedLevel, 18);
  assert.equal(sm.data.workshop.equippedBlockTheme, 'fruit_edition');
});

test('Stage 1 Player Accounts API: check-username, unique register, scrypt login, me/sync, and admin @username grants', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'prisma-accounts-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevPass = process.env.ADMIN_PASSCODE;

  process.env.DATA_DIR = tempDir;
  delete process.env.DATABASE_URL;
  delete process.env.ADMIN_PASSCODE;

  let server: import('node:http').Server | null = null;

  try {
    assert.equal(sanitizeUsername('ab')?.username, undefined);
    assert.equal(sanitizeUsername('Turgut_01')?.username, 'Turgut_01');
    assert.equal(sanitizeUsername('Turgut_01')?.usernameLower, 'turgut_01');

    const store = new PersistenceStore();
    await store.init();
    const app = createApiApp(store);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // 1. Live username availability checks
    const badCheck = await fetch(`${base}/api/auth/check-username?username=ab`).then((r) => r.json());
    assert.equal(badCheck.valid, false);
    assert.equal(badCheck.available, false);

    const okCheck = await fetch(`${base}/api/auth/check-username?username=NovaBlade`).then((r) => r.json());
    assert.equal(okCheck.valid, true);
    assert.equal(okCheck.available, true);

    // 2. Register unique account
    const regRes = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'NovaBlade',
        password: 'super-secret-password',
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    assert.ok(regData.token);
    assert.match(regData.account.accountId, /^ACC-[A-Z0-9]{6,16}$/);
    assert.match(regData.account.playerId, /^TG-[A-Z0-9]{4,12}$/);
    assert.equal(regData.account.username, 'NovaBlade');
    assert.ok(regData.account.games.prismaSlice);

    // 3. Duplicate username rejected case-insensitively (409) & check-username returns taken
    const takenCheck = await fetch(`${base}/api/auth/check-username?username=novablade`).then((r) =>
      r.json()
    );
    assert.equal(takenCheck.valid, true);
    assert.equal(takenCheck.available, false);

    const dupReg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'novablade',
        password: 'another-password',
      }),
    });
    assert.equal(dupReg.status, 409);

    // 4. Wrong password rejected (401), correct password succeeds (200)
    const badPw = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'NOVABLADE', password: 'wrong' }),
    });
    assert.equal(badPw.status, 401);

    const goodPw = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'NovaBlade', password: 'super-secret-password' }),
    });
    assert.equal(goodPw.status, 200);
    const loginData = await goodPw.json();
    assert.ok(loginData.token);
    const userHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginData.token}`,
    };

    // 5. Sync progress & workshop purchases to account, verify via /api/auth/me
    const syncRes = await fetch(`${base}/api/auth/sync`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        prismDust: 480,
        highestUnlockedLevel: 9,
        levels: {
          '1': { stars: 3, bestScore: 1250, oneSliceMaster: true },
          '2': { stars: 2, bestScore: 890, oneSliceMaster: false },
        },
        workshop: {
          equippedBlockTheme: 'fruit_edition',
          unlockedBlockThemes: ['crystal', 'fruit_edition'],
        },
      }),
    }).then((r) => r.json());
    assert.equal(syncRes.account.games.prismaSlice.prismDust, 480);
    assert.equal(syncRes.account.games.prismaSlice.highestUnlockedLevel, 9);

    const meRes = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    }).then((r) => r.json());
    assert.equal(meRes.account.username, 'NovaBlade');
    assert.equal(meRes.account.games.prismaSlice.workshop.equippedBlockTheme, 'fruit_edition');
    assert.equal(meRes.account.games.prismaSlice.levels['1'].bestScore, 1250);

    // 6. Admin sets up passcode, searches by @NovaBlade, grants +500 Dust & highestUnlockedLevel=15
    const adminSetup = await fetch(`${base}/api/admin/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'admin-stage1-pass' }),
    }).then((r) => r.json());
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminSetup.token}`,
    };

    const searchRes = await fetch(`${base}/api/admin/players?q=@Nova`, {
      headers: adminHeaders,
    }).then((r) => r.json());
    assert.equal(searchRes.players.length, 1);
    assert.equal(searchRes.players[0].username, 'NovaBlade');

    const patchRes = await fetch(`${base}/api/admin/players/@NovaBlade`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ addDust: 500, highestUnlockedLevel: 15, unlockAllOverride: true }),
    });
    assert.equal(patchRes.status, 200);

    // Account sync delivers +500 Dust and updated unlock state
    const postGrantSync = await fetch(`${base}/api/auth/sync`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        prismDust: 480,
        highestUnlockedLevel: 9,
      }),
    }).then((r) => r.json());
    assert.equal(postGrantSync.grant.dustDelta, 500);
    assert.equal(postGrantSync.account.games.prismaSlice.prismDust, 980);
    assert.equal(postGrantSync.account.games.prismaSlice.highestUnlockedLevel, 15);
    // 7. Player self-deletes account via DELETE /api/auth/account
    const delRes = await fetch(`${base}/api/auth/account`, {
      method: 'DELETE',
      headers: userHeaders,
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.ok, true);

    // Verify session is invalidated and username is freed
    const afterDelCheck = await fetch(`${base}/api/auth/check-username?username=NovaBlade`).then((r) => r.json());
    assert.equal(afterDelCheck.available, true);

    const meAfterDel = await fetch(`${base}/api/auth/me`, {
      headers: userHeaders,
    });
    assert.equal(meAfterDel.status, 401);

    // 8. Re-register NovaBlade, and admin deletes via DELETE /api/admin/players/@NovaBlade
    const reReg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'NovaBlade', password: 'new-password-789' }),
    }).then((r) => r.json());
    assert.equal(reReg.account.username, 'NovaBlade');

    const adminDelRes = await fetch(`${base}/api/admin/players/@NovaBlade`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(adminDelRes.status, 200);
    const adminDelData = await adminDelRes.json();
    assert.equal(adminDelData.ok, true);

    // Verify player is removed from search
    const searchAfterAdminDel = await fetch(`${base}/api/admin/players?q=NovaBlade`, {
      headers: adminHeaders,
    }).then((r) => r.json());
    assert.equal(searchAfterAdminDel.players.length, 0);
  } finally {
    if (server) server.close();
    if (prevDataDir !== undefined) process.env.DATA_DIR = prevDataDir;
    else delete process.env.DATA_DIR;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    if (prevPass !== undefined) process.env.ADMIN_PASSCODE = prevPass;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});


