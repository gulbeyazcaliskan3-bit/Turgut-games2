/**
 * PRISMA SLICE — Main Menu Live Crystal Physics Background
 * Layered atmospheric slate backdrop with drifting geometric light shafts,
 * subtle architectural grid, golden dust motes, and refracting zero-gravity crystals.
 * @module backgroundCanvas
 */

import MatterFallback from 'matter-js';
import { CRYSTAL_COLORS } from './config.js';

const Matter =
  typeof window !== 'undefined' && window.Matter ? window.Matter : MatterFallback;
const { Engine, World, Bodies, Body, Composite } = Matter;

export class BackgroundCanvas {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.active = false;
    this.rafId = null;
    this.width = 1280;
    this.height = 720;
    this.dpr = 1;
    this.timeSec = 0;

    this.engine = Engine.create({
      gravity: { x: 0, y: 0, scale: 0 },
    });
    this.shards = [];
    this.walls = [];
    this.pointer = { x: -9999, y: -9999, active: false };
    this.reduceMotion = false;
    this.backdropCache = null;

    this.motes = Array.from({ length: 42 }, (_, idx) => ({
      xNorm: ((idx * 137) % 1000) / 1000,
      yNorm: ((idx * 251) % 1000) / 1000,
      r: 0.9 + (idx % 3) * 0.55,
      speed: 0.012 + (idx % 5) * 0.004,
      phase: idx * 0.85,
      isGold: idx % 3 !== 0,
    }));

    this.beams = [
      { xNorm: 0.18, w: 120, phase: 0.2, color: 'rgba(245, 158, 11, 0.04)' },
      { xNorm: 0.52, w: 165, phase: 2.1, color: 'rgba(56, 189, 248, 0.032)' },
      { xNorm: 0.82, w: 110, phase: 4.4, color: 'rgba(245, 158, 11, 0.03)' },
    ];

    this._onPointerMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = e.clientX - rect.left;
      this.pointer.y = e.clientY - rect.top;
      this.pointer.active = true;
    };
    this._onPointerLeave = () => {
      this.pointer.active = false;
    };
  }

  setReduceMotion(flag) {
    this.reduceMotion = Boolean(flag);
  }

  resize(width, height) {
    this.dpr = 1;
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
    this.canvas.width = Math.floor(this.width);
    this.canvas.height = Math.floor(this.height);

    this._buildBackdropCache();
    this._rebuildBounds();
  }

  _buildBackdropCache() {
    if (typeof document === 'undefined') return;
    const off = document.createElement('canvas');
    off.width = this.width;
    off.height = this.height;
    const octx = off.getContext('2d');

    const grad = octx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.38,
      40,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.8
    );
    grad.addColorStop(0, '#1D2F52');
    grad.addColorStop(0.52, '#101A30');
    grad.addColorStop(1, '#070B16');
    octx.fillStyle = grad;
    octx.fillRect(0, 0, this.width, this.height);

    // Dual soft ambient aurora washes
    const aur1 = octx.createRadialGradient(this.width * 0.22, this.height * 0.25, 10, this.width * 0.22, this.height * 0.25, this.width * 0.42);
    aur1.addColorStop(0, 'rgba(56, 189, 248, 0.11)');
    aur1.addColorStop(1, 'rgba(0, 0, 0, 0)');
    octx.fillStyle = aur1;
    octx.fillRect(0, 0, this.width, this.height);

    const aur2 = octx.createRadialGradient(this.width * 0.78, this.height * 0.75, 10, this.width * 0.78, this.height * 0.75, this.width * 0.44);
    aur2.addColorStop(0, 'rgba(245, 158, 11, 0.09)');
    aur2.addColorStop(1, 'rgba(0, 0, 0, 0)');
    octx.fillStyle = aur2;
    octx.fillRect(0, 0, this.width, this.height);

    // Subtle architectural grid
    octx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    octx.lineWidth = 1;
    octx.beginPath();
    for (let x = 0; x <= this.width; x += 64) {
      octx.moveTo(x, 0);
      octx.lineTo(x, this.height);
    }
    for (let y = 0; y <= this.height; y += 64) {
      octx.moveTo(0, y);
      octx.lineTo(this.width, y);
    }
    octx.stroke();

    this.backdropCache = off;
  }

  _rebuildBounds() {
    for (const w of this.walls) {
      World.remove(this.engine.world, w);
    }
    this.walls = [];
    const pad = 60;
    const specs = [
      Bodies.rectangle(this.width * 0.5, -pad, this.width + pad * 2, 40, { isStatic: true, restitution: 0.9 }),
      Bodies.rectangle(this.width * 0.5, this.height + pad, this.width + pad * 2, 40, { isStatic: true, restitution: 0.9 }),
      Bodies.rectangle(-pad, this.height * 0.5, 40, this.height + pad * 2, { isStatic: true, restitution: 0.9 }),
      Bodies.rectangle(this.width + pad, this.height * 0.5, 40, this.height + pad * 2, { isStatic: true, restitution: 0.9 }),
    ];
    this.walls = specs;
    World.add(this.engine.world, specs);
  }

  _populateShards() {
    Composite.clear(this.engine.world, false);
    this.shards = [];
    this.walls = [];
    this._rebuildBounds();

    const paletteKeys = Object.keys(CRYSTAL_COLORS);
    const count = 16;

    for (let i = 0; i < count; i++) {
      const sides = 3 + (i % 4);
      const radius = 24 + (i % 4) * 14;
      const x = Math.random() * this.width;
      const y = Math.random() * this.height;
      const body = Bodies.polygon(x, y, sides, radius, {
        restitution: 0.92,
        friction: 0,
        frictionAir: 0.002,
      });
      Body.setVelocity(body, {
        x: (Math.random() - 0.5) * 1.1,
        y: (Math.random() - 0.5) * 1.1,
      });
      Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.014);
      body.bgColor = CRYSTAL_COLORS[paletteKeys[i % paletteKeys.length]];
      this.shards.push(body);
      World.add(this.engine.world, body);
    }
  }

  start() {
    if (this.active) return;
    this.active = true;
    if (this.shards.length === 0) {
      this._populateShards();
    }
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    window.addEventListener('pointerleave', this._onPointerLeave, { passive: true });

    let lastTime = performance.now();
    const tick = (now) => {
      if (!this.active) return;
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      this.timeSec += dt;

      if (!this.reduceMotion) {
        this._stepPhysics(dt);
      }
      this._render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerleave', this._onPointerLeave);
  }

  _stepPhysics(dt) {
    for (const m of this.motes) {
      m.yNorm -= m.speed * dt;
      if (m.yNorm < -0.02) m.yNorm = 1.02;
    }

    for (const s of this.shards) {
      if (this.pointer.active) {
        const dx = s.position.x - this.pointer.x;
        const dy = s.position.y - this.pointer.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > 1 && distSq < 180 * 180) {
          const dist = Math.sqrt(distSq);
          const force = (1 - dist / 180) * 0.00055 * s.mass;
          Body.applyForce(s, s.position, {
            x: (dx / dist) * force,
            y: (dy / dist) * force,
          });
        }
      }

      const spd = Math.hypot(s.velocity.x, s.velocity.y);
      if (spd < 0.35) {
        Body.setVelocity(s, {
          x: s.velocity.x + (Math.random() - 0.5) * 0.12,
          y: s.velocity.y + (Math.random() - 0.5) * 0.12,
        });
      } else if (spd > 2.4) {
        Body.setVelocity(s, {
          x: s.velocity.x * 0.96,
          y: s.velocity.y * 0.96,
        });
      }
    }

    Engine.update(this.engine, 1000 / 60);
  }

  _render() {
    const ctx = this.ctx;
    ctx.save();

    if (this.backdropCache) {
      ctx.drawImage(this.backdropCache, 0, 0);
    } else {
      ctx.fillStyle = '#0B1120';
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Layered drifting volumetric light beams
    for (const b of this.beams) {
      const drift = this.reduceMotion ? 0 : Math.sin(this.timeSec * 0.18 + b.phase) * 42;
      const topX = b.xNorm * this.width + drift;
      const botX = topX + this.height * 0.25;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(topX - b.w * 0.5, 0);
      ctx.lineTo(topX + b.w * 0.5, 0);
      ctx.lineTo(botX + b.w * 0.85, this.height);
      ctx.lineTo(botX - b.w * 0.85, this.height);
      ctx.closePath();
      ctx.fill();
    }

    // Floating golden & crystal dust motes
    for (const m of this.motes) {
      const mx = m.xNorm * this.width + Math.sin(this.timeSec + m.phase) * 10;
      const my = m.yNorm * this.height;
      ctx.globalAlpha = 0.28 + 0.28 * Math.sin(this.timeSec * 1.6 + m.phase);
      ctx.fillStyle = m.isGold ? '#FCD34D' : '#7DD3FC';
      ctx.beginPath();
      ctx.arc(mx, my, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 2.5D beveled glossy background crystal polygons
    for (const s of this.shards) {
      const verts = s.vertices;
      if (!verts || verts.length < 3) continue;
      const col = s.bgColor;

      ctx.save();
      ctx.globalAlpha = 0.52;

      // 2.5D underside shadow lip
      ctx.beginPath();
      ctx.moveTo(verts[0].x, verts[0].y + 4);
      for (let i = 1; i < verts.length; i++) {
        ctx.lineTo(verts[i].x, verts[i].y + 4);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.fill();

      // Glossy jewel body
      ctx.beginPath();
      ctx.moveTo(verts[0].x, verts[0].y);
      for (let i = 1; i < verts.length; i++) {
        ctx.lineTo(verts[i].x, verts[i].y);
      }
      ctx.closePath();
      const sGrad = ctx.createRadialGradient(
        s.position.x - 10,
        s.position.y - 12,
        2,
        s.position.x,
        s.position.y,
        44
      );
      sGrad.addColorStop(0, col.particle);
      sGrad.addColorStop(0.45, col.glow);
      sGrad.addColorStop(1, col.fill);
      ctx.fillStyle = sGrad;
      ctx.fill();

      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Internal facet wedges + glossy specular pill
      ctx.save();
      ctx.clip();
      for (let i = 0; i < verts.length; i++) {
        const v1 = verts[i];
        const v2 = verts[(i + 1) % verts.length];
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.16)';
        ctx.beginPath();
        ctx.moveTo(s.position.x, s.position.y);
        ctx.lineTo(v1.x, v1.y);
        ctx.lineTo(v2.x, v2.y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.beginPath();
      ctx.ellipse(s.position.x - 8, s.position.y - 10, 9, 4, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.restore();
    }

    ctx.restore();
  }
}
