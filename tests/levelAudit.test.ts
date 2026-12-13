import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, SPLIT_IMMUNITY_MS } from '../js/config';
import { PhysicsEngine } from '../js/physicsEngine';
import {
  computeCrystalPhysicsProfile,
  evaluateSliceBonuses,
} from '../js/resonanceEngine';
import { makeRegularPolygon } from '../js/sliceMath';
import { auditAllLevels } from '../js/levelAuditor';

test('Dynamic crystal physics profile scales density and restitution realistically by area', () => {
  const small = computeCrystalPhysicsProfile(1100);
  const large = computeCrystalPhysicsProfile(8400);

  assert.ok(large.density > small.density, 'Larger crystals must be denser/heavier');
  assert.ok(small.restitution > large.restitution, 'Smaller shards must bounce more livelily');
  assert.ok(small.frictionAir > large.frictionAir, 'Larger slabs carry heavier momentum with less air drag');
});

test('2-stage Encased Ice Block cracks with fracture lines on 1st slice and frees crystal on 2nd slice', () => {
  let lastIceEvent: { shattered: boolean; freedCrystal: boolean } | null = null;
  const physics = new PhysicsEngine({
    onIceBreak: (_blk: unknown, shattered: boolean, freedCrystal: boolean) => {
      lastIceEvent = { shattered, freedCrystal };
    },
  });

  physics.loadLevel({
    id: 99,
    blades: 4,
    starScores: [200, 400, 600],
    basin: 'flat',
    crystals: [],
    blocks: [
      {
        type: 'ice',
        x: 450,
        y: 190,
        w: 96,
        h: 72,
        hp: 2,
        pinned: true,
        containsColor: 'ruby',
      },
    ],
  });

  assert.equal(physics.getRemainingTargetCount(), 1, 'Encased crystal counts as an active target');

  // 1st slice: cracks & unpins ice block
  const res1 = physics.executeSlice({ x: 370, y: 190 }, { x: 530, y: 190 });
  assert.equal(res1.iceHitCount, 1);
  const iceBlk = physics.blocks.find((b) => b.prisma?.kind === 'ice');
  assert.ok(iceBlk, 'Ice block remains intact after 1st hit');
  assert.equal(iceBlk.prisma.cracked, true);
  assert.ok(iceBlk.prisma.crackLines.length >= 3, 'Fracture crack lines must be generated');
  assert.equal(iceBlk.isStatic, false, 'Pinned ice block must drop on 1st slice');
  assert.deepEqual(lastIceEvent, { shattered: false, freedCrystal: false });

  // Step briefly so ice falls
  for (let i = 0; i < 15; i++) physics.step(1000 / 60);

  // 2nd slice at ice block's current position: shatters ice & releases Ruby crystal
  const ix = iceBlk.position.x;
  const iy = iceBlk.position.y;
  const res2 = physics.executeSlice({ x: ix - 80, y: iy }, { x: ix + 80, y: iy });
  assert.equal(res2.iceHitCount, 1);
  physics.step(1000 / 60);

  assert.equal(physics.blocks.filter((b) => b.prisma?.kind === 'ice').length, 0);
  assert.equal(physics.crystals.length, 1);
  assert.equal(physics.crystals[0].prisma.color, 'ruby');
  assert.deepEqual(lastIceEvent, { shattered: true, freedCrystal: true });
});

test('Pure realistic gravity: separated resting crystals do not pull magnetically; singleton only shatters on physical collisionStart after 0.40s', () => {
  let victory = false;
  const physics = new PhysicsEngine({
    onVictory: () => {
      victory = true;
    },
  });

  physics.loadLevel({
    id: 98,
    blades: 3,
    starScores: [100, 200, 300],
    basin: 'funnel',
    crystals: [
      {
        color: 'amber',
        pinned: true,
        points: makeRegularPolygon(450, 200, 56, 6, -Math.PI / 2),
      },
    ],
    blocks: [],
  });

  // Cut singleton in half vertically over a funnel basin so halves physically collide
  physics.executeSlice({ x: 450, y: 110 }, { x: 450, y: 290 });
  assert.equal(physics.crystals.length, 2);

  // Step through 0.40s split immunity + natural gravity funnel slide
  for (let i = 0; i < 200 && !victory; i++) {
    physics.step(1000 / 60);
  }
  assert.equal(victory, true, 'Sliced singleton halves collide physically on funnel slope and shatter');

  // Verify separated same-color crystals resting flat on vessel floor NEVER slide magnetically
  let floorVictory = false;
  const floorSim = new PhysicsEngine({
    onVictory: () => {
      floorVictory = true;
    },
  });
  floorSim.loadLevel({
    id: 97,
    blades: 2,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      {
        color: 'cyan',
        pinned: false,
        points: makeRegularPolygon(360, 535, 28, 6, 0),
      },
      {
        color: 'cyan',
        pinned: false,
        points: makeRegularPolygon(540, 535, 28, 6, 0),
      },
    ],
    blocks: [],
  });

  floorSim.simTimeMs = SPLIT_IMMUNITY_MS + 50;
  for (let i = 0; i < 160; i++) {
    floorSim.step(1000 / 60);
  }
  assert.equal(
    floorVictory,
    false,
    'Separated same-color crystals resting flat with a gap must NOT pull magnetically or self-detonate'
  );
  assert.equal(floorSim.crystals.length, 2);
});

test('Resonance Crystal wave and Air-Slice / Multi-Cleave bonuses trigger accurately', () => {
  const bonus = evaluateSliceBonuses({
    airSlicedCount: 1,
    slicedCount: 2,
    resonanceSlicedCount: 1,
    combo: 2,
  });
  assert.equal(bonus.comboBoost, 3);
  assert.ok(bonus.bonusPoints > 0);
  assert.deepEqual(bonus.labels, ['air_slice', 'multi_cleave', 'resonance_pulse']);
});

test('Mathematical Audit: All 30 chambers solve 100% within blade limits and reach calibrated 3-star mastery thresholds', () => {
  const reports = auditAllLevels();
  assert.equal(reports.length, LEVELS.length);

  const failures = reports.filter((r) => !r.solved);
  if (failures.length > 0) {
    const summary = failures
      .map(
        (f) =>
          `L${f.levelId} (${f.nameEn}): remaining=${f.remainingTargets}, blades=${f.bladesUsed}/${f.bladesAllowed}`
      )
      .join('; ');
    assert.fail(`Unsolved chambers found: ${summary}`);
  }

  const unachievable3Star = reports.filter((r) => r.stars < 3);
  if (unachievable3Star.length > 0) {
    const summary = unachievable3Star
      .map(
        (f) =>
          `L${f.levelId} (${f.nameEn}): score=${f.score} < 3-star(${f.starScores[2]})`
      )
      .join('; ');
    assert.fail(`Chambers below calibrated 3-star mastery threshold: ${summary}`);
  }
});

test('0.40s split immunity blocks premature cuts while slow and active gentle contacts detonate after 0.40s', () => {
  assert.equal(SPLIT_IMMUNITY_MS, 400);
  let shatters = 0;
  const physics = new PhysicsEngine({
    onCrystalShatter: () => {
      shatters += 1;
    },
  });

  physics.loadLevel({
    id: 96,
    blades: 3,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      {
        color: 'ruby',
        pinned: true,
        points: makeRegularPolygon(450, 200, 42, 6, 0),
      },
    ],
    blocks: [],
  });

  // Cut horizontally -> upper piece falls onto lower piece almost immediately (< 0.40s)
  physics.executeSlice({ x: 380, y: 200 }, { x: 520, y: 200 });
  assert.equal(physics.crystals.length, 2);

  // Step 0.25s (inside 0.40s split immunity): must NOT shatter prematurely
  for (let i = 0; i < 15; i++) physics.step(1000 / 60);
  assert.equal(shatters, 0, 'Halves must NOT merge mid-air before 0.40s split immunity expires');

  // Verify fast mid-air collision detonates immediately once past 0.40s immunity
  let airVictory = false;
  const airSim = new PhysicsEngine({
    onVictory: () => {
      airVictory = true;
    },
  });
  airSim.loadLevel({
    id: 95,
    blades: 2,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      { color: 'cyan', pinned: false, points: makeRegularPolygon(420, 180, 24, 6, 0) },
      { color: 'cyan', pinned: false, points: makeRegularPolygon(485, 180, 24, 6, 0) },
    ],
    blocks: [],
  });
  airSim.simTimeMs = SPLIT_IMMUNITY_MS + 50;
  for (let i = 0; i < 20 && !airVictory; i++) {
    if (i === 0) {
      airSim.crystals[0].force.x = 0.015;
      airSim.crystals[1].force.x = -0.015;
    }
    airSim.step(1000 / 60);
  }
  assert.equal(airVictory, true, 'Fast mid-air collision after 0.40s immunity must detonate cleanly');

  // Gently nudge two floor-resting crystals together at very low speed -> MUST detonate
  let slowShatters = 0;
  const slowSim = new PhysicsEngine({
    onCrystalShatter: () => {
      slowShatters += 1;
    },
  });
  slowSim.loadLevel({
    id: 94,
    blades: 2,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      { color: 'emerald', pinned: false, points: makeRegularPolygon(430, 535, 24, 4, Math.PI / 4) },
      { color: 'emerald', pinned: false, points: makeRegularPolygon(466, 535, 24, 4, Math.PI / 4) },
    ],
    blocks: [],
  });
  slowSim.simTimeMs = SPLIT_IMMUNITY_MS + 50;
  for (let i = 0; i < 45 && slowShatters === 0; i++) {
    slowSim.crystals[0].force.x = 0.0008;
    slowSim.crystals[1].force.x = -0.0008;
    slowSim.step(1000 / 60);
  }
  assert.equal(slowShatters, 1, 'Slow gentle contact after 0.40s immunity must detonate');

  // Ongoing resting contact (collisionActive) that begins inside split grace must detonate once grace expires
  let activeShatters = 0;
  const activeSim = new PhysicsEngine({
    onCrystalShatter: () => {
      activeShatters += 1;
    },
  });
  activeSim.loadLevel({
    id: 93,
    blades: 2,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      { color: 'violet', pinned: false, points: makeRegularPolygon(435, 535, 24, 4, Math.PI / 4) },
      { color: 'violet', pinned: false, points: makeRegularPolygon(465, 535, 24, 4, Math.PI / 4) },
    ],
    blocks: [],
  });
  activeSim.crystals[0].prisma.splitGraceUntil = 250;
  activeSim.crystals[1].prisma.splitGraceUntil = 250;
  for (let i = 0; i < 12; i++) {
    activeSim.crystals[0].force.x = 0.0002;
    activeSim.crystals[1].force.x = -0.0002;
    activeSim.step(1000 / 60); // 200ms < 250ms
  }
  assert.equal(activeShatters, 0, 'Active contact inside split grace must wait');
  for (let i = 0; i < 20 && activeShatters === 0; i++) {
    activeSim.crystals[0].force.x = 0.0002;
    activeSim.crystals[1].force.x = -0.0002;
    activeSim.step(1000 / 60);
  }
  assert.equal(activeShatters, 1, 'Ongoing gentle resting contact must detonate once split grace expires');
});

test('Tiny shard (~160 px²) physics slicing creates finite-inertia child bodies that slice cleanly', () => {
  const physics = new PhysicsEngine();
  physics.loadLevel({
    id: 94,
    blades: 3,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      {
        color: 'violet',
        pinned: true,
        points: makeRegularPolygon(450, 220, 10, 4, Math.PI / 4), // ~200 px² tiny strawberry shard
      },
    ],
    blocks: [],
  });

  const res = physics.executeSlice({ x: 450, y: 190 }, { x: 450, y: 250 });
  assert.equal(res.slicedCount, 1, 'Tiny ~200 px² crystal must slice cleanly');
  assert.equal(physics.crystals.length, 2);
  for (const c of physics.crystals) {
    assert.ok(Number.isFinite(c.inertia) && c.inertia > 0, 'Child tiny shard must have finite positive inertia');
    assert.ok(c.prisma.area >= 60);
  }
});

test('50 consecutive level loads preserve bounded world bodies without memory accumulation', () => {
  const physics = new PhysicsEngine();
  for (let i = 0; i < 50; i++) {
    const lvl = LEVELS[i % LEVELS.length];
    physics.loadLevel(lvl);
    physics.step(1000 / 60);
  }
  physics.loadLevel(LEVELS[0]);
  assert.equal(physics.crystals.length, LEVELS[0].crystals.length);
  assert.equal(physics.world.bodies.length, physics.walls.length + physics.blocks.length + physics.crystals.length);
});

test('Single-Slice Mastery awards +300 bonus when cleared in 1 blade', () => {
  type VictorySummary = { usedBlades: number; isOneSliceMaster: boolean; oneSliceBonus: number };
  const result: { summary: VictorySummary | null } = { summary: null };
  const physics = new PhysicsEngine({
    onVictory: (s: VictorySummary) => {
      result.summary = s;
    },
  });

  physics.loadLevel(LEVELS[0]);
  physics.executeSlice({ x: 450, y: 80 }, { x: 450, y: 280 });
  for (let i = 0; i < 220 && !result.summary; i++) {
    physics.step(1000 / 60);
  }
  assert.ok(result.summary, 'Level 1 must solve in 1 blade');
  assert.equal(result.summary.usedBlades, 1);
  assert.equal(result.summary.isOneSliceMaster, true);
  assert.equal(result.summary.oneSliceBonus, 300);
});

test('PhysicsEngine stability: visualGlide moves crystals after victory, softlock cap stops endless bumper loop, ceiling escapes rescue, and centered bumper aims straight', () => {
  // 1. visualGlide continues advancing bodies after outcomeTriggered = true
  let won = false;
  const glideSim = new PhysicsEngine({ onVictory: () => { won = true; } });
  glideSim.loadLevel({
    id: 101,
    blades: 2,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      { color: 'cyan', pinned: false, points: makeRegularPolygon(450, 150, 28, 6, 0) },
    ],
    blocks: [],
  });
  glideSim.outcomeTriggered = true;
  const startY = glideSim.crystals[0].position.y;
  for (let i = 0; i < 10; i++) glideSim.step(1000 / 60, { visualGlide: true });
  assert.ok(glideSim.crystals[0].position.y > startY, 'visualGlide must keep crystals gliding post-outcome');
  assert.equal(won, false, 'visualGlide must not evaluate victory/defeat again');

  // 2. Anti-softlock cap ends perpetual bouncing when 0 blades remain
  let defeated = false;
  const softlockSim = new PhysicsEngine({ onDefeat: () => { defeated = true; } });
  softlockSim.loadLevel({
    id: 102,
    blades: 0,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      { color: 'ruby', pinned: false, points: makeRegularPolygon(450, 320, 24, 6, 0) },
    ],
    blocks: [
      { type: 'bumper', x: 450, y: 420, r: 34, power: 16, aimX: 450 },
    ],
  });
  for (let i = 0; i < 800 && !defeated; i++) {
    softlockSim.step(1000 / 60);
  }
  assert.equal(defeated, true, 'Out-of-blades softlock timer must trigger defeat on perpetual bounce');

  // 3. Ceiling escape rescue & centered bumper aimX === bumper.x produces vx = 0 bounce
  const rescueSim = new PhysicsEngine();
  rescueSim.loadLevel({
    id: 103,
    blades: 2,
    starScores: [100, 200, 300],
    basin: 'flat',
    crystals: [
      { color: 'amber', pinned: false, points: makeRegularPolygon(450, 220, 24, 6, 0) },
    ],
    blocks: [
      { type: 'bumper', x: 450, y: 260, r: 28, power: 14, aimX: 450 },
    ],
  });
  const crystal = rescueSim.crystals[0];
  const bumper = rescueSim.blocks[0];
  rescueSim._handleCollision(crystal, bumper, false);
  assert.equal(crystal.velocity.x, 0, 'Centered aimX must not bias crystal horizontally');
  assert.equal(crystal.velocity.y, -14);

  // Move above ceiling bounds and step -> should rescue back inside chamber
  crystal.position.y = -120;
  rescueSim.step(1000 / 60);
  assert.ok(crystal.position.y >= 100 && crystal.position.y <= 200, 'Ceiling escape must rescue crystal into chamber');
});


