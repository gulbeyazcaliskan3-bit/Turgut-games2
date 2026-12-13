/**
 * PRISMA SLICE — Zero-GC Pooled Particle & Shockwave Engine
 * Pre-allocated fixed-capacity ring buffers for crystal shards, shockwaves,
 * laser sparks, and floating score/combo popups.
 * @module particleEngine
 */

const MAX_SHARDS = 360;
const MAX_SHOCKWAVES = 36;
const MAX_POPUPS = 32;

export class ParticleEngine {
  constructor() {
    this.shards = Array.from({ length: MAX_SHARDS }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 4,
      rot: 0,
      vRot: 0,
      life: 0,
      maxLife: 1,
      color: '#FBBF24',
      kind: 0, // 0 = triangle shard, 1 = spark dot, 2 = directional spark streak
    }));
    this.shardHead = 0;

    this.shockwaves = Array.from({ length: MAX_SHOCKWAVES }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 10,
      maxRadius: 120,
      life: 0,
      maxLife: 0.45,
      color: '#FBBF24',
      lineWidth: 3,
      angle: null,
    }));
    this.waveHead = 0;

    this.popups = Array.from({ length: MAX_POPUPS }, () => ({
      active: false,
      x: 0,
      y: 0,
      vy: -35,
      text: '',
      subtext: '',
      color: '#FBBF24',
      life: 0,
      maxLife: 1.0,
      scale: 1,
    }));
    this.popupHead = 0;
  }

  clear() {
    for (let i = 0; i < MAX_SHARDS; i++) this.shards[i].active = false;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) this.shockwaves[i].active = false;
    for (let i = 0; i < MAX_POPUPS; i++) this.popups[i].active = false;
  }

  spawnBurst(x, y, color, count = 22, speedScale = 1) {
    for (let i = 0; i < count; i++) {
      const p = this.shards[this.shardHead];
      this.shardHead = (this.shardHead + 1) % MAX_SHARDS;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = (105 + Math.random() * 280) * speedScale;
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 45;
      p.size = 3.2 + Math.random() * 7;
      p.rot = Math.random() * Math.PI * 2;
      p.vRot = (Math.random() - 0.5) * 14;
      p.maxLife = 0.42 + Math.random() * 0.48;
      p.life = p.maxLife;
      p.color = color;
      p.kind = i % 4 === 0 ? 2 : i % 3 === 0 ? 1 : 0;
    }
  }

  spawnSliceSparks(x1, y1, x2, y2, color, count = 20) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    for (let i = 0; i < count; i++) {
      const t = Math.random();
      const p = this.shards[this.shardHead];
      this.shardHead = (this.shardHead + 1) % MAX_SHARDS;
      p.active = true;
      p.x = x1 + dx * t;
      p.y = y1 + dy * t;
      const side = i % 2 === 0 ? 1 : -1;
      const along = 85 + Math.random() * 210;
      const perp = side * (45 + Math.random() * 145);
      p.vx = ux * along + nx * perp;
      p.vy = uy * along + ny * perp - 20;
      p.size = 2.4 + Math.random() * 3.8;
      p.rot = 0;
      p.vRot = 0;
      p.maxLife = 0.26 + Math.random() * 0.24;
      p.life = p.maxLife;
      p.color = i % 3 === 0 ? '#FEF3C7' : color;
      p.kind = i % 2 === 0 ? 2 : 1;
    }

    // Spawn directional optical cut shockwave at cut midpoint
    this.spawnShockwave(
      (x1 + x2) * 0.5,
      (y1 + y2) * 0.5,
      color,
      Math.min(135, Math.max(72, len * 0.34)),
      3.4,
      Math.atan2(dy, dx)
    );
  }

  spawnSparkleShower(x, y, color = '#FCD34D', count = 20) {
    for (let i = 0; i < count; i++) {
      const p = this.shards[this.shardHead];
      this.shardHead = (this.shardHead + 1) % MAX_SHARDS;
      const angle = (Math.PI * 2 * i) / Math.max(1, count) + (Math.random() - 0.5) * 0.35;
      const speed = 75 + Math.random() * 190;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 18;
      p.y = y + (Math.random() - 0.5) * 18;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 95;
      p.size = 2.6 + Math.random() * 4.2;
      p.rot = Math.random() * Math.PI * 2;
      p.vRot = (Math.random() - 0.5) * 10;
      p.maxLife = 0.48 + Math.random() * 0.38;
      p.life = p.maxLife;
      p.color = i % 3 === 0 ? '#FFFFFF' : i % 2 === 0 ? '#FEF3C7' : color;
      p.kind = i % 2 === 0 ? 1 : 2;
    }
    this.spawnShockwave(x, y, color, 108, 2.8);
  }

  spawnShockwave(x, y, color, maxRadius = 135, lineWidth = 4, angle = null) {
    const w = this.shockwaves[this.waveHead];
    this.waveHead = (this.waveHead + 1) % MAX_SHOCKWAVES;
    w.active = true;
    w.x = x;
    w.y = y;
    w.radius = 12;
    w.maxRadius = maxRadius;
    w.maxLife = angle === null ? 0.44 : 0.34;
    w.life = w.maxLife;
    w.color = color;
    w.lineWidth = lineWidth;
    w.angle = angle;
  }

  spawnPopup(x, y, text, color = '#FBBF24', subtext = '') {
    const pop = this.popups[this.popupHead];
    this.popupHead = (this.popupHead + 1) % MAX_POPUPS;
    pop.active = true;
    pop.x = x;
    pop.y = y;
    pop.vy = -52;
    pop.text = text;
    pop.subtext = subtext;
    pop.color = color;
    pop.maxLife = 0.95;
    pop.life = 0.95;
    pop.scale = 1.15;
  }

  update(dt) {
    for (let i = 0; i < MAX_SHARDS; i++) {
      const p = this.shards[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy += (p.kind === 2 ? 290 : 420) * dt;
      p.vx *= 0.982;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
    }

    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const w = this.shockwaves[i];
      if (!w.active) continue;
      w.life -= dt;
      if (w.life <= 0) {
        w.active = false;
        continue;
      }
      const progress = 1 - w.life / w.maxLife;
      const eased = 1 - Math.pow(1 - progress, 3);
      w.radius = 12 + (w.maxRadius - 12) * eased;
    }

    for (let i = 0; i < MAX_POPUPS; i++) {
      const pop = this.popups[i];
      if (!pop.active) continue;
      pop.life -= dt;
      if (pop.life <= 0) {
        pop.active = false;
        continue;
      }
      pop.y += pop.vy * dt;
      pop.vy *= 0.94;
      pop.scale = Math.max(1, pop.scale - dt * 0.45);
    }
  }

  render(ctx) {
    // Shockwaves (circular shatter rings + elliptical cut shockwaves)
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const w = this.shockwaves[i];
      if (!w.active) continue;
      const alpha = Math.max(0, w.life / w.maxLife);
      ctx.save();
      ctx.translate(w.x, w.y);
      ctx.globalAlpha = alpha * 0.82;
      ctx.strokeStyle = w.color;
      ctx.lineWidth = Math.max(1, w.lineWidth * alpha);
      if (w.angle !== null) {
        ctx.rotate(w.angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, w.radius, w.radius * 0.32, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = alpha * 0.45;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(0.8, w.lineWidth * 0.4 * alpha);
        ctx.beginPath();
        ctx.ellipse(0, 0, w.radius * 0.72, w.radius * 0.2, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, w.radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = alpha * 0.42;
        ctx.strokeStyle = '#FEF3C7';
        ctx.lineWidth = Math.max(0.8, w.lineWidth * 0.42 * alpha);
        ctx.beginPath();
        ctx.arc(0, 0, w.radius * 0.72, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Crystal shard fragments, sparks & directional streaks
    for (let i = 0; i < MAX_SHARDS; i++) {
      const p = this.shards[i];
      if (!p.active) continue;
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      if (p.kind === 2) {
        const ang = Math.atan2(p.vy, p.vx);
        const tailLen = Math.min(24, Math.max(8, Math.hypot(p.vx, p.vy) * 0.052)) * alpha;
        ctx.rotate(ang);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.2, p.size * 0.48);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-tailLen, 0);
        ctx.lineTo(tailLen * 0.25, 0);
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(tailLen * 0.25, 0, Math.max(1, p.size * 0.28), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 1) {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.rotate(p.rot);
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.75, p.size * 0.65);
        ctx.lineTo(-p.size * 0.65, p.size * 0.45);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Floating score / combo popups
    for (let i = 0; i < MAX_POPUPS; i++) {
      const pop = this.popups[i];
      if (!pop.active) continue;
      const alpha = Math.min(1, (pop.life / pop.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pop.x, pop.y);
      ctx.scale(pop.scale, pop.scale);
      ctx.font = '700 18px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(9, 14, 26, 0.9)';
      ctx.strokeText(pop.text, 0, 0);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, 0, 0);
      if (pop.subtext) {
        ctx.font = '700 12px "Outfit", sans-serif';
        ctx.strokeText(pop.subtext, 0, -20);
        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(pop.subtext, 0, -20);
      }
      ctx.restore();
    }
  }
}
