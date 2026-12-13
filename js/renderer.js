/**
 * PRISMA SLICE — High-Craft Canvas2D Crystal Refraction & Fruit Edition Renderer
 * Renders multi-layered optical crystal facets or lush 2D vector fruits,
 * brushed metal containment vessel or wooden/steel crates, frosted ice or
 * frozen-fruit ice cubes, and atmospheric VFX layers.
 * @module renderer
 */

import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  CHAMBER_BOUNDS,
  CRYSTAL_COLORS,
  FRUIT_THEME_PALETTES,
  SPLIT_IMMUNITY_MS,
  WORKSHOP_FINISHES,
  WORKSHOP_TRAILS,
} from './config.js';
import { MIN_SLICE_AREA, centroid, polygonArea, slicePolygon } from './sliceMath.js';

/**
 * Pure camera transform computation so zoomed framing and inverse pointer mapping
 * remain strictly synchronized and unit-testable across Desktop and 20:9 Mobile viewports.
 */
export function computeCameraTransform(viewWidth, viewHeight) {
  const isCompactPortrait = viewWidth <= 768 || viewHeight > viewWidth * 1.15;
  const topReserve = isCompactPortrait ? 92 : 16;
  const bottomReserve = isCompactPortrait ? 66 : 56;
  const sideReserve = isCompactPortrait ? 4 : 16;

  const availW = Math.max(120, viewWidth - sideReserve * 2);
  const availH = Math.max(180, viewHeight - topReserve - bottomReserve);

  const scaleX = availW / CHAMBER_BOUNDS.viewWidth;
  const scaleY = availH / CHAMBER_BOUNDS.viewHeight;
  const scale = Math.min(scaleX, scaleY);

  const offsetX = (viewWidth - CHAMBER_BOUNDS.viewWidth * scale) * 0.5;
  const offsetY =
    topReserve + (availH - CHAMBER_BOUNDS.viewHeight * scale) * 0.5;

  return {
    scale,
    offsetX,
    offsetY,
    viewX: CHAMBER_BOUNDS.viewX,
    viewY: CHAMBER_BOUNDS.viewY,
  };
}

export class Renderer {
  constructor(canvas, particleEngine, vfxEngine = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particleEngine = particleEngine;
    this.vfx = vfxEngine;

    this.dpr = 1;
    this.viewWidth = ARENA_WIDTH;
    this.viewHeight = ARENA_HEIGHT;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.viewX = CHAMBER_BOUNDS.viewX;
    this.viewY = CHAMBER_BOUNDS.viewY;

    this.trauma = 0;
    this.screenShakeEnabled = true;
    this.equippedTrailId = 'gold_standard';
    this.equippedFinishId = 'quartz';
    this.equippedBlockTheme = 'crystal';
    this.cachedBackdropTheme = null;
    this.timeSec = 0;
    this._frameDt = 1 / 60;

    this.recentSlash = null;
  }

  setPreferences({ screenShake, equippedTrailId, equippedFinishId, equippedBlockTheme }) {
    if (typeof screenShake === 'boolean') this.screenShakeEnabled = screenShake;
    if (equippedTrailId) this.equippedTrailId = equippedTrailId;
    if (equippedFinishId) this.equippedFinishId = equippedFinishId;
    if (equippedBlockTheme) {
      this.equippedBlockTheme =
        equippedBlockTheme === 'fruit_edition' ? 'fruit_edition' : 'crystal';
    }
  }

  resize(cssWidth, cssHeight) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewWidth = Math.max(1, cssWidth);
    this.viewHeight = Math.max(1, cssHeight);

    this.canvas.width = Math.floor(this.viewWidth * this.dpr);
    this.canvas.height = Math.floor(this.viewHeight * this.dpr);

    const cam = computeCameraTransform(this.viewWidth, this.viewHeight);
    this.scale = cam.scale;
    this.offsetX = cam.offsetX;
    this.offsetY = cam.offsetY;
    this.viewX = cam.viewX;
    this.viewY = cam.viewY;
  }

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return {
      x: (x - this.offsetX) / this.scale + this.viewX,
      y: (y - this.offsetY) / this.scale + this.viewY,
    };
  }

  clear() {
    this.trauma = 0;
    this.recentSlash = null;
  }

  addTrauma(amount) {
    if (!this.screenShakeEnabled) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  flashSlash(a, b) {
    const trail =
      WORKSHOP_TRAILS.find((t) => t.id === this.equippedTrailId) ||
      WORKSHOP_TRAILS[0];
    this.recentSlash = {
      a: { ...a },
      b: { ...b },
      life: 0.24,
      maxLife: 0.24,
      color: trail.color,
      core: trail.core,
    };
  }

  update(dt) {
    this._frameDt = Math.max(0.004, Math.min(0.05, dt || 1 / 60));
    this.timeSec += dt;
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - dt * 2.4);
    }
    if (this.recentSlash) {
      this.recentSlash.life -= dt;
      if (this.recentSlash.life <= 0) {
        this.recentSlash = null;
      }
    }
  }

  render(physics, dragPreview) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Clear full viewport background
    ctx.fillStyle = this.equippedBlockTheme === 'fruit_edition' ? '#0C1018' : '#080D18';
    ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);

    // Apply Zoomed Camera Transform + Trauma Camera Shake
    const shakeAmt = this.screenShakeEnabled ? this.trauma * this.trauma * 14 : 0;
    const shakeX = shakeAmt ? (Math.random() * 2 - 1) * shakeAmt : 0;
    const shakeY = shakeAmt ? (Math.random() * 2 - 1) * shakeAmt : 0;

    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);
    ctx.scale(this.scale, this.scale);
    ctx.translate(-this.viewX, -this.viewY);

    // 1. Arena Backdrop, Light Shafts, Dust Motes & Reactive Architectural Grid
    this._drawArenaBackdrop(ctx);
    if (this.vfx) {
      this.vfx.renderBackgroundLayer(ctx);
    }

    // 2. Wind Zones, Gravity Fields & Chroma Lenses (background layers)
    this._drawWindZones(ctx, physics.winds);
    this._drawGravityZones(ctx, physics.gravityZones);
    this._drawTintAndPortalBlocks(ctx, physics.blocks);

    // 3. Brushed-Metal Engineering Containment Vessel & Pulsing Danger Threshold
    this._drawChamberWalls(ctx, physics.walls, this.vfx ? this.vfx.dangerLevel : 0);

    // 4. Solid Obstacles (Steel/Wooden Crates, Ice/Frozen Fruit Cubes, Bumpers, Splitters)
    this._drawSolidBlocks(ctx, physics.blocks);

    // 5. High-Craft Multi-Refraction Crystals or Lush Vector Fruit Edition Pieces
    this._drawCrystals(ctx, physics);

    // 6. Pooled Particles, Shockwaves & Popups
    this.particleEngine.render(ctx);

    // 7. Recent Slash Flash & Active Laser Slice Drag Preview
    this._drawSlashEffects(ctx, dragPreview, physics);

    // 8. Fruit Juice Splatters/Drops, Edge Shockwaves & Final Cut Vignette
    if (this.vfx) {
      this.vfx.renderForegroundLayer(ctx);
    }

    ctx.restore();
  }

  _buildBackdropCache() {
    if (typeof document === 'undefined') return;
    const off = document.createElement('canvas');
    off.width = ARENA_WIDTH;
    off.height = ARENA_HEIGHT;
    const octx = off.getContext('2d');

    const { leftWallX, rightWallX, ceilingY, floorY, innerLeft, innerRight, innerTop, innerBottom } =
      CHAMBER_BOUNDS;
    const isFruit = this.equippedBlockTheme === 'fruit_edition';

    const grad = octx.createRadialGradient(
      ARENA_WIDTH * 0.5,
      ARENA_HEIGHT * (isFruit ? 0.36 : 0.4),
      35,
      ARENA_WIDTH * 0.5,
      ARENA_HEIGHT * 0.5,
      520
    );
    if (isFruit) {
      grad.addColorStop(0, '#2F261B');
      grad.addColorStop(0.5, '#171C2A');
      grad.addColorStop(1, '#090D16');
    } else {
      grad.addColorStop(0, '#1E3050');
      grad.addColorStop(0.52, '#111C33');
      grad.addColorStop(1, '#070B16');
    }
    octx.fillStyle = grad;
    octx.fillRect(leftWallX, ceilingY, rightWallX - leftWallX, floorY - ceilingY);

    // Subtle multi-node aurora glow washes for atmospheric depth
    const auroraA = octx.createRadialGradient(
      innerLeft + 130,
      innerTop + 95,
      10,
      innerLeft + 130,
      innerTop + 95,
      260
    );
    auroraA.addColorStop(0, isFruit ? 'rgba(251, 191, 36, 0.12)' : 'rgba(56, 189, 248, 0.12)');
    auroraA.addColorStop(1, 'rgba(0, 0, 0, 0)');
    octx.fillStyle = auroraA;
    octx.fillRect(leftWallX, ceilingY, rightWallX - leftWallX, floorY - ceilingY);

    const auroraB = octx.createRadialGradient(
      innerRight - 140,
      innerBottom - 120,
      10,
      innerRight - 140,
      innerBottom - 120,
      280
    );
    auroraB.addColorStop(0, isFruit ? 'rgba(244, 63, 94, 0.09)' : 'rgba(245, 158, 11, 0.09)');
    auroraB.addColorStop(1, 'rgba(0, 0, 0, 0)');
    octx.fillStyle = auroraB;
    octx.fillRect(leftWallX, ceilingY, rightWallX - leftWallX, floorY - ceilingY);

    octx.strokeStyle = isFruit
      ? 'rgba(251, 191, 36, 0.065)'
      : 'rgba(148, 163, 184, 0.065)';
    octx.lineWidth = 1;
    octx.beginPath();
    for (let x = innerLeft + 32; x <= innerRight - 32; x += 60) {
      octx.moveTo(x, innerTop);
      octx.lineTo(x, innerBottom);
    }
    for (let y = 80; y <= 560; y += 60) {
      octx.moveTo(innerLeft, y);
      octx.lineTo(innerRight, y);
    }
    octx.stroke();

    // Precision grid intersection ticks
    octx.fillStyle = isFruit ? 'rgba(253, 224, 71, 0.12)' : 'rgba(125, 211, 252, 0.11)';
    for (let x = innerLeft + 32; x <= innerRight - 32; x += 120) {
      for (let y = 80; y <= 560; y += 120) {
        octx.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
    }

    // Soft inner chamber rim shadow for 2.5D recessed stage depth
    const topShadow = octx.createLinearGradient(0, innerTop, 0, innerTop + 26);
    topShadow.addColorStop(0, 'rgba(2, 6, 23, 0.45)');
    topShadow.addColorStop(1, 'rgba(2, 6, 23, 0)');
    octx.fillStyle = topShadow;
    octx.fillRect(innerLeft, innerTop, innerRight - innerLeft, 26);

    this.backdropCache = off;
    this.cachedBackdropTheme = this.equippedBlockTheme;
  }

  _drawArenaBackdrop(ctx) {
    if (!this.backdropCache || this.cachedBackdropTheme !== this.equippedBlockTheme) {
      this._buildBackdropCache();
    }
    if (this.backdropCache) {
      ctx.drawImage(this.backdropCache, 0, 0);
    }
  }

  _drawWindZones(ctx, winds) {
    for (const w of winds) {
      const left = w.x - w.w * 0.5;
      const top = w.y - w.h * 0.5;
      ctx.save();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.2;
      ctx.fillRect(left, top, w.w, w.h);
      ctx.strokeRect(left, top, w.w, w.h);

      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.44)';
      ctx.lineWidth = 1.6;
      const mag = Math.hypot(w.fx, w.fy) || 1;
      const ux = w.fx / mag;
      const uy = w.fy / mag;
      const phase = (this.timeSec * 1.4) % 1;

      for (let i = 0; i < 6; i++) {
        const rx = left + ((i + 0.5) / 6) * w.w;
        const ry = top + ((i * 0.37 + phase) % 1) * w.h;
        ctx.beginPath();
        ctx.moveTo(rx - ux * 12, ry - uy * 12);
        ctx.lineTo(rx + ux * 14, ry + uy * 14);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawGravityZones(ctx, gravityZones) {
    if (!gravityZones || gravityZones.length === 0) return;
    for (const gz of gravityZones) {
      const isAnti = gz.mode === 'anti';
      const left = gz.x - gz.w * 0.5;
      const top = gz.y - gz.h * 0.5;
      ctx.save();

      const grad = ctx.createLinearGradient(0, top, 0, top + gz.h);
      if (isAnti) {
        grad.addColorStop(0, 'rgba(167, 139, 250, 0.16)');
        grad.addColorStop(1, 'rgba(139, 92, 246, 0.04)');
      } else {
        grad.addColorStop(0, 'rgba(245, 158, 11, 0.05)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0.18)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(left, top, gz.w, gz.h);

      ctx.strokeStyle = isAnti ? 'rgba(167, 139, 250, 0.36)' : 'rgba(245, 158, 11, 0.38)';
      ctx.setLineDash([7, 5]);
      ctx.lineWidth = 1.4;
      ctx.strokeRect(left, top, gz.w, gz.h);

      ctx.setLineDash([]);
      ctx.strokeStyle = isAnti ? 'rgba(196, 181, 253, 0.5)' : 'rgba(252, 211, 77, 0.52)';
      ctx.lineWidth = 1.6;
      const phase = (this.timeSec * (isAnti ? -0.9 : 1.1) + 10) % 1;
      const dir = isAnti ? -1 : 1;

      for (let col = 0; col < 3; col++) {
        const cx = left + ((col + 0.5) / 3) * gz.w;
        for (let row = 0; row < 3; row++) {
          const cy = top + ((row / 3 + phase) % 1) * gz.h;
          ctx.beginPath();
          ctx.moveTo(cx - 8, cy - dir * 5);
          ctx.lineTo(cx, cy + dir * 4);
          ctx.lineTo(cx + 8, cy - dir * 5);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  _drawTintAndPortalBlocks(ctx, blocks) {
    for (const blk of blocks) {
      const p = blk.prisma;
      if (p.kind === 'tint') {
        const isFruit = this.equippedBlockTheme === 'fruit_edition';
        const col = CRYSTAL_COLORS[p.color] || CRYSTAL_COLORS.cyan;
        const fruitCol = FRUIT_THEME_PALETTES[p.color] || FRUIT_THEME_PALETTES.cyan;
        ctx.save();
        ctx.translate(blk.position.x, blk.position.y);
        ctx.fillStyle = isFruit ? `${fruitCol.juiceColor}36` : col.fill;
        ctx.strokeStyle = isFruit ? fruitCol.juiceHighlight : col.stroke;
        ctx.lineWidth = 1.8;
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.strokeRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.beginPath();
        ctx.moveTo(-p.w * 0.45, 0);
        ctx.lineTo(p.w * 0.45, 0);
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'portal') {
        ctx.save();
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = 0.24;
        ctx.setLineDash([5, 7]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(blk.position.x, blk.position.y);
        ctx.lineTo(p.targetX, p.targetY);
        ctx.stroke();
        ctx.restore();

        this._drawPortalRing(ctx, blk.position.x, blk.position.y, p.r, p.color, true);
        this._drawPortalRing(ctx, p.targetX, p.targetY, p.r * 0.82, p.color, false);
      }
    }
  }

  _drawPortalRing(ctx, x, y, r, color, isEntry) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(this.timeSec * (isEntry ? 2.1 : -2.1));
    ctx.fillStyle = isEntry ? 'rgba(9, 14, 26, 0.78)' : 'rgba(15, 23, 42, 0.4)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = isEntry ? 3 : 2;
    ctx.setLineDash([r * 0.7, r * 0.35]);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Engineered containment chamber walls: brushed dark metal plates, gold flange
   * trim, corner rivets, and a pulsing crimson danger threshold along the floor.
   */
  _drawChamberWalls(ctx, walls, dangerLevel = 0) {
    for (let idx = 0; idx < walls.length; idx++) {
      const w = walls[idx];
      const p = w.prisma;
      const hw = p.w * 0.5;
      const hh = p.h * 0.5;

      ctx.save();
      ctx.translate(w.position.x, w.position.y);
      ctx.rotate(w.angle);

      const grad = ctx.createLinearGradient(0, -hh, 0, hh);
      grad.addColorStop(0, '#334155');
      grad.addColorStop(0.5, '#1E293B');
      grad.addColorStop(1, '#0F172A');
      ctx.fillStyle = grad;
      ctx.fillRect(-hw, -hh, p.w, p.h);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-hw, -hh, p.w, p.h);

      if (idx === 0) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.48)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-hw + 12, -hh + 3);
        ctx.lineTo(hw - 12, -hh + 3);
        ctx.stroke();

        for (let rx = -hw + 24; rx <= hw - 24; rx += 56) {
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(rx, 0, 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#090E1A';
          ctx.beginPath();
          ctx.arc(rx, 0, 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (p.w > 120) {
        ctx.fillStyle = '#94A3B8';
        const span = Math.max(p.w, p.h) * 0.5 - 12;
        if (p.w > p.h) {
          [-span, 0, span].forEach((rx) => {
            ctx.beginPath();
            ctx.arc(rx, 0, 1.8, 0, Math.PI * 2);
            ctx.fill();
          });
        } else {
          [-span, 0, span].forEach((ry) => {
            ctx.beginPath();
            ctx.arc(0, ry, 1.8, 0, Math.PI * 2);
            ctx.fill();
          });
        }
      }

      ctx.restore();
    }

    const pulse = 0.5 + 0.5 * Math.sin(this.timeSec * (dangerLevel > 0.1 ? 7.5 : 2.0));
    const lineLeft = CHAMBER_BOUNDS.innerLeft + 18;
    const lineRight = CHAMBER_BOUNDS.innerRight - 18;
    const lineY = CHAMBER_BOUNDS.innerBottom - 2;
    ctx.save();
    if (dangerLevel > 0.08) {
      const alpha = (0.35 + pulse * 0.55) * dangerLevel;
      ctx.strokeStyle = `rgba(244, 63, 94, ${alpha})`;
      ctx.lineWidth = 2.2 + pulse * 1.4;
      ctx.setLineDash([14, 8]);
      ctx.lineDashOffset = -this.timeSec * 24;
      ctx.beginPath();
      ctx.moveTo(lineLeft, lineY);
      ctx.lineTo(lineRight, lineY);
      ctx.stroke();

      const dangerGrad = ctx.createLinearGradient(0, lineY - 30, 0, CHAMBER_BOUNDS.innerBottom);
      dangerGrad.addColorStop(0, 'rgba(244, 63, 94, 0)');
      dangerGrad.addColorStop(1, `rgba(244, 63, 94, ${0.18 * dangerLevel * (0.6 + 0.4 * pulse)})`);
      ctx.fillStyle = dangerGrad;
      ctx.fillRect(lineLeft, lineY - 30, lineRight - lineLeft, 32);
    } else {
      ctx.strokeStyle = `rgba(245, 158, 11, ${0.14 + pulse * 0.08})`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([10, 10]);
      ctx.beginPath();
      ctx.moveTo(lineLeft, lineY);
      ctx.lineTo(lineRight, lineY);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawSolidBlocks(ctx, blocks) {
    const isFruit = this.equippedBlockTheme === 'fruit_edition';

    for (const blk of blocks) {
      const p = blk.prisma;
      if (p.kind === 'steel') {
        if (isFruit) {
          this._drawWoodSteelCrate(ctx, blk, p);
        } else {
          this._drawBrushedSteelBlock(ctx, blk, p);
        }
      } else if (p.kind === 'ice') {
        if (isFruit) {
          this._drawFrozenFruitIceBlock(ctx, blk, p);
        } else {
          this._drawStandardIceBlock(ctx, blk, p);
        }
      } else if (p.kind === 'bumper') {
        ctx.save();
        ctx.translate(blk.position.x, blk.position.y);
        const pulse = Math.max(0, 1 - (this.timeSec * 1000 - p.pulseAt) / 220);
        const scale = 1 + pulse * 0.14;
        ctx.scale(scale, scale);

        // 2.5D underside depth shadow
        ctx.fillStyle = '#090E1A';
        ctx.beginPath();
        ctx.arc(0, 4, p.r, 0, Math.PI * 2);
        ctx.fill();

        const bGrad = ctx.createRadialGradient(-p.r * 0.25, -p.r * 0.28, 2, 0, 0, p.r);
        bGrad.addColorStop(0, '#475569');
        bGrad.addColorStop(0.6, '#1E293B');
        bGrad.addColorStop(1, '#0F172A');
        ctx.fillStyle = bGrad;
        ctx.beginPath();
        ctx.arc(0, 0, p.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(0, 0, p.r - 2, 0, Math.PI * 2);
        ctx.stroke();

        // Glossy top rim catchlight
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, p.r - 4, -Math.PI * 0.85, -Math.PI * 0.15);
        ctx.stroke();

        ctx.strokeStyle = '#FDE68A';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, p.r * 0.56, 0, Math.PI * 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-8, 4);
        ctx.lineTo(0, -6);
        ctx.lineTo(8, 4);
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'splitter') {
        ctx.save();
        const verts = blk.vertices;

        // 2.5D underside depth wedge
        ctx.beginPath();
        ctx.moveTo(verts[0].x, verts[0].y + 4.5);
        for (let i = 1; i < verts.length; i++) {
          ctx.lineTo(verts[i].x, verts[i].y + 4.5);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(120, 53, 15, 0.72)';
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(verts[0].x, verts[0].y);
        for (let i = 1; i < verts.length; i++) {
          ctx.lineTo(verts[i].x, verts[i].y);
        }
        ctx.closePath();
        const sGrad = ctx.createLinearGradient(
          blk.position.x,
          blk.position.y - p.r,
          blk.position.x,
          blk.position.y + p.r
        );
        sGrad.addColorStop(0, 'rgba(253, 224, 71, 0.52)');
        sGrad.addColorStop(1, 'rgba(217, 119, 6, 0.32)');
        ctx.fillStyle = sGrad;
        ctx.fill();
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.arc(blk.position.x, blk.position.y - p.r * 0.45, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  _drawBrushedSteelBlock(ctx, blk, p) {
    ctx.save();
    ctx.translate(blk.position.x, blk.position.y);
    ctx.rotate(blk.angle);
    const hw = p.w * 0.5;
    const hh = p.h * 0.5;

    // 2.5D lower drop lip
    ctx.fillStyle = '#070B14';
    ctx.fillRect(-hw + 1, -hh + 4, p.w, p.h);

    const grad = ctx.createLinearGradient(0, -hh, 0, hh);
    grad.addColorStop(0, '#475569');
    grad.addColorStop(0.45, '#1E293B');
    grad.addColorStop(1, '#0F172A');
    ctx.fillStyle = grad;
    ctx.fillRect(-hw, -hh, p.w, p.h);

    // Top-edge metallic bevel highlight
    ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.fillRect(-hw + 1, -hh + 1, Math.max(0, p.w - 2), 2.2);

    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-hw, -hh, p.w, p.h);

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.42)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-hw + 3, -hh + 3, Math.max(0, p.w - 6), Math.max(0, p.h - 6));

    if (p.w >= 26 && p.h >= 16) {
      ctx.fillStyle = '#94A3B8';
      const rx = Math.max(4, hw - 6);
      const ry = Math.max(3, hh - 5);
      [
        [-rx, -ry],
        [rx, -ry],
        [-rx, ry],
        [rx, ry],
      ].forEach(([cx, cy]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  /**
   * Fruit Edition obstacle: warm oak timber planks reinforced with brushed-steel
   * corner straps and golden brass rivets. Matches physics bounds 1:1.
   */
  _drawWoodSteelCrate(ctx, blk, p) {
    ctx.save();
    ctx.translate(blk.position.x, blk.position.y);
    ctx.rotate(blk.angle);
    const hw = p.w * 0.5;
    const hh = p.h * 0.5;

    // Warm oak/cedar timber fill
    const woodGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    woodGrad.addColorStop(0, '#B45309');
    woodGrad.addColorStop(0.5, '#78350F');
    woodGrad.addColorStop(1, '#451A03');
    ctx.fillStyle = woodGrad;
    ctx.fillRect(-hw, -hh, p.w, p.h);

    // Timber plank seams & subtle wood grain lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(-hw, -hh, p.w, p.h);
    ctx.clip();

    ctx.strokeStyle = 'rgba(41, 18, 4, 0.65)';
    ctx.lineWidth = 1.2;
    if (p.w >= p.h) {
      const plankStep = Math.max(8, p.h * 0.45);
      for (let y = -hh + plankStep; y < hh; y += plankStep) {
        ctx.beginPath();
        ctx.moveTo(-hw, y);
        ctx.lineTo(hw, y);
        ctx.stroke();
      }
      // Subtle diagonal brace & grain lines
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.14)';
      ctx.lineWidth = 1;
      for (let gx = -hw + 14; gx < hw; gx += 26) {
        ctx.beginPath();
        ctx.moveTo(gx, -hh + 3);
        ctx.lineTo(gx + 10, hh - 3);
        ctx.stroke();
      }
    } else {
      const plankStep = Math.max(8, p.w * 0.45);
      for (let x = -hw + plankStep; x < hw; x += plankStep) {
        ctx.beginPath();
        ctx.moveTo(x, -hh);
        ctx.lineTo(x, hh);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.14)';
      ctx.lineWidth = 1;
      for (let gy = -hh + 14; gy < hh; gy += 26) {
        ctx.beginPath();
        ctx.moveTo(-hw + 3, gy);
        ctx.lineTo(hw - 3, gy + 8);
        ctx.stroke();
      }
    }

    // Brushed steel end-caps / reinforced crate frame straps
    const strap = Math.min(12, Math.min(p.w, p.h) * 0.42);
    const metalGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    metalGrad.addColorStop(0, '#475569');
    metalGrad.addColorStop(0.5, '#334155');
    metalGrad.addColorStop(1, '#1E293B');
    ctx.fillStyle = metalGrad;

    if (p.w >= p.h) {
      ctx.fillRect(-hw, -hh, strap, p.h);
      ctx.fillRect(hw - strap, -hh, strap, p.h);
    } else {
      ctx.fillRect(-hw, -hh, p.w, strap);
      ctx.fillRect(-hw, hh - strap, p.w, strap);
    }
    ctx.restore();

    // Crisp outer steel crate rim & amber highlight bevel
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.7;
    ctx.strokeRect(-hw, -hh, p.w, p.h);

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.36)';
    ctx.lineWidth = 0.95;
    ctx.strokeRect(-hw + 2.5, -hh + 2.5, Math.max(0, p.w - 5), Math.max(0, p.h - 5));

    // Brass rivets on steel brackets
    if (p.w >= 20 && p.h >= 14) {
      ctx.fillStyle = '#F59E0B';
      const rx = Math.max(3, hw - 5);
      const ry = Math.max(3, hh - 4.5);
      [
        [-rx, -ry],
        [rx, -ry],
        [-rx, ry],
        [rx, ry],
      ].forEach(([cx, cy]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 1.7, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  _drawStandardIceBlock(ctx, blk, p) {
    if (p.pinned && p.anchor) {
      const anchorY = CHAMBER_BOUNDS.innerTop;
      ctx.save();
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.52)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.anchor.x, anchorY);
      ctx.lineTo(blk.position.x, blk.position.y);
      ctx.stroke();

      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(p.anchor.x, anchorY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(p.anchor.x, anchorY, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(blk.position.x, blk.position.y);
    ctx.rotate(blk.angle);
    const hw = p.w * 0.5;
    const hh = p.h * 0.5;

    // 2.5D frosty block extrusion depth
    ctx.fillStyle = 'rgba(14, 116, 144, 0.45)';
    ctx.fillRect(-hw, -hh + 4, p.w, p.h);

    const grad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    grad.addColorStop(0, p.cracked ? 'rgba(224, 242, 254, 0.82)' : 'rgba(186, 230, 253, 0.72)');
    grad.addColorStop(0.55, 'rgba(56, 189, 248, 0.42)');
    grad.addColorStop(1, 'rgba(14, 116, 144, 0.38)');
    ctx.fillStyle = grad;
    ctx.fillRect(-hw, -hh, p.w, p.h);

    // Glossy top ice specular catchlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fillRect(-hw + 2, -hh + 2, Math.max(0, p.w - 4), Math.min(6, hh * 0.4));

    if (p.containsColor) {
      const coreCol = CRYSTAL_COLORS[p.containsColor] || CRYSTAL_COLORS.ruby;
      const coreR = Math.max(13, Math.min(hw, hh) * 0.66);
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 2;
        const px = Math.cos(a) * coreR;
        const py = Math.sin(a) * coreR;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = coreCol.glow;
      ctx.globalAlpha = 0.78;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = coreCol.stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
      this._drawFacetGlyph(ctx, 0, 0, coreCol.glyph, '#FFFFFF');
      ctx.restore();
    }

    ctx.strokeStyle = p.cracked ? '#F0F9FF' : '#BAE6FD';
    ctx.lineWidth = 2;
    ctx.strokeRect(-hw, -hh, p.w, p.h);

    this._drawIceCracks(ctx, hw, hh, p);
    ctx.restore();
  }

  /**
   * Fruit Edition ice block: frosted translucent ice cube containing either the
   * trapped fruit silhouette (`p.containsColor`) or a frosted orchard leaf flake.
   */
  _drawFrozenFruitIceBlock(ctx, blk, p) {
    if (p.pinned && p.anchor) {
      const anchorY = CHAMBER_BOUNDS.innerTop;
      ctx.save();
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.58)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(p.anchor.x, anchorY);
      ctx.lineTo(blk.position.x, blk.position.y);
      ctx.stroke();

      ctx.fillStyle = '#7DD3FC';
      ctx.beginPath();
      ctx.arc(p.anchor.x, anchorY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(p.anchor.x, anchorY, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(blk.position.x, blk.position.y);
    ctx.rotate(blk.angle);
    const hw = p.w * 0.5;
    const hh = p.h * 0.5;
    const rad = Math.min(11, hw * 0.35, hh * 0.35);

    this._traceRoundedRect(ctx, -hw, -hh, p.w, p.h, rad);
    const iceGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    iceGrad.addColorStop(0, p.cracked ? 'rgba(240, 249, 255, 0.72)' : 'rgba(224, 242, 254, 0.62)');
    iceGrad.addColorStop(0.55, 'rgba(125, 211, 252, 0.36)');
    iceGrad.addColorStop(1, 'rgba(56, 189, 248, 0.24)');
    ctx.fillStyle = iceGrad;
    ctx.fill();

    ctx.save();
    ctx.clip();

    // Embedded frozen fruit inside the ice cube
    if (p.containsColor) {
      const coreR = Math.max(15, Math.min(hw, hh) * 0.68);
      this._drawFrozenFruitMiniature(ctx, p.containsColor, coreR);
    } else {
      // Frosted mint-berry crystal cube accents inside ice beams
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(-hw, -hh);
      ctx.lineTo(-hw + p.w * 0.38, -hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      ctx.fill();
    }

    // Glacial specular catchlight across ice cube corner
    ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.beginPath();
    ctx.moveTo(-hw + 4, -hh + 4);
    ctx.lineTo(hw - 12, -hh + 4);
    ctx.lineTo(-hw + 14, hh - 4);
    ctx.lineTo(-hw + 4, hh - 4);
    ctx.closePath();
    ctx.fill();

    // Inner frosty bevel glow
    this._traceRoundedRect(ctx, -hw + 2.5, -hh + 2.5, Math.max(2, p.w - 5), Math.max(2, p.h - 5), Math.max(2, rad - 2));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    this._traceRoundedRect(ctx, -hw, -hh, p.w, p.h, rad);
    ctx.strokeStyle = p.cracked ? '#F0F9FF' : '#BAE6FD';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    this._drawIceCracks(ctx, hw, hh, p);
    ctx.restore();
  }

  _drawFrozenFruitMiniature(ctx, colorKey, r) {
    const fruit = FRUIT_THEME_PALETTES[colorKey] || FRUIT_THEME_PALETTES.ruby;
    ctx.save();
    ctx.globalAlpha = 0.88;

    // Plump fruit sphere sealed inside frost
    ctx.fillStyle = fruit.fleshMid;
    ctx.beginPath();
    ctx.arc(0, 1, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = fruit.rindOuter;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    if (fruit.fruitKind === 'watermelon') {
      ctx.strokeStyle = fruit.pithColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 1, r - 2.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = fruit.seedColor;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 0.45, 1 + Math.sin(a) * r * 0.45, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (fruit.fruitKind === 'strawberry') {
      ctx.fillStyle = fruit.seedColor;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 0.48, 1 + Math.sin(a) * r * 0.48, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = fruit.leafColor;
      ctx.beginPath();
      ctx.ellipse(-4, -r + 2, 5, 2.5, -0.35, 0, Math.PI * 2);
      ctx.ellipse(4, -r + 2, 5, 2.5, 0.35, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = fruit.fleshLight;
      ctx.beginPath();
      ctx.arc(-r * 0.25, -r * 0.2, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle frosty veil over the embedded fruit
    ctx.fillStyle = 'rgba(224, 242, 254, 0.28)';
    ctx.beginPath();
    ctx.arc(0, 1, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawIceCracks(ctx, hw, hh, p) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = p.cracked ? 1.8 : 1.1;
    ctx.beginPath();
    if (p.cracked && p.crackLines && p.crackLines.length > 0) {
      for (const line of p.crackLines) {
        if (!line || line.length < 2) continue;
        ctx.moveTo(line[0].x, line[0].y);
        for (let i = 1; i < line.length; i++) {
          ctx.lineTo(line[i].x, line[i].y);
        }
      }
    } else {
      ctx.moveTo(-hw * 0.45, -hh);
      ctx.lineTo(-hw * 0.18, -hh * 0.15);
      ctx.lineTo(-hw * 0.32, hh);
    }
    ctx.stroke();
  }

  _traceRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  _drawCrystals(ctx, physics) {
    const finish =
      WORKSHOP_FINISHES.find((f) => f.id === this.equippedFinishId) ||
      WORKSHOP_FINISHES[0];
    const isFruitTheme = this.equippedBlockTheme === 'fruit_edition';

    for (const c of physics.crystals) {
      if (c.prisma.destroyed) continue;
      const outline = physics.getWorldOutline(c);
      if (outline.length < 3) continue;

      // Hanging tether filament if pinned
      if (c.prisma.pinned && c.prisma.anchor) {
        const anchorY = CHAMBER_BOUNDS.innerTop;
        ctx.save();
        ctx.strokeStyle = isFruitTheme
          ? 'rgba(253, 224, 71, 0.52)'
          : 'rgba(148, 163, 184, 0.48)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(c.prisma.anchor.x, anchorY);
        ctx.lineTo(c.position.x, c.position.y);
        ctx.stroke();

        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(c.prisma.anchor.x, anchorY, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(c.prisma.anchor.x, anchorY, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      const ctr = centroid(outline);
      const inGrace = physics.simTimeMs < c.prisma.splitGraceUntil;
      const graceProgress = inGrace
        ? Math.max(0, Math.min(1, (c.prisma.splitGraceUntil - physics.simTimeMs) / SPLIT_IMMUNITY_MS))
        : 0;

      // Step subtle volume-preserving jelly wobble around crystal centroid
      let jellySx = 1;
      let jellySy = 1;
      if (c.prisma.jellyAmp > 0.004) {
        const dtScale = (this._frameDt || 1 / 60) * 60;
        const clampedAmp = Math.min(0.14, c.prisma.jellyAmp);
        const wob = Math.sin(c.prisma.jellyPhase || 0) * clampedAmp;
        jellySx = 1 + wob;
        jellySy = 1 / jellySx;
        c.prisma.jellyPhase = (c.prisma.jellyPhase || 0) + 0.34 * dtScale;
        c.prisma.jellyAmp *= Math.pow(0.91, dtScale);
      }

      if (isFruitTheme) {
        ctx.save();
        if (jellySx !== 1) {
          ctx.translate(ctr.x, ctr.y);
          ctx.scale(jellySx, jellySy);
          ctx.translate(-ctr.x, -ctr.y);
        }
        this._drawFruitPiece(ctx, c, outline, ctr, inGrace, graceProgress);
        ctx.restore();
        continue;
      }

      const palette = CRYSTAL_COLORS[c.prisma.color] || CRYSTAL_COLORS.amber;
      const jelly25D = {
        amber: { hi: '#FEF3C7', mid: '#F59E0B', deep: '#B45309', rim: '#78350F' },
        cyan: { hi: '#E0F2FE', mid: '#38BDF8', deep: '#0284C7', rim: '#075985' },
        emerald: { hi: '#D1FAE5', mid: '#10B981', deep: '#047857', rim: '#064E3B' },
        ruby: { hi: '#FFE4E6', mid: '#F43F5E', deep: '#BE123C', rim: '#881337' },
        violet: { hi: '#EDE9FE', mid: '#8B5CF6', deep: '#6D28D9', rim: '#4C1D95' },
      }[c.prisma.color] || { hi: '#FEF3C7', mid: '#F59E0B', deep: '#B45309', rim: '#78350F' };

      ctx.save();
      if (jellySx !== 1) {
        ctx.translate(ctr.x, ctr.y);
        ctx.scale(jellySx, jellySy);
        ctx.translate(-ctr.x, -ctr.y);
      }

      const tracePoly = (dy = 0) => {
        ctx.beginPath();
        ctx.moveTo(outline[0].x, outline[0].y + dy);
        for (let i = 1; i < outline.length; i++) {
          ctx.lineTo(outline[i].x, outline[i].y + dy);
        }
        ctx.closePath();
      };

      // 1. Plump 2.5D extruded underside thickness lip (Block Blast jelly block depth)
      tracePoly(4.8);
      ctx.fillStyle = jelly25D.rim;
      ctx.globalAlpha = 0.88;
      ctx.fill();
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // 2. Main plump glossy jelly jewel fill
      tracePoly(0);
      const grad = ctx.createRadialGradient(
        ctr.x - 16,
        ctr.y - 18,
        4,
        ctr.x + 6,
        ctr.y + 8,
        68
      );
      grad.addColorStop(0, jelly25D.hi);
      grad.addColorStop(0.26, palette.stroke);
      grad.addColorStop(0.68, jelly25D.mid);
      grad.addColorStop(1, jelly25D.deep);
      ctx.fillStyle = grad;
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.globalAlpha = 1;

      // 3. Clipped internal 2.5D bevel cushion, jewel facets & glossy candy highlights
      ctx.save();
      ctx.clip();

      for (let i = 0; i < outline.length; i++) {
        const p1 = outline[i];
        const p2 = outline[(i + 1) % outline.length];
        ctx.fillStyle =
          i % 2 === 0
            ? `rgba(255, 255, 255, ${0.09 + finish.specularAlpha * 0.16})`
            : 'rgba(15, 23, 42, 0.13)';
        ctx.beginPath();
        ctx.moveTo(ctr.x, ctr.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.closePath();
        ctx.fill();
      }

      // Inner cushion rim glow
      tracePoly(0);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
      ctx.lineWidth = 5.2;
      ctx.stroke();

      // Subtle inner facet ribs
      ctx.strokeStyle = `rgba(255, 255, 255, ${finish.specularAlpha * 0.42})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < outline.length; i++) {
        ctx.moveTo(ctr.x, ctr.y);
        ctx.lineTo(outline[i].x, outline[i].y);
      }
      ctx.stroke();

      // Animated optical caustic refraction sweep
      const sweepCycle = (this.timeSec * 0.42 + (c.prisma.id || 1) * 0.29) % 1.8;
      if (sweepCycle < 1.0) {
        const sweepOffset = -110 + sweepCycle * 220;
        ctx.fillStyle = `rgba(255, 255, 255, ${0.18 + finish.specularAlpha * 0.24})`;
        ctx.beginPath();
        ctx.moveTo(ctr.x - 85 + sweepOffset, ctr.y - 88);
        ctx.lineTo(ctr.x - 62 + sweepOffset, ctr.y - 88);
        ctx.lineTo(ctr.x + 88 + sweepOffset, ctr.y + 62);
        ctx.lineTo(ctr.x + 65 + sweepOffset, ctr.y + 62);
        ctx.closePath();
        ctx.fill();
      }

      // Plump 2.5D candy-gloss specular pill & twin catchlight dot
      const rApprox = Math.max(12, Math.sqrt((c.prisma.area || 2200) / Math.PI));
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.55, 0.28 + finish.specularAlpha * 0.25)})`;
      ctx.beginPath();
      ctx.ellipse(
        ctr.x - rApprox * 0.28,
        ctr.y - rApprox * 0.32,
        rApprox * 0.32,
        rApprox * 0.13,
        -0.55,
        0,
        Math.PI * 2
      );
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.beginPath();
      ctx.arc(ctr.x - rApprox * 0.08, ctr.y - rApprox * 0.46, Math.max(2.2, rApprox * 0.065), 0, Math.PI * 2);
      ctx.fill();

      ctx.restore(); // end clip

      // 4. Crisp outer jewel border (bright shimmer during 0.40s split immunity)
      tracePoly(0);
      ctx.strokeStyle = inGrace ? '#FFFFFF' : palette.stroke;
      ctx.lineWidth = inGrace ? 2.8 + graceProgress * 1.2 : 2.3;
      ctx.stroke();

      // Crisp specular top-left rim highlight
      ctx.beginPath();
      ctx.moveTo(outline[0].x, outline[0].y);
      ctx.lineTo(outline[1].x, outline[1].y);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.7;
      ctx.stroke();

      this._drawFacetGlyph(ctx, ctr.x, ctr.y, palette.glyph, '#FFFFFF');
      this._drawResonanceHaloIfNeeded(ctx, c, ctr);

      ctx.restore();
    }
  }

  /**
   * Draws plump, high-craft 2D vector fruit strictly clipped to the exact physics
   * collision polygon (`outline`), with seeds, wedges, pith & gloss locked in
   * body-local coordinates so sliced halves spin realistically.
   */
  _drawFruitPiece(ctx, crystal, outline, ctr, inGrace, graceProgress = 0) {
    const fruit = FRUIT_THEME_PALETTES[crystal.prisma.color] || FRUIT_THEME_PALETTES.ruby;
    const area = Math.max(85, crystal.prisma.area || 2400);
    const rApprox = Math.max(9, Math.sqrt(area / Math.PI));
    const isSliced = Boolean(crystal.prisma.isSlicedPiece);

    // Compute local top-most edge center in body-local space so stems/calyx crowns attach dead-center
    const cosA = Math.cos(-crystal.angle);
    const sinA = Math.sin(-crystal.angle);
    let minLocalY = Infinity;
    const localPts = [];
    for (const pt of outline) {
      const dx = pt.x - crystal.position.x;
      const dy = pt.y - crystal.position.y;
      const lx = dx * cosA - dy * sinA;
      const ly = dx * sinA + dy * cosA;
      localPts.push({ x: lx, y: ly });
      if (ly < minLocalY) minLocalY = ly;
    }
    let topSumX = 0;
    let topCount = 0;
    for (const lp of localPts) {
      if (lp.y <= minLocalY + 5) {
        topSumX += lp.x;
        topCount++;
      }
    }
    const topCenterX = topCount > 0 ? topSumX / topCount : 0;

    ctx.save();

    // Build exact polygon path
    const traceOutline = (dy = 0) => {
      ctx.beginPath();
      ctx.moveTo(outline[0].x, outline[0].y + dy);
      for (let i = 1; i < outline.length; i++) {
        ctx.lineTo(outline[i].x, outline[i].y + dy);
      }
      ctx.closePath();
    };

    // 2.5D plump fruit underside extrusion shadow
    traceOutline(4.4);
    ctx.fillStyle = fruit.rindOuter;
    ctx.globalAlpha = 0.72;
    ctx.fill();
    ctx.globalAlpha = 1;

    traceOutline(0);
    ctx.save();
    ctx.clip();

    // Body-local radial flesh fill & internal details
    ctx.save();
    ctx.translate(crystal.position.x, crystal.position.y);
    ctx.rotate(crystal.angle);

    if (fruit.fruitKind === 'watermelon') {
      const fleshGrad = ctx.createRadialGradient(-rApprox * 0.18, -rApprox * 0.18, 2, 0, 0, rApprox * 1.3);
      fleshGrad.addColorStop(0, fruit.fleshLight);
      fleshGrad.addColorStop(0.55, fruit.fleshMid);
      fleshGrad.addColorStop(1, fruit.fleshDeep);
      ctx.fillStyle = fleshGrad;
      ctx.fillRect(-260, -260, 520, 520);

      // Subtle translucent flesh cell veins
      ctx.strokeStyle = 'rgba(255, 228, 230, 0.14)';
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * rApprox * 0.85, Math.sin(a) * rApprox * 0.85);
        ctx.stroke();
      }

      this._drawWatermelonSeeds(ctx, rApprox, fruit.seedColor);
      this._drawJuicySpecular(ctx, rApprox, 0.28);
    } else if (fruit.fruitKind === 'strawberry') {
      const berryGrad = ctx.createRadialGradient(-rApprox * 0.22, -rApprox * 0.25, 2, 0, 0, rApprox * 1.32);
      berryGrad.addColorStop(0, fruit.fleshLight);
      berryGrad.addColorStop(0.52, fruit.fleshMid);
      berryGrad.addColorStop(1, fruit.fleshDeep);
      ctx.fillStyle = berryGrad;
      ctx.fillRect(-260, -260, 520, 520);

      // Soft pale heart pith inside strawberry slices
      if (isSliced && rApprox >= 12) {
        ctx.fillStyle = 'rgba(255, 228, 230, 0.28)';
        ctx.beginPath();
        ctx.ellipse(0, 1, rApprox * 0.26, rApprox * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      this._drawStrawberrySeeds(ctx, rApprox, fruit.seedColor);
      this._drawJuicySpecular(ctx, rApprox, 0.3);
    } else if (fruit.fruitKind === 'apple') {
      const appleGrad = ctx.createRadialGradient(-rApprox * 0.15, -rApprox * 0.16, 2, 0, 0, rApprox * 1.28);
      appleGrad.addColorStop(0, fruit.fleshLight);
      appleGrad.addColorStop(0.65, fruit.fleshMid);
      appleGrad.addColorStop(1, fruit.fleshDeep);
      ctx.fillStyle = appleGrad;
      ctx.fillRect(-260, -260, 520, 520);

      // Subtle 5-point apple core dimple & twin glossy brown pips
      ctx.fillStyle = 'rgba(132, 204, 22, 0.2)';
      ctx.beginPath();
      ctx.ellipse(0, 0, rApprox * 0.25, rApprox * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();

      const pipOffset = Math.min(10, Math.max(3.2, rApprox * 0.14));
      this._drawTeardropSeed(ctx, -pipOffset, -1, Math.max(2.3, Math.min(3.8, rApprox * 0.1)), -0.25, fruit.seedColor);
      this._drawTeardropSeed(ctx, pipOffset, -1, Math.max(2.3, Math.min(3.8, rApprox * 0.1)), 0.25, fruit.seedColor);
      this._drawJuicySpecular(ctx, rApprox, 0.28);
    } else if (fruit.fruitKind === 'citrus') {
      const baseGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, rApprox * 1.28);
      baseGrad.addColorStop(0, fruit.pithColor);
      baseGrad.addColorStop(0.24, fruit.fleshLight);
      baseGrad.addColorStop(0.84, fruit.fleshMid);
      baseGrad.addColorStop(1, fruit.fleshDeep);
      ctx.fillStyle = baseGrad;
      ctx.fillRect(-260, -260, 520, 520);

      // 8 juicy segmented citrus pulp wedges + glistening juice vesicles
      const segs = 8;
      const wedgeR = Math.max(70, rApprox * 1.6);
      for (let i = 0; i < segs; i++) {
        const a1 = (i / segs) * Math.PI * 2 + 0.055;
        const a2 = ((i + 1) / segs) * Math.PI * 2 - 0.055;
        const midA = (a1 + a2) * 0.5;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(254, 240, 138, 0.5)' : 'rgba(245, 158, 11, 0.36)';
        ctx.beginPath();
        ctx.moveTo(Math.cos(midA) * 4.5, Math.sin(midA) * 4.5);
        ctx.arc(0, 0, wedgeR, a1, a2);
        ctx.closePath();
        ctx.fill();

        // Glistening vesicle highlight inside wedge
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.beginPath();
        ctx.ellipse(
          Math.cos(midA) * rApprox * 0.45,
          Math.sin(midA) * rApprox * 0.45,
          Math.max(1.8, rApprox * 0.09),
          Math.max(1.0, rApprox * 0.045),
          midA,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.strokeStyle = fruit.pithColor;
      ctx.lineWidth = Math.max(1.5, Math.min(2.6, rApprox * 0.08));
      ctx.beginPath();
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * wedgeR, Math.sin(a) * wedgeR);
      }
      ctx.stroke();

      ctx.fillStyle = fruit.pithColor;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(2.4, Math.min(4.5, rApprox * 0.14)), 0, Math.PI * 2);
      ctx.fill();
      this._drawJuicySpecular(ctx, rApprox, 0.24);
    } else {
      // Sapphire Frost Berry / Blueberry with powdery bloom highlight
      const berryGrad = ctx.createRadialGradient(-rApprox * 0.2, -rApprox * 0.22, 2, 0, 0, rApprox * 1.28);
      berryGrad.addColorStop(0, fruit.fleshLight);
      berryGrad.addColorStop(0.54, fruit.fleshMid);
      berryGrad.addColorStop(1, fruit.fleshDeep);
      ctx.fillStyle = berryGrad;
      ctx.fillRect(-260, -260, 520, 520);

      // Frosted orchard bloom halo
      ctx.fillStyle = 'rgba(224, 242, 254, 0.14)';
      ctx.beginPath();
      ctx.arc(rApprox * 0.14, rApprox * 0.12, rApprox * 0.65, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(224, 242, 254, 0.62)';
      const seedN = 6;
      for (let i = 0; i < seedN; i++) {
        const a = (i / seedN) * Math.PI * 2 + 0.3;
        const rad = rApprox * 0.42;
        ctx.beginPath();
        ctx.ellipse(
          Math.cos(a) * rad,
          Math.sin(a) * rad,
          Math.max(1.8, Math.min(3.2, rApprox * 0.1)),
          Math.max(1.1, Math.min(1.9, rApprox * 0.06)),
          a,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      this._drawJuicySpecular(ctx, rApprox, 0.32);
    }

    ctx.restore(); // end body-local transform

    // Thick clipped outer rind & inner pith scaled smoothly for tiny vs large slices
    const rindScale = Math.min(1.0, Math.max(0.42, rApprox / 26));
    traceOutline();
    if (fruit.fruitKind === 'watermelon') {
      ctx.strokeStyle = fruit.rindOuter;
      ctx.lineWidth = 13 * rindScale;
      ctx.stroke();

      ctx.strokeStyle = fruit.rindStripe;
      ctx.lineWidth = 8.5 * rindScale;
      ctx.setLineDash([12 * rindScale, 8 * rindScale]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = fruit.pithColor;
      ctx.lineWidth = 4.6 * rindScale;
      ctx.stroke();
    } else if (fruit.fruitKind === 'citrus') {
      ctx.strokeStyle = fruit.rindOuter;
      ctx.lineWidth = 11.5 * rindScale;
      ctx.stroke();

      ctx.strokeStyle = fruit.rindStripe;
      ctx.lineWidth = 7.5 * rindScale;
      ctx.stroke();

      ctx.strokeStyle = fruit.pithColor;
      ctx.lineWidth = 4.2 * rindScale;
      ctx.stroke();
    } else if (fruit.fruitKind === 'apple') {
      ctx.strokeStyle = fruit.rindOuter;
      ctx.lineWidth = 11 * rindScale;
      ctx.stroke();

      ctx.strokeStyle = fruit.rindStripe;
      ctx.lineWidth = 6.8 * rindScale;
      ctx.stroke();

      ctx.strokeStyle = fruit.pithColor;
      ctx.lineWidth = 3.2 * rindScale;
      ctx.stroke();
    } else {
      ctx.strokeStyle = fruit.rindOuter;
      ctx.lineWidth = 7.5 * rindScale;
      ctx.stroke();

      ctx.strokeStyle = fruit.pithColor;
      ctx.globalAlpha = 0.44;
      ctx.lineWidth = 2.6 * rindScale;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Subtle spherical 3D edge bevel shadow inside fruit silhouette
    traceOutline();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.lineWidth = 2.8 * rindScale;
    ctx.stroke();

    ctx.restore(); // end clip()

    // Glistening wet cross-section juice rim on sliced fruit pieces
    if (isSliced) {
      traceOutline();
      ctx.strokeStyle = fruit.juiceHighlight;
      ctx.globalAlpha = 0.46;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Crisp outer silhouette perimeter (bright 0.40s split-immunity shimmer pulse)
    traceOutline();
    ctx.strokeStyle = inGrace ? '#FEF3C7' : fruit.rindOuter;
    ctx.lineWidth = inGrace ? 2.4 + graceProgress * 1.1 : 1.9;
    ctx.stroke();

    // External stems & leaves ONLY for intact whole originals
    const isWholeOriginal = !isSliced;
    if (isWholeOriginal && area > 950 && -minLocalY >= 12) {
      const crownScale = Math.min(1.15, Math.max(0.68, rApprox / 42));
      ctx.save();
      ctx.translate(crystal.position.x, crystal.position.y);
      ctx.rotate(crystal.angle);
      ctx.translate(topCenterX, minLocalY + 1);
      ctx.scale(crownScale, crownScale);

      if (fruit.fruitKind === 'strawberry') {
        this._drawStrawberryCrown(ctx, fruit.leafColor, fruit.leafDark);
      } else if (fruit.fruitKind === 'apple') {
        this._drawAppleStemAndLeaf(ctx, fruit.stemColor, fruit.leafColor);
      } else if (fruit.fruitKind === 'blueberry') {
        this._drawBerryCalyx(ctx, fruit.leafColor, fruit.leafDark);
      }
      ctx.restore();
    }

    this._drawResonanceHaloIfNeeded(ctx, crystal, ctr);
    ctx.restore();
  }

  _drawWatermelonSeeds(ctx, rApprox, seedColor) {
    const innerR = rApprox * 0.34;
    const outerR = rApprox * 0.6;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.22;
      this._drawTeardropSeed(
        ctx,
        Math.cos(a) * innerR,
        Math.sin(a) * innerR,
        4.1,
        a + Math.PI * 0.5,
        seedColor
      );
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.55;
      this._drawTeardropSeed(
        ctx,
        Math.cos(a) * outerR,
        Math.sin(a) * outerR,
        4.4,
        a + Math.PI * 0.5,
        seedColor
      );
    }
  }

  _drawStrawberrySeeds(ctx, rApprox, seedColor) {
    const stepX = 16;
    const stepY = 14;
    const limit = Math.min(82, rApprox * 1.15);
    let row = 0;
    for (let y = -limit; y <= limit; y += stepY) {
      const xShift = row % 2 === 0 ? 0 : stepX * 0.5;
      for (let x = -limit + xShift; x <= limit; x += stepX) {
        if (Math.hypot(x, y) > limit * 0.92) continue;
        ctx.fillStyle = 'rgba(136, 19, 55, 0.55)';
        ctx.beginPath();
        ctx.ellipse(x + 0.7, y + 1.1, 1.9, 3.0, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = seedColor;
        ctx.beginPath();
        ctx.ellipse(x, y, 1.6, 2.7, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      row++;
    }
  }

  _drawTeardropSeed(ctx, x, y, size, angle, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.quadraticCurveTo(size * 0.65, size * 0.15, 0, size * 0.8);
    ctx.quadraticCurveTo(-size * 0.65, size * 0.15, 0, -size);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.beginPath();
    ctx.arc(-size * 0.16, 0, size * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawJuicySpecular(ctx, rApprox, alpha = 0.25) {
    ctx.save();
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.beginPath();
    ctx.ellipse(-rApprox * 0.3, -rApprox * 0.3, rApprox * 0.28, rApprox * 0.12, -0.65, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `rgba(255, 255, 255, ${alpha * 0.7})`;
    ctx.beginPath();
    ctx.arc(-rApprox * 0.12, -rApprox * 0.45, Math.max(2, rApprox * 0.06), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawStrawberryCrown(ctx, leafColor, darkLeaf) {
    // Tiny green stem
    ctx.strokeStyle = darkLeaf;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.quadraticCurveTo(2, -7, 5, -11);
    ctx.stroke();

    // 5 plump calyx sepals
    const sepals = [-0.85, -0.42, 0, 0.42, 0.85];
    for (let i = 0; i < sepals.length; i++) {
      ctx.save();
      ctx.rotate(sepals[i]);
      ctx.fillStyle = i % 2 === 0 ? leafColor : darkLeaf;
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.quadraticCurveTo(-6, -4, 0, -11);
      ctx.quadraticCurveTo(6, -4, 0, 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  _drawAppleStemAndLeaf(ctx, stemColor, leafColor) {
    // Woody brown curved stem
    ctx.strokeStyle = stemColor;
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.quadraticCurveTo(-1, -7, 4, -14);
    ctx.stroke();

    // Bright green leaf with central vein
    ctx.save();
    ctx.translate(2, -6);
    ctx.rotate(-0.42);
    ctx.fillStyle = leafColor;
    ctx.strokeStyle = '#15803D';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(9, -8, 17, -2);
    ctx.quadraticCurveTo(9, 6, 0, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(236, 252, 203, 0.7)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(2, -0.3);
    ctx.quadraticCurveTo(9, -2.5, 14.5, -1.8);
    ctx.stroke();
    ctx.restore();
  }

  _drawBerryCalyx(ctx, leafColor, darkLeaf) {
    ctx.fillStyle = leafColor;
    ctx.strokeStyle = darkLeaf;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-10, 2);
    ctx.lineTo(-5, -7);
    ctx.lineTo(0, -3);
    ctx.lineTo(5, -7);
    ctx.lineTo(10, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  _drawResonanceHaloIfNeeded(ctx, c, ctr) {
    if (c.prisma.crystalType !== 'resonance') return;
    const pulse = 0.5 + 0.5 * Math.sin(this.timeSec * 5.2);
    ctx.save();
    ctx.translate(ctr.x, ctr.y);
    ctx.rotate(this.timeSec * 1.1);
    ctx.strokeStyle = '#FCD34D';
    ctx.globalAlpha = 0.55 + pulse * 0.35;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, 14 + pulse * 3, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = '#FEF3C7';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  _drawFacetGlyph(ctx, x, y, glyph, strokeColor) {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = strokeColor;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    if (glyph === 'diamond') {
      ctx.moveTo(0, -6);
      ctx.lineTo(6, 0);
      ctx.lineTo(0, 6);
      ctx.lineTo(-6, 0);
      ctx.closePath();
    } else if (glyph === 'triangle') {
      ctx.moveTo(0, -6);
      ctx.lineTo(6, 5);
      ctx.lineTo(-6, 5);
      ctx.closePath();
    } else if (glyph === 'hexagon') {
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const px = Math.cos(a) * 5.5;
        const py = Math.sin(a) * 5.5;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else if (glyph === 'ring') {
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
    } else {
      ctx.moveTo(-5, 0);
      ctx.lineTo(5, 0);
      ctx.moveTo(0, -5);
      ctx.lineTo(0, 5);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawSlashEffects(ctx, dragPreview, physics = null) {
    const trail =
      WORKSHOP_TRAILS.find((t) => t.id === this.equippedTrailId) ||
      WORKSHOP_TRAILS[0];

    if (dragPreview && dragPreview.active) {
      const { start, end, clipped, hitPoint, blockedAll, ribbon } = dragPreview;
      ctx.save();

      // Smooth tapered live pointer swipe ribbon
      if (Array.isArray(ribbon) && ribbon.length >= 2) {
        const n = ribbon.length;
        for (let i = 1; i < n; i++) {
          const t = i / (n - 1);
          ctx.strokeStyle = trail.color;
          ctx.globalAlpha = 0.18 + t * 0.38;
          ctx.lineWidth = 2 + t * 6.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(ribbon[i - 1].x, ribbon[i - 1].y);
          ctx.lineTo(ribbon[i].x, ribbon[i].y);
          ctx.stroke();
        }
      }

      if (!blockedAll) {
        ctx.strokeStyle = trail.color;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();

        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = trail.core;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([8, 5]);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Tactical Start & End Precision Nodes
        for (const nodePt of [start, end]) {
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = trail.color;
          ctx.beginPath();
          ctx.arc(nodePt.x, nodePt.y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(nodePt.x, nodePt.y, 2, 0, Math.PI * 2);
          ctx.fill();
        }

        // Live Precision Target Lock & 50/50 Perfect Cut Glint
        const dragLen = Math.hypot(end.x - start.x, end.y - start.y);
        if (dragLen >= 14 && physics && Array.isArray(physics.crystals)) {
          for (const crystal of physics.crystals) {
            if (crystal.prisma?.destroyed) continue;
            const outline = physics.getWorldOutline(crystal);
            const pieces = slicePolygon(outline, start, end, MIN_SLICE_AREA);
            if (pieces.length >= 2) {
              const cx = crystal.position.x;
              const cy = crystal.position.y;
              let isPerfect = false;
              if (pieces.length === 2) {
                const a0 = polygonArea(pieces[0]);
                const a1 = polygonArea(pieces[1]);
                const ratio = Math.min(a0, a1) / ((a0 + a1) || 1);
                isPerfect = ratio >= 0.44 && ratio <= 0.50;
              }
              const pulse = 1 + 0.14 * Math.sin(this.timeSec * 10);
              ctx.globalAlpha = isPerfect ? 0.95 : 0.72;
              ctx.strokeStyle = isPerfect ? '#FDE68A' : trail.core;
              ctx.lineWidth = isPerfect ? 2.4 : 1.6;
              ctx.beginPath();
              ctx.arc(cx, cy, (isPerfect ? 14 : 10) * pulse, 0, Math.PI * 2);
              ctx.stroke();

              if (isPerfect) {
                ctx.globalAlpha = 0.96;
                ctx.font = '700 11px "Space Grotesk", system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillStyle = '#FDE68A';
                ctx.fillText('★ 50/50', cx, cy - 20);
              }
            }
          }
        }
      }

      if (clipped && hitPoint) {
        ctx.fillStyle = '#F43F5E';
        ctx.strokeStyle = '#FFE4E6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(hitPoint.x, hitPoint.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    if (this.recentSlash) {
      const alpha = Math.max(0, this.recentSlash.life / this.recentSlash.maxLife);
      ctx.save();
      ctx.lineCap = 'round';

      // Outer wide chromatic prism halo
      ctx.globalAlpha = alpha * 0.34;
      ctx.strokeStyle = this.recentSlash.color;
      ctx.lineWidth = 14 * alpha;
      ctx.beginPath();
      ctx.moveTo(this.recentSlash.a.x, this.recentSlash.a.y);
      ctx.lineTo(this.recentSlash.b.x, this.recentSlash.b.y);
      ctx.stroke();

      // Core optical laser slash
      ctx.globalAlpha = alpha * 0.88;
      ctx.strokeStyle = this.recentSlash.color;
      ctx.lineWidth = 7 * alpha;
      ctx.beginPath();
      ctx.moveTo(this.recentSlash.a.x, this.recentSlash.a.y);
      ctx.lineTo(this.recentSlash.b.x, this.recentSlash.b.y);
      ctx.stroke();

      // White-hot diamond edge filament
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.6 * alpha;
      ctx.beginPath();
      ctx.moveTo(this.recentSlash.a.x, this.recentSlash.a.y);
      ctx.lineTo(this.recentSlash.b.x, this.recentSlash.b.y);
      ctx.stroke();
      ctx.restore();
    }
  }
}
