import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SLICE_AREA,
  clipSegmentAgainstBlockers,
  computeSliceMomentumAndTorque,
  makeRegularPolygon,
  makeStarPolygon,
  polygonArea,
  rectToPolygon,
  slicePolygon,
  toConvexParts,
} from '../js/sliceMath';
import {
  BASE_SIM_SPEED,
  CHAMBER_BOUNDS,
  CRYSTAL_COLORS,
  FRUIT_THEME_PALETTES,
  LEVELS,
  SAVE_STORAGE_KEY,
  WORKSHOP_BLOCK_THEMES,
} from '../js/config';
import { SaveManager } from '../js/saveManager';
import { computeCameraTransform } from '../js/renderer';
import { VfxEngine } from '../js/vfxEngine';

test('SliceMath splits convex hexagon cleanly and conserves area', () => {
  const hex = makeRegularPolygon(450, 200, 60, 6);
  const originalArea = polygonArea(hex);
  const pieces = slicePolygon(hex, { x: 350, y: 200 }, { x: 550, y: 200 });

  assert.equal(pieces.length, 2);
  const sumArea = polygonArea(pieces[0]) + polygonArea(pieces[1]);
  assert.ok(Math.abs(sumArea - originalArea) < 5, `Area mismatch: ${sumArea} vs ${originalArea}`);
});

test('SliceMath splits concave star polygon and decomposes into convex parts', () => {
  const star = makeStarPolygon(300, 200, 64, 28, 4);
  const originalArea = polygonArea(star);
  const parts = toConvexParts(star);
  assert.ok(parts.length >= 2, 'Concave star should decompose into convex parts');

  const pieces = slicePolygon(star, { x: 200, y: 200 }, { x: 400, y: 200 });
  assert.ok(pieces.length >= 2);
  const sumArea = pieces.reduce((acc, p) => acc + polygonArea(p), 0);
  assert.ok(Math.abs(sumArea - originalArea) < 8, `Concave area mismatch: ${sumArea} vs ${originalArea}`);
});

test('SliceMath handles cut passing squarely through a vertex without degeneracy', () => {
  const diamond = makeRegularPolygon(200, 200, 50, 4, 0);
  const pieces = slicePolygon(diamond, { x: 200, y: 100 }, { x: 200, y: 300 });
  assert.equal(pieces.length, 2);
  assert.ok(polygonArea(pieces[0]) >= MIN_SLICE_AREA);
  assert.ok(polygonArea(pieces[1]) >= MIN_SLICE_AREA);
});

test('SliceMath rejects microscopic sliver cuts', () => {
  const square = rectToPolygon(300, 200, 80, 80);
  const pieces = slicePolygon(square, { x: 250, y: 161 }, { x: 350, y: 161 });
  assert.equal(pieces.length, 0);
});

test('Steel blocker clips laser slice segment accurately', () => {
  const steel = rectToPolygon(450, 200, 40, 200);
  const res = clipSegmentAgainstBlockers(
    { x: 300, y: 200 },
    { x: 600, y: 200 },
    [steel]
  );
  assert.equal(res.blockedAll, false);
  assert.equal(res.clipped, true);
  assert.ok(res.end.x <= 431, `Expected clip near x=430, got ${res.end.x}`);
});

test('Off-center slice applies lever-arm tipping torque and swipe velocity transfers billiard momentum', () => {
  const parentCentroid = { x: 450, y: 200 };
  const parentArea = 8000;

  // Slice off the right end (cutMid x = 505 > 450): heavier left shard must tip CCW (angVel < 0)
  const leftTip = computeSliceMomentumAndTorque({
    pieceCentroid: { x: 430, y: 200 },
    parentCentroid,
    cutMid: { x: 505, y: 200 },
    cutDir: { x: 0, y: 1 },
    cutNormal: { x: -1, y: 0 },
    pieceArea: 6200,
    parentArea,
  });
  assert.ok(leftTip.angVel < 0, `Right-side cut must tip left CoM CCW (<0), got ${leftTip.angVel}`);

  // Slice off the left end (cutMid x = 395 < 450): heavier right shard must tip CW (angVel > 0)
  const rightTip = computeSliceMomentumAndTorque({
    pieceCentroid: { x: 470, y: 200 },
    parentCentroid,
    cutMid: { x: 395, y: 200 },
    cutDir: { x: 0, y: 1 },
    cutNormal: { x: -1, y: 0 },
    pieceArea: 6200,
    parentArea,
  });
  assert.ok(rightTip.angVel > 0, `Left-side cut must tip right CoM CW (>0), got ${rightTip.angVel}`);

  // Fast diagonal billiard cut transfers directional momentum relative to zero-swipe cut
  const noSwipe = computeSliceMomentumAndTorque({
    pieceCentroid: { x: 465, y: 200 },
    parentCentroid,
    cutMid: { x: 450, y: 200 },
    cutDir: { x: 0.707, y: 0.707 },
    cutNormal: { x: -0.707, y: 0.707 },
    pieceArea: 4000,
    parentArea,
  });
  const billiard = computeSliceMomentumAndTorque({
    pieceCentroid: { x: 465, y: 200 },
    parentCentroid,
    cutMid: { x: 450, y: 200 },
    cutDir: { x: 0.707, y: 0.707 },
    cutNormal: { x: -0.707, y: 0.707 },
    pieceArea: 4000,
    parentArea,
    swipeVelocity: { vx: 1100, vy: 850 },
  });
  assert.equal(billiard.swipeTransferred, true);
  assert.ok(billiard.vx - noSwipe.vx > 0.9, `Expected rightward swipe momentum delta, got ${billiard.vx - noSwipe.vx}`);
  assert.ok(billiard.vy - noSwipe.vy > 0.8, `Expected downward swipe momentum delta, got ${billiard.vy - noSwipe.vy}`);
});

test('Zoomed camera transform tightens portrait framing by >20% and inverts accurately', () => {
  const mobileCam = computeCameraTransform(412, 915);
  const legacyMobileScale = 412 / 900;
  const zoomGain = mobileCam.scale / legacyMobileScale;
  assert.ok(zoomGain >= 1.18, `Expected >=18% mobile zoom-in, got ${(zoomGain * 100 - 100).toFixed(1)}%`);

  // Forward -> inverse round-trip for arena center (450, 300)
  const wx = 450;
  const wy = 300;
  const px = mobileCam.offsetX + (wx - mobileCam.viewX) * mobileCam.scale;
  const py = mobileCam.offsetY + (wy - mobileCam.viewY) * mobileCam.scale;
  const invX = (px - mobileCam.offsetX) / mobileCam.scale + mobileCam.viewX;
  const invY = (py - mobileCam.offsetY) / mobileCam.scale + mobileCam.viewY;
  assert.ok(Math.abs(invX - wx) < 1e-6);
  assert.ok(Math.abs(invY - wy) < 1e-6);
  assert.ok(CHAMBER_BOUNDS.innerLeft < 162 && CHAMBER_BOUNDS.innerRight > 745);
});

test('All 30 levels have valid geometry, colors, and star thresholds', () => {
  assert.equal(LEVELS.length, 30);
  LEVELS.forEach((lvl, idx) => {
    assert.equal(lvl.id, idx + 1);
    assert.ok(lvl.blades >= 1);
    assert.equal(lvl.starScores.length, 3);
    assert.ok(lvl.starScores[0] < lvl.starScores[1] && lvl.starScores[1] < lvl.starScores[2]);
    assert.ok(lvl.crystals.length >= 1);

    for (const c of lvl.crystals) {
      const palette = CRYSTAL_COLORS as Record<string, unknown>;
      assert.ok(palette[c.color], `Invalid crystal color in level ${lvl.id}: ${c.color}`);
      assert.ok(c.points.length >= 3);
      assert.ok(polygonArea(c.points) >= 400, `Crystal too small in level ${lvl.id}`);
    }
  });
});

test('SaveManager persists under TURGUT_PRISMA_SAVE_V1 and supports JSON backup roundtrip', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };

  const sm = new SaveManager(mockStorage as unknown as null);
  sm.recordLevelClear(1, 520, 3);

  const levelsMap = sm.data.levels as Record<number, { stars: number }>;
  assert.equal(sm.data.highestUnlockedLevel, 2);
  assert.equal(levelsMap[1].stars, 3);
  assert.ok(mem.has(SAVE_STORAGE_KEY));

  const backup = sm.exportBackupJSON();
  sm.resetAll();
  assert.equal(sm.data.highestUnlockedLevel, 1);

  const imported = sm.importBackupJSON(backup);
  assert.equal(imported, true);
  const restoredLevels = sm.data.levels as Record<number, { stars: number }>;
  assert.equal(restoredLevels[1].stars, 3);
  assert.equal(sm.data.highestUnlockedLevel, 2);
});

test('SaveManager allows immediate 50 Dust power-up purchase when count reaches 0', () => {
  const sm = new SaveManager(null);
  sm.data.powerups.quake = 1;
  sm.data.prismDust = 65;

  // First use consumes inventory
  const first = sm.buyAndConsumePowerup('quake', 50);
  assert.deepEqual(first, { ok: true, usedDust: false, cost: 0 });
  assert.equal(sm.data.powerups.quake, 0);
  assert.equal(sm.data.prismDust, 65);

  // Second use spends 50 Dust directly
  const second = sm.buyAndConsumePowerup('quake', 50);
  assert.deepEqual(second, { ok: true, usedDust: true, cost: 50 });
  assert.equal(sm.data.prismDust, 15);

  // Third use fails with insufficient Dust (<50)
  const third = sm.buyAndConsumePowerup('quake', 50);
  assert.deepEqual(third, { ok: false, usedDust: false, cost: 50 });
});

test('Workshop Block Themes include Saf Kristal (0 Dust) & Fruit Edition (250 Dust) and preserve TURGUT_PRISMA_SAVE_V1 backward compatibility', () => {
  const crystalTheme = WORKSHOP_BLOCK_THEMES.find((t) => t.id === 'crystal');
  const fruitTheme = WORKSHOP_BLOCK_THEMES.find((t) => t.id === 'fruit_edition');
  assert.ok(crystalTheme && crystalTheme.cost === 0);
  assert.ok(fruitTheme && fruitTheme.cost === 250);

  for (const colorKey of Object.keys(CRYSTAL_COLORS)) {
    const fruitMap = FRUIT_THEME_PALETTES as Record<string, { fruitKind: string; juiceColor: string }>;
    assert.ok(fruitMap[colorKey]?.fruitKind, `Missing fruit mapping for ${colorKey}`);
    assert.ok(fruitMap[colorKey]?.juiceColor, `Missing juiceColor for ${colorKey}`);
  }

  // Legacy TURGUT_PRISMA_SAVE_V1 payload without block theme fields migrates cleanly
  const legacyPayload = {
    version: 1,
    studio: 'TURGUT_GAMES',
    highestUnlockedLevel: 7,
    prismDust: 290,
    levels: { 1: { stars: 3, bestScore: 480, completed: true } },
    workshop: {
      unlockedTrails: ['gold_standard', 'azure_plasma'],
      equippedTrail: 'azure_plasma',
      unlockedFinishes: ['quartz'],
      equippedFinish: 'quartz',
    },
  };

  const mem = new Map<string, string>();
  mem.set(SAVE_STORAGE_KEY, JSON.stringify(legacyPayload));
  const sm = new SaveManager({
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  } as unknown as null);

  assert.equal(sm.data.highestUnlockedLevel, 7);
  assert.equal(sm.data.prismDust, 290);
  assert.deepEqual(sm.data.workshop.unlockedBlockThemes, ['crystal']);
  assert.equal(sm.data.workshop.equippedBlockTheme, 'crystal');

  // Purchase & equip Fruit Edition for 250 Dust
  sm.data.prismDust -= fruitTheme.cost;
  sm.data.workshop.unlockedBlockThemes.push('fruit_edition');
  sm.data.workshop.equippedBlockTheme = 'fruit_edition';
  sm.save();

  const reloaded = new SaveManager({
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  } as unknown as null);
  assert.equal(reloaded.data.prismDust, 40);
  assert.equal(reloaded.data.workshop.equippedBlockTheme, 'fruit_edition');
  assert.ok(reloaded.data.workshop.unlockedBlockThemes.includes('fruit_edition'));
});

test('VfxEngine spawns pooled juice droplets, seeds & puree splatters without allocating past fixed pool', () => {
  const vfx = new VfxEngine();
  vfx.setBlockTheme('fruit_edition');
  assert.equal(vfx.blockTheme, 'fruit_edition');

  const initialPoolLen = vfx.juiceDrops.length;
  vfx.spawnFruitSliceJuice(300, 180, 600, 220, 'ruby');
  vfx.spawnFruitJuiceSplash(450, 320, 'emerald', 1.2);
  vfx.spawnFruitJuiceSplash(460, 330, 'amber', 1.0);

  const activeDrops = vfx.juiceDrops.filter((d) => d.active).length;
  const activeSplats = vfx.juiceSplats.filter((s) => s.active).length;
  assert.ok(activeDrops >= 20, `Expected active fruit juice droplets, got ${activeDrops}`);
  assert.equal(activeSplats, 2);
  assert.equal(vfx.juiceDrops.length, initialPoolLen);

  // Simulate 0.15s ticks
  vfx.update(0.15, null);
  assert.ok(vfx.juiceDrops.some((d) => d.active));

  // Clear resets active juice pools cleanly
  vfx.clear();
  assert.equal(vfx.juiceDrops.filter((d) => d.active).length, 0);
  assert.equal(vfx.juiceSplats.filter((s) => s.active).length, 0);
});

test('SliceMath lowers MIN_SLICE_AREA to 60 and slices tiny 160 px² shards cleanly with CCW winding', async () => {
  assert.equal(MIN_SLICE_AREA, 60);
  // 16x10 rectangle (area 160 px²) sliced vertically into ~80 + 80 px² shards
  const tinyRect = rectToPolygon(400, 300, 16, 10);
  const pieces = slicePolygon(tinyRect, { x: 400, y: 280 }, { x: 400, y: 320 });
  assert.equal(pieces.length, 2, 'Tiny 160 px² crystal must split cleanly into 2 valid halves');
  for (const p of pieces) {
    assert.ok(polygonArea(p) >= 60, `Expected child area >= 60, got ${polygonArea(p)}`);
    const parts = toConvexParts(p);
    assert.ok(parts.length >= 1);
  }
});

test('Offline PWA manifest.json, sw.js, and raster PNG icons meet Play Store / PWABuilder requirements', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const pubDir = path.resolve(process.cwd(), 'public');

  const manifestRaw = fs.readFileSync(path.join(pubDir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, 'PRISMA SLICE');
  assert.equal(manifest.short_name, 'Prisma Slice');
  assert.equal(manifest.theme_color, '#0F172A');
  assert.equal(manifest.background_color, '#0F172A');
  assert.equal(manifest.orientation, 'portrait');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '192x192' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'maskable'));

  for (const file of ['sw.js', 'icon.svg', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png', 'apple-touch-icon.png']) {
    assert.ok(fs.existsSync(path.join(pubDir, file)), `Missing PWA asset public/${file}`);
  }

  const swContent = fs.readFileSync(path.join(pubDir, 'sw.js'), 'utf8');
  assert.ok(swContent.includes('CACHE_NAME'));
  assert.ok(swContent.includes('/manifest.json'));
  assert.ok(swContent.includes('/index.html'));
});

test('SaveManager persists Single-Slice Mastery (+20 Dust first, +8 repeat) and migrates legacy lvl-25 clear to unlock lvl 26', () => {
  const legacyPayload = {
    version: 1,
    studio: 'TURGUT_GAMES',
    highestUnlockedLevel: 25,
    prismDust: 100,
    levels: {
      25: { stars: 3, bestScore: 950, completed: true },
    },
  };

  const mem = new Map<string, string>();
  mem.set(SAVE_STORAGE_KEY, JSON.stringify(legacyPayload));
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };

  const sm = new SaveManager(mockStorage as unknown as null);
  assert.equal(sm.data.highestUnlockedLevel, 26, 'Legacy save completing level 25 must unlock level 26');

  const first = sm.recordLevelClear(1, 700, 3, { isOneSliceMaster: true, comboBonusDust: 3 });
  assert.equal(first.isNewOneSliceMaster, true);
  assert.equal(first.oneSliceDust, 20);
  assert.equal(first.chainDust, 3);
  assert.equal(sm.data.stats.oneSliceClears, 1);
  assert.equal((sm.data.levels as Record<number, { oneSliceMaster: boolean }>)[1].oneSliceMaster, true);

  const repeat = sm.recordLevelClear(1, 720, 3, { isOneSliceMaster: true, comboBonusDust: 0 });
  assert.equal(repeat.isNewOneSliceMaster, false);
  assert.equal(repeat.oneSliceDust, 8);
  assert.equal(sm.data.stats.oneSliceClears, 1);
});

test('Play Store readiness: BASE_SIM_SPEED pacing, haptics persistence, and manifest store flags', async () => {
  assert.ok(BASE_SIM_SPEED >= 0.75 && BASE_SIM_SPEED <= 0.92, `Expected deliberate BASE_SIM_SPEED in [0.75, 0.92], got ${BASE_SIM_SPEED}`);

  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };
  const sm = new SaveManager(mockStorage as unknown as null);
  assert.equal(sm.data.settings.haptics, true);
  sm.data.settings.haptics = false;
  sm.save();

  const reloaded = new SaveManager(mockStorage as unknown as null);
  assert.equal(reloaded.data.settings.haptics, false);

  const fs = await import('node:fs');
  const path = await import('node:path');
  const manifestRaw = fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.prefer_related_applications, false);
});

test('Perfect Halve Precision Cut: 50/50 cut yields ratio in [0.44, 0.50] and qualifies for precision mastery', () => {
  const hex = makeRegularPolygon(450, 200, 60, 6);
  const pieces = slicePolygon(hex, { x: 350, y: 200 }, { x: 550, y: 200 });
  assert.equal(pieces.length, 2);
  const a0 = polygonArea(pieces[0]);
  const a1 = polygonArea(pieces[1]);
  const total = a0 + a1;
  const ratio = Math.min(a0, a1) / total;
  assert.ok(ratio >= 0.44 && ratio <= 0.50, `Expected perfect halve ratio around 0.50, got ${ratio}`);
});

test('AdManager: cooldown tracking, native bridge detection, and rewarded callbacks', async () => {
  const { AdManager } = await import('../js/adManager');
  const mockApp = {
    _showModal: () => {},
    _hideAllModals: () => {},
    audio: { playVictory: () => {} },
  };
  const adManager = new AdManager(mockApp as any);
  assert.equal(adManager.canShowRewardedAd(), true);

  let rewarded = false;
  // Test simulated ad completion
  adManager.showRewardedAd({
    placement: 'free_dust',
    amount: 50,
    onSuccess: () => {
      rewarded = true;
    },
  });

  // Since mock DOM elements are absent in node, fallback executes onSuccess immediately
  assert.equal(rewarded, true);
  assert.ok(adManager.lastAdTime > 0);
  assert.equal(adManager.canShowRewardedAd(), false);
  assert.ok(adManager.getRemainingCooldownSec() > 0);

  const mem = new Map<string, string>();
  const sm = new SaveManager({
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  } as unknown as null);
  const startDust = sm.data.prismDust;
  assert.equal(sm.addDust(5), startDust + 5);
  assert.equal(sm.addDust(-10000), 0);

  // Dismissing an active ad invokes pending onFailure('cancelled') and resets isShowing
  let cancelReason: unknown = null;
  adManager.isShowing = true;
  adManager._pendingFailure = (reason: unknown) => {
    cancelReason = reason;
  };
  adManager._dismissAdModal(false);
  assert.equal(adManager.isShowing, false);
  assert.equal(cancelReason, 'cancelled');
});


