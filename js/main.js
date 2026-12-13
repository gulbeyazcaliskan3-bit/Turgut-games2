/**
 * PRISMA SLICE — Main Application Controller & Game State Machine
 * Turgut Games — v1.3.0 Offline
 * @module main
 */

import {
  BASE_SIM_SPEED,
  CHAPTERS,
  COMBO_WINDOW_MS,
  CRYSTAL_COLORS,
  FRUIT_THEME_PALETTES,
  INGAME_POWERUP_DUST_COST,
  LEVELS,
  MAX_STARS,
  POWERUP_SHOP_COSTS,
  TOTAL_LEVELS,
  WORKSHOP_BLOCK_THEMES,
  WORKSHOP_FINISHES,
  WORKSHOP_TRAILS,
} from './config.js';
import { applyDomTranslations, getLanguage, setLanguage, t } from './i18n.js';
import { SaveManager } from './saveManager.js';
import { AudioEngine } from './audioEngine.js';
import { ParticleEngine } from './particleEngine.js';
import { VfxEngine } from './vfxEngine.js';
import { ACHIEVEMENTS, AchievementManager } from './achievementManager.js';
import { TutorialManager } from './tutorialManager.js';
import { PhysicsEngine } from './physicsEngine.js';
import { Renderer } from './renderer.js';
import { BackgroundCanvas } from './backgroundCanvas.js';
import { getComboTier } from './resonanceEngine.js';
import { LiveClient } from './liveClient.js';
import { AdminStudio } from './adminStudio.js';
import { AdManager } from './adManager.js';

class PrismaSliceApp {
  constructor() {
    this.saveManager = new SaveManager();
    this.audio = new AudioEngine();
    this.particles = new ParticleEngine();
    this.vfx = new VfxEngine();
    this.adManager = new AdManager(this);

    this.achievements = new AchievementManager(this.saveManager, (toast) => {
      this._showAchievementToast(toast);
    });

    this.tutorial = new TutorialManager(
      document.getElementById('tutorial-banner'),
      document.getElementById('tutorial-badge'),
      document.getElementById('tutorial-text')
    );

    this.gameCanvas = document.getElementById('game-canvas');
    this.bgCanvasEl = document.getElementById('bg-physics-canvas');
    this.renderer = new Renderer(this.gameCanvas, this.particles, this.vfx);
    this.bgPhysics = new BackgroundCanvas(this.bgCanvasEl);

    this.physics = new PhysicsEngine({
      onSliceSuccess: (info) => this._handleSliceSuccess(info),
      onSteelBlock: (hitPt) => this._handleSteelBlock(hitPt),
      onCrystalShatter: (info) => this._handleCrystalShatter(info),
      onResonancePulse: (info) => this._handleResonancePulse(info),
      onCornerBounce: (info) => this._handleCornerBounce(info),
      onIceBreak: (blk, shattered, freedCrystal) => this._handleIceBreak(blk, shattered, freedCrystal),
      onBumperHit: (blk) => this._handleBumperHit(blk),
      onSplitterCleave: (blk) => this._handleSplitterCleave(blk),
      onPortalWarp: (portal, crystal) => this._handlePortalWarp(portal, crystal),
      onChromaShift: (crystal) => this._handleChromaShift(crystal),
      onComboReset: () => {
        this.comboDustTierClaimed = 0;
        this.audio.setAmbientIntensity(1);
        this._syncHud();
      },
      onVictory: (summary) => this._handleVictory(summary),
      onDefeat: (summary) => this._handleDefeat(summary),
    });

    // State Machine: 'intro' | 'loading' | 'title' | 'playing' | 'paused' | 'gameover'
    this.liveClient = new LiveClient();
    this.liveClient.onConfigChanged = () => this._onLiveConfigUpdated();

    this.state = 'intro';
    this.activeSubScreen = null; // 'levels' | 'workshop' | 'stats' | 'achievements' | 'settings'
    this.currentLevelId = Math.min(
      this.liveClient.getTotalLevelsCount(),
      this.saveManager.data.highestUnlockedLevel || 1
    );
    this.selectedChapter = Math.ceil(this.currentLevelId / 5);

    this.gameRafId = null;
    this.accumulator = 0;
    this.hitstopTimer = 0;
    this.playtimeAccum = 0;
    this.chromaTargeting = false;
    this.slowMoState = { remaining: 0, duration: 0, factor: 1 };
    this.comboDustEarnedThisRun = 0;
    this.comboDustTierClaimed = 0;
    this.lastShatterPoint = { x: 450, y: 320 };
    this.finalCutState = {
      active: false,
      elapsed: 0,
      duration: 0.68,
      summary: null,
      x: 450,
      y: 320,
    };
    this.dragState = {
      active: false,
      pointerId: null,
      start: { x: 0, y: 0 },
      end: { x: 0, y: 0 },
      clipped: false,
      blockedAll: false,
      hitPoint: null,
      samples: [],
      ribbon: [],
    };

    this.authMode = 'login';
    this._usernameCheckTimer = null;
    this._sessionBootstrapPromise = null;
    this.confirmCallback = null;
    this.introTimers = [];
    this.deferredInstallPrompt = null;
    this.isIOSDevice = false;
    this.isStandalonePWA = false;

    this._initPreferences();
    this._bindDomEvents();
    this.adminStudio = new AdminStudio(this);
    this._initPWA();
    this._bindResizeObserver();
    this._bootSequence();
  }

  async _syncWithLiveServer() {
    await this.liveClient.fetchLiveConfig();
    const res = await this.liveClient.syncPlayer(this.saveManager);
    this._onLiveConfigUpdated();
    return res;
  }

  _onLiveConfigUpdated() {
    this._updateAccountBadge();
    if (this.state === 'title' && !this.activeSubScreen) {
      this._refreshTitleSummary();
    } else if (this.activeSubScreen === 'levels') {
      this._renderLevelsScreen();
    } else if (this.activeSubScreen === 'workshop') {
      this._renderWorkshopScreen();
    } else if (this.activeSubScreen === 'stats') {
      this._renderStatsScreen();
    } else if (this.state === 'playing') {
      this._syncPowerupHud();
    }
  }

  _initPreferences() {
    const s = this.saveManager.data.settings;
    setLanguage(s.language);
    applyDomTranslations();
    const equippedTheme = this.saveManager.data.workshop.equippedBlockTheme || 'crystal';
    this.audio.setTheme(equippedTheme);
    this.audio.setVolumes({
      masterVolume: s.masterVolume,
      sfxVolume: s.sfxVolume,
      musicVolume: s.musicVolume ?? 0.55,
      musicEnabled: s.musicEnabled !== false,
      muted: s.muted,
      ambientEnabled: s.ambientEnabled,
    });
    this.renderer.setPreferences({
      screenShake: s.screenShake,
      equippedTrailId: this.saveManager.data.workshop.equippedTrail,
      equippedFinishId: this.saveManager.data.workshop.equippedFinish,
      equippedBlockTheme: equippedTheme,
    });
    this.bgPhysics.setReduceMotion(s.reduceMotion);
    this.vfx.setReduceMotion(s.reduceMotion);
    this.vfx.setBlockTheme(equippedTheme);
    this._updateLangButtons();
    this._updateMuteIcons();
    this._updateMusicIcons();
    this._updateAccountBadge();
  }

  _bindDomEvents() {
    // Intro skip
    document.getElementById('btn-skip-intro').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._clearBootTimers();
      this._enterLoadingScreen(450);
    });

    // Language switchers on Title & Auth Gate
    document.getElementById('btn-lang-tr').addEventListener('click', () => this._switchLanguage('tr'));
    document.getElementById('btn-lang-en').addEventListener('click', () => this._switchLanguage('en'));
    document.getElementById('auth-lang-tr')?.addEventListener('click', () => this._switchLanguage('tr'));
    document.getElementById('auth-lang-en')?.addEventListener('click', () => this._switchLanguage('en'));

    // Auth Gate bindings
    this._bindAuthEvents();

    // Title account badge -> Account Settings
    document.getElementById('title-account-pill')?.addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openSubScreen('settings');
    });

    // Music toggles
    document.getElementById('btn-title-music')?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._toggleMusic();
    });
    document.getElementById('btn-hud-music')?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._toggleMusic();
    });

    // Mute toggles
    document.getElementById('btn-title-mute').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._toggleMute();
    });
    document.getElementById('btn-hud-mute').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._toggleMute();
    });

    // Start background crystal lo-fi music gracefully on first user interaction once past intro/loading
    const unlockMusicOnGesture = () => {
      const s = this.saveManager.data.settings;
      if (s.musicEnabled !== false && !s.muted && this.state !== 'intro' && this.state !== 'loading') {
        this.audio.startMusic?.();
      }
    };
    window.addEventListener('pointerdown', unlockMusicOnGesture);
    window.addEventListener('keydown', unlockMusicOnGesture);

    // Main Menu Primary & Secondary Actions
    document.getElementById('btn-play').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playMenuClick();
      const targetLevel = Math.min(
        this.liveClient.getTotalLevelsCount(),
        this.saveManager.data.highestUnlockedLevel || 1
      );
      this.startLevel(targetLevel);
    });

    document.getElementById('btn-levels').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openSubScreen('levels');
    });
    document.getElementById('btn-workshop').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openSubScreen('workshop');
    });
    document.getElementById('btn-stats').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openSubScreen('stats');
    });
    document.getElementById('btn-achievements').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openSubScreen('achievements');
    });
    document.getElementById('btn-settings').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openSubScreen('settings');
    });

    // Back buttons in sub-screens
    document.querySelectorAll('[data-back="title"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playMenuClick();
        this._openSubScreen(null);
      });
    });

    // Top HUD controls
    document.getElementById('btn-hud-pause').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playMenuClick();
      this.togglePause();
    });
    document.getElementById('btn-hud-restart').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playMenuClick();
      this.startLevel(this.currentLevelId);
    });

    // Power-ups Dock
    document.getElementById('btn-power-quake').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._usePowerQuake();
    });
    document.getElementById('btn-power-chroma').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._toggleChromaMode();
    });
    document.getElementById('btn-power-blade').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._usePowerExtraBlades();
    });
    document.getElementById('btn-cancel-chroma').addEventListener('click', () => {
      this._setChromaMode(false);
    });

    // Modals: Pause
    document.getElementById('btn-pause-resume').addEventListener('click', () => {
      this.audio.playMenuClick();
      this.togglePause(false);
    });
    document.getElementById('btn-pause-restart').addEventListener('click', () => {
      this.audio.playMenuClick();
      this.startLevel(this.currentLevelId);
    });
    document.getElementById('btn-pause-levels').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._exitToSubScreen('levels');
    });
    document.getElementById('btn-pause-menu').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._exitToTitle();
    });

    // Modals: Victory
    document.getElementById('btn-victory-next').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playMenuClick();
      const totalLvls = this.liveClient.getTotalLevelsCount();
      const nextId = this.currentLevelId < totalLvls ? this.currentLevelId + 1 : 1;
      this.startLevel(nextId);
    });
    document.getElementById('btn-victory-replay').addEventListener('click', () => {
      this.audio.playMenuClick();
      this.startLevel(this.currentLevelId);
    });
    document.getElementById('btn-victory-menu').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._exitToTitle();
    });

    // Modals: Defeat
    document.getElementById('btn-defeat-extra-blade').addEventListener('click', () => {
      this._useExtraBladesFromDefeat();
    });

    const defeatAdReviveBtn = document.getElementById('btn-defeat-ad-revive');
    if (defeatAdReviveBtn) {
      defeatAdReviveBtn.addEventListener('click', () => {
        this.audio.playMenuClick();
        this.adManager.showRewardedAd({
          placement: 'revive_blade',
          amount: 1,
          onSuccess: () => {
            this._hideAllModals();
            this._setState('playing');
            this.physics.addExtraBlades(1);
            this._syncHud();
            this._syncPowerupHud();
            if (!this.gameRafId) {
              this._startGameLoop();
            }
            this._showAchievementToast({
              kicker: t('ad_reward_kicker'),
              title: t('ad_revive_toast'),
            });
          }
        });
      });
    }

    const workshopWatchAdBtn = document.getElementById('btn-workshop-watch-ad');
    if (workshopWatchAdBtn) {
      workshopWatchAdBtn.addEventListener('click', () => {
        this.audio.playMenuClick();
        const adReward = this.liveClient.getAdRewardDust ? this.liveClient.getAdRewardDust() : 50;
        this.adManager.showRewardedAd({
          placement: 'free_dust',
          amount: adReward,
          onSuccess: () => {
            this.saveManager.addDust(adReward);
            this.audio.playDustPurchase();
            this._syncWithLiveServer();
            this._renderWorkshopScreen();
            this._refreshTitleSummary();
            this._showAchievementToast({
              kicker: t('ad_reward_kicker'),
              title: t('ad_dust_toast').replace('{amount}', String(adReward)),
            });
          }
        });
      });
    }

    document.getElementById('btn-defeat-retry').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playMenuClick();
      this.startLevel(this.currentLevelId);
    });
    document.getElementById('btn-defeat-menu').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._exitToTitle();
    });

    // Modal Confirm
    document.getElementById('btn-confirm-cancel').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._hideAllModals();
      this.confirmCallback = null;
    });
    document.getElementById('btn-confirm-ok').addEventListener('click', () => {
      this.audio.playMenuClick();
      const cb = this.confirmCallback;
      this._hideAllModals();
      this.confirmCallback = null;
      if (cb) cb();
    });

    // iOS Install modal close
    const iosCloseBtn = document.getElementById('btn-ios-install-close');
    if (iosCloseBtn) {
      iosCloseBtn.addEventListener('click', () => {
        this.audio.playMenuClick();
        this._hideAllModals();
      });
    }

    // Privacy Policy & Store Data Safety modal
    const footerPrivacyBtn = document.getElementById('btn-footer-privacy');
    if (footerPrivacyBtn) {
      footerPrivacyBtn.addEventListener('click', () => {
        this.audio.playMenuClick();
        this._showModal('modal-privacy');
      });
    }
    const privacyCloseBtn = document.getElementById('btn-privacy-close');
    if (privacyCloseBtn) {
      privacyCloseBtn.addEventListener('click', () => {
        this.audio.playMenuClick();
        this._hideAllModals();
      });
    }

    // Canvas Pointer Slicing & Chroma Targeting
    this._bindCanvasPointerEvents();

    // Keyboard Shortcuts & Focus Live Sync
    window.addEventListener('keydown', (e) => this._handleKeyDown(e));
    window.addEventListener('blur', () => this._clearInputState());
    window.addEventListener('focus', () => {
      if (!this.adminStudio?.isOpen && this.state !== 'playing') {
        this._syncWithLiveServer();
      }
    });
    window.addEventListener('online', () => {
      if (!this.adminStudio?.isOpen) {
        this._syncWithLiveServer();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._clearInputState();
    });
  }

  _bindCanvasPointerEvents() {
    const canvas = this.gameCanvas;

    const getWorldPt = (e) => this.renderer.screenToWorld(e.clientX, e.clientY);

    canvas.addEventListener('pointerdown', (e) => {
      if (this.state !== 'playing') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.audio.ensureContext();
      const pt = getWorldPt(e);

      if (this.chromaTargeting) {
        const hitCrystal = this.physics.findCrystalAtPoint(pt);
        if (hitCrystal) {
          const res = this.saveManager.buyAndConsumePowerup(
            'chroma',
            this.liveClient.getIngamePowerupCost()
          );
          if (!res.ok) {
            this._setChromaMode(false);
            return;
          }
          if (res.usedDust) {
            this.audio.playDustPurchase();
            this.particles.spawnPopup(
              hitCrystal.position.x,
              hitCrystal.position.y - 26,
              `-${res.cost} Dust`,
              '#FBBF24',
              ''
            );
          }
          this.physics.applyChromaShiftToCrystal(hitCrystal);
          this._setChromaMode(false);
          this._syncPowerupHud();
          this.achievements.evaluate();
        }
        return;
      }

      if (this.physics.bladesLeft <= 0) return;
      // Multi-touch protection: ignore secondary fingers while an active slice drag is in progress
      if (this.dragState.active && this.dragState.pointerId !== e.pointerId) return;

      try {
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        // Synthetic pointer events may not support capture
      }
      const nowMs = performance.now();
      this.dragState.active = true;
      this.dragState.pointerId = e.pointerId;
      this.dragState.start = pt;
      this.dragState.end = pt;
      this.dragState.clipped = false;
      this.dragState.blockedAll = false;
      this.dragState.hitPoint = null;
      this.dragState.samples = [{ x: pt.x, y: pt.y, t: nowMs }];
      this.dragState.ribbon = [{ x: pt.x, y: pt.y }];
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragState.active || this.state !== 'playing') return;
      if (e.pointerId !== this.dragState.pointerId) return;
      const rawEnd = getWorldPt(e);
      const nowMs = performance.now();
      const samples = this.dragState.samples;
      samples.push({ x: rawEnd.x, y: rawEnd.y, t: nowMs });
      while (samples.length > 2 && nowMs - samples[0].t > 140) {
        samples.shift();
      }
      if (samples.length > 8) {
        samples.splice(0, samples.length - 8);
      }

      const preview = this.physics.previewSlice(this.dragState.start, rawEnd);
      this.dragState.end = preview.end;
      this.dragState.clipped = preview.clipped;
      this.dragState.blockedAll = preview.blockedAll;
      this.dragState.hitPoint = preview.hit;

      const ribbon = this.dragState.ribbon;
      const lastRib = ribbon[ribbon.length - 1];
      if (!lastRib || Math.hypot(preview.end.x - lastRib.x, preview.end.y - lastRib.y) >= 4) {
        ribbon.push({ x: preview.end.x, y: preview.end.y });
        if (ribbon.length > 14) {
          ribbon.shift();
        }
      }
    });

    const finishDrag = (e) => {
      if (!this.dragState.active) return;
      if (e && e.pointerId !== undefined && this.dragState.pointerId !== null && e.pointerId !== this.dragState.pointerId) {
        return;
      }
      if (e && e.pointerId !== undefined) {
        try {
          canvas.releasePointerCapture?.(e.pointerId);
        } catch {
          // Ignore synthetic pointer release error
        }
      }
      const start = { ...this.dragState.start };
      const rawEnd = e ? getWorldPt(e) : { ...this.dragState.end };
      const nowMs = performance.now();
      const samples = this.dragState.samples;
      let swipeVelocity = null;
      if (samples && samples.length >= 1) {
        const anchor = samples[0];
        const dtSec = Math.max(0.016, (nowMs - anchor.t) / 1000);
        const vx = Math.max(-2200, Math.min(2200, (rawEnd.x - anchor.x) / dtSec));
        const vy = Math.max(-2200, Math.min(2200, (rawEnd.y - anchor.y) / dtSec));
        swipeVelocity = { vx, vy };
      }

      this._clearInputState();

      if (this.state !== 'playing') return;
      const dist = Math.hypot(rawEnd.x - start.x, rawEnd.y - start.y);
      if (dist >= 10) {
        this.physics.executeSlice(start, rawEnd, swipeVelocity);
      }
    };

    canvas.addEventListener('pointerup', finishDrag);
    canvas.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this.dragState.pointerId || this.dragState.pointerId === null) {
        this._clearInputState();
      }
    });
    canvas.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId === this.dragState.pointerId) {
        this._clearInputState();
      }
    });
    canvas.addEventListener('pointerleave', (e) => {
      if (!this.dragState.active || e.pointerId !== this.dragState.pointerId) return;
      let hasCapture = false;
      try {
        hasCapture = Boolean(canvas.hasPointerCapture?.(e.pointerId));
      } catch {
        hasCapture = false;
      }
      if (!hasCapture) {
        this._clearInputState();
      }
    });
  }

  _bindResizeObserver() {
    const resizeAll = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.bgPhysics.resize(w, h);
      this.renderer.resize(w, h);
    };

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(resizeAll);
      ro.observe(document.body);
    } else {
      window.addEventListener('resize', resizeAll);
    }
    resizeAll();
  }

  _handleKeyDown(e) {
    if (this.adminStudio?.isOpen) {
      return;
    }
    if (
      e.target &&
      (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')
    ) {
      return;
    }
    const modalBackdrop = document.getElementById('modal-backdrop');
    if (modalBackdrop && !modalBackdrop.classList.contains('hidden')) {
      const isVisible = (id) => {
        const el = document.getElementById(id);
        return Boolean(el && !el.classList.contains('hidden'));
      };
      if (e.key === 'Escape') {
        if (isVisible('modal-pause')) {
          e.preventDefault();
          this.togglePause(false);
        } else if (isVisible('modal-confirm')) {
          e.preventDefault();
          this._hideAllModals();
          this.confirmCallback = null;
        } else if (
          isVisible('modal-privacy') ||
          isVisible('modal-ios-install') ||
          isVisible('modal-admin-gate')
        ) {
          e.preventDefault();
          this._hideAllModals();
        } else if (isVisible('modal-ad-rewarded') && isVisible('btn-ad-modal-close')) {
          e.preventDefault();
          this.adManager._dismissAdModal(false);
        }
      } else if ((e.key === 'p' || e.key === 'P') && isVisible('modal-pause')) {
        e.preventDefault();
        this.togglePause(false);
      }
      return;
    }

    if (this.state === 'auth') {
      return;
    }

    if (this.state === 'title' && !this.activeSubScreen) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.audio.playMenuClick();
        const targetLevel = Math.min(
          this.liveClient.getTotalLevelsCount(),
          this.saveManager.data.highestUnlockedLevel || 1
        );
        this.startLevel(targetLevel);
      }
      return;
    }

    if (e.key === 'm' || e.key === 'M') {
      this._toggleMute();
      return;
    }

    if (this.state === 'playing') {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        this.togglePause(true);
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        this.startLevel(this.currentLevelId);
      } else if (e.key === '1') {
        this._usePowerQuake();
      } else if (e.key === '2') {
        this._toggleChromaMode();
      } else if (e.key === '3') {
        this._usePowerExtraBlades();
      }
    } else if (this.state === 'paused') {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        this.togglePause(false);
      }
    }
  }

  _clearInputState() {
    if (this.dragState.pointerId !== null && this.gameCanvas) {
      try {
        if (this.gameCanvas.hasPointerCapture?.(this.dragState.pointerId)) {
          this.gameCanvas.releasePointerCapture(this.dragState.pointerId);
        }
      } catch {
        // Ignore release failures on synthetic events
      }
    }
    this.dragState.active = false;
    this.dragState.pointerId = null;
    this.dragState.clipped = false;
    this.dragState.blockedAll = false;
    this.dragState.hitPoint = null;
    this.dragState.samples = [];
    this.dragState.ribbon = [];
  }

  // =========================================================================
  // BOOT & SCREEN TRANSITIONS
  // =========================================================================
  _clearBootTimers() {
    for (const id of this.introTimers) clearTimeout(id);
    this.introTimers = [];
  }

  _bootSequence() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      this._syncWithLiveServer();
      const reqLvl = Number(params.get('level'));
      const maxId = this.liveClient.getTotalLevelsCount();
      const startId = reqLvl >= 1 && reqLvl <= maxId ? reqLvl : 1;
      this.startLevel(startId);
      return;
    }

    // Begin live config + session hydration in parallel with intro/loading animation
    this._sessionBootstrapPromise = Promise.all([
      this.liveClient.fetchLiveConfig(),
      this.liveClient.restoreSession(this.saveManager),
    ]).catch(() => [null, { authenticated: false }]);

    this._setState('intro');
    // Attempt gentle intro chord on first interaction or immediately if allowed
    const tryAudioOnce = () => {
      this.audio.playStudioIntro();
      window.removeEventListener('pointerdown', tryAudioOnce);
    };
    window.addEventListener('pointerdown', tryAudioOnce, { once: true });

    this.introTimers.push(
      setTimeout(() => {
        this._enterLoadingScreen(1500);
      }, 1750)
    );
  }

  _enterLoadingScreen(durationMs = 1500) {
    this._setState('loading');
    const bar = document.getElementById('loading-bar-fill');
    const track = document.getElementById('loading-progressbar');
    const start = performance.now();

    const stepBar = (now) => {
      if (this.state !== 'loading') return;
      const p = Math.min(1, (now - start) / durationMs);
      const pct = Math.round(p * 100);
      bar.style.width = `${pct}%`;
      track.setAttribute('aria-valuenow', String(pct));
      if (p < 1) {
        requestAnimationFrame(stepBar);
      } else {
        this._finishLoadingAndRoute();
      }
    };
    requestAnimationFrame(stepBar);
  }

  async _finishLoadingAndRoute() {
    let authRes = null;
    if (this._sessionBootstrapPromise) {
      const results = await this._sessionBootstrapPromise;
      authRes = results?.[1] || null;
      this._sessionBootstrapPromise = null;
    } else {
      await this.liveClient.fetchLiveConfig();
      authRes = await this.liveClient.restoreSession(this.saveManager);
    }

    if (authRes?.authenticated) {
      this._initPreferences();
      this._enterTitleScreen();
    } else {
      this._enterAuthScreen('login');
    }
  }

  _routeAfterAdminClose() {
    if (this.liveClient.hasSessionToken() && this.saveManager.data.account?.username) {
      this._enterTitleScreen();
    } else {
      this._enterAuthScreen('login');
    }
  }

  _bindAuthEvents() {
    const tabLogin = document.getElementById('tab-auth-login');
    const tabRegister = document.getElementById('tab-auth-register');
    const form = document.getElementById('form-auth');
    const userInput = document.getElementById('input-auth-username');
    const pwInput = document.getElementById('input-auth-password');
    const confirmInput = document.getElementById('input-auth-password-confirm');
    const togglePwBtn = document.getElementById('btn-auth-toggle-pw');
    const errorEl = document.getElementById('auth-error');
    const statusEl = document.getElementById('auth-username-status');
    const submitBtn = document.getElementById('btn-auth-submit');

    tabLogin?.addEventListener('click', () => {
      this.audio.playMenuClick();
      this._setAuthMode('login');
    });

    tabRegister?.addEventListener('click', () => {
      this.audio.playMenuClick();
      this._setAuthMode('register');
    });

    togglePwBtn?.addEventListener('click', () => {
      const nextType = pwInput?.type === 'password' ? 'text' : 'password';
      if (pwInput) pwInput.type = nextType;
      if (confirmInput) confirmInput.type = nextType;
    });

    const triggerUsernameCheck = () => {
      clearTimeout(this._usernameCheckTimer);
      if (!userInput || !statusEl) return;
      const raw = userInput.value.trim();
      if (this.authMode !== 'register' || !raw) {
        statusEl.textContent = '';
        statusEl.className = 'auth-field-hint';
        return;
      }
      if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(raw)) {
        statusEl.textContent = t('auth_invalid_user');
        statusEl.className = 'auth-field-hint bad';
        return;
      }
      statusEl.textContent = t('auth_checking');
      statusEl.className = 'auth-field-hint';
      const checkedVal = raw.toLowerCase();
      this._usernameCheckTimer = setTimeout(async () => {
        const res = await this.liveClient.checkUsername(checkedVal);
        if (this.authMode !== 'register' || userInput.value.trim().toLowerCase() !== checkedVal) {
          return;
        }
        if (res?.valid && res?.available) {
          statusEl.textContent = t('auth_available');
          statusEl.className = 'auth-field-hint ok';
        } else {
          statusEl.textContent = res?.valid ? t('auth_taken') : t('auth_invalid_user');
          statusEl.className = 'auth-field-hint bad';
        }
      }, 220);
    };

    userInput?.addEventListener('input', () => {
      errorEl?.classList.add('hidden');
      triggerUsernameCheck();
    });

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!userInput || !pwInput || !errorEl || !submitBtn) return;

      const username = userInput.value.trim();
      const password = pwInput.value;
      const confirmPw = confirmInput ? confirmInput.value : '';

      const showErr = (msg) => {
        errorEl.textContent = msg;
        errorEl.classList.remove('hidden');
      };

      errorEl.classList.add('hidden');

      if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username)) {
        showErr(t('auth_invalid_user'));
        userInput.focus();
        return;
      }
      if (password.length < 4) {
        showErr(t('auth_pw_short'));
        pwInput.focus();
        return;
      }
      if (this.authMode === 'register' && password !== confirmPw) {
        showErr(t('auth_pw_mismatch'));
        confirmInput?.focus();
        return;
      }

      submitBtn.disabled = true;
      try {
        if (this.authMode === 'register') {
          await this.liveClient.registerAccount(username, password, this.saveManager);
        } else {
          await this.liveClient.loginAccount(username, password, this.saveManager);
        }
        pwInput.value = '';
        if (confirmInput) confirmInput.value = '';
        this._initPreferences();
        this.audio.playCrystalShatter?.(3, 'amber');
        if (this.saveManager.data.settings.musicEnabled !== false && !this.saveManager.data.settings.muted) {
          this.audio.startMusic?.();
        }
        this._enterTitleScreen();
      } catch (err) {
        showErr(err?.message || 'Giriş yapılamadı.');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  _setAuthMode(mode) {
    const isReg = mode === 'register';
    this.authMode = isReg ? 'register' : 'login';

    const tabLogin = document.getElementById('tab-auth-login');
    const tabRegister = document.getElementById('tab-auth-register');
    const confirmWrap = document.getElementById('auth-confirm-wrap');
    const pwInput = document.getElementById('input-auth-password');
    const submitText = document.getElementById('btn-auth-submit-text');
    const errorEl = document.getElementById('auth-error');
    const statusEl = document.getElementById('auth-username-status');
    const userInput = document.getElementById('input-auth-username');

    tabLogin?.classList.toggle('active', !isReg);
    tabLogin?.setAttribute('aria-selected', String(!isReg));
    tabRegister?.classList.toggle('active', isReg);
    tabRegister?.setAttribute('aria-selected', String(isReg));
    confirmWrap?.classList.toggle('hidden', !isReg);
    if (pwInput) {
      pwInput.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    }
    if (submitText) {
      submitText.textContent = t(isReg ? 'auth_register_btn' : 'auth_login_btn');
    }
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('hidden');
    }
    if (!isReg && statusEl) {
      statusEl.textContent = '';
      statusEl.className = 'auth-field-hint';
    } else if (isReg && userInput && userInput.value.trim()) {
      userInput.dispatchEvent(new Event('input'));
    }
  }

  _enterAuthScreen(mode = 'login') {
    this._stopGameLoop();
    this._hideAllModals();
    this.tutorial.hide();
    this.bgPhysics.stop();
    this.activeSubScreen = null;
    this._setState('auth');
    this._setAuthMode(mode);
    this._updateLangButtons();
    const pwInput = document.getElementById('input-auth-password');
    const confirmInput = document.getElementById('input-auth-password-confirm');
    if (pwInput) pwInput.value = '';
    if (confirmInput) confirmInput.value = '';
  }

  _enterTitleScreen() {
    this._stopGameLoop();
    this._hideAllModals();
    this.tutorial.hide();
    this.activeSubScreen = null;
    this._setState('title');
    this._refreshTitleSummary();
    this._updateAccountBadge();
    this.bgPhysics.start();
    if (this.saveManager.data.settings.musicEnabled !== false && !this.saveManager.data.settings.muted) {
      this.audio.startMusic?.();
    }
  }

  _openSubScreen(name) {
    this.activeSubScreen = name;
    document.querySelectorAll('.screen--panel').forEach((el) => el.classList.remove('active'));
    const titleScreen = document.getElementById('screen-title');

    if (!name) {
      titleScreen.classList.add('active');
      this.bgPhysics.start();
      this._refreshTitleSummary();
      this._updateAccountBadge();
      return;
    }

    titleScreen.classList.remove('active');
    this.bgPhysics.stop();
    const target = document.getElementById(`screen-${name}`);
    if (target) target.classList.add('active');

    if (name === 'levels') {
      this._renderLevelsScreen();
      this._syncWithLiveServer();
    } else if (name === 'workshop') {
      this._renderWorkshopScreen();
      this._syncWithLiveServer();
    } else if (name === 'stats') this._renderStatsScreen();
    else if (name === 'achievements') this._renderAchievementsScreen();
    else if (name === 'settings') this._renderSettingsScreen();
  }

  _setState(nextState) {
    this.state = nextState;
    document.body.dataset.state = nextState;

    const map = {
      intro: 'screen-intro',
      loading: 'screen-loading',
      auth: 'screen-auth',
      title: 'screen-title',
      playing: 'screen-game',
      paused: 'screen-game',
      gameover: 'screen-game',
    };

    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const targetId = map[nextState];
    if (targetId) {
      document.getElementById(targetId).classList.add('active');
    }
  }

  _refreshTitleSummary() {
    const completed = this.saveManager.getCompletedLevelsCount();
    const stars = this.saveManager.getTotalStars();
    const dust = this.saveManager.data.prismDust;
    const totalLvls = this.liveClient.getTotalLevelsCount();
    const maxStars = this.liveClient.getMaxStars();
    document.getElementById('summary-levels').textContent = `${completed} / ${totalLvls}`;
    document.getElementById('summary-stars').textContent = `${stars} / ${maxStars} ★`;
    document.getElementById('summary-dust').textContent = `${dust} Dust`;
    this._updateAccountBadge();
  }

  // =========================================================================
  // GAMEPLAY START & SIMULATION LOOP
  // =========================================================================
  startLevel(levelId) {
    this._clearBootTimers();
    this.bgPhysics.stop();
    this._hideAllModals();
    this._setChromaMode(false);
    this._clearInputState();

    const lvl = this.liveClient.getLevelById(levelId);
    this.currentLevelId = lvl.id;
    this.particles.clear();
    this.vfx.clear();
    this.renderer.clear();
    this.finalCutState.active = false;
    document.getElementById('final-cut-banner').classList.add('hidden');
    this.physics.loadLevel(lvl);
    this.hitstopTimer = 0;
    this.accumulator = 0;
    this.slowMoState = { remaining: 0, duration: 0, factor: 1 };
    this.comboDustEarnedThisRun = 0;
    this.comboDustTierClaimed = 0;
    this.audio.setAmbientIntensity(1);

    this._setState('playing');
    if (this.saveManager.data.settings.musicEnabled !== false && !this.saveManager.data.settings.muted) {
      this.audio.startMusic?.();
    }
    this.renderer.resize(window.innerWidth, window.innerHeight);
    this._syncHud();
    this._syncPowerupHud();
    this.tutorial.showForLevel(lvl);

    this._startGameLoop();
  }

  _triggerComboSlowMo(factor = 0.44, duration = 0.42) {
    if (this.saveManager.data.settings.reduceMotion || this.finalCutState.active) return;
    this.slowMoState = {
      remaining: Math.max(this.slowMoState.remaining, duration),
      duration: Math.max(this.slowMoState.duration, duration),
      factor: Math.min(this.slowMoState.remaining > 0 ? this.slowMoState.factor : 1, factor),
    };
  }

  _startGameLoop() {
    this._stopGameLoop();
    let lastTime = performance.now();
    const FIXED_STEP_MS = 1000 / 60;

    const loop = (now) => {
      if (this.state !== 'playing' && this.state !== 'paused' && this.state !== 'gameover') {
        return;
      }

      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const baseSimSpeed = this.liveClient.getGameSpeed();
      let simDt = rawDt * baseSimSpeed;

      if (this.finalCutState.active) {
        this.slowMoState.remaining = 0;
        this.vfx.setComboSlowMo(false, 0, this.physics.combo);
        this.finalCutState.elapsed += rawDt;
        const progress = Math.min(1, this.finalCutState.elapsed / this.finalCutState.duration);
        this.vfx.setFinalCut(true, this.finalCutState.x, this.finalCutState.y, progress);
        simDt = rawDt * 0.22;

        // Gentle slow-motion physics glide
        this.accumulator += simDt * 1000;
        let steps = 0;
        while (this.accumulator >= FIXED_STEP_MS && steps < 2) {
          this.physics.step(FIXED_STEP_MS, { visualGlide: true });
          this.accumulator -= FIXED_STEP_MS;
          steps++;
        }

        if (this.finalCutState.elapsed >= this.finalCutState.duration) {
          const summary = this.finalCutState.summary;
          this.finalCutState.active = false;
          this.vfx.setFinalCut(false);
          document.getElementById('final-cut-banner').classList.add('hidden');
          this._presentVictoryModal(summary);
        }
      } else if (this.state === 'playing') {
        this.playtimeAccum += rawDt;
        if (this.playtimeAccum >= 5) {
          this.saveManager.data.stats.playTimeSec += Math.floor(this.playtimeAccum);
          this.playtimeAccum %= 1;
          this.saveManager.save();
        }

        if (this.slowMoState.remaining > 0) {
          this.slowMoState.remaining = Math.max(0, this.slowMoState.remaining - rawDt);
          const timeScale = this.slowMoState.remaining > 0 ? this.slowMoState.factor : 1;
          simDt = rawDt * baseSimSpeed * timeScale;
          const intensity =
            this.slowMoState.duration > 0
              ? Math.min(1, this.slowMoState.remaining / this.slowMoState.duration)
              : 0;
          this.vfx.setComboSlowMo(this.slowMoState.remaining > 0, intensity, this.physics.combo);
        } else {
          this.vfx.setComboSlowMo(false, 0, this.physics.combo);
        }

        if (this.hitstopTimer > 0) {
          this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
        } else {
          this.accumulator += simDt * 1000;
          let steps = 0;
          while (this.accumulator >= FIXED_STEP_MS && steps < 4) {
            this.physics.step(FIXED_STEP_MS);
            this.accumulator -= FIXED_STEP_MS;
            steps++;
          }
        }

        const comboBar = document.getElementById('hud-combo-bar');
        if (comboBar) {
          const ratio =
            this.physics.combo > 1
              ? Math.max(
                  0,
                  Math.min(1, (this.physics.comboExpiresAt - this.physics.simTimeMs) / COMBO_WINDOW_MS)
                )
              : 0;
          comboBar.style.transform = `scaleX(${ratio.toFixed(3)})`;
        }
      }

      this.particles.update(simDt);
      this.vfx.update(simDt, this.physics);
      this.renderer.update(simDt);
      this.renderer.render(this.physics, this.dragState);

      this.gameRafId = requestAnimationFrame(loop);
    };

    this.gameRafId = requestAnimationFrame(loop);
  }

  _stopGameLoop() {
    if (this.gameRafId) {
      cancelAnimationFrame(this.gameRafId);
      this.gameRafId = null;
    }
  }

  togglePause(forcePause = null) {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    const shouldPause = forcePause !== null ? forcePause : this.state === 'playing';

    if (shouldPause) {
      this._clearInputState();
      this._setState('paused');
      const lvl = this.physics.level;
      const lang = getLanguage();
      document.getElementById('pause-level-label').textContent = `${t('chapter_prefix')} ${lvl.id} — ${
        lang === 'en' ? lvl.nameEn : lvl.nameTr
      }`;
      this._showModal('modal-pause');
    } else {
      this._hideAllModals();
      this._setState('playing');
    }
  }

  _exitToTitle() {
    this._enterTitleScreen();
  }

  _exitToSubScreen(name) {
    this._stopGameLoop();
    this._hideAllModals();
    this.tutorial.hide();
    this._setState('title');
    this._openSubScreen(name);
  }

  // =========================================================================
  // PHYSICS EVENT CALLBACKS & JUICE
  // =========================================================================
  _handleSliceSuccess({ cutA, cutEnd, slicedCount, perfectHalveCount = 0, airSlicedCount = 0, cutColors = [], bonus = null }) {
    const trail =
      WORKSHOP_TRAILS.find((tr) => tr.id === this.saveManager.data.workshop.equippedTrail) ||
      WORKSHOP_TRAILS[0];
    const isFruitTheme = this.saveManager.data.workshop.equippedBlockTheme === 'fruit_edition';
    this.renderer.flashSlash(cutA, cutEnd);
    this.particles.spawnSliceSparks(cutA.x, cutA.y, cutEnd.x, cutEnd.y, trail.color, 14);

    if (isFruitTheme) {
      const juiceColors = cutColors.length > 0 ? cutColors : ['ruby'];
      for (const colKey of juiceColors) {
        this.vfx.spawnFruitSliceJuice(cutA.x, cutA.y, cutEnd.x, cutEnd.y, colKey);
      }
    }

    this.vfx.triggerGridPulse(
      (cutA.x + cutEnd.x) * 0.5,
      (cutA.y + cutEnd.y) * 0.5,
      trail.color,
      215
    );
    this.audio.playSlice(slicedCount, cutColors);
    this._triggerHaptic(12);

    if (airSlicedCount > 0) {
      this.audio.playAirSlice();
    }

    // Perfect Halve (50/50 balance) Precision Cut Reward
    if (perfectHalveCount > 0) {
      const mx = (cutA.x + cutEnd.x) * 0.5;
      const my = (cutA.y + cutEnd.y) * 0.5;
      const dustReward = perfectHalveCount * 5;
      this.saveManager.addDust(dustReward);
      const perfectSub = getLanguage() === 'en' ? '★ PERFECT HALVE' : '★ MÜKEMMEL DİLİM';
      this.particles.spawnPopup(mx, my - 34, `+${dustReward} DUST`, '#FCD34D', perfectSub);
      this.particles.spawnSparkleShower(mx, my, '#F59E0B', 20);
      this.audio.playDustPurchase();
    }

    if (bonus && bonus.bonusPoints > 0) {
      const mx = (cutA.x + cutEnd.x) * 0.5;
      const my = (cutA.y + cutEnd.y) * 0.5;
      const label = bonus.labels.map((k) => t(k)).join(' · ');
      this.particles.spawnPopup(mx, my - 18, `+${bonus.bonusPoints}`, '#FDE68A', label);
      if (bonus.labels.includes('multi_cleave') || bonus.labels.includes('resonance_pulse')) {
        this._triggerComboSlowMo(0.48, 0.34);
      }
    }

    this.saveManager.data.stats.totalSlices += 1;
    this.saveManager.save();
    this._syncHud(Boolean(bonus && bonus.comboBoost > 0));
    if (perfectHalveCount > 0) {
      this._syncPowerupHud();
    }
    this.achievements.evaluate();
  }

  _handleSteelBlock(hitPt) {
    if (hitPt) {
      this.particles.spawnBurst(hitPt.x, hitPt.y, '#FB7185', 8, 0.55);
    }
    this.audio.playSteelClang();
    this._triggerHaptic(24);
    this.renderer.addTrauma(0.18);
  }

  _handleCrystalShatter({ x, y, color, combo, points }) {
    const palette = CRYSTAL_COLORS[color] || CRYSTAL_COLORS.amber;
    const isFruitTheme = this.saveManager.data.workshop.equippedBlockTheme === 'fruit_edition';
    const fruitPalette = FRUIT_THEME_PALETTES[color] || FRUIT_THEME_PALETTES.amber;
    const burstColor = isFruitTheme ? fruitPalette.juiceColor : palette.particle;
    const pulseColor = isFruitTheme ? fruitPalette.juiceHighlight : palette.glow;

    const tier = getComboTier(combo);
    if (tier.dustBonus > this.comboDustTierClaimed) {
      const gained = tier.dustBonus - this.comboDustTierClaimed;
      this.comboDustTierClaimed = tier.dustBonus;
      this.comboDustEarnedThisRun += gained;
    }

    let comboLabel = combo > 1 ? `COMBO x${combo}` : '';
    if (tier.id === 'prism') comboLabel = `${t('prism_combo')} x${combo}`;
    else if (tier.id === 'super') comboLabel = `${t('super_combo')} x${combo}`;
    else if (tier.id === 'chain') comboLabel = `${t('chain_combo')} x${combo}`;

    this.lastShatterPoint = { x, y };
    this.particles.spawnBurst(x, y, burstColor, isFruitTheme ? 18 : 24, 1.08);
    this.particles.spawnShockwave(x, y, pulseColor, 130 + combo * 12, 4);
    this.particles.spawnPopup(
      x,
      y - 12,
      `+${points}`,
      isFruitTheme ? fruitPalette.juiceHighlight : palette.particle,
      comboLabel
    );

    if (isFruitTheme) {
      this.vfx.spawnFruitJuiceSplash(x, y, color, Math.min(1.45, 0.92 + combo * 0.14));
    }

    this.vfx.triggerGridPulse(x, y, pulseColor, 260 + combo * 18);
    if (combo >= 2) {
      this.vfx.triggerEdgeShockwave(burstColor, Math.min(1, 0.42 + combo * 0.12));
    }
    if (combo >= 3) {
      this._triggerComboSlowMo(combo >= 6 ? 0.4 : 0.46, combo >= 6 ? 0.48 : 0.36);
    }

    this.audio.playCrystalShatter(combo, color);
    this._triggerHaptic(combo >= 2 ? [14, 22, 18] : 16);
    this.audio.setAmbientIntensity(combo);
    this.renderer.addTrauma(Math.min(0.68, 0.25 + combo * 0.06));
    this.hitstopTimer = combo >= 2 ? 0.042 : 0.025;

    this.saveManager.data.stats.crystalsShattered += 2;
    if (combo > this.saveManager.data.stats.highestCombo) {
      this.saveManager.data.stats.highestCombo = combo;
    }
    this.saveManager.save();
    this._syncHud(true);
    this.achievements.evaluate();
  }

  _handleResonancePulse({ x, y }) {
    this.particles.spawnShockwave(x, y, '#FCD34D', 195, 3.5);
    this.particles.spawnBurst(x, y, '#FEF3C7', 16, 0.9);
    this.vfx.triggerGridPulse(x, y, '#FCD34D', 310);
    this.vfx.triggerEdgeShockwave('#FBBF24', 0.78);
    this.audio.playResonancePulse();
    this.renderer.addTrauma(0.28);
    this._triggerComboSlowMo(0.48, 0.32);
  }

  _handleCornerBounce({ x, y, speed, color }) {
    const isFruitTheme = this.saveManager.data.workshop.equippedBlockTheme === 'fruit_edition';
    const palette = CRYSTAL_COLORS[color] || CRYSTAL_COLORS.amber;
    if (isFruitTheme) {
      const fruitPalette = FRUIT_THEME_PALETTES[color] || FRUIT_THEME_PALETTES.amber;
      this.particles.spawnBurst(x, y, fruitPalette.juiceHighlight, 4, 0.35);
      if (speed >= 2.4) {
        this.vfx.spawnFruitJuiceSplash(x, y, color, 0.36);
      }
    } else {
      this.particles.spawnBurst(x, y, palette.particle, 5, 0.42);
    }
    this.audio.playCrystalClink(speed);
  }

  _handleIceBreak(blk, shattered, freedCrystal = false) {
    this.particles.spawnBurst(
      blk.position.x,
      blk.position.y,
      '#BAE6FD',
      shattered ? 20 : 9,
      shattered ? 0.9 : 0.45
    );
    if (shattered) {
      this.particles.spawnShockwave(blk.position.x, blk.position.y, '#7DD3FC', 90, 2.5);
      if (freedCrystal) {
        this.particles.spawnPopup(
          blk.position.x,
          blk.position.y - 14,
          t('crystal_freed'),
          '#FB7185',
          ''
        );
      }
      this.saveManager.data.stats.iceBroken += 1;
      this.saveManager.save();
      this.achievements.evaluate();
    } else {
      this.particles.spawnPopup(
        blk.position.x,
        blk.position.y - 12,
        t('ice_cracked'),
        '#E0F2FE',
        ''
      );
    }
    this.audio.playIceBreak(shattered);
    this.renderer.addTrauma(shattered ? 0.25 : 0.12);
    this._syncHud();
  }

  _handleBumperHit(blk) {
    this.particles.spawnShockwave(blk.position.x, blk.position.y, '#FBBF24', 65, 2.5);
    this.audio.playBumper();
    this.renderer.addTrauma(0.14);
  }

  _handleSplitterCleave(blk) {
    this.particles.spawnBurst(blk.position.x, blk.position.y - 10, '#FDE68A', 12, 0.75);
    this.audio.playSlice(2);
  }

  _handlePortalWarp(portal, crystal) {
    this.particles.spawnShockwave(portal.position.x, portal.position.y, portal.prisma.color, 55, 2);
    this.particles.spawnShockwave(
      portal.prisma.targetX,
      portal.prisma.targetY,
      portal.prisma.color,
      65,
      2.5
    );
    this.particles.spawnBurst(crystal.position.x, crystal.position.y, portal.prisma.color, 10, 0.7);
    this.audio.playPortalWarp();
    this.saveManager.data.stats.portalWarps += 1;
    this.saveManager.save();
    this.achievements.evaluate();
  }

  _handleChromaShift(crystal) {
    const col = CRYSTAL_COLORS[crystal.prisma.color] || CRYSTAL_COLORS.cyan;
    this.particles.spawnShockwave(crystal.position.x, crystal.position.y, col.glow, 75, 2.5);
    this.particles.spawnBurst(crystal.position.x, crystal.position.y, col.particle, 12, 0.65);
    this.audio.playCrystalShatter(3);
  }

  _handleVictory(summary) {
    this._setState('gameover');
    this.tutorial.hide();
    this._setChromaMode(false);
    this.audio.setAmbientIntensity(1);

    const reward = this.saveManager.recordLevelClear(
      this.currentLevelId,
      summary.score,
      summary.stars,
      {
        isOneSliceMaster: Boolean(summary.isOneSliceMaster),
        comboBonusDust: this.comboDustEarnedThisRun,
        maxLevels: this.liveClient.getTotalLevelsCount(),
      }
    );
    this.achievements.evaluate();
    this._pendingVictoryReward = reward;
    this.liveClient.syncPlayer(this.saveManager);

    const reduceMotion = this.saveManager.data.settings.reduceMotion;
    this.finalCutState = {
      active: true,
      elapsed: 0,
      duration: reduceMotion ? 0.16 : 0.68,
      summary,
      x: this.lastShatterPoint.x,
      y: this.lastShatterPoint.y,
    };

    this.vfx.triggerEdgeShockwave('#FBBF24', 1.0);
    this.vfx.triggerGridPulse(this.lastShatterPoint.x, this.lastShatterPoint.y, '#FBBF24', 360);
    this.audio.playFinalCut();
    document.getElementById('final-cut-banner').classList.remove('hidden');
  }

  _presentVictoryModal(summary) {
    this.audio.playVictory();
    if (summary.isOneSliceMaster) {
      this.audio.playOneSliceMaster();
    }
    const reward = this._pendingVictoryReward || { dustEarned: 0 };
    const lvl = this.physics.level;
    const lang = getLanguage();
    document.getElementById('victory-level-name').textContent = `${t('chapter_prefix')} ${lvl.id} · ${
      lang === 'en' ? lvl.nameEn : lvl.nameTr
    }`;
    document.getElementById('victory-score').textContent = String(summary.score);
    document.getElementById('victory-combo').textContent = `x${summary.maxCombo}`;
    document.getElementById('victory-dust').textContent = `+${reward.dustEarned}`;

    const masteryBanner = document.getElementById('victory-mastery-banner');
    if (masteryBanner) {
      masteryBanner.classList.toggle('hidden', !summary.isOneSliceMaster);
    }

    const starsWrap = document.getElementById('victory-stars');
    starsWrap.querySelectorAll('.v-star').forEach((el) => {
      const idx = Number(el.dataset.star);
      el.classList.toggle('earned', idx <= summary.stars);
    });

    const nextBtn = document.getElementById('btn-victory-next');
    nextBtn.textContent =
      this.currentLevelId < this.liveClient.getTotalLevelsCount() ? t('next_level') : t('replay');

    this.renderer.render(this.physics, this.dragState);
    this._stopGameLoop();
    this._showModal('modal-victory');
  }

  _handleDefeat(summary) {
    this._setState('gameover');
    this.tutorial.hide();
    this._setChromaMode(false);
    this.audio.setAmbientIntensity(1);
    this.audio.playDefeat();
    this.renderer.render(this.physics, this.dragState);
    this._stopGameLoop();

    document.getElementById('defeat-score').textContent = String(summary.score);
    document.getElementById('defeat-progress').textContent = `${summary.remainingCrystals}`;

    const extraBtn = document.getElementById('btn-defeat-extra-blade');
    const hasFree = this.saveManager.data.powerups.blade > 0;
    const ingameCost = this.liveClient.getIngamePowerupCost();
    const canBuy = this.saveManager.data.prismDust >= ingameCost;
    if (hasFree) {
      extraBtn.textContent = t('use_extra_blade');
      extraBtn.classList.remove('hidden');
    } else if (canBuy) {
      extraBtn.textContent = `+2 ${t('power_blade')} (${ingameCost} Dust)`;
      extraBtn.classList.remove('hidden');
    } else {
      extraBtn.classList.add('hidden');
    }

    const defeatAdLabel = document.getElementById('btn-defeat-ad-revive-label');
    if (defeatAdLabel) {
      defeatAdLabel.textContent = t('ad_revive_btn');
    }

    this._showModal('modal-defeat');
  }

  // =========================================================================
  // POWER-UPS & IN-GAME DUST ECONOMY
  // =========================================================================
  _usePowerQuake() {
    if (this.state !== 'playing') return;
    const res = this.saveManager.buyAndConsumePowerup(
      'quake',
      this.liveClient.getIngamePowerupCost()
    );
    if (!res.ok) return;

    if (res.usedDust) {
      this.audio.playDustPurchase();
      this.particles.spawnPopup(450, 460, `-${res.cost} Dust`, '#FBBF24', '');
    }

    this.physics.triggerQuake();
    this.audio.playQuake();
    this.vfx.triggerEdgeShockwave('#F59E0B', 0.72);
    this.renderer.addTrauma(0.72);
    this._syncPowerupHud();
    this.achievements.evaluate();
  }

  _toggleChromaMode() {
    if (this.state !== 'playing') return;
    const hasFree = this.saveManager.data.powerups.chroma > 0;
    const canBuy = this.saveManager.data.prismDust >= this.liveClient.getIngamePowerupCost();
    if (!this.chromaTargeting && !hasFree && !canBuy) return;
    this._setChromaMode(!this.chromaTargeting);
  }

  _setChromaMode(enabled) {
    this.chromaTargeting = enabled;
    document.getElementById('btn-power-chroma').classList.toggle('active-mode', enabled);
    document.getElementById('chroma-mode-banner').classList.toggle('hidden', !enabled);
  }

  _usePowerExtraBlades() {
    if (this.state !== 'playing') return;
    const res = this.saveManager.buyAndConsumePowerup(
      'blade',
      this.liveClient.getIngamePowerupCost()
    );
    if (!res.ok) return;

    if (res.usedDust) {
      this.audio.playDustPurchase();
      this.particles.spawnPopup(450, 420, `-${res.cost} Dust`, '#FBBF24', '');
    } else {
      this.audio.playMenuClick();
    }

    this.physics.addExtraBlades(2);
    this._syncHud();
    this._syncPowerupHud();
    this.achievements.evaluate();
  }

  _useExtraBladesFromDefeat() {
    const res = this.saveManager.buyAndConsumePowerup(
      'blade',
      this.liveClient.getIngamePowerupCost()
    );
    if (!res.ok) return;

    this._hideAllModals();
    this._setState('playing');
    this.physics.addExtraBlades(2);
    if (!this.gameRafId) {
      this._startGameLoop();
    }
    if (res.usedDust) {
      this.audio.playDustPurchase();
    } else {
      this.audio.playMenuClick();
    }
    this._syncHud();
    this._syncPowerupHud();
  }

  // =========================================================================
  // HUD UPDATES
  // =========================================================================
  _syncHud(comboBumped = false) {
    const lvl = this.physics.level;
    if (!lvl) return;
    const lang = getLanguage();
    document.getElementById('hud-chapter-label').textContent = `${t('chapter_prefix')} ${lvl.id}`;
    document.getElementById('hud-level-name').textContent =
      lang === 'en' ? lvl.nameEn : lvl.nameTr;

    document.getElementById('hud-blades-left').textContent = String(this.physics.bladesLeft);
    document.getElementById('hud-score').textContent = String(this.physics.score);
    document.getElementById('hud-combo').textContent = `x${this.physics.combo}`;
    document.getElementById('hud-crystals-remaining').textContent = `${this.physics.getRemainingTargetCount()}`;

    const comboBox = document.getElementById('hud-combo-box');
    if (comboBox) {
      comboBox.classList.toggle('combo-hot', this.physics.combo >= 3);
      if (comboBumped && this.physics.combo > 1) {
        comboBox.classList.remove('combo-bump');
        void comboBox.offsetWidth;
        comboBox.classList.add('combo-bump');
      }
    }
    const comboBar = document.getElementById('hud-combo-bar');
    if (comboBar && this.physics.combo <= 1) {
      comboBar.style.transform = 'scaleX(0)';
    }

    const maxScore = lvl.starScores[2] || 500;
    const pct = Math.min(100, Math.round((this.physics.score / maxScore) * 100));
    document.getElementById('hud-star-fill').style.width = `${pct}%`;

    const s1 = lvl.starScores[0];
    const s2 = lvl.starScores[1];
    const s3 = lvl.starScores[2];
    document.getElementById('star-marker-1').classList.toggle('lit', this.physics.score >= s1);
    document.getElementById('star-marker-2').classList.toggle('lit', this.physics.score >= s2);
    document.getElementById('star-marker-3').classList.toggle('lit', this.physics.score >= s3);
  }

  _syncPowerupHud() {
    const save = this.saveManager.data;
    const p = save.powerups;
    const dust = save.prismDust;
    const dustBalanceEl = document.getElementById('dock-dust-balance');
    if (dustBalanceEl) {
      dustBalanceEl.textContent = String(dust);
    }

    const specs = [
      { key: 'quake', btnId: 'btn-power-quake', countId: 'count-power-quake' },
      { key: 'chroma', btnId: 'btn-power-chroma', countId: 'count-power-chroma' },
      { key: 'blade', btnId: 'btn-power-blade', countId: 'count-power-blade' },
    ];

    const ingameCost = this.liveClient.getIngamePowerupCost();
    for (const sp of specs) {
      const count = p[sp.key] || 0;
      const btn = document.getElementById(sp.btnId);
      const countEl = document.getElementById(sp.countId);
      if (count > 0) {
        countEl.textContent = `×${count}`;
        btn.classList.remove('buy-dust');
        btn.disabled = false;
      } else {
        countEl.textContent = `${ingameCost} Dust`;
        btn.classList.add('buy-dust');
        btn.disabled = dust < ingameCost;
      }
    }
  }

  // =========================================================================
  // SUB-SCREENS RENDERERS
  // =========================================================================
  _renderLevelsScreen() {
    const lang = getLanguage();
    const save = this.saveManager.data;
    const chapters = this.liveClient.getChapters();
    const levels = this.liveClient.getLevels();
    const maxStars = this.liveClient.getMaxStars();
    document.getElementById('levels-total-stars').textContent = `${this.saveManager.getTotalStars()} / ${maxStars} ★`;

    const tabsEl = document.getElementById('chapter-tabs');
    tabsEl.innerHTML = '';
    for (const ch of chapters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = `chapter-tab ${ch.id === this.selectedChapter ? 'active' : ''}`;
      btn.textContent = lang === 'en' ? ch.nameEn : ch.nameTr;
      btn.addEventListener('click', () => {
        this.audio.playMenuClick();
        this.selectedChapter = ch.id;
        this._renderLevelsScreen();
      });
      tabsEl.appendChild(btn);
    }

    const chapter = chapters.find((c) => c.id === this.selectedChapter) || chapters[0];
    const gridEl = document.getElementById('levels-grid');
    gridEl.innerHTML = '';

    for (const lvl of levels) {
      if (lvl.id < chapter.range[0] || lvl.id > chapter.range[1]) continue;
      const unlocked = Boolean(save.unlockAllOverride) || lvl.id <= save.highestUnlockedLevel;
      const lvlSave = save.levels[lvl.id];
      const stars = lvlSave?.stars || 0;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'level-card';
      card.disabled = !unlocked;

      const topDiv = document.createElement('div');
      topDiv.className = 'level-card-top';
      const numSpan = document.createElement('span');
      numSpan.className = 'level-num';
      numSpan.textContent = String(lvl.id).padStart(2, '0');
      const starsSpan = document.createElement('span');
      starsSpan.className = 'level-stars';
      for (let n = 1; n <= 3; n++) {
        const s = document.createElement('span');
        if (n <= stars) s.className = 'earned';
        s.textContent = '★';
        starsSpan.appendChild(s);
      }
      topDiv.append(numSpan, starsSpan);

      const nameDiv = document.createElement('div');
      nameDiv.className = 'level-name';
      nameDiv.textContent = lang === 'en' ? lvl.nameEn : lvl.nameTr;

      const bottomDiv = document.createElement('div');
      bottomDiv.className = 'level-card-bottom';
      const bestDiv = document.createElement('div');
      bestDiv.className = 'level-best';
      bestDiv.textContent = unlocked
        ? lvlSave?.bestScore
          ? `${t('best_score')}: ${lvlSave.bestScore}`
          : t('unlocked')
        : t('locked');
      bottomDiv.appendChild(bestDiv);

      if (lvlSave?.oneSliceMaster) {
        const mBadge = document.createElement('span');
        mBadge.className = 'level-mastery-badge';
        mBadge.textContent = `◆ ${t('one_slice_card_badge')}`;
        bottomDiv.appendChild(mBadge);
      }

      card.append(topDiv, nameDiv, bottomDiv);

      if (unlocked) {
        card.addEventListener('click', () => {
          this.audio.playMenuClick();
          this.startLevel(lvl.id);
        });
      }
      gridEl.appendChild(card);
    }
  }

  _renderWorkshopScreen() {
    const lang = getLanguage();
    const save = this.saveManager.data;
    document.getElementById('workshop-dust-balance').textContent = `${save.prismDust} Dust`;

    const adBtnText = document.getElementById('btn-workshop-watch-ad-text');
    if (adBtnText) {
      const rewardAmt = this.liveClient.getAdRewardDust();
      adBtnText.textContent =
        lang === 'en'
          ? `Free +${rewardAmt} Dust (Watch Ad)`
          : `Ücretsiz +${rewardAmt} Dust (Reklam İzle)`;
    }

    const container = document.getElementById('workshop-content');
    container.innerHTML = '';

    // 0. Block Appearance Themes (Saf Kristal & Taze Meyve Koleksiyonu)
    const unlockedThemes = Array.isArray(save.workshop.unlockedBlockThemes)
      ? save.workshop.unlockedBlockThemes
      : ['crystal'];
    const equippedTheme = save.workshop.equippedBlockTheme || 'crystal';

    const makeWorkshopInfo = (name, desc, equipped = false) => {
      const wrap = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'workshop-item-head';
      const nameEl = document.createElement('div');
      nameEl.className = 'workshop-item-name';
      nameEl.textContent = name;
      head.appendChild(nameEl);
      if (equipped) {
        const badge = document.createElement('span');
        badge.className = 'workshop-equipped-pill';
        badge.textContent = `✓ ${t('equipped')}`;
        head.appendChild(badge);
      }
      const descEl = document.createElement('p');
      descEl.className = 'workshop-item-desc';
      descEl.textContent = desc;
      wrap.append(head, descEl);
      return wrap;
    };

    const themeSec = document.createElement('div');
    const themeHeading = document.createElement('h3');
    themeHeading.className = 'workshop-section-title';
    themeHeading.textContent = t('workshop_block_themes');
    themeSec.appendChild(themeHeading);
    const themeGrid = document.createElement('div');
    themeGrid.className = 'workshop-grid workshop-grid--themes';

    for (const item of WORKSHOP_BLOCK_THEMES) {
      const itemCost = this.liveClient.getThemeCost(item.id, item.cost);
      const owned = itemCost === 0 || unlockedThemes.includes(item.id);
      const equipped = equippedTheme === item.id;
      const itemLabel = lang === 'en' ? item.nameEn : item.nameTr;
      const card = document.createElement('div');
      card.className = `workshop-card ${equipped ? 'equipped' : ''}`;
      card.dataset.themeId = item.id;
      card.innerHTML = this._renderBlockThemePreview(item.id);
      card.appendChild(
        makeWorkshopInfo(
          itemLabel,
          lang === 'en' ? item.descEn : item.descTr,
          equipped
        )
      );
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = equipped ? 'btn-metal' : 'btn-primary-gold';
      btn.style.minHeight = '40px';
      btn.style.fontSize = '0.84rem';

      if (equipped) {
        btn.textContent = t('equipped');
        btn.disabled = true;
      } else if (owned) {
        btn.textContent = t('equip');
        btn.addEventListener('click', () => {
          this.audio.setTheme(item.id);
          this.audio.playMenuClick();
          save.workshop.equippedBlockTheme = item.id;
          this.renderer.setPreferences({ equippedBlockTheme: item.id });
          this.vfx.setBlockTheme(item.id);
          this.saveManager.save();
          this.liveClient.syncPlayer(this.saveManager);
          this._showAchievementToast({ kicker: t('workshop_equipped_kicker'), title: itemLabel });
          this._renderWorkshopScreen();
        });
      } else {
        btn.textContent = `${t('unlock_for')} · ${itemCost} Dust`;
        btn.disabled = save.prismDust < itemCost;
        btn.addEventListener('click', () => {
          if (save.prismDust < itemCost) return;
          save.prismDust -= itemCost;
          if (!Array.isArray(save.workshop.unlockedBlockThemes)) {
            save.workshop.unlockedBlockThemes = ['crystal'];
          }
          if (!save.workshop.unlockedBlockThemes.includes(item.id)) {
            save.workshop.unlockedBlockThemes.push(item.id);
          }
          save.workshop.equippedBlockTheme = item.id;
          this.audio.setTheme(item.id);
          this.audio.playDustPurchase();
          this.renderer.setPreferences({ equippedBlockTheme: item.id });
          this.vfx.setBlockTheme(item.id);
          this.saveManager.save();
          this.liveClient.syncPlayer(this.saveManager);
          this.achievements.evaluate();
          this._showAchievementToast({ kicker: t('workshop_purchased_kicker'), title: itemLabel });
          this._renderWorkshopScreen();
        });
      }
      card.appendChild(btn);
      themeGrid.appendChild(card);
    }
    themeSec.appendChild(themeGrid);
    container.appendChild(themeSec);

    // 1. Trails
    const trailsSec = document.createElement('div');
    const trailsHeading = document.createElement('h3');
    trailsHeading.className = 'workshop-section-title';
    trailsHeading.textContent = t('workshop_trails');
    trailsSec.appendChild(trailsHeading);
    const trailsGrid = document.createElement('div');
    trailsGrid.className = 'workshop-grid';

    for (const item of WORKSHOP_TRAILS) {
      const itemCost = this.liveClient.getTrailCost(item.id, item.cost);
      const owned = itemCost === 0 || save.workshop.unlockedTrails.includes(item.id);
      const equipped = save.workshop.equippedTrail === item.id;
      const itemLabel = lang === 'en' ? item.nameEn : item.nameTr;
      const card = document.createElement('div');
      card.className = `workshop-card ${equipped ? 'equipped' : ''}`;
      const swatch = document.createElement('div');
      swatch.className = 'workshop-swatch';
      swatch.style.background = item.swatch;
      card.append(
        swatch,
        makeWorkshopInfo(
          itemLabel,
          lang === 'en' ? item.descEn : item.descTr,
          equipped
        )
      );
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = equipped ? 'btn-metal' : 'btn-primary-gold';
      btn.style.minHeight = '40px';
      btn.style.fontSize = '0.84rem';

      if (equipped) {
        btn.textContent = t('equipped');
        btn.disabled = true;
      } else if (owned) {
        btn.textContent = t('equip');
        btn.addEventListener('click', () => {
          this.audio.playMenuClick();
          save.workshop.equippedTrail = item.id;
          this.renderer.setPreferences({ equippedTrailId: item.id });
          this.saveManager.save();
          this.liveClient.syncPlayer(this.saveManager);
          this._showAchievementToast({ kicker: t('workshop_equipped_kicker'), title: itemLabel });
          this._renderWorkshopScreen();
        });
      } else {
        btn.textContent = `${t('unlock_for')} · ${itemCost} Dust`;
        btn.disabled = save.prismDust < itemCost;
        btn.addEventListener('click', () => {
          if (save.prismDust < itemCost) return;
          this.audio.playDustPurchase();
          save.prismDust -= itemCost;
          save.workshop.unlockedTrails.push(item.id);
          save.workshop.equippedTrail = item.id;
          this.renderer.setPreferences({ equippedTrailId: item.id });
          this.saveManager.save();
          this.liveClient.syncPlayer(this.saveManager);
          this.achievements.evaluate();
          this._showAchievementToast({ kicker: t('workshop_purchased_kicker'), title: itemLabel });
          this._renderWorkshopScreen();
        });
      }
      card.appendChild(btn);
      trailsGrid.appendChild(card);
    }
    trailsSec.appendChild(trailsGrid);
    container.appendChild(trailsSec);

    // 2. Finishes
    const finSec = document.createElement('div');
    const finHeading = document.createElement('h3');
    finHeading.className = 'workshop-section-title';
    finHeading.textContent = t('workshop_finishes');
    finSec.appendChild(finHeading);
    const finGrid = document.createElement('div');
    finGrid.className = 'workshop-grid';

    for (const item of WORKSHOP_FINISHES) {
      const itemCost = this.liveClient.getFinishCost(item.id, item.cost);
      const owned = itemCost === 0 || save.workshop.unlockedFinishes.includes(item.id);
      const equipped = save.workshop.equippedFinish === item.id;
      const itemLabel = lang === 'en' ? item.nameEn : item.nameTr;
      const card = document.createElement('div');
      card.className = `workshop-card ${equipped ? 'equipped' : ''}`;
      const swatch = document.createElement('div');
      swatch.className = 'workshop-swatch';
      swatch.style.background = item.swatch;
      card.append(
        swatch,
        makeWorkshopInfo(
          itemLabel,
          lang === 'en' ? item.descEn : item.descTr,
          equipped
        )
      );
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = equipped ? 'btn-metal' : 'btn-primary-gold';
      btn.style.minHeight = '40px';
      btn.style.fontSize = '0.84rem';

      if (equipped) {
        btn.textContent = t('equipped');
        btn.disabled = true;
      } else if (owned) {
        btn.textContent = t('equip');
        btn.addEventListener('click', () => {
          this.audio.playMenuClick();
          save.workshop.equippedFinish = item.id;
          this.renderer.setPreferences({ equippedFinishId: item.id });
          this.saveManager.save();
          this.liveClient.syncPlayer(this.saveManager);
          this._showAchievementToast({ kicker: t('workshop_equipped_kicker'), title: itemLabel });
          this._renderWorkshopScreen();
        });
      } else {
        btn.textContent = `${t('unlock_for')} · ${itemCost} Dust`;
        btn.disabled = save.prismDust < itemCost;
        btn.addEventListener('click', () => {
          if (save.prismDust < itemCost) return;
          this.audio.playDustPurchase();
          save.prismDust -= itemCost;
          save.workshop.unlockedFinishes.push(item.id);
          save.workshop.equippedFinish = item.id;
          this.renderer.setPreferences({ equippedFinishId: item.id });
          this.saveManager.save();
          this.liveClient.syncPlayer(this.saveManager);
          this.achievements.evaluate();
          this._showAchievementToast({ kicker: t('workshop_purchased_kicker'), title: itemLabel });
          this._renderWorkshopScreen();
        });
      }
      card.appendChild(btn);
      finGrid.appendChild(card);
    }
    finSec.appendChild(finGrid);
    container.appendChild(finSec);

    // 3. Power-up Supply
    const powSec = document.createElement('div');
    powSec.innerHTML = `<h3 class="workshop-section-title">${t('workshop_powerups')}</h3>`;
    const powGrid = document.createElement('div');
    powGrid.className = 'workshop-grid';
    const livePowCosts = this.liveClient.getPowerupShopCosts();
    const powerSpecs = [
      {
        key: 'quake',
        labelKey: 'power_quake',
        cost: livePowCosts.quake,
        svg: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" fill="currentColor" /></svg>`,
      },
      {
        key: 'chroma',
        labelKey: 'power_chroma',
        cost: livePowCosts.chroma,
        svg: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2" /><circle cx="12" cy="12" r="3" fill="currentColor" /></svg>`,
      },
      {
        key: 'blade',
        labelKey: 'power_blade',
        cost: livePowCosts.blade,
        svg: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20L20 4M14 4h6v6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>`,
      },
    ];
    for (const ps of powerSpecs) {
      const card = document.createElement('div');
      card.className = 'workshop-card';
      card.innerHTML = `
        <div class="workshop-power-head">
          <div class="workshop-power-title-wrap">
            <div class="workshop-power-icon">${ps.svg}</div>
            <div class="workshop-item-name">${t(ps.labelKey)}</div>
          </div>
          <div class="level-best tabular-nums">×${save.powerups[ps.key]}</div>
        </div>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-metal';
      btn.textContent = `${t('buy_pack')} · ${ps.cost} Dust`;
      btn.disabled = save.prismDust < ps.cost;
      btn.addEventListener('click', () => {
        if (save.prismDust < ps.cost) return;
        this.audio.playDustPurchase();
        save.prismDust -= ps.cost;
        save.powerups[ps.key] += 1;
        this.saveManager.save();
        this.liveClient.syncPlayer(this.saveManager);
        this._showAchievementToast({ kicker: t('workshop_supply_kicker'), title: `+1 ${t(ps.labelKey)}` });
        this._renderWorkshopScreen();
      });
      card.appendChild(btn);
      powGrid.appendChild(card);
    }
    powSec.appendChild(powGrid);
    container.appendChild(powSec);
  }

  _renderStatsScreen() {
    const st = this.saveManager.data.stats;
    const mins = Math.floor(st.playTimeSec / 60);
    const secs = st.playTimeSec % 60;
    const totalLvls = this.liveClient.getTotalLevelsCount();
    const maxStars = this.liveClient.getMaxStars();
    const rows = [
      { label: t('stat_levels_done'), val: `${this.saveManager.getCompletedLevelsCount()} / ${totalLvls}` },
      { label: t('stat_stars'), val: `${this.saveManager.getTotalStars()} / ${maxStars}` },
      { label: t('stat_total_score'), val: String(st.totalScore) },
      { label: t('stat_max_combo'), val: `x${st.highestCombo}` },
      { label: t('stat_one_slice_clears'), val: String(st.oneSliceClears || 0) },
      { label: t('stat_slices'), val: String(st.totalSlices) },
      { label: t('stat_shattered'), val: String(st.crystalsShattered) },
      { label: t('stat_ice_broken'), val: String(st.iceBroken) },
      { label: t('stat_playtime'), val: `${mins}m ${String(secs).padStart(2, '0')}s` },
    ];

    const grid = document.getElementById('stats-grid');
    grid.innerHTML = rows
      .map(
        (r) => `
      <div class="stat-tile">
        <span class="stat-label">${r.label}</span>
        <span class="stat-val tabular-nums">${r.val}</span>
      </div>
    `
      )
      .join('');
  }

  _renderAchievementsScreen() {
    const lang = getLanguage();
    const unlockedSet = new Set(this.saveManager.data.achievements);
    document.getElementById('achievements-count').textContent = `${unlockedSet.size} / ${ACHIEVEMENTS.length}`;

    const list = document.getElementById('achievements-list');
    list.innerHTML = ACHIEVEMENTS.map((a) => {
      const unlocked = unlockedSet.has(a.id);
      return `
        <div class="achievement-row ${unlocked ? 'unlocked' : ''}">
          <div class="ach-icon-box" aria-hidden="true">${unlocked ? '★' : '◆'}</div>
          <div class="ach-body">
            <div class="ach-title">${lang === 'en' ? a.titleEn : a.titleTr}</div>
            <div class="ach-desc">${lang === 'en' ? a.descEn : a.descTr}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  _renderSettingsScreen() {
    const s = this.saveManager.data.settings;
    const playerId = this.saveManager.data.playerId || 'TG-000000';
    const accountUsername = this.saveManager.data.account?.username || '';
    const nickname = this.saveManager.data.nickname || 'Oyuncu';
    const musicEnabled = s.musicEnabled !== false;
    const musicVol = s.musicVolume ?? 0.55;
    const container = document.getElementById('settings-sections');
    container.innerHTML = `
      <div class="settings-card">
        <h3 class="workshop-section-title">${t('setting_account')}</h3>
        ${
          accountUsername
            ? `<div class="settings-row">
                 <span class="settings-label">${t('account_username_label')}</span>
                 <span id="settings-account-username" class="player-id-code"></span>
               </div>`
            : ''
        }
        <div class="settings-row">
          <span class="settings-label">${t('player_id_label')}</span>
          <div class="player-id-box">
            <span id="settings-player-id" class="player-id-code tabular-nums"></span>
            <button type="button" id="btn-copy-player-id" class="btn-metal admin-btn-sm">${t('player_id_copy')}</button>
          </div>
        </div>
        <div class="settings-row">
          <label class="settings-label" for="set-player-nickname">${t('player_nickname_label')}</label>
          <div class="player-id-box">
            <input id="set-player-nickname" type="text" class="admin-input" maxlength="24" />
            <button type="button" id="btn-sync-now" class="btn-primary-gold admin-btn-sm">${t('sync_now_btn')}</button>
          </div>
        </div>
        <div class="backup-actions" style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="btn-logout-account" class="btn-metal admin-btn-sm">${t('auth_logout_btn')}</button>
          <button type="button" id="btn-delete-account" class="btn-danger-outline admin-btn-sm">${t('auth_delete_btn')}</button>
        </div>
        <p class="settings-sub" id="settings-sync-feedback"></p>
      </div>

      <div class="settings-card">
        <h3 class="workshop-section-title">${t('setting_audio')}</h3>
        <div class="settings-row">
          <label class="settings-label" for="set-master-vol">${t('setting_master_vol')}</label>
          <input id="set-master-vol" type="range" class="range-input" min="0" max="100" value="${Math.round(
            s.masterVolume * 100
          )}" />
        </div>
        <div class="settings-row">
          <label class="settings-label" for="set-music-vol">${t('setting_music_vol')}</label>
          <input id="set-music-vol" type="range" class="range-input" min="0" max="100" value="${Math.round(
            musicVol * 100
          )}" />
        </div>
        <div class="settings-row">
          <span class="settings-label">${t('setting_music_enabled')}</span>
          <button type="button" id="set-toggle-music" class="toggle-btn ${musicEnabled ? 'on' : ''}">${
            musicEnabled ? t('on') : t('off')
          }</button>
        </div>
        <div class="settings-row">
          <label class="settings-label" for="set-sfx-vol">${t('setting_sfx_vol')}</label>
          <input id="set-sfx-vol" type="range" class="range-input" min="0" max="100" value="${Math.round(
            s.sfxVolume * 100
          )}" />
        </div>
        <div class="settings-row">
          <span class="settings-label">${t('setting_ambient')}</span>
          <button type="button" id="set-toggle-ambient" class="toggle-btn ${s.ambientEnabled ? 'on' : ''}">${
            s.ambientEnabled ? t('on') : t('off')
          }</button>
        </div>
      </div>

      <div class="settings-card">
        <h3 class="workshop-section-title">${t('setting_visuals')}</h3>
        <div class="settings-row">
          <span class="settings-label">${t('setting_language')}</span>
          <div class="lang-switch">
            <button type="button" id="set-lang-tr" class="lang-btn ${s.language === 'tr' ? 'active' : ''}">TR</button>
            <button type="button" id="set-lang-en" class="lang-btn ${s.language === 'en' ? 'active' : ''}">EN</button>
          </div>
        </div>
        <div class="settings-row">
          <span class="settings-label">${t('setting_shake')}</span>
          <button type="button" id="set-toggle-shake" class="toggle-btn ${s.screenShake ? 'on' : ''}">${
            s.screenShake ? t('on') : t('off')
          }</button>
        </div>
        <div class="settings-row">
          <span class="settings-label">${t('setting_haptics')}</span>
          <button type="button" id="set-toggle-haptics" class="toggle-btn ${s.haptics !== false ? 'on' : ''}">${
            s.haptics !== false ? t('on') : t('off')
          }</button>
        </div>
        <div class="settings-row">
          <span class="settings-label">${t('setting_reduce_motion')}</span>
          <button type="button" id="set-toggle-motion" class="toggle-btn ${s.reduceMotion ? 'on' : ''}">${
            s.reduceMotion ? t('on') : t('off')
          }</button>
        </div>
      </div>

      <div class="settings-card">
        <h3 class="workshop-section-title">${t('setting_store_legal')}</h3>
        <div class="backup-actions">
          <button type="button" id="btn-open-privacy" class="btn-metal">${t('privacy_policy_btn')}</button>
        </div>
      </div>

      <div class="settings-card">
        <h3 class="workshop-section-title">${t('setting_backup')}</h3>
        <div class="backup-actions">
          <button type="button" id="btn-export-save" class="btn-metal">${t('setting_export')}</button>
          <label class="btn-metal" style="cursor:pointer;">
            <span>${t('setting_import')}</span>
            <input type="file" id="input-import-save" accept="application/json,.json" style="display:none;" />
          </label>
          <button type="button" id="btn-reset-save" class="btn-danger-outline">${t('setting_reset')}</button>
        </div>
        <p class="settings-sub" id="settings-feedback"></p>
      </div>
    `;

    // Safe text/value assignments (no innerHTML interpolation of user strings)
    const accUserEl = document.getElementById('settings-account-username');
    if (accUserEl) accUserEl.textContent = `@${accountUsername}`;
    document.getElementById('settings-player-id').textContent = playerId;
    const nickInput = document.getElementById('set-player-nickname');
    nickInput.value = accountUsername || nickname;
    if (accountUsername) {
      nickInput.readOnly = true;
    } else {
      nickInput.addEventListener('change', () => {
        const cleaned = nickInput.value.replace(/[<>]/g, '').trim().slice(0, 24) || 'Oyuncu';
        this.saveManager.data.nickname = cleaned;
        nickInput.value = cleaned;
        this.saveManager.save();
        this._syncWithLiveServer();
      });
    }

    document.getElementById('btn-copy-player-id').addEventListener('click', async () => {
      this.audio.playMenuClick();
      try {
        await navigator.clipboard?.writeText(playerId);
      } catch {
        // Clipboard permission fallback
      }
      document.getElementById('settings-sync-feedback').textContent = t('player_id_copied');
    });

    document.getElementById('btn-sync-now').addEventListener('click', async () => {
      this.audio.playMenuClick();
      if (!accountUsername) {
        const cleaned = nickInput.value.replace(/[<>]/g, '').trim().slice(0, 24) || 'Oyuncu';
        this.saveManager.data.nickname = cleaned;
        this.saveManager.save();
      }
      const res = await this._syncWithLiveServer();
      document.getElementById('settings-sync-feedback').textContent = res
        ? t('sync_done')
        : t('sync_offline');
    });

    document.getElementById('btn-logout-account')?.addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openConfirm(t('auth_logout_confirm_title'), t('auth_logout_confirm_msg'), async () => {
        await this.liveClient.logoutAccount(this.saveManager);
        this.audio.stopMusic?.();
        this._initPreferences();
        document.querySelectorAll('.screen--panel').forEach((el) => el.classList.remove('active'));
        this._enterAuthScreen('login');
      });
    });

    document.getElementById('btn-delete-account')?.addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openConfirm(t('auth_delete_confirm_title'), t('auth_delete_confirm_msg'), async () => {
        try {
          await this.liveClient.deleteAccount(this.saveManager);
        } catch (err) {
          console.warn('[Account] Deletion warning:', err);
        }
        this.audio.stopMusic?.();
        this._initPreferences();
        document.querySelectorAll('.screen--panel').forEach((el) => el.classList.remove('active'));
        this._enterAuthScreen('register');
      });
    });

    document.getElementById('set-master-vol').addEventListener('input', (e) => {
      s.masterVolume = Number(e.target.value) / 100;
      this.audio.setVolumes({ masterVolume: s.masterVolume });
      this.saveManager.save();
    });
    document.getElementById('set-music-vol').addEventListener('input', (e) => {
      s.musicVolume = Number(e.target.value) / 100;
      this.audio.setVolumes({ musicVolume: s.musicVolume });
      this.saveManager.save();
    });
    document.getElementById('set-toggle-music').addEventListener('click', () => {
      this._toggleMusic();
      this._renderSettingsScreen();
    });
    document.getElementById('set-sfx-vol').addEventListener('input', (e) => {
      s.sfxVolume = Number(e.target.value) / 100;
      this.audio.setVolumes({ sfxVolume: s.sfxVolume });
      this.saveManager.save();
    });
    document.getElementById('set-toggle-ambient').addEventListener('click', () => {
      this.audio.playMenuClick();
      s.ambientEnabled = !s.ambientEnabled;
      this.audio.setVolumes({ ambientEnabled: s.ambientEnabled });
      this.saveManager.save();
      this._renderSettingsScreen();
    });
    document.getElementById('set-lang-tr').addEventListener('click', () => {
      this._switchLanguage('tr');
      this._renderSettingsScreen();
    });
    document.getElementById('set-lang-en').addEventListener('click', () => {
      this._switchLanguage('en');
      this._renderSettingsScreen();
    });
    document.getElementById('set-toggle-shake').addEventListener('click', () => {
      this.audio.playMenuClick();
      s.screenShake = !s.screenShake;
      this.renderer.setPreferences({ screenShake: s.screenShake });
      this.saveManager.save();
      this._renderSettingsScreen();
    });
    document.getElementById('set-toggle-haptics').addEventListener('click', () => {
      this.audio.playMenuClick();
      s.haptics = s.haptics === false;
      this.saveManager.save();
      if (s.haptics) this._triggerHaptic(16);
      this._renderSettingsScreen();
    });
    document.getElementById('set-toggle-motion').addEventListener('click', () => {
      this.audio.playMenuClick();
      s.reduceMotion = !s.reduceMotion;
      this.bgPhysics.setReduceMotion(s.reduceMotion);
      this.vfx.setReduceMotion(s.reduceMotion);
      this.saveManager.save();
      this._renderSettingsScreen();
    });
    document.getElementById('btn-open-privacy').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._showModal('modal-privacy');
    });

    document.getElementById('btn-export-save').addEventListener('click', () => {
      this.audio.playMenuClick();
      const json = this.saveManager.exportBackupJSON();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'turgut_prisma_slice_backup_v1.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      document.getElementById('settings-feedback').textContent = t('export_done');
    });

    document.getElementById('input-import-save').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const ok = this.saveManager.importBackupJSON(String(reader.result || ''));
        if (ok) {
          this._initPreferences();
          this._renderSettingsScreen();
          document.getElementById('settings-feedback').textContent = t('backup_success');
        } else {
          document.getElementById('settings-feedback').textContent = t('backup_error');
        }
      };
      reader.readAsText(file);
    });

    document.getElementById('btn-reset-save').addEventListener('click', () => {
      this.audio.playMenuClick();
      this._openConfirm(t('reset_confirm_title'), t('reset_confirm_msg'), () => {
        this.saveManager.resetAll();
        this._initPreferences();
        this.currentLevelId = 1;
        this._renderSettingsScreen();
      });
    });
  }

  // =========================================================================
  // HELPERS
  // =========================================================================
  _renderBlockThemePreview(themeId) {
    if (themeId === 'fruit_edition') {
      return `
        <div class="workshop-preview-stage workshop-preview-stage--fruit" aria-label="Fresh Fruit Collection Preview">
          <div class="workshop-preview-item">
            <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
              <path d="M5 13 A16 16 0 0 0 35 13 Z" fill="#14532D" />
              <path d="M7 13 A14 14 0 0 0 33 13 Z" fill="#DCFCE7" />
              <path d="M9.5 13 A11.5 11.5 0 0 0 30.5 13 Z" fill="#E11D48" />
              <ellipse cx="15" cy="18" rx="1.2" ry="2" transform="rotate(-15 15 18)" fill="#1C1917" />
              <ellipse cx="20" cy="20" rx="1.2" ry="2" fill="#1C1917" />
              <ellipse cx="25" cy="18" rx="1.2" ry="2" transform="rotate(15 25 18)" fill="#1C1917" />
            </svg>
            <span class="workshop-preview-label">${t('fruit_melon')}</span>
          </div>
          <div class="workshop-preview-item">
            <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
              <path d="M20 35 C12 31 8 22 10 15 C11 11 15 10 20 10 C25 10 29 11 30 15 C32 22 28 31 20 35 Z" fill="#F43F5E" stroke="#9F1239" stroke-width="1.2" />
              <path d="M13 11 L17 6 L20 10 L23 6 L27 11 L22 13 L18 13 Z" fill="#22C55E" />
              <circle cx="15" cy="18" r="1.1" fill="#FDE047" />
              <circle cx="24" cy="18" r="1.1" fill="#FDE047" />
              <circle cx="20" cy="22" r="1.1" fill="#FDE047" />
              <circle cx="17" cy="27" r="1.1" fill="#FDE047" />
              <circle cx="23" cy="27" r="1.1" fill="#FDE047" />
            </svg>
            <span class="workshop-preview-label">${t('fruit_strawberry')}</span>
          </div>
          <div class="workshop-preview-item">
            <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
              <path d="M20 13 C15 9 8 12 8 21 C8 29 14 35 18 35 C19.5 35 20 34 20 34 C20 34 20.5 35 22 35 C26 35 32 29 32 21 C32 12 25 9 20 13 Z" fill="#22C55E" stroke="#15803D" stroke-width="1.4" />
              <path d="M20 13 L21 6" stroke="#78350F" stroke-width="2" stroke-linecap="round" />
              <ellipse cx="24.5" cy="8.5" rx="3.8" ry="2" transform="rotate(-22 24.5 8.5)" fill="#4ADE80" />
              <ellipse cx="14" cy="18" rx="2.2" ry="4" transform="rotate(-20 14 18)" fill="rgba(255,255,255,0.35)" />
            </svg>
            <span class="workshop-preview-label">${t('fruit_apple')}</span>
          </div>
          <div class="workshop-preview-item">
            <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
              <circle cx="20" cy="20" r="13.5" fill="#FACC15" stroke="#CA8A04" stroke-width="1.5" />
              <circle cx="20" cy="20" r="11" fill="#FEF9C3" />
              <circle cx="20" cy="20" r="9.2" fill="#FDE047" />
              <path d="M20 10.5 L20 29.5 M10.5 20 L29.5 20 M13.3 13.3 L26.7 26.7 M26.7 13.3 L13.3 26.7" stroke="#FEF9C3" stroke-width="1.5" />
              <circle cx="20" cy="20" r="2" fill="#FEF9C3" />
            </svg>
            <span class="workshop-preview-label">${t('fruit_citrus')}</span>
          </div>
          <div class="workshop-preview-item">
            <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
              <circle cx="20" cy="21" r="12" fill="#1E40AF" stroke="#38BDF8" stroke-width="1.5" />
              <circle cx="16" cy="17" r="4.5" fill="rgba(186,230,253,0.32)" />
              <polygon points="15,10 18,7 20,10 22,7 25,10 22,12 18,12" fill="#34D399" />
            </svg>
            <span class="workshop-preview-label">${t('fruit_berry')}</span>
          </div>
        </div>
      `;
    }
    return `
      <div class="workshop-preview-stage" aria-label="Pure Crystal Preview">
        <div class="workshop-preview-item">
          <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
            <polygon points="20,8 32,17 27,36 13,36 8,17" fill="#78350F" />
            <polygon points="20,5 32,14 27,33 13,33 8,14" fill="rgba(245,158,11,0.78)" stroke="#FDE68A" stroke-width="1.6" />
            <polygon points="20,5 32,14 20,21" fill="rgba(254,243,199,0.52)" />
            <ellipse cx="16" cy="13" rx="4.5" ry="1.8" transform="rotate(-20 16 13)" fill="rgba(255,255,255,0.68)" />
          </svg>
          <span class="workshop-preview-label">${t('crystal_amber')}</span>
        </div>
        <div class="workshop-preview-item">
          <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
            <polygon points="20,8 32,23 20,38 8,23" fill="#0C4A6E" />
            <polygon points="20,5 32,20 20,35 8,20" fill="rgba(56,189,248,0.78)" stroke="#BAE6FD" stroke-width="1.6" />
            <polygon points="20,5 32,20 20,20" fill="rgba(224,242,254,0.5)" />
            <ellipse cx="16" cy="14" rx="4" ry="1.6" transform="rotate(-28 16 14)" fill="rgba(255,255,255,0.68)" />
          </svg>
          <span class="workshop-preview-label">${t('crystal_cyan')}</span>
        </div>
        <div class="workshop-preview-item">
          <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
            <polygon points="20,8 32,15 32,31 20,38 8,31 8,15" fill="#064E3B" />
            <polygon points="20,5 32,12 32,28 20,35 8,28 8,12" fill="rgba(16,185,129,0.78)" stroke="#A7F3D0" stroke-width="1.6" />
            <polygon points="20,5 32,12 20,20" fill="rgba(209,250,229,0.48)" />
            <ellipse cx="15" cy="13" rx="4" ry="1.6" transform="rotate(-18 15 13)" fill="rgba(255,255,255,0.68)" />
          </svg>
          <span class="workshop-preview-label">${t('crystal_emerald')}</span>
        </div>
        <div class="workshop-preview-item">
          <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
            <polygon points="20,8 25,18 35,23 25,28 20,38 15,28 5,23 15,18" fill="#881337" />
            <polygon points="20,5 25,15 35,20 25,25 20,35 15,25 5,20 15,15" fill="rgba(244,63,94,0.8)" stroke="#FECDD3" stroke-width="1.6" />
            <circle cx="20" cy="20" r="3.4" fill="rgba(255,228,230,0.65)" />
            <ellipse cx="16" cy="14" rx="3.4" ry="1.5" transform="rotate(-22 16 14)" fill="rgba(255,255,255,0.65)" />
          </svg>
          <span class="workshop-preview-label">${t('crystal_ruby')}</span>
        </div>
        <div class="workshop-preview-item">
          <svg viewBox="0 0 40 40" class="workshop-preview-svg" aria-hidden="true">
            <polygon points="20,9 33,32 7,32" fill="#4C1D95" />
            <polygon points="20,6 33,29 7,29" fill="rgba(167,139,250,0.8)" stroke="#DDD6FE" stroke-width="1.6" />
            <polygon points="20,6 26,20 14,20" fill="rgba(237,233,254,0.48)" />
            <ellipse cx="18" cy="15" rx="3.2" ry="1.4" transform="rotate(-24 18 15)" fill="rgba(255,255,255,0.65)" />
          </svg>
          <span class="workshop-preview-label">${t('crystal_violet')}</span>
        </div>
      </div>
    `;
  }

  _triggerHaptic(pattern = 12) {
    if (!this.saveManager.data.settings.haptics) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore vibration API restrictions on unsupported browsers
    }
  }

  _switchLanguage(lang) {
    this.audio.playMenuClick();
    this.saveManager.data.settings.language = lang;
    this.saveManager.save();
    setLanguage(lang);
    applyDomTranslations();
    this._updateLangButtons();
    if (this.state === 'auth') {
      this._setAuthMode(this.authMode);
    }
    this._refreshTitleSummary();
    if (this.activeSubScreen) {
      this._openSubScreen(this.activeSubScreen);
    }
  }

  _updateLangButtons() {
    const lang = getLanguage();
    document.getElementById('btn-lang-tr').classList.toggle('active', lang === 'tr');
    document.getElementById('btn-lang-en').classList.toggle('active', lang === 'en');
    document.getElementById('auth-lang-tr')?.classList.toggle('active', lang === 'tr');
    document.getElementById('auth-lang-en')?.classList.toggle('active', lang === 'en');
  }

  _updateAccountBadge() {
    const pill = document.getElementById('title-account-pill');
    const nameEl = document.getElementById('title-account-name');
    const username = this.saveManager.data.account?.username;
    if (!pill || !nameEl) return;
    if (username) {
      nameEl.textContent = `@${username}`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }

  _toggleMusic() {
    const s = this.saveManager.data.settings;
    s.musicEnabled = s.musicEnabled === false;
    this.audio.setVolumes({ musicEnabled: s.musicEnabled });
    if (s.musicEnabled && !s.muted) {
      this.audio.startMusic?.();
    } else {
      this.audio.stopMusic?.();
    }
    this.saveManager.save();
    this._updateMusicIcons();
    this.audio.playMenuClick();
  }

  _updateMusicIcons() {
    const musicOn = this.saveManager.data.settings.musicEnabled !== false;
    const btnTitle = document.getElementById('btn-title-music');
    const btnHud = document.getElementById('btn-hud-music');
    btnTitle?.classList.toggle('is-off', !musicOn);
    btnHud?.classList.toggle('is-off', !musicOn);
    const svgOn = `<path d="M9 18V5l12-2v13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /><circle cx="6" cy="18" r="3" fill="currentColor" /><circle cx="18" cy="16" r="3" fill="currentColor" />`;
    const svgOff = `<path d="M9 18V5l12-2v13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.45" /><circle cx="6" cy="18" r="3" fill="currentColor" opacity="0.45" /><circle cx="18" cy="16" r="3" fill="currentColor" opacity="0.45" /><line x1="3" y1="3" x2="21" y2="21" stroke="#F43F5E" stroke-width="2.2" stroke-linecap="round" />`;
    const tIcon = document.getElementById('title-music-icon');
    const hIcon = document.getElementById('hud-music-icon');
    if (tIcon) tIcon.innerHTML = musicOn ? svgOn : svgOff;
    if (hIcon) hIcon.innerHTML = musicOn ? svgOn : svgOff;
  }

  _toggleMute() {
    const s = this.saveManager.data.settings;
    s.muted = !s.muted;
    this.audio.setVolumes({ muted: s.muted });
    if (!s.muted && s.musicEnabled !== false) {
      this.audio.startMusic?.();
    }
    this.saveManager.save();
    this._updateMuteIcons();
    if (!s.muted) this.audio.playMenuClick();
  }

  _updateMuteIcons() {
    const muted = this.saveManager.data.settings.muted;
    const svgOn = `<path d="M11 5L6 9H2v6h4l5 4V5z" fill="currentColor" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />`;
    const svgOff = `<path d="M11 5L6 9H2v6h4l5 4V5z" fill="currentColor" /><line x1="23" y1="9" x2="17" y2="15" stroke="#F43F5E" stroke-width="2" stroke-linecap="round" /><line x1="17" y1="9" x2="23" y2="15" stroke="#F43F5E" stroke-width="2" stroke-linecap="round" />`;
    document.getElementById('title-mute-icon').innerHTML = muted ? svgOff : svgOn;
    document.getElementById('hud-mute-icon').innerHTML = muted ? svgOff : svgOn;
  }

  _showModal(modalId) {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.remove('hidden');
    backdrop.querySelectorAll('.modal-card').forEach((m) => m.classList.add('hidden'));
    document.getElementById(modalId).classList.remove('hidden');
  }

  _hideAllModals() {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.add('hidden');
    backdrop.querySelectorAll('.modal-card').forEach((m) => m.classList.add('hidden'));
  }

  _openConfirm(title, message, onConfirm) {
    this.confirmCallback = onConfirm;
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    this._showModal('modal-confirm');
  }

  _showAchievementToast({ kicker, title }) {
    const container = document.getElementById('achievement-toast-container');
    if (!container) return;
    while (container.children.length >= 3 && container.firstElementChild) {
      container.firstElementChild.remove();
    }
    const el = document.createElement('div');
    el.className = 'ach-toast';

    const icon = document.createElement('div');
    icon.className = 'ach-icon-box';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '★';

    const body = document.createElement('div');
    const kickerEl = document.createElement('div');
    kickerEl.className = 'ach-toast-kicker';
    kickerEl.textContent = String(kicker ?? '');
    const titleEl = document.createElement('div');
    titleEl.className = 'ach-toast-title';
    titleEl.textContent = String(title ?? '');

    body.append(kickerEl, titleEl);
    el.append(icon, body);
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3600);
  }

  // =========================================================================
  // OFFLINE PWA & INSTALL INFRASTRUCTURE
  // =========================================================================
  _initPWA() {
    if (typeof window === 'undefined') return;

    this.isStandalonePWA =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    const ua = (window.navigator.userAgent || '').toLowerCase();
    this.isIOSDevice = /iphone|ipad|ipod/.test(ua);

    const installBtn = document.getElementById('btn-install-pwa');
    const installLabel = document.getElementById('btn-install-pwa-label');
    const offlinePill = document.getElementById('offline-status-pill');

    const syncInstallButton = () => {
      if (!installBtn) return;
      if (this.isStandalonePWA) {
        installBtn.classList.add('hidden');
        return;
      }
      if (this.deferredInstallPrompt) {
        if (installLabel) installLabel.textContent = t('install_app');
        installBtn.classList.remove('hidden');
      } else if (this.isIOSDevice) {
        if (installLabel) installLabel.textContent = t('install_ios_btn');
        installBtn.classList.remove('hidden');
      } else {
        installBtn.classList.add('hidden');
      }
    };

    const syncOnlineStatus = () => {
      if (!offlinePill) return;
      const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
      offlinePill.classList.toggle('hidden', isOnline);
    };

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      syncInstallButton();
    });

    window.addEventListener('appinstalled', () => {
      this.isStandalonePWA = true;
      this.deferredInstallPrompt = null;
      syncInstallButton();
    });

    window.addEventListener('online', syncOnlineStatus);
    window.addEventListener('offline', syncOnlineStatus);
    syncOnlineStatus();
    syncInstallButton();

    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        this.audio.playMenuClick();
        if (this.deferredInstallPrompt) {
          this.deferredInstallPrompt.prompt();
          try {
            const { outcome } = await this.deferredInstallPrompt.userChoice;
            if (outcome === 'accepted') {
              this.isStandalonePWA = true;
              this.deferredInstallPrompt = null;
            }
          } catch {
            // Ignore cancelled prompt errors
          }
          syncInstallButton();
        } else if (this.isIOSDevice) {
          this._showModal('modal-ios-install');
        }
      });
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker
          .register('/sw.js', { scope: '/' })
          .then((reg) => {
            reg.update().catch(() => {});
          })
          .catch(() => {
            // Safe fallback if SW registration is blocked by sandboxed iframe
          });
      });
    }
  }
}

// Initialize app on DOMContentLoaded (or immediately if module executes after parse)
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    window.__prismaApp = new PrismaSliceApp();
    window.app = window.__prismaApp;
  });
} else {
  window.__prismaApp = new PrismaSliceApp();
  window.app = window.__prismaApp;
}
