/**
 * PRISMA SLICE — Resonance, Air-Slice & Crystal Mass Profile Engine
 * Handles area-based physical inertia profiles, Resonance Crystal harmonic waves,
 * Air-Slice & Multi-Cleave bonuses, and combo escalation.
 * (Pure gravity & physical collision rules — zero magnetic attraction.)
 * @module resonanceEngine
 */

import { COMBO_WINDOW_MS, MAX_COMBO } from './config.js';

/**
 * Computes realistic physical properties from a crystal's polygon area.
 * Larger slabs are heavier, denser, and fall with weighty inertia;
 * smaller fragments are lighter, bouncier, and spin dynamically.
 * @param {number} area
 */
export function computeCrystalPhysicsProfile(area) {
  const sizeRatio = Math.max(0.14, Math.min(2.6, area / 4200));
  return {
    sizeRatio,
    density: 0.002 + sizeRatio * 0.0024,
    frictionAir: Math.max(0.0025, 0.0115 - sizeRatio * 0.0038),
    restitution: Math.max(0.36, 0.62 - sizeRatio * 0.09),
    friction: 0.11,
  };
}

/**
 * Evaluates Air-Slice and Multi-Cleave bonuses when a blade cuts crystals.
 */
export function evaluateSliceBonuses({
  airSlicedCount,
  slicedCount,
  resonanceSlicedCount,
  combo,
}) {
  let bonusPoints = 0;
  let comboBoost = 0;
  const labels = [];

  if (airSlicedCount > 0) {
    comboBoost += 1;
    bonusPoints += 85 * airSlicedCount * Math.max(1, combo);
    labels.push('air_slice');
  }

  if (slicedCount >= 2) {
    comboBoost += 1;
    bonusPoints += 110 * slicedCount * Math.max(1, combo);
    labels.push('multi_cleave');
  }

  if (resonanceSlicedCount > 0) {
    comboBoost += 1;
    bonusPoints += 75 * resonanceSlicedCount * Math.max(1, combo);
    labels.push('resonance_pulse');
  }

  return { bonusPoints, comboBoost, labels };
}

/**
 * Emits a Resonance Crystal harmonic wave from (cx, cy), damaging nearby ice
 * and imparting a gentle radial pulse to free crystals.
 */
export function emitResonanceWave(physics, Body, cx, cy, radius = 195) {
  let affected = 0;

  // Damage nearby ice blocks within harmonic blast radius
  physics._damageIceInRadius(cx, cy, radius * 0.72);

  for (const c of physics.crystals) {
    if (c.prisma.destroyed) continue;
    const dx = c.position.x - cx;
    const dy = c.position.y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > 1 && dist <= radius) {
      affected++;
      if (!c.isStatic) {
        const strength = (1 - dist / radius) * 4.5;
        Body.setVelocity(c, {
          x: c.velocity.x + (dx / dist) * strength,
          y: c.velocity.y + (dy / dist) * strength - 1.4,
        });
      }
    }
  }

  return affected;
}

/**
 * Returns the escalation tier and dust reward threshold for a given chain combo.
 */
export function getComboTier(combo) {
  if (combo >= 8) return { id: 'prism', dustBonus: 4 };
  if (combo >= 5) return { id: 'super', dustBonus: 2 };
  if (combo >= 3) return { id: 'chain', dustBonus: 1 };
  return { id: null, dustBonus: 0 };
}

/**
 * Helper to boost combo cleanly with window refresh up to MAX_COMBO.
 */
export function advanceCombo(physics, boost = 1) {
  if (physics.simTimeMs <= physics.comboExpiresAt) {
    physics.combo = Math.min(MAX_COMBO, physics.combo + boost);
  } else {
    physics.combo = Math.min(MAX_COMBO, Math.max(1, boost));
  }
  physics.comboExpiresAt = physics.simTimeMs + COMBO_WINDOW_MS;
  physics.maxCombo = Math.max(physics.maxCombo, physics.combo);
  return physics.combo;
}
