/**
 * PRISMA SLICE — Matter.js 2D Crystal Physics Engine
 * Pure gravity & physical collision physics with dynamic area-based inertia,
 * lever-arm cut torque, swipe billiard momentum, 2-stage sliceable encased ice,
 * Resonance Crystals, Air-Slice bonuses, and custom force zones.
 * @module physicsEngine
 */

import MatterFallback from 'matter-js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  CHAMBER_BOUNDS,
  CRYSTAL_COLORS,
  ONE_SLICE_MASTER_BONUS_SCORE,
  SPLIT_IMMUNITY_MS,
} from './config.js';
import {
  MIN_SLICE_AREA,
  centroid,
  clipSegmentAgainstBlockers,
  computeSliceMomentumAndTorque,
  generateIceCrackLines,
  makeRegularPolygon,
  polygonArea,
  pointInPolygon,
  rectToPolygon,
  segmentIntersectsPolygon,
  slicePolygon,
  toConvexParts,
} from './sliceMath.js';
import {
  advanceCombo,
  computeCrystalPhysicsProfile,
  emitResonanceWave,
  evaluateSliceBonuses,
} from './resonanceEngine.js';

const Matter =
  typeof window !== 'undefined' && window.Matter ? window.Matter : MatterFallback;

const { Engine, World, Bodies, Body, Events, Composite } = Matter;

export class PhysicsEngine {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.engine = Engine.create({
      gravity: { x: 0, y: 1.05, scale: 0.001 },
      positionIterations: 8,
      velocityIterations: 6,
    });
    this.world = this.engine.world;
    this.level = null;
    this.simTimeMs = 0;
    this.nextBodyId = 1;

    this.crystals = [];
    this.blocks = [];
    this.winds = [];
    this.gravityZones = [];
    this.walls = [];

    this.bladesLeft = 0;
    this.usedBlades = 0;
    this.score = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.comboExpiresAt = 0;
    this.initialCrystalCount = 0;
    this.crystalsCleared = 0;

    this.pendingDestroy = new Set();
    this.pendingSplits = [];
    this.pendingTeleports = [];
    this.pendingIceUnlocks = [];
    this.settleTimerMs = 0;
    this.outOfBladesElapsedMs = 0;
    this.outcomeTriggered = false;

    this._bindEvents();
  }

  _bindEvents() {
    Events.on(this.engine, 'beforeUpdate', () => {
      // 0. Snapshot pre-solver velocities so collisionStart reads true incoming impact speed
      for (const crystal of this.crystals) {
        if (crystal.prisma?.destroyed) continue;
        crystal.prisma.prevVel = crystal.isStatic
          ? { x: 0, y: 0 }
          : { x: crystal.velocity.x, y: crystal.velocity.y };
      }

      // 1. Apply aerodynamic wind forces
      for (const wind of this.winds) {
        for (const crystal of this.crystals) {
          if (crystal.isStatic || crystal.prisma?.destroyed) continue;
          const pos = crystal.position;
          if (
            pos.x >= wind.x - wind.w * 0.5 &&
            pos.x <= wind.x + wind.w * 0.5 &&
            pos.y >= wind.y - wind.h * 0.5 &&
            pos.y <= wind.y + wind.h * 0.5
          ) {
            Body.applyForce(crystal, pos, {
              x: wind.fx * crystal.mass,
              y: wind.fy * crystal.mass,
            });
          }
        }
      }

      // 2. Apply special gravity fields (anti_gravity / hyper_gravity)
      for (const gz of this.gravityZones) {
        for (const crystal of this.crystals) {
          if (crystal.isStatic || crystal.prisma?.destroyed) continue;
          const pos = crystal.position;
          if (
            pos.x >= gz.x - gz.w * 0.5 &&
            pos.x <= gz.x + gz.w * 0.5 &&
            pos.y >= gz.y - gz.h * 0.5 &&
            pos.y <= gz.y + gz.h * 0.5
          ) {
            // Neutralize standard 1.05g and apply custom field acceleration
            const fy = gz.mode === 'anti' ? -0.00235 : 0.0018;
            Body.applyForce(crystal, pos, {
              x: (gz.fx || 0) * crystal.mass,
              y: fy * crystal.mass,
            });
          }
        }
      }
    });

    Events.on(this.engine, 'collisionStart', (event) => {
      for (const pair of event.pairs) {
        const bA = pair.bodyA.parent || pair.bodyA;
        const bB = pair.bodyB.parent || pair.bodyB;
        this._handleCollision(bA, bB, false);
      }
    });

    Events.on(this.engine, 'collisionActive', (event) => {
      for (const pair of event.pairs) {
        const bA = pair.bodyA.parent || pair.bodyA;
        const bB = pair.bodyB.parent || pair.bodyB;
        if (
          bA.prisma?.kind === 'crystal' &&
          bB.prisma?.kind === 'crystal' &&
          bA.prisma.color === bB.prisma.color
        ) {
          this._handleCollision(bA, bB, true);
        }
      }
    });
  }

  _detonateCrystalPair(bA, bB) {
    if (bA.prisma.destroyed || bB.prisma.destroyed) return;
    bA.prisma.destroyed = true;
    bB.prisma.destroyed = true;
    this.pendingDestroy.add(bA);
    this.pendingDestroy.add(bB);

    const mx = (bA.position.x + bB.position.x) * 0.5;
    const my = (bA.position.y + bB.position.y) * 0.5;

    const isResonance =
      bA.prisma.crystalType === 'resonance' || bB.prisma.crystalType === 'resonance';
    const comboStep = isResonance ? 2 : 1;
    advanceCombo(this, comboStep);

    const totalArea = (bA.prisma.area || 1800) + (bB.prisma.area || 1800);
    const areaBonus = Math.round(totalArea / 100);
    const pts = (120 + areaBonus + (isResonance ? 90 : 0)) * this.combo;
    this.score += pts;
    this.crystalsCleared += 2;
    this.outOfBladesElapsedMs = 0;

    this._damageIceInRadius(mx, my, isResonance ? 190 : 125);
    if (isResonance) {
      emitResonanceWave(this, Body, mx, my, 200);
      if (this.callbacks.onResonancePulse) {
        this.callbacks.onResonancePulse({ x: mx, y: my, color: bA.prisma.color });
      }
    }

    if (this.callbacks.onCrystalShatter) {
      this.callbacks.onCrystalShatter({
        x: mx,
        y: my,
        color: bA.prisma.color,
        combo: this.combo,
        points: pts,
        isResonance,
      });
    }
  }

  _handleCollision(bA, bB, isActiveContact = false) {
    if (!bA.prisma || !bB.prisma) return;
    if (bA.prisma.destroyed || bB.prisma.destroyed) return;

    const kindA = bA.prisma.kind;
    const kindB = bB.prisma.kind;

    // 1. Crystal + Crystal
    if (kindA === 'crystal' && kindB === 'crystal') {
      if (bA.prisma.color === bB.prisma.color) {
        // 0.40s separation immunity prevents premature pops right after slicing;
        // once immunity expires, any physical contact (fast or gentle/slow touch) detonates.
        if (
          this.simTimeMs < bA.prisma.splitGraceUntil ||
          this.simTimeMs < bB.prisma.splitGraceUntil
        ) {
          return;
        }

        this._detonateCrystalPair(bA, bB);
        return;
      }

      if (isActiveContact) return;

      const preA = bA.prisma.prevVel || bA.velocity;
      const preB = bB.prisma.prevVel || bB.velocity;
      const preRelSpeed = Math.hypot(preA.x - preB.x, preA.y - preB.y);
      const postRelSpeed = Math.hypot(
        bA.velocity.x - bB.velocity.x,
        bA.velocity.y - bB.velocity.y
      );
      const impactSpeed = Math.max(preRelSpeed, postRelSpeed);

      // Different-color aerial/corner bounce sparks & subtle jelly wobble
      if (impactSpeed >= 2.2) {
        const amp = Math.min(0.11, impactSpeed * 0.016);
        bA.prisma.jellyAmp = Math.max(bA.prisma.jellyAmp || 0, amp);
        bA.prisma.jellyPhase = 0;
        bB.prisma.jellyAmp = Math.max(bB.prisma.jellyAmp || 0, amp);
        bB.prisma.jellyPhase = 0;
      }
      if (impactSpeed >= 2.6 && this.callbacks.onCornerBounce) {
        this.callbacks.onCornerBounce({
          x: (bA.position.x + bB.position.x) * 0.5,
          y: (bA.position.y + bB.position.y) * 0.5,
          speed: impactSpeed,
          color: bA.prisma.color,
        });
      }
      return;
    }

    // Normalize crystal vs block/wall order
    const crystal = kindA === 'crystal' ? bA : kindB === 'crystal' ? bB : null;
    const other = kindA !== 'crystal' ? bA : kindB !== 'crystal' ? bB : null;
    if (!crystal || !other) return;

    const bKind = other.prisma.kind;

    if (bKind === 'wall' || bKind === 'steel') {
      const spd = Math.hypot(crystal.velocity.x, crystal.velocity.y);
      if (spd >= 2.2) {
        crystal.prisma.jellyAmp = Math.max(
          crystal.prisma.jellyAmp || 0,
          Math.min(0.14, spd * 0.019)
        );
        crystal.prisma.jellyPhase = 0;
      }
      if (spd >= 3.2 && this.callbacks.onCornerBounce) {
        this.callbacks.onCornerBounce({
          x: crystal.position.x,
          y: crystal.position.y,
          speed: spd,
          color: crystal.prisma.color,
        });
      }
    } else if (bKind === 'ice') {
      const relSpeed = Math.hypot(
        crystal.velocity.x - other.velocity.x,
        crystal.velocity.y - other.velocity.y
      );
      // Heavier crystals or fast impacts crack/shatter ice
      const impactEnergy = relSpeed * Math.sqrt(crystal.mass);
      if (relSpeed >= 1.85 || impactEnergy >= 4.2) {
        const angle = Math.atan2(crystal.velocity.y, crystal.velocity.x);
        this._damageIceBlock(other, angle);
      }
    } else if (bKind === 'bumper') {
      if (
        !crystal.prisma.bumperCooldownUntil ||
        this.simTimeMs >= crystal.prisma.bumperCooldownUntil
      ) {
        crystal.prisma.bumperCooldownUntil = this.simTimeMs + 160;
        let dirX;
        if (typeof other.prisma.aimX === 'number') {
          const deltaAim = other.prisma.aimX - other.position.x;
          dirX = Math.abs(deltaAim) < 1 ? 0 : Math.sign(deltaAim);
        } else {
          const dx = crystal.position.x - other.position.x;
          dirX = Math.abs(dx) < 6 ? (Math.random() > 0.5 ? 1 : -1) : Math.sign(dx);
        }
        const power = other.prisma.power || 17;
        Body.setVelocity(crystal, {
          x: dirX * 5.6 + crystal.velocity.x * 0.3,
          y: -power,
        });
        Body.setAngularVelocity(crystal, dirX * 0.08);
        crystal.prisma.jellyAmp = 0.14;
        crystal.prisma.jellyPhase = 0;
        other.prisma.pulseAt = this.simTimeMs;
        if (this.callbacks.onBumperHit) {
          this.callbacks.onBumperHit(other);
        }
      }
    } else if (bKind === 'splitter') {
      if (
        !crystal.isStatic &&
        this.simTimeMs >= crystal.prisma.splitGraceUntil &&
        (!crystal.prisma.splitterCooldownUntil ||
          this.simTimeMs >= crystal.prisma.splitterCooldownUntil)
      ) {
        this.pendingSplits.push({ crystal, splitter: other });
      }
    } else if (bKind === 'portal') {
      if (
        !crystal.isStatic &&
        (!crystal.prisma.portalCooldownUntil ||
          this.simTimeMs >= crystal.prisma.portalCooldownUntil)
      ) {
        this.pendingTeleports.push({ crystal, portal: other });
      }
    } else if (bKind === 'tint') {
      if (crystal.prisma.color !== other.prisma.color) {
        crystal.prisma.color = other.prisma.color;
        if (this.callbacks.onChromaShift) {
          this.callbacks.onChromaShift(crystal);
        }
      }
    }
  }

  _damageIceInRadius(x, y, radius) {
    for (const blk of this.blocks) {
      if (blk.prisma?.kind !== 'ice' || blk.prisma.destroyed) continue;
      const dist = Math.hypot(blk.position.x - x, blk.position.y - y);
      if (dist <= radius + Math.max(blk.prisma.w, blk.prisma.h) * 0.45) {
        this._damageIceBlock(blk, Math.atan2(blk.position.y - y, blk.position.x - x));
      }
    }
  }

  _damageIceBlock(block, crackAngle = 0.35, fromSlice = false) {
    if (block.prisma.destroyed) return;
    if (
      !fromSlice &&
      block.prisma.lastHitMs &&
      this.simTimeMs - block.prisma.lastHitMs < 140
    ) {
      return;
    }
    block.prisma.lastHitMs = this.simTimeMs;
    block.prisma.hp -= 1;
    this.outOfBladesElapsedMs = 0;

    if (block.prisma.hp <= 0) {
      block.prisma.destroyed = true;
      this.pendingDestroy.add(block);
      if (block.prisma.containsColor) {
        this.pendingIceUnlocks.push({
          x: block.position.x,
          y: block.position.y,
          radius: Math.max(24, Math.min(block.prisma.w, block.prisma.h) * 0.45),
          color: block.prisma.containsColor,
          crystalType: block.prisma.containsType || 'normal',
          vel: block.isStatic ? { x: 0, y: 0.5 } : { ...block.velocity },
        });
      }
      if (this.callbacks.onIceBreak) {
        this.callbacks.onIceBreak(block, true, Boolean(block.prisma.containsColor));
      }
    } else {
      // First hit/slice: generate fracture cracks & unpin so it drops downward!
      block.prisma.cracked = true;
      block.prisma.crackLines = generateIceCrackLines(
        block.prisma.w,
        block.prisma.h,
        crackAngle
      );
      if (block.prisma.pinned && block.isStatic) {
        block.prisma.pinned = false;
        Body.setStatic(block, false);
        Body.setVelocity(block, { x: (Math.random() - 0.5) * 1.1, y: 1.5 });
        Body.setAngularVelocity(block, (Math.random() - 0.5) * 0.04);
      }
      if (this.callbacks.onIceBreak) {
        this.callbacks.onIceBreak(block, false, false);
      }
    }
  }

  loadLevel(level) {
    Composite.clear(this.world, false, true);
    Engine.clear(this.engine);
    this.level = level;
    this.simTimeMs = 0;
    this.nextBodyId = 1;
    this.crystals = [];
    this.blocks = [];
    this.winds = [];
    this.gravityZones = [];
    this.walls = [];
    this.pendingDestroy.clear();
    this.pendingSplits = [];
    this.pendingTeleports = [];
    this.pendingIceUnlocks = [];
    this.settleTimerMs = 0;
    this.outOfBladesElapsedMs = 0;
    this.outcomeTriggered = false;

    this.bladesLeft = level.blades;
    this.usedBlades = 0;
    this.score = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.comboExpiresAt = 0;
    this.crystalsCleared = 0;

    this._buildChamberWalls(level.basin || 'funnel');

    for (const cDef of level.crystals) {
      this.spawnCrystal(
        cDef.points,
        cDef.color,
        cDef.pinned !== false,
        0,
        null,
        cDef.crystalType || 'normal'
      );
    }
    this.initialCrystalCount = this.crystals.length;

    for (const bDef of level.blocks) {
      this._spawnBlock(bDef);
    }
  }

  _buildChamberWalls(basinType) {
    const wallOpts = {
      isStatic: true,
      restitution: 0.54,
      friction: 0.08,
      render: { visible: false },
    };

    const { leftWallX, rightWallX, ceilingY, floorY, wallThickness } = CHAMBER_BOUNDS;
    const spanW = rightWallX - leftWallX + wallThickness;
    const wallH = floorY - ceilingY + wallThickness;
    const wallMidY = (ceilingY + floorY) * 0.5;

    const specs = [
      { x: ARENA_WIDTH * 0.5, y: floorY, w: spanW, h: wallThickness, angle: 0 }, // Vessel floor
      { x: leftWallX, y: wallMidY, w: wallThickness, h: wallH, angle: 0 }, // Left outer wall
      { x: rightWallX, y: wallMidY, w: wallThickness, h: wallH, angle: 0 }, // Right outer wall
      { x: ARENA_WIDTH * 0.5, y: ceilingY, w: spanW, h: wallThickness, angle: 0 }, // Top ceiling
    ];

    if (basinType === 'funnel') {
      specs.push(
        { x: 262, y: 532, w: 296, h: 20, angle: 0.24 },
        { x: ARENA_WIDTH - 262, y: 532, w: 296, h: 20, angle: -0.24 }
      );
    } else {
      specs.push(
        { x: 138, y: 548, w: 78, h: 18, angle: 0.52 },
        { x: ARENA_WIDTH - 138, y: 548, w: 78, h: 18, angle: -0.52 }
      );
    }

    for (const s of specs) {
      const body = Bodies.rectangle(s.x, s.y, s.w, s.h, {
        ...wallOpts,
        angle: s.angle,
      });
      body.prisma = { kind: 'wall', w: s.w, h: s.h, angle: s.angle };
      this.walls.push(body);
      World.add(this.world, body);
    }
  }

  _spawnBlock(bDef) {
    if (bDef.type === 'wind') {
      this.winds.push({ ...bDef });
      return;
    }
    if (bDef.type === 'gravity_zone') {
      this.gravityZones.push({ ...bDef });
      return;
    }

    let body = null;
    if (bDef.type === 'steel') {
      body = Bodies.rectangle(bDef.x, bDef.y, bDef.w, bDef.h, {
        isStatic: true,
        angle: bDef.angle || 0,
        restitution: 0.55,
        friction: 0.08,
      });
      body.prisma = {
        kind: 'steel',
        w: bDef.w,
        h: bDef.h,
        angle: bDef.angle || 0,
      };
    } else if (bDef.type === 'ice') {
      const isPinned = Boolean(bDef.pinned);
      // Create dynamic first so Matter.js records finite mass & inertia in _original
      // before pinning with Body.setStatic(body, true).
      body = Bodies.rectangle(bDef.x, bDef.y, bDef.w, bDef.h, {
        isStatic: false,
        density: 0.0032,
        angle: bDef.angle || 0,
        restitution: 0.38,
        friction: 0.08,
        frictionAir: 0.008,
      });
      Body.setStatic(body, true);
      body.prisma = {
        kind: 'ice',
        w: bDef.w,
        h: bDef.h,
        angle: bDef.angle || 0,
        hp: bDef.hp || 2,
        maxHp: bDef.hp || 2,
        pinned: isPinned,
        anchor: isPinned ? { x: bDef.x, y: Math.max(CHAMBER_BOUNDS.innerTop + 6, bDef.y - 90) } : null,
        containsColor: bDef.containsColor || null,
        containsType: bDef.containsType || 'normal',
        cracked: false,
        crackLines: [],
        destroyed: false,
      };
    } else if (bDef.type === 'bumper') {
      body = Bodies.circle(bDef.x, bDef.y, bDef.r || 28, {
        isStatic: true,
        restitution: 1.0,
        friction: 0.05,
      });
      body.prisma = {
        kind: 'bumper',
        r: bDef.r || 28,
        power: bDef.power || 17,
        aimX: typeof bDef.aimX === 'number' ? bDef.aimX : null,
        pulseAt: -9999,
      };
    } else if (bDef.type === 'splitter') {
      const r = bDef.r || 24;
      body = Bodies.polygon(bDef.x, bDef.y, 3, r, {
        isStatic: true,
        angle: (bDef.angle || 0) - Math.PI / 6,
        restitution: 0.48,
      });
      body.prisma = {
        kind: 'splitter',
        r,
        angle: bDef.angle || 0,
      };
    } else if (bDef.type === 'portal') {
      body = Bodies.circle(bDef.x, bDef.y, bDef.r || 28, {
        isStatic: true,
        isSensor: true,
      });
      body.prisma = {
        kind: 'portal',
        r: bDef.r || 28,
        targetX: bDef.targetX,
        targetY: bDef.targetY,
        pairId: bDef.pairId || 'P1',
        color: bDef.color || '#F59E0B',
      };
    } else if (bDef.type === 'tint') {
      body = Bodies.rectangle(bDef.x, bDef.y, bDef.w, bDef.h, {
        isStatic: true,
        isSensor: true,
      });
      body.prisma = {
        kind: 'tint',
        w: bDef.w,
        h: bDef.h,
        color: bDef.color || 'cyan',
      };
    }

    if (body) {
      this.blocks.push(body);
      World.add(this.world, body);
    }
  }

  /**
   * Creates a Matter.js crystal body with realistic dynamic density/restitution/drag
   * proportional to its polygon area.
   */
  spawnCrystal(
    worldPts,
    color,
    pinned = false,
    graceMs = SPLIT_IMMUNITY_MS,
    initialVel = null,
    crystalType = 'normal',
    initialAngVel = 0
  ) {
    const convexParts = toConvexParts(worldPts);
    if (convexParts.length === 0) return null;

    const area = polygonArea(worldPts);
    const profile = computeCrystalPhysicsProfile(area);

    const partBodies = [];
    for (const partPts of convexParts) {
      const tc = centroid(partPts);
      const part = Bodies.fromVertices(
        tc.x,
        tc.y,
        [partPts],
        {
          restitution: profile.restitution,
          friction: profile.friction,
          frictionAir: profile.frictionAir,
          density: profile.density,
        },
        false,
        0.001,
        1,
        0.01
      );
      if (part) partBodies.push(part);
    }
    if (partBodies.length === 0) return null;

    let body;
    if (partBodies.length === 1) {
      body = partBodies[0];
      Body.setStatic(body, pinned);
    } else {
      body = Body.create({
        parts: partBodies,
        isStatic: pinned,
        restitution: profile.restitution,
        friction: profile.friction,
        frictionAir: profile.frictionAir,
        density: profile.density,
      });
    }

    if (!pinned && (!Number.isFinite(body.inertia) || body.inertia <= 0)) {
      Body.setInertia(body, Math.max(50, area * 12));
    }

    const bx = body.position.x;
    const by = body.position.y;
    const localOutline = worldPts.map((p) => ({ x: p.x - bx, y: p.y - by }));

    body.prisma = {
      kind: 'crystal',
      id: this.nextBodyId++,
      color,
      crystalType,
      pinned,
      isSlicedPiece: graceMs > 0,
      anchor: pinned ? { x: bx, y: Math.max(CHAMBER_BOUNDS.innerTop + 6, by - 90) } : null,
      splitGraceUntil: this.simTimeMs + graceMs,
      freshDropUntil: graceMs > 0 ? this.simTimeMs + graceMs + 1600 : 0,
      area,
      sizeRatio: profile.sizeRatio,
      localOutline,
      prevVel: initialVel ? { ...initialVel } : { x: 0, y: 0 },
      destroyed: false,
      jellyPhase: 0,
      jellyAmp: graceMs > 0 ? 0.13 : 0,
      portalCooldownUntil: 0,
      splitterCooldownUntil: 0,
      bumperCooldownUntil: 0,
    };

    if (!pinned) {
      if (initialVel) {
        Body.setVelocity(body, initialVel);
      }
      if (initialAngVel) {
        Body.setAngularVelocity(body, initialAngVel);
      }
    }

    this.crystals.push(body);
    World.add(this.world, body);
    return body;
  }

  getWorldOutline(crystal) {
    const pos = crystal.position;
    const angle = crystal.angle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return crystal.prisma.localOutline.map((p) => ({
      x: pos.x + p.x * cos - p.y * sin,
      y: pos.y + p.x * sin + p.y * cos,
    }));
  }

  getSteelBlockerPolygons() {
    const list = [];
    for (const blk of this.blocks) {
      if (blk.prisma?.kind === 'steel') {
        list.push(
          rectToPolygon(
            blk.position.x,
            blk.position.y,
            blk.prisma.w,
            blk.prisma.h,
            blk.angle
          )
        );
      }
    }
    return list;
  }

  previewSlice(cutA, cutB) {
    const blockers = this.getSteelBlockerPolygons();
    return clipSegmentAgainstBlockers(cutA, cutB, blockers);
  }

  /**
   * Executes a player slice along [cutA, cutB] with optional pointer swipe velocity.
   * Applies realistic lever-arm tipping torque and directional billiard momentum,
   * while preserving strict 0.40s split immunity and pure collisionStart matching.
   */
  executeSlice(cutA, cutB, swipeVelocity = null) {
    if (this.bladesLeft <= 0 || this.outcomeTriggered) {
      return { slicedCount: 0, iceHitCount: 0, blockedBySteel: false, hitPoint: null, clippedEnd: cutB };
    }

    const clip = this.previewSlice(cutA, cutB);
    if (clip.blockedAll) {
      if (this.callbacks.onSteelBlock) {
        this.callbacks.onSteelBlock(clip.hit);
      }
      return {
        slicedCount: 0,
        iceHitCount: 0,
        blockedBySteel: true,
        hitPoint: clip.hit,
        clippedEnd: clip.end,
      };
    }

    const cutEnd = clip.end;
    const segLen = Math.hypot(cutEnd.x - cutA.x, cutEnd.y - cutA.y);
    if (segLen < 8) {
      return {
        slicedCount: 0,
        iceHitCount: 0,
        blockedBySteel: clip.clipped,
        hitPoint: clip.hit,
        clippedEnd: cutEnd,
      };
    }

    const cutDir = {
      x: (cutEnd.x - cutA.x) / segLen,
      y: (cutEnd.y - cutA.y) / segLen,
    };
    const cutNormal = {
      x: -cutDir.y,
      y: cutDir.x,
    };
    const cutAngle = Math.atan2(cutEnd.y - cutA.y, cutEnd.x - cutA.x);

    let slicedCount = 0;
    let perfectHalveCount = 0;
    let airSlicedCount = 0;
    let resonanceSlicedCount = 0;
    let iceHitCount = 0;
    const cutColors = new Set();

    // 1. Slice Crystals
    const crystalSnapshot = [...this.crystals];
    for (const crystal of crystalSnapshot) {
      if (crystal.prisma.destroyed) continue;
      const outline = this.getWorldOutline(crystal);
      const pieces = slicePolygon(outline, cutA, cutEnd, MIN_SLICE_AREA);
      if (pieces.length >= 2) {
        slicedCount++;
        if (pieces.length === 2) {
          const a0 = polygonArea(pieces[0]);
          const a1 = polygonArea(pieces[1]);
          const total = a0 + a1;
          const ratio = Math.min(a0, a1) / (total || 1);
          if (ratio >= 0.44 && ratio <= 0.50) {
            perfectHalveCount++;
          }
        }
        const wasDynamic = !crystal.isStatic;
        const spd = wasDynamic ? Math.hypot(crystal.velocity.x, crystal.velocity.y) : 0;
        const isAirSlice = wasDynamic && spd >= 1.45;
        if (isAirSlice) airSlicedCount++;

        const cType = crystal.prisma.crystalType || 'normal';
        if (cType === 'resonance') resonanceSlicedCount++;

        const color = crystal.prisma.color;
        cutColors.add(color);
        const baseVel = crystal.isStatic ? { x: 0, y: 0 } : { ...crystal.velocity };
        const baseAngVel = crystal.isStatic ? 0 : crystal.angularVelocity * 0.45;
        const parentCentroid = centroid(outline);
        const parentArea = polygonArea(outline);
        const cx = crystal.position.x;
        const cy = crystal.position.y;
        this._removeCrystalImmediate(crystal);

        const cutMid = { x: (cutA.x + cutEnd.x) * 0.5, y: (cutA.y + cutEnd.y) * 0.5 };

        for (const piecePts of pieces) {
          const pc = centroid(piecePts);
          const pArea = polygonArea(piecePts);
          const motion = computeSliceMomentumAndTorque({
            pieceCentroid: pc,
            parentCentroid,
            cutMid,
            cutDir,
            cutNormal,
            pieceArea: pArea,
            parentArea,
            swipeVelocity,
          });

          const sepVel = {
            x: baseVel.x + motion.vx,
            y: baseVel.y + motion.vy,
          };
          const angVel = baseAngVel + motion.angVel;

          this.spawnCrystal(
            piecePts,
            color,
            false,
            SPLIT_IMMUNITY_MS,
            sepVel,
            cType,
            angVel
          );
        }

        if (cType === 'resonance') {
          emitResonanceWave(this, Body, cx, cy, 195);
          if (this.callbacks.onResonancePulse) {
            this.callbacks.onResonancePulse({ x: cx, y: cy, color });
          }
        }
      }
    }

    // 2. Sliceable 2-Stage Ice Blocks
    const blockSnapshot = [...this.blocks];
    for (const blk of blockSnapshot) {
      if (blk.prisma?.kind !== 'ice' || blk.prisma.destroyed) continue;
      const poly = rectToPolygon(
        blk.position.x,
        blk.position.y,
        blk.prisma.w,
        blk.prisma.h,
        blk.angle
      );
      if (segmentIntersectsPolygon(cutA, cutEnd, poly)) {
        iceHitCount++;
        this._damageIceBlock(blk, cutAngle - blk.angle, true);
      }
    }

    const totalHits = slicedCount + iceHitCount;
    if (totalHits > 0) {
      this.bladesLeft = Math.max(0, this.bladesLeft - 1);
      this.usedBlades += 1;
      this.settleTimerMs = 0;
      this.outOfBladesElapsedMs = 0;

      // Evaluate Air-Slice, Multi-Cleave & Resonance bonuses
      const bonus = evaluateSliceBonuses({
        airSlicedCount,
        slicedCount,
        resonanceSlicedCount,
        combo: this.combo,
      });

      if (bonus.comboBoost > 0) {
        advanceCombo(this, bonus.comboBoost);
      }
      if (bonus.bonusPoints > 0) {
        this.score += bonus.bonusPoints;
      }

      if (this.callbacks.onSliceSuccess) {
        this.callbacks.onSliceSuccess({
          cutA,
          cutEnd,
          slicedCount,
          perfectHalveCount,
          iceHitCount,
          airSlicedCount,
          cutColors: Array.from(cutColors),
          bonus,
        });
      }
    } else if (clip.clipped && clip.hit && this.callbacks.onSteelBlock) {
      this.callbacks.onSteelBlock(clip.hit);
    }

    return {
      slicedCount,
      perfectHalveCount,
      iceHitCount,
      airSlicedCount,
      blockedBySteel: clip.clipped,
      hitPoint: clip.hit,
      clippedEnd: cutEnd,
    };
  }

  _removeCrystalImmediate(crystal) {
    crystal.prisma.destroyed = true;
    World.remove(this.world, crystal);
    this.crystals = this.crystals.filter((c) => c !== crystal);
  }

  _removeBlockImmediate(block) {
    block.prisma.destroyed = true;
    World.remove(this.world, block);
    this.blocks = this.blocks.filter((b) => b !== block);
  }

  triggerQuake() {
    let affected = 0;
    for (const c of this.crystals) {
      if (c.isStatic || c.prisma.destroyed) continue;
      affected++;
      const invMassScale = 1 / Math.sqrt(c.prisma.sizeRatio || 1);
      Body.setVelocity(c, {
        x: (Math.random() - 0.5) * 9.5 * invMassScale,
        y: (-8.5 - Math.random() * 4.5) * invMassScale,
      });
      Body.setAngularVelocity(c, (Math.random() - 0.5) * 0.22);
    }
    this.settleTimerMs = 0;
    this.outOfBladesElapsedMs = 0;
    return affected;
  }

  findCrystalAtPoint(pt) {
    for (let i = this.crystals.length - 1; i >= 0; i--) {
      const c = this.crystals[i];
      if (c.prisma.destroyed) continue;
      const outline = this.getWorldOutline(c);
      if (pointInPolygon(pt, outline)) {
        return c;
      }
    }
    return null;
  }

  applyChromaShiftToCrystal(targetCrystal) {
    if (!targetCrystal || targetCrystal.prisma.destroyed) return false;
    const currentColor = targetCrystal.prisma.color;

    const counts = {};
    for (const c of this.crystals) {
      if (c === targetCrystal || c.prisma.destroyed) continue;
      counts[c.prisma.color] = (counts[c.prisma.color] || 0) + 1;
    }

    let bestColor = null;
    let bestScore = -1;
    for (const [col, count] of Object.entries(counts)) {
      if (col !== currentColor && count > bestScore) {
        bestScore = count;
        bestColor = col;
      }
    }

    if (!bestColor) {
      const palette = Object.keys(CRYSTAL_COLORS);
      bestColor = palette.find((c) => c !== currentColor) || 'amber';
    }

    targetCrystal.prisma.color = bestColor;
    targetCrystal.prisma.splitGraceUntil = 0;
    this.settleTimerMs = 0;
    this.outOfBladesElapsedMs = 0;
    if (this.callbacks.onChromaShift) {
      this.callbacks.onChromaShift(targetCrystal);
    }
    return true;
  }

  addExtraBlades(amount = 2) {
    this.bladesLeft += amount;
    this.outcomeTriggered = false;
    this.settleTimerMs = 0;
    this.outOfBladesElapsedMs = 0;
  }

  /**
   * Returns total remaining crystal targets (free crystals + encased crystals inside ice blocks).
   */
  getRemainingTargetCount() {
    let count = this.crystals.length;
    for (const b of this.blocks) {
      if (b.prisma?.kind === 'ice' && !b.prisma.destroyed && b.prisma.containsColor) {
        count++;
      }
    }
    return count;
  }

  step(fixedMs = 1000 / 60, options = {}) {
    const visualGlide = Boolean(options?.visualGlide);
    if (this.outcomeTriggered && !visualGlide) return;

    this.simTimeMs += fixedMs;
    Engine.update(this.engine, fixedMs);

    // 1. Process queued destroys
    if (this.pendingDestroy.size > 0) {
      for (const body of this.pendingDestroy) {
        if (body.prisma.kind === 'crystal') {
          this._removeCrystalImmediate(body);
        } else {
          this._removeBlockImmediate(body);
        }
      }
      this.pendingDestroy.clear();
    }

    // 2. Spawn crystals released from shattered Encased Ice Blocks
    if (this.pendingIceUnlocks.length > 0) {
      const unlocks = [...this.pendingIceUnlocks];
      this.pendingIceUnlocks = [];
      for (const u of unlocks) {
        const poly = makeRegularPolygon(u.x, u.y, u.radius, 6, -Math.PI / 2);
        this.spawnCrystal(
          poly,
          u.color,
          false,
          SPLIT_IMMUNITY_MS,
          { x: u.vel.x, y: Math.max(-1.5, u.vel.y) },
          u.crystalType,
          (Math.random() - 0.5) * 0.08
        );
      }
    }

    // 3. Process queued Prism Splitter wedge auto-cuts
    if (this.pendingSplits.length > 0) {
      const splits = [...this.pendingSplits];
      this.pendingSplits = [];
      for (const { crystal, splitter } of splits) {
        if (crystal.prisma.destroyed) continue;
        const sx = splitter.position.x;
        const outline = this.getWorldOutline(crystal);
        const pieces = slicePolygon(
          outline,
          { x: sx, y: 0 },
          { x: sx, y: ARENA_HEIGHT },
          MIN_SLICE_AREA
        );
        if (pieces.length >= 2) {
          const color = crystal.prisma.color;
          const cType = crystal.prisma.crystalType || 'normal';
          const vel = { ...crystal.velocity };
          this._removeCrystalImmediate(crystal);
          for (const piecePts of pieces) {
            const pc = centroid(piecePts);
            const side = Math.sign(pc.x - sx) || 1;
            const spawned = this.spawnCrystal(
              piecePts,
              color,
              false,
              SPLIT_IMMUNITY_MS,
              {
                x: vel.x + side * 2.6,
                y: Math.min(-2.2, vel.y * 0.45),
              },
              cType,
              side * 0.06
            );
            if (spawned) {
              spawned.prisma.splitterCooldownUntil = this.simTimeMs + 500;
            }
          }
          if (this.callbacks.onSplitterCleave) {
            this.callbacks.onSplitterCleave(splitter);
          }
        }
      }
    }

    // 4. Process queued Portal warps
    if (this.pendingTeleports.length > 0) {
      const warps = [...this.pendingTeleports];
      this.pendingTeleports = [];
      for (const { crystal, portal } of warps) {
        if (crystal.prisma.destroyed) continue;
        crystal.prisma.portalCooldownUntil = this.simTimeMs + 700;
        Body.setPosition(crystal, {
          x: portal.prisma.targetX,
          y: portal.prisma.targetY,
        });
        Body.setVelocity(crystal, {
          x: crystal.velocity.x * 0.65,
          y: Math.max(2.5, Math.min(9.5, Math.abs(crystal.velocity.y) * 0.85)),
        });
        if (this.callbacks.onPortalWarp) {
          this.callbacks.onPortalWarp(portal, crystal);
        }
      }
    }

    // 5. Bounds safety check for crystals (bottom, ceiling, and side walls)
    for (const c of this.crystals) {
      if (c.isStatic) continue;
      if (
        c.position.y > ARENA_HEIGHT + 30 ||
        c.position.y < CHAMBER_BOUNDS.ceilingY - 30 ||
        c.position.x < CHAMBER_BOUNDS.innerLeft - 45 ||
        c.position.x > CHAMBER_BOUNDS.innerRight + 45
      ) {
        Body.setPosition(c, { x: ARENA_WIDTH * 0.5, y: 120 });
        Body.setVelocity(c, { x: 0, y: 1 });
      }
    }

    if (visualGlide) return;

    // 6. Expire combo if window elapsed
    if (this.combo > 1 && this.simTimeMs > this.comboExpiresAt) {
      this.combo = 1;
      if (this.callbacks.onComboReset) {
        this.callbacks.onComboReset();
      }
    }

    // 7. Evaluate Victory (all free crystals AND all encased ice crystals cleared)
    const remainingTotal = this.getRemainingTargetCount();
    if (remainingTotal === 0) {
      this.outcomeTriggered = true;
      const unusedBonus = this.bladesLeft * 150;
      const isOneSliceMaster = this.usedBlades === 1;
      const oneSliceBonus = isOneSliceMaster ? ONE_SLICE_MASTER_BONUS_SCORE : 0;
      this.score += unusedBonus + oneSliceBonus;
      const stars = this.computeStars(this.score);
      if (this.callbacks.onVictory) {
        this.callbacks.onVictory({
          score: this.score,
          stars,
          maxCombo: this.maxCombo,
          unusedBonus,
          usedBlades: this.usedBlades,
          isOneSliceMaster,
          oneSliceBonus,
        });
      }
      return;
    }

    // 8. Evaluate Out-of-Blades settled state (plus anti-softlock loop cap)
    if (this.bladesLeft <= 0) {
      this.outOfBladesElapsedMs += fixedMs;
      let maxSpeed = 0;
      let anyDynamic = false;
      for (const c of this.crystals) {
        if (!c.isStatic) {
          anyDynamic = true;
          const spd = Math.hypot(c.velocity.x, c.velocity.y);
          if (spd > maxSpeed) maxSpeed = spd;
        }
      }
      for (const b of this.blocks) {
        if (!b.isStatic) {
          anyDynamic = true;
          const spd = Math.hypot(b.velocity.x, b.velocity.y);
          if (spd > maxSpeed) maxSpeed = spd;
        }
      }
      const settledThresholdMs = anyDynamic ? 1500 : 550;
      if (maxSpeed < 0.25) {
        this.settleTimerMs += fixedMs;
      } else {
        this.settleTimerMs = 0;
      }

      if (this.settleTimerMs >= settledThresholdMs || this.outOfBladesElapsedMs >= 12000) {
        this.outcomeTriggered = true;
        if (this.callbacks.onDefeat) {
          this.callbacks.onDefeat({
            score: this.score,
            remainingCrystals: remainingTotal,
          });
        }
      }
    } else {
      this.outOfBladesElapsedMs = 0;
    }
  }

  computeStars(score) {
    const thresholds = this.level?.starScores || [200, 400, 600];
    if (score >= thresholds[2]) return 3;
    if (score >= thresholds[1]) return 2;
    return 1;
  }
}
