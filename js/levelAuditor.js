/**
 * PRISMA SLICE — Headless Mathematical Level Solvability & Mastery Auditor
 * Runs real Matter.js physics simulations across all 25 handcrafted chambers
 * to guarantee 100% solvability within each level's blade budget under pure
 * gravity, lever-arm torque, and physical collision rules.
 * @module levelAuditor
 */

import { ARENA_HEIGHT, CHAMBER_BOUNDS, LEVELS } from './config.js';
import { PhysicsEngine } from './physicsEngine.js';
import {
  MIN_SLICE_AREA,
  rectToPolygon,
  segmentIntersectsPolygon,
  slicePolygon,
} from './sliceMath.js';

/**
 * Generates candidate cut segments for the current physics snapshot:
 * - Horizontal sweeps across aligned crystal rows (multi-cleave)
 * - Diagonal sweeps across pairs of crystals
 * - Vertical & angled cuts through individual crystals
 * - Direct cuts through intact Ice Blocks (especially pinned/encased ones)
 */
function generateCandidateCuts(physics) {
  const candidates = [];
  const blockers = physics.getSteelBlockerPolygons();

  const scoreCut = (a, b) => {
    const clip = physics.previewSlice(a, b);
    if (clip.blockedAll) return null;
    const end = clip.end;
    if (Math.hypot(end.x - a.x, end.y - a.y) < 16) return null;

    let crystalHits = 0;
    let iceHits = 0;
    let pinnedHits = 0;
    let resonanceHits = 0;

    for (const c of physics.crystals) {
      if (c.prisma.destroyed) continue;
      const pieces = slicePolygon(physics.getWorldOutline(c), a, end, MIN_SLICE_AREA);
      if (pieces.length >= 2) {
        crystalHits++;
        if (c.isStatic) pinnedHits++;
        if (c.prisma.crystalType === 'resonance') resonanceHits++;
      }
    }

    for (const blk of physics.blocks) {
      if (blk.prisma?.kind !== 'ice' || blk.prisma.destroyed) continue;
      const poly = rectToPolygon(
        blk.position.x,
        blk.position.y,
        blk.prisma.w,
        blk.prisma.h,
        blk.angle
      );
      if (segmentIntersectsPolygon(a, end, poly)) {
        iceHits++;
        if (blk.prisma.pinned || blk.prisma.containsColor) pinnedHits++;
      }
    }

    const total = crystalHits + iceHits;
    if (total === 0) return null;

    // Prefer multi-cleaves, hitting pinned targets/encased ice, and resonance crystals
    const priority =
      crystalHits * 12 +
      iceHits * 11 +
      pinnedHits * 6 +
      resonanceHits * 5 +
      (clip.clipped ? -2 : 0);

    return { a, b, priority, crystalHits, iceHits };
  };

  // 1. Horizontal sweeps at crystal Y levels
  const seenY = new Set();
  const sweepLeft = CHAMBER_BOUNDS.innerLeft + 8;
  const sweepRight = CHAMBER_BOUNDS.innerRight - 8;
  for (const c of physics.crystals) {
    const ry = Math.round(c.position.y / 12) * 12;
    if (seenY.has(ry)) continue;
    seenY.add(ry);
    const res = scoreCut({ x: sweepLeft, y: c.position.y }, { x: sweepRight, y: c.position.y });
    if (res) candidates.push(res);
  }

  // 2. Pairwise connecting lines across two crystals (angled multi-cleaves)
  for (let i = 0; i < physics.crystals.length; i++) {
    for (let j = i + 1; j < physics.crystals.length; j++) {
      const p1 = physics.crystals[i].position;
      const p2 = physics.crystals[j].position;
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      if (len < 10) continue;
      const ux = dx / len;
      const uy = dy / len;
      const res = scoreCut(
        { x: p1.x - ux * 120, y: p1.y - uy * 120 },
        { x: p2.x + ux * 120, y: p2.y + uy * 120 }
      );
      if (res) candidates.push(res);
    }
  }

  // 3. Individual vertical, angled, and off-center cuts on each crystal (including floor crystals)
  for (const c of physics.crystals) {
    const cx = c.position.x;
    const cy = c.position.y;
    const topY = CHAMBER_BOUNDS.innerTop + 6;
    const botY = CHAMBER_BOUNDS.innerBottom - 6;
    const offsets = [
      [{ x: cx, y: Math.max(topY, cy - 115) }, { x: cx, y: Math.min(botY, cy + 115) }],
      [{ x: Math.max(sweepLeft, cx - 115), y: cy }, { x: Math.min(sweepRight, cx + 115), y: cy }],
      [{ x: Math.max(sweepLeft, cx - 105), y: cy - 32 }, { x: Math.min(sweepRight, cx + 105), y: cy + 32 }],
      [{ x: Math.max(sweepLeft, cx - 105), y: cy + 32 }, { x: Math.min(sweepRight, cx + 105), y: cy - 32 }],
      [{ x: cx + 16, y: Math.max(topY, cy - 105) }, { x: cx + 16, y: Math.min(botY, cy + 105) }],
      [{ x: Math.max(sweepLeft, cx - 95), y: cy - 5 }, { x: Math.min(sweepRight, cx + 95), y: cy - 5 }],
    ];
    for (const [a, b] of offsets) {
      const res = scoreCut(a, b);
      if (res) candidates.push(res);
    }
  }

  // 4. Cuts through each intact Ice Block
  for (const blk of physics.blocks) {
    if (blk.prisma?.kind !== 'ice' || blk.prisma.destroyed) continue;
    const ix = blk.position.x;
    const iy = blk.position.y;
    const span = Math.max(blk.prisma.w, blk.prisma.h) * 0.7 + 45;
    const resV = scoreCut(
      { x: ix, y: Math.max(CHAMBER_BOUNDS.innerTop + 6, iy - span) },
      { x: ix, y: Math.min(CHAMBER_BOUNDS.innerBottom - 6, iy + span) }
    );
    if (resV) candidates.push(resV);
    const resH = scoreCut(
      { x: Math.max(sweepLeft, ix - span), y: iy },
      { x: Math.min(sweepRight, ix + span), y: iy }
    );
    if (resH) candidates.push(resH);
  }

  // Deduplicate close cuts and sort by priority descending
  void blockers;
  candidates.sort((u, v) => v.priority - u.priority);
  const filtered = [];
  for (const cand of candidates) {
    const dup = filtered.some(
      (f) =>
        Math.hypot(f.a.x - cand.a.x, f.a.y - cand.a.y) < 18 &&
        Math.hypot(f.b.x - cand.b.x, f.b.y - cand.b.y) < 18
    );
    if (!dup) filtered.push(cand);
    if (filtered.length >= 6) break;
  }
  return filtered;
}

/**
 * Replays a sequence of cut actions from scratch on a fresh PhysicsEngine,
 * stepping simulation physics until settled between slices.
 */
function runSequence(level, moves, stepBetweenMs = 2400, tailWaitMs = 5500) {
  let victorySummary = null;
  let defeatSummary = null;

  const physics = new PhysicsEngine({
    onVictory: (s) => {
      victorySummary = s;
    },
    onDefeat: (s) => {
      defeatSummary = s;
    },
  });
  physics.loadLevel(level);

  const FIXED = 1000 / 60;

  for (const move of moves) {
    if (physics.outcomeTriggered) break;
    if (move.waitBeforeMs) {
      const stepsBefore = Math.ceil(move.waitBeforeMs / FIXED);
      for (let s = 0; s < stepsBefore && !physics.outcomeTriggered; s++) {
        physics.step(FIXED);
      }
    }
    if (physics.outcomeTriggered) break;
    physics.executeSlice(move.a, move.b);

    const maxWaitSteps = Math.ceil((move.waitAfterMs || stepBetweenMs) / FIXED);
    for (let s = 0; s < maxWaitSteps && !physics.outcomeTriggered; s++) {
      physics.step(FIXED);
      // Once crystals settle early and no bodies are moving, move to next slice
      if (s > 36) {
        let maxSpd = 0;
        for (const c of physics.crystals) {
          if (!c.isStatic) maxSpd = Math.max(maxSpd, Math.hypot(c.velocity.x, c.velocity.y));
        }
        for (const b of physics.blocks) {
          if (!b.isStatic) maxSpd = Math.max(maxSpd, Math.hypot(b.velocity.x, b.velocity.y));
        }
        if (maxSpd < 0.14 && physics.getRemainingTargetCount() > 0 && s > 60) {
          break;
        }
      }
    }
  }

  // Allow remaining crystals to fall, warp, bounce, and physically collide to shatter
  const tailSteps = Math.ceil(tailWaitMs / FIXED);
  for (let s = 0; s < tailSteps && !physics.outcomeTriggered; s++) {
    physics.step(FIXED);
  }

  return {
    physics,
    victorySummary,
    defeatSummary,
    solved: Boolean(victorySummary),
    remaining: physics.getRemainingTargetCount(),
  };
}

/**
 * Searches for a valid blade-budget solution for a given level using bounded best-first search.
 */
export function auditLevel(level) {
  const queue = [[]];
  const visitedStates = new Set();
  let bestAttempt = null;
  let bestSolved = null;
  let expansions = 0;
  const MAX_EXPANSIONS = 135;

  while (queue.length > 0 && expansions < MAX_EXPANSIONS) {
    const seq = queue.shift();
    expansions++;

    const res = runSequence(level, seq, 3200, 5400);
    if (res.solved) {
      const candidate = {
        levelId: level.id,
        nameEn: level.nameEn,
        solved: true,
        bladesUsed: seq.length,
        bladesAllowed: level.blades,
        score: res.victorySummary.score,
        stars: res.victorySummary.stars,
        starScores: level.starScores,
        remainingTargets: 0,
      };
      if (candidate.stars >= 3) {
        return candidate;
      }
      if (!bestSolved || candidate.score > bestSolved.score) {
        bestSolved = candidate;
      }
      continue;
    }

    if (!bestAttempt || res.remaining < bestAttempt.remaining) {
      bestAttempt = res;
    }

    if (seq.length >= level.blades) continue;

    // Fingerprint remaining targets by quantized positions & count to prune identical branches
    const fp = res.physics.crystals
      .map((c) => `${c.prisma.color}:${Math.round(c.position.x / 20)}:${Math.round(c.position.y / 20)}`)
      .sort()
      .join('|');
    const stateKey = `${seq.length}|${res.remaining}|${fp}`;
    if (visitedStates.has(stateKey)) continue;
    visitedStates.add(stateKey);

    const cands = generateCandidateCuts(res.physics);
    for (const c of cands) {
      queue.push([...seq, { a: c.a, b: c.b }]);
    }
  }

  if (bestSolved) {
    return bestSolved;
  }

  return {
    levelId: level.id,
    nameEn: level.nameEn,
    solved: false,
    bladesUsed: level.blades,
    bladesAllowed: level.blades,
    score: bestAttempt ? bestAttempt.physics.score : 0,
    stars: 0,
    starScores: level.starScores,
    remainingTargets: bestAttempt ? bestAttempt.remaining : level.crystals.length,
  };
}

/**
 * Audits all 25 levels and returns full diagnostics.
 */
export function auditAllLevels() {
  return LEVELS.map((lvl) => auditLevel(lvl));
}
