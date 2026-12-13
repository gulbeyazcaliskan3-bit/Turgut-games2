/**
 * PRISMA SLICE — Layered Atmospheric VFX & Reactive Chamber Engine
 * Renders volumetric light shafts, floating golden dust motes, reactive glowing
 * architectural grid pulses, golden combo screen-edge shockwaves, vessel danger
 * telemetry, Final Cut slow-motion camera framing, and pooled Fruit Edition
 * juice droplet / puree splatter VFX.
 * @module vfxEngine
 */

import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  CHAMBER_BOUNDS,
  FRUIT_THEME_PALETTES,
} from './config.js';

const GRID_STEP = 60;
const INNER_L = CHAMBER_BOUNDS.innerLeft;
const INNER_R = CHAMBER_BOUNDS.innerRight;
const INNER_T = CHAMBER_BOUNDS.innerTop;
const INNER_B = CHAMBER_BOUNDS.innerBottom;
const INNER_W = INNER_R - INNER_L;
const INNER_H = INNER_B - INNER_T;

export class VfxEngine {
  constructor() {
    this.timeSec = 0;
    this.reduceMotion = false;
    this.blockTheme = 'crystal';
    this.dangerLevel = 0;
    this.finalCut = {
      active: false,
      progress: 0,
      x: ARENA_WIDTH * 0.5,
      y: ARENA_HEIGHT * 0.5,
    };
    this.comboSlowMo = {
      active: false,
      intensity: 0,
      combo: 1,
    };

    // Volumetric geometric light beams drifting across the chamber
    this.lightShafts = [
      {
        x: INNER_L + 95,
        width: 92,
        tilt: 0.24,
        speed: 9,
        phase: 0.0,
        color: 'rgba(245, 158, 11, 0.036)',
        fruitColor: 'rgba(251, 191, 36, 0.055)',
      },
      {
        x: INNER_L + 270,
        width: 128,
        tilt: 0.24,
        speed: 6.5,
        phase: 1.7,
        color: 'rgba(56, 189, 248, 0.032)',
        fruitColor: 'rgba(251, 146, 60, 0.045)',
      },
      {
        x: INNER_L + 465,
        width: 84,
        tilt: 0.24,
        speed: 11,
        phase: 3.1,
        color: 'rgba(248, 250, 252, 0.026)',
        fruitColor: 'rgba(163, 230, 53, 0.038)',
      },
      {
        x: INNER_L + 595,
        width: 108,
        tilt: 0.24,
        speed: 7.5,
        phase: 4.6,
        color: 'rgba(245, 158, 11, 0.028)',
        fruitColor: 'rgba(244, 63, 94, 0.032)',
      },
    ];

    // Ambient floating golden & frost / warm orchard pollen motes
    this.dustMotes = Array.from({ length: 28 }, (_, idx) => ({
      x: INNER_L + 12 + ((idx * 173) % (INNER_W - 24)),
      y: INNER_T + 12 + ((idx * 97) % (INNER_H - 24)),
      r: 1 + (idx % 3) * 0.65,
      vy: -(6 + (idx % 5) * 3.2),
      vx: (idx % 2 === 0 ? 1 : -1) * (2 + (idx % 3)),
      phase: idx * 0.7,
      isGold: idx % 3 !== 0,
    }));

    // Fixed-pool reactive architectural grid pulses
    this.gridPulses = Array.from({ length: 8 }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 10,
      maxRadius: 240,
      life: 0,
      maxLife: 0.65,
      color: '#F59E0B',
    }));
    this.pulseHead = 0;

    // Screen-edge golden combo shockwave flashes
    this.edgeFlashes = Array.from({ length: 4 }, () => ({
      active: false,
      life: 0,
      maxLife: 0.5,
      color: '#FBBF24',
      strength: 0.6,
    }));
    this.flashHead = 0;

    // Fixed-pool Fruit Edition juice droplets, puree blobs & seeds (zero-GC)
    this.juiceDrops = Array.from({ length: 96 }, () => ({
      active: false,
      kind: 'drop', // 'drop' | 'pulp' | 'seed'
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 4,
      angle: 0,
      spin: 0,
      life: 0,
      maxLife: 0.6,
      gravityScale: 1,
      color: '#F43F5E',
      highlight: '#FDA4AF',
      seedColor: '#1C1917',
    }));
    this.juiceDropHead = 0;

    // Fixed-pool Fruit Edition expanding juice puree splatter halos
    this.juiceSplats = Array.from({ length: 24 }, () => ({
      active: false,
      x: 0,
      y: 0,
      r: 10,
      maxR: 54,
      life: 0,
      maxLife: 0.42,
      rotation: 0,
      color: '#F43F5E',
      highlight: '#FDA4AF',
    }));
    this.juiceSplatHead = 0;
  }

  setReduceMotion(flag) {
    this.reduceMotion = Boolean(flag);
  }

  setBlockTheme(themeId) {
    this.blockTheme = themeId === 'fruit_edition' ? 'fruit_edition' : 'crystal';
  }

  clear() {
    this.dangerLevel = 0;
    this.finalCut.active = false;
    this.finalCut.progress = 0;
    this.comboSlowMo.active = false;
    this.comboSlowMo.intensity = 0;
    this.comboSlowMo.combo = 1;
    for (const p of this.gridPulses) p.active = false;
    for (const f of this.edgeFlashes) f.active = false;
    for (const d of this.juiceDrops) d.active = false;
    for (const s of this.juiceSplats) s.active = false;
  }

  triggerGridPulse(x, y, color = '#F59E0B', maxRadius = 240) {
    const p = this.gridPulses[this.pulseHead];
    this.pulseHead = (this.pulseHead + 1) % this.gridPulses.length;
    p.active = true;
    p.x = x;
    p.y = y;
    p.radius = 16;
    p.maxRadius = maxRadius;
    p.maxLife = 0.68;
    p.life = 0.68;
    p.color = color;
  }

  triggerEdgeShockwave(color = '#FBBF24', strength = 0.65) {
    const f = this.edgeFlashes[this.flashHead];
    this.flashHead = (this.flashHead + 1) % this.edgeFlashes.length;
    f.active = true;
    f.maxLife = 0.52;
    f.life = 0.52;
    f.color = color;
    f.strength = Math.min(1, strength);
  }

  /**
   * Spawns juicy droplets & fruit seeds sprayed along a laser cut in Fruit Edition.
   */
  spawnFruitSliceJuice(x1, y1, x2, y2, colorKey = 'ruby') {
    const fruit = FRUIT_THEME_PALETTES[colorKey] || FRUIT_THEME_PALETTES.ruby;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const count = this.reduceMotion ? 5 : 12;

    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const sx = x1 + dx * t;
      const sy = y1 + dy * t;
      const side = i % 2 === 0 ? 1 : -1;
      const spray = 95 + Math.random() * 145;
      const along = 50 + Math.random() * 110;
      const isSeed = i % 4 === 0;
      const kind = isSeed ? 'seed' : i % 3 === 0 ? 'pulp' : 'drop';

      this._emitJuiceDrop({
        kind,
        x: sx,
        y: sy,
        vx: nx * side * spray + ux * along,
        vy: ny * side * spray + uy * along - 40,
        r: isSeed ? 3.2 : kind === 'pulp' ? 5.2 + Math.random() * 3.5 : 3.8 + Math.random() * 2.6,
        spin: (Math.random() - 0.5) * 9,
        maxLife: 0.42 + Math.random() * 0.25,
        gravityScale: 0.95,
        color: fruit.juiceColor,
        highlight: fruit.juiceHighlight,
        seedColor: fruit.seedColor || '#1C1917',
      });
    }
  }

  /**
   * Spawns a lush radial fruit juice splash, puree droplets & seeds on fruit shatter or bounce.
   */
  spawnFruitJuiceSplash(x, y, colorKey = 'ruby', intensity = 1) {
    const fruit = FRUIT_THEME_PALETTES[colorKey] || FRUIT_THEME_PALETTES.ruby;
    const splat = this.juiceSplats[this.juiceSplatHead];
    this.juiceSplatHead = (this.juiceSplatHead + 1) % this.juiceSplats.length;
    splat.active = true;
    splat.x = x;
    splat.y = y;
    splat.r = 12 * intensity;
    splat.maxR = (48 + Math.random() * 24) * Math.max(0.65, intensity);
    splat.maxLife = 0.42;
    splat.life = 0.42;
    splat.rotation = Math.random() * Math.PI * 2;
    splat.color = fruit.juiceColor;
    splat.highlight = fruit.juiceHighlight;

    const dropCount = this.reduceMotion ? 6 : Math.round(18 * Math.min(1.5, Math.max(0.45, intensity)));
    for (let i = 0; i < dropCount; i++) {
      const ang = (i / dropCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = (120 + Math.random() * 230) * Math.max(0.6, intensity);
      const isSeed = i % 5 === 0 && intensity >= 0.7;
      const kind = isSeed ? 'seed' : i % 3 === 1 ? 'pulp' : 'drop';

      this._emitJuiceDrop({
        kind,
        x: x + Math.cos(ang) * 6,
        y: y + Math.sin(ang) * 6,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 65 * intensity,
        r: isSeed ? 3.5 : kind === 'pulp' ? 5.5 + Math.random() * 4.5 : 4 + Math.random() * 3.2,
        spin: (Math.random() - 0.5) * 11,
        maxLife: 0.45 + Math.random() * 0.35,
        gravityScale: kind === 'pulp' ? 0.85 : 1.05,
        color: fruit.juiceColor,
        highlight: fruit.juiceHighlight,
        seedColor: fruit.seedColor || '#1C1917',
      });
    }
  }

  _emitJuiceDrop(opts) {
    const d = this.juiceDrops[this.juiceDropHead];
    this.juiceDropHead = (this.juiceDropHead + 1) % this.juiceDrops.length;
    d.active = true;
    d.kind = opts.kind;
    d.x = opts.x;
    d.y = opts.y;
    d.vx = opts.vx;
    d.vy = opts.vy;
    d.r = opts.r;
    d.angle = Math.atan2(opts.vy, opts.vx);
    d.spin = opts.spin;
    d.life = opts.maxLife;
    d.maxLife = opts.maxLife;
    d.gravityScale = opts.gravityScale;
    d.color = opts.color;
    d.highlight = opts.highlight;
    d.seedColor = opts.seedColor;
  }

  setFinalCut(active, x = ARENA_WIDTH * 0.5, y = ARENA_HEIGHT * 0.5, progress = 0) {
    this.finalCut.active = active;
    this.finalCut.x = x;
    this.finalCut.y = y;
    this.finalCut.progress = progress;
  }

  setComboSlowMo(active, intensity = 0, combo = 1) {
    this.comboSlowMo.active = Boolean(active);
    this.comboSlowMo.intensity = Math.max(0, Math.min(1, intensity));
    this.comboSlowMo.combo = combo;
  }

  update(dt, physics) {
    this.timeSec += dt;

    // Update ambient motes
    if (!this.reduceMotion) {
      for (const m of this.dustMotes) {
        m.y += m.vy * dt;
        m.x += Math.sin(this.timeSec * 0.8 + m.phase) * m.vx * dt;
        if (m.y < INNER_T + 4) {
          m.y = INNER_B - 8;
        }
        if (m.x < INNER_L + 4) m.x = INNER_R - 6;
        else if (m.x > INNER_R - 4) m.x = INNER_L + 6;
      }
    }

    // Update reactive grid pulses
    for (const p of this.gridPulses) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      const eased = 1 - Math.pow(1 - t, 2.5);
      p.radius = 16 + (p.maxRadius - 16) * eased;
    }

    // Update golden edge shockwave flashes
    for (const f of this.edgeFlashes) {
      if (!f.active) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.active = false;
      }
    }

    // Update Fruit Edition juice splatters & droplets
    for (const s of this.juiceSplats) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        continue;
      }
      const t = 1 - s.life / s.maxLife;
      const eased = 1 - Math.pow(1 - t, 2.2);
      s.r = 10 + (s.maxR - 10) * eased;
    }

    for (const d of this.juiceDrops) {
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        continue;
      }
      d.vy += 540 * d.gravityScale * dt;
      d.vx *= 1 - Math.min(0.45, dt * 1.4);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.kind === 'seed') {
        d.angle += d.spin * dt;
      } else {
        d.angle = Math.atan2(d.vy, d.vx);
      }
    }

    // Smooth containment vessel danger pulse when bladesLeft <= 1 and targets remain
    let targetDanger = 0;
    if (physics && !physics.outcomeTriggered) {
      const rem = physics.getRemainingTargetCount();
      if (rem > 0 && physics.bladesLeft <= 1) {
        targetDanger = physics.bladesLeft === 0 ? 1.0 : 0.65;
      }
    }
    this.dangerLevel += (targetDanger - this.dangerLevel) * Math.min(1, dt * 6);
  }

  /**
   * Renders atmospheric volumetric light shafts, floating motes, and
   * reactive illuminated architectural grid lines behind the gameplay geometry.
   */
  renderBackgroundLayer(ctx) {
    const isFruit = this.blockTheme === 'fruit_edition';

    ctx.save();
    ctx.beginPath();
    ctx.rect(INNER_L, INNER_T, INNER_W, INNER_H);
    ctx.clip();

    // Warm orchard canopy wash in Fruit Edition
    if (isFruit) {
      const sunGrad = ctx.createLinearGradient(0, INNER_T, 0, INNER_T + 220);
      sunGrad.addColorStop(0, 'rgba(251, 191, 36, 0.085)');
      sunGrad.addColorStop(0.55, 'rgba(251, 146, 60, 0.032)');
      sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(INNER_L, INNER_T, INNER_W, 220);
    }

    // 1. Drifting diagonal volumetric light beams
    for (const beam of this.lightShafts) {
      const drift = this.reduceMotion
        ? 0
        : Math.sin(this.timeSec * 0.22 + beam.phase) * 28;
      const topX = beam.x + drift;
      const botX = topX + Math.tan(beam.tilt) * INNER_H;
      ctx.fillStyle = isFruit ? beam.fruitColor : beam.color;
      ctx.beginPath();
      ctx.moveTo(topX - beam.width * 0.5, INNER_T);
      ctx.lineTo(topX + beam.width * 0.5, INNER_T);
      ctx.lineTo(botX + beam.width * 0.72, INNER_B);
      ctx.lineTo(botX - beam.width * 0.72, INNER_B);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Reactive illuminated architectural grid lines near slice/shatter pulses
    for (const pulse of this.gridPulses) {
      if (!pulse.active) continue;
      const alpha = Math.max(0, (pulse.life / pulse.maxLife) * 0.42);
      ctx.save();
      ctx.beginPath();
      ctx.arc(pulse.x, pulse.y, pulse.radius, 0, Math.PI * 2);
      ctx.clip();

      ctx.strokeStyle = pulse.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      for (let x = INNER_L + 32; x <= INNER_R - 32; x += GRID_STEP) {
        if (Math.abs(x - pulse.x) <= pulse.radius) {
          ctx.moveTo(x, Math.max(INNER_T, pulse.y - pulse.radius));
          ctx.lineTo(x, Math.min(INNER_B, pulse.y + pulse.radius));
        }
      }
      for (let y = 80; y <= 560; y += GRID_STEP) {
        if (Math.abs(y - pulse.y) <= pulse.radius) {
          ctx.moveTo(Math.max(INNER_L, pulse.x - pulse.radius), y);
          ctx.lineTo(Math.min(INNER_R, pulse.x + pulse.radius), y);
        }
      }
      ctx.stroke();

      ctx.fillStyle = '#FEF3C7';
      ctx.globalAlpha = alpha * 1.15;
      for (let x = INNER_L + 32; x <= INNER_R - 32; x += GRID_STEP) {
        for (let y = 80; y <= 560; y += GRID_STEP) {
          const d = Math.hypot(x - pulse.x, y - pulse.y);
          if (Math.abs(d - pulse.radius * 0.78) < 42) {
            ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
          }
        }
      }
      ctx.restore();
    }

    // 3. Ambient floating golden & frost / warm orchard pollen motes
    for (const m of this.dustMotes) {
      const flicker = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(this.timeSec * 1.8 + m.phase));
      ctx.globalAlpha = isFruit ? flicker * 1.15 : flicker;
      if (isFruit) {
        ctx.fillStyle = m.isGold ? '#FDE68A' : '#FECDD3';
      } else {
        ctx.fillStyle = m.isGold ? '#FCD34D' : '#BAE6FD';
      }
      ctx.beginPath();
      ctx.arc(m.x, m.y, isFruit ? m.r * 1.15 : m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * Renders Fruit Edition juice splatters/droplets, screen-edge combo shockwaves,
   * and Final Cut slow-mo vignette.
   */
  renderForegroundLayer(ctx) {
    // 0. Fruit Edition expanding puree splatters & glossy teardrop juice drops
    for (const s of this.juiceSplats) {
      if (!s.active) continue;
      const t = Math.max(0, s.life / s.maxLife);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rotation);
      ctx.globalAlpha = t * 0.52;

      // Multi-lobe organic puree burst splash
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1.5, 5.5 * t);
      ctx.beginPath();
      const lobes = 7;
      for (let i = 0; i <= lobes * 4; i++) {
        const a = (i / (lobes * 4)) * Math.PI * 2;
        const rad = s.r * (0.86 + 0.18 * Math.sin(a * lobes));
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = s.highlight;
      ctx.globalAlpha = t * 0.22;
      ctx.fill();
      ctx.restore();
    }

    for (const d of this.juiceDrops) {
      if (!d.active) continue;
      const t = Math.max(0, d.life / d.maxLife);
      const scale = 0.45 + 0.55 * t;
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.angle);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.min(1, t * 1.35);

      if (d.kind === 'seed') {
        ctx.fillStyle = d.seedColor;
        ctx.beginPath();
        ctx.ellipse(0, 0, d.r * 1.15, d.r * 0.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.beginPath();
        ctx.arc(-d.r * 0.25, -d.r * 0.15, d.r * 0.25, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'pulp') {
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(0, 0, d.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = d.highlight;
        ctx.beginPath();
        ctx.arc(-d.r * 0.3, -d.r * 0.3, d.r * 0.34, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Teardrop juice droplet pointing along travel direction (+X after rotation)
        const r = d.r;
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.moveTo(r * 1.45, 0);
        ctx.quadraticCurveTo(0, r * 0.95, -r * 0.95, 0);
        ctx.quadraticCurveTo(0, -r * 0.95, r * 1.45, 0);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = d.highlight;
        ctx.beginPath();
        ctx.ellipse(r * 0.2, -r * 0.26, r * 0.42, r * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    // 1. Golden combo / resonance edge shockwave brackets & perimeter flash
    for (const f of this.edgeFlashes) {
      if (!f.active) continue;
      const t = f.life / f.maxLife;
      const alpha = t * 0.55 * f.strength;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 3 + t * 4;
      ctx.strokeRect(INNER_L + 1, INNER_T + 1, INNER_W - 2, INNER_H - 2);

      const tick = 26 + (1 - t) * 18;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(INNER_L + 1, INNER_T + 1 + tick);
      ctx.lineTo(INNER_L + 1, INNER_T + 1);
      ctx.lineTo(INNER_L + 1 + tick, INNER_T + 1);
      ctx.moveTo(INNER_R - 1 - tick, INNER_T + 1);
      ctx.lineTo(INNER_R - 1, INNER_T + 1);
      ctx.lineTo(INNER_R - 1, INNER_T + 1 + tick);
      ctx.moveTo(INNER_L + 1, INNER_B - 1 - tick);
      ctx.lineTo(INNER_L + 1, INNER_B - 1);
      ctx.lineTo(INNER_L + 1 + tick, INNER_B - 1);
      ctx.moveTo(INNER_R - 1 - tick, INNER_B - 1);
      ctx.lineTo(INNER_R - 1, INNER_B - 1);
      ctx.lineTo(INNER_R - 1, INNER_B - 1 - tick);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Combo Slow-Motion Cinematic Vignette & Chromatic Speed Brackets
    if (this.comboSlowMo.intensity > 0.02) {
      const k = this.comboSlowMo.intensity;
      ctx.save();
      const vig = ctx.createRadialGradient(
        ARENA_WIDTH * 0.5,
        ARENA_HEIGHT * 0.5,
        200,
        ARENA_WIDTH * 0.5,
        ARENA_HEIGHT * 0.5,
        460
      );
      vig.addColorStop(0, 'rgba(9, 14, 26, 0)');
      vig.addColorStop(1, `rgba(9, 14, 26, ${0.34 * k})`);
      ctx.fillStyle = vig;
      ctx.fillRect(INNER_L, INNER_T, INNER_W, INNER_H);

      // Sleek gold + cyan optical focus brackets
      const tick = 22 + k * 14;
      ctx.globalAlpha = 0.45 * k;
      ctx.strokeStyle = this.comboSlowMo.combo >= 5 ? '#FBBF24' : '#38BDF8';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(INNER_L + 10, INNER_T + 10 + tick);
      ctx.lineTo(INNER_L + 10, INNER_T + 10);
      ctx.lineTo(INNER_L + 10 + tick, INNER_T + 10);
      ctx.moveTo(INNER_R - 10 - tick, INNER_T + 10);
      ctx.lineTo(INNER_R - 10, INNER_T + 10);
      ctx.lineTo(INNER_R - 10, INNER_T + 10 + tick);
      ctx.moveTo(INNER_L + 10, INNER_B - 10 - tick);
      ctx.lineTo(INNER_L + 10, INNER_B - 10);
      ctx.lineTo(INNER_L + 10 + tick, INNER_B - 10);
      ctx.moveTo(INNER_R - 10 - tick, INNER_B - 10);
      ctx.lineTo(INNER_R - 10, INNER_B - 10);
      ctx.lineTo(INNER_R - 10, INNER_B - 10 - tick);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Final Cut Slow-Motion Climax Framing
    if (this.finalCut.active) {
      const pulse = Math.sin(this.finalCut.progress * Math.PI);
      ctx.save();
      ctx.strokeStyle = '#FBBF24';
      ctx.globalAlpha = 0.25 + pulse * 0.45;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.finalCut.x, this.finalCut.y, 44 + this.finalCut.progress * 150, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = 0.16 * pulse;
      ctx.fillStyle = '#090E1A';
      ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
      ctx.restore();
    }
  }
}
