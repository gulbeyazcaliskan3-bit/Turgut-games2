/**
 * PRISMA SLICE — Hidden 5-Tap Admin Gate & No-Code Live-Ops Studio
 * Includes:
 *   1. Secret 5-tap trigger on the Title screen Turgut Games logo (zero visible admin chrome)
 *   2. Server-verified passcode gate + one-time first-run claim when unconfigured
 *   3. Tab 1: Global Game Speed + Workshop/Powerup Dust Prices + Backup Export/Restore
 *   4. Tab 2: Player ID Registry (Search, Dust Balance Gift/Set, Unlock All Override)
 *   5. Tab 3: No-Code Drag-and-Drop Chamber Editor with Live Physics Play-Test
 * @module adminStudio
 */

import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  CHAMBER_BOUNDS,
  CRYSTAL_COLORS,
  WORKSHOP_BLOCK_THEMES,
  WORKSHOP_FINISHES,
  WORKSHOP_TRAILS,
} from './config.js';
import { PhysicsEngine } from './physicsEngine.js';
import { ParticleEngine } from './particleEngine.js';
import { VfxEngine } from './vfxEngine.js';
import { Renderer } from './renderer.js';
import {
  centroid,
  makeRegularPolygon,
  makeStarPolygon,
  pointInPolygon,
  rectToPolygon,
} from './sliceMath.js';

function createCrystalPolygon(shape, x, y, size = 48, angleDeg = 0) {
  const rad = (angleDeg * Math.PI) / 180;
  switch (shape) {
    case 'dia':
      return makeRegularPolygon(x, y, size, 4, rad);
    case 'tri':
      return makeRegularPolygon(x, y, size, 3, -Math.PI / 2 + rad);
    case 'pent':
      return makeRegularPolygon(x, y, size, 5, -Math.PI / 2 + rad);
    case 'star':
      return makeStarPolygon(x, y, size * 1.12, size * 0.5, 4);
    case 'bar':
      return rectToPolygon(x, y, size * 3.1, Math.max(28, size * 0.85), rad);
    case 'hex':
    default:
      return makeRegularPolygon(x, y, size, 6, -Math.PI / 2 + rad);
  }
}

function normPt(p) {
  return Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p.x), y: Number(p.y) };
}

function rotatePolygonAroundCentroid(points, deltaRad) {
  const pts = points.map(normPt);
  const c = centroid(pts);
  const cos = Math.cos(deltaRad);
  const sin = Math.sin(deltaRad);
  return pts.map(({ x: px, y: py }) => {
    const dx = px - c.x;
    const dy = py - c.y;
    return {
      x: Math.round((c.x + dx * cos - dy * sin) * 100) / 100,
      y: Math.round((c.y + dx * sin + dy * cos) * 100) / 100,
    };
  });
}

function scalePolygonAroundCentroid(points, factor) {
  const pts = points.map(normPt);
  const c = centroid(pts);
  return pts.map(({ x: px, y: py }) => ({
    x: Math.round((c.x + (px - c.x) * factor) * 100) / 100,
    y: Math.round((c.y + (py - c.y) * factor) * 100) / 100,
  }));
}

function translatePolygon(points, dx, dy) {
  return points.map(normPt).map(({ x: px, y: py }) => ({
    x: Math.round((px + dx) * 100) / 100,
    y: Math.round((py + dy) * 100) / 100,
  }));
}

export class AdminStudio {
  constructor(app) {
    this.app = app;
    this.liveClient = app.liveClient;
    this.isOpen = false;
    this.activeTab = 'economy'; // 'economy' | 'players' | 'editor'
    this.gateMode = 'login'; // 'login' | 'setup'

    // 5-tap secret trigger state
    this.tapTimes = [];

    // Editor state
    this.editorLevel = null;
    this.selectedItem = null; // { kind: 'crystal' | 'block' | 'portalExit', index: number }
    this.dragInfo = null;
    this.isTesting = false;
    this.testPhysics = null;
    this.testParticles = new ParticleEngine();
    this.testVfx = new VfxEngine();
    this.testRenderer = null;
    this.testDrag = {
      active: false,
      pointerId: null,
      start: { x: 0, y: 0 },
      end: { x: 0, y: 0 },
      clipped: false,
      blockedAll: false,
      hitPoint: null,
      ribbon: [],
    };
    this.testRafId = null;

    this._bindGateEvents();
    this._bindStudioShellEvents();
  }

  // =========================================================================
  // 1. HIDDEN 5-TAP LOGO GATE
  // =========================================================================
  _bindGateEvents() {
    let lastPointerDownTimestamp = 0;
    const handleTap = (el, evtType) => {
      const now = Date.now();
      // If a synthetic click event immediately follows a pointerdown, skip it
      if (evtType === 'click' && now - lastPointerDownTimestamp < 350) {
        return;
      }
      if (evtType === 'pointerdown') {
        lastPointerDownTimestamp = now;
      }

      // Visual feedback
      if (el && el.classList) {
        el.classList.add('gate-tap-pulse');
        setTimeout(() => el.classList.remove('gate-tap-pulse'), 140);
      }

      // Haptic feedback for touch devices
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try { navigator.vibrate(18); } catch {}
      }

      // Tactile sound tick
      if (this.app?.audio?.playMenuClick) {
        try { this.app.audio.playMenuClick(); } catch {}
      }

      this.tapTimes.push(now);
      this.tapTimes = this.tapTimes.filter((t) => now - t <= 4500);

      if (this.tapTimes.length >= 5) {
        this.tapTimes = [];
        // Skip intro or loading if active
        if (this.app.state === 'intro' || this.app.state === 'loading') {
          if (typeof this.app._clearBootTimers === 'function') {
            this.app._clearBootTimers();
          }
          if (typeof this.app._routeAfterAdminClose === 'function') {
            this.app._routeAfterAdminClose();
          } else if (typeof this.app._enterTitleScreen === 'function') {
            this.app._enterTitleScreen();
          }
        }
        // Dismiss subscreen if open
        if (this.app.activeSubScreen && typeof this.app._openSubScreen === 'function') {
          this.app._openSubScreen(null);
        }
        // Triumph chime on unlock
        if (this.app?.audio?.playVictory) {
          try { this.app.audio.playVictory(); } catch {}
        }
        this.openGateModal();
      }
    };

    // Event delegation on document so any logo / title / mark click works anywhere anytime
    const gateSelector =
      '#studio-mark-gate, #auth-studio-gate, #title-emblem-gate, #intro-emblem-gate, #intro-wordmark-gate, #footer-version-gate, #settings-version-gate, .studio-mark, .title-emblem-lockup, .intro-crest, .intro-wordmark';

    document.addEventListener('pointerdown', (e) => {
      const target = e.target.closest(gateSelector);
      if (target) {
        handleTap(target, 'pointerdown');
      }
    });

    document.addEventListener('click', (e) => {
      const target = e.target.closest(gateSelector);
      if (target) {
        handleTap(target, 'click');
      }
    });

    // Keyboard shortcut fallback for desktop developers/admins (Ctrl+Shift+A or Alt+A)
    window.addEventListener('keydown', (e) => {
      if (((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'A' || e.key === 'a')) ||
          (e.altKey && (e.key === 'A' || e.key === 'a'))) {
        e.preventDefault();
        this.openGateModal();
      }
    });

    // Direct URL parameter fallback: ?admin=1 or ?panel=1
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('admin') === '1' || params.get('panel') === '1' || params.get('tuef') === '1') {
        setTimeout(() => {
          if (this.app.state === 'intro' || this.app.state === 'loading') {
            if (typeof this.app._clearBootTimers === 'function') {
              this.app._clearBootTimers();
            }
            if (typeof this.app._enterTitleScreen === 'function') {
              this.app._enterTitleScreen();
            }
          }
          this.openGateModal();
        }, 600);
      }
    } catch {}

    const cancelBtn = document.getElementById('btn-admin-gate-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        this.app._hideAllModals();
      });
    }

    const form = document.getElementById('form-admin-gate');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this._handleGateSubmit();
      });
    }
  }

  async openGateModal() {
    const passInput = document.getElementById('input-admin-passcode');
    const confirmWrap = document.getElementById('admin-setup-confirm-wrap');
    const confirmInput = document.getElementById('input-admin-passcode-confirm');
    const titleEl = document.getElementById('admin-gate-title');
    const subEl = document.getElementById('admin-gate-subtitle');
    const submitBtn = document.getElementById('btn-admin-gate-submit');
    const errorEl = document.getElementById('admin-gate-error');

    errorEl.textContent = '';
    passInput.value = '';
    confirmInput.value = '';
    submitBtn.disabled = true;

    this.app._showModal('modal-admin-gate');

    if (this.liveClient.isAdminAuthenticated()) {
      this.app._hideAllModals();
      this.openStudio();
      return;
    }

    try {
      const status = await this.liveClient.getAdminStatus();
      submitBtn.disabled = false;
      if (!status.configured) {
        this.gateMode = 'setup';
        titleEl.textContent = 'İLK KURULUM · YÖNETİCİ ŞİFRESİ';
        subEl.textContent =
          'Sunucuda henüz şifre tanımlanmamış. Kalıcı yönetici şifrenizi belirleyin (veya Render ortam ayarlarından ADMIN_PASSCODE ekleyin).';
        confirmWrap.classList.remove('hidden');
        submitBtn.textContent = 'Şifreyi Oluştur ve Gir';
      } else {
        this.gateMode = 'login';
        titleEl.textContent = 'TURGUT GAMES · GİZLİ YÖNETİM';
        subEl.textContent =
          status.source === 'env'
            ? 'Sunucu gizli şifresini girerek Live-Ops stüdyosunu açın.'
            : 'Yönetici şifrenizi girerek Live-Ops stüdyosunu açın.';
        confirmWrap.classList.add('hidden');
        submitBtn.textContent = 'Stüdyoyu Aç';
      }
      setTimeout(() => passInput.focus(), 40);
    } catch (err) {
      submitBtn.disabled = false;
      errorEl.textContent = err.message || 'Sunucuya bağlanılamadı.';
    }
  }

  async _handleGateSubmit() {
    const passInput = document.getElementById('input-admin-passcode');
    const confirmInput = document.getElementById('input-admin-passcode-confirm');
    const submitBtn = document.getElementById('btn-admin-gate-submit');
    const errorEl = document.getElementById('admin-gate-error');

    const password = passInput.value.trim();
    errorEl.textContent = '';

    if (password.length < 4) {
      errorEl.textContent = 'Şifre en az 4 karakter olmalıdır.';
      return;
    }

    if (this.gateMode === 'setup') {
      if (password !== confirmInput.value.trim()) {
        errorEl.textContent = 'İki şifre alanı birbiriyle eşleşmiyor.';
        return;
      }
    }

    submitBtn.disabled = true;
    try {
      if (this.gateMode === 'setup') {
        await this.liveClient.setupAdmin(password);
      } else {
        await this.liveClient.loginAdmin(password);
      }
      passInput.value = '';
      confirmInput.value = '';
      this.app._hideAllModals();
      await this.openStudio();
    } catch (err) {
      errorEl.textContent = err.message || 'Doğrulama başarısız.';
    } finally {
      submitBtn.disabled = false;
    }
  }

  // =========================================================================
  // 2. STUDIO SHELL & NAVIGATION
  // =========================================================================
  _bindStudioShellEvents() {
    const exitBtn = document.getElementById('btn-admin-exit');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => this.closeStudio(false));
    }

    const lockBtn = document.getElementById('btn-admin-lock');
    if (lockBtn) {
      lockBtn.addEventListener('click', () => this.closeStudio(true));
    }

    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.adminTab;
        if (tab) this.switchTab(tab);
      });
    });

    this._bindEconomyEvents();
    this._bindPlayersEvents();
    this._bindEditorEvents();
  }

  async openStudio() {
    this.isOpen = true;
    this.app.bgPhysics.stop();
    const screen = document.getElementById('screen-admin');
    if (screen) screen.classList.add('active');
    document.body.dataset.state = 'admin';

    try {
      await this.liveClient.fetchAdminConfig();
    } catch (err) {
      this._showStatus(err.message || 'Sunucu ayarları alınamadı.', true);
    }

    this._renderPersistenceBadge();
    this.switchTab(this.activeTab);
  }

  closeStudio(clearSession = false) {
    this._stopEditorPlayTest();
    this.isOpen = false;
    if (clearSession) {
      this.liveClient.logoutAdmin();
    }
    const screen = document.getElementById('screen-admin');
    if (screen) screen.classList.remove('active');
    if (typeof this.app._routeAfterAdminClose === 'function') {
      this.app._routeAfterAdminClose();
    } else {
      this.app._enterTitleScreen();
    }
  }

  switchTab(tab) {
    if (tab !== 'editor') {
      this._stopEditorPlayTest();
    }
    this.activeTab = tab;

    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.adminTab === tab);
    });
    document.querySelectorAll('.admin-tab-pane').forEach((pane) => {
      pane.classList.toggle('hidden', pane.id !== `admin-pane-${tab}`);
    });

    if (tab === 'economy') {
      this._renderEconomyTab();
    } else if (tab === 'players') {
      this._loadAndRenderPlayers();
    } else if (tab === 'editor') {
      this._initEditorIfNeeded();
      this._renderEditorSidebar();
      this._drawEditorCanvas();
    }
  }

  _renderPersistenceBadge() {
    const badge = document.getElementById('admin-persistence-badge');
    if (!badge) return;
    const st = this.liveClient.serverStatus || {};
    badge.classList.remove('badge-durable', 'badge-warn', 'badge-disk');

    if (st.persistenceMode === 'postgres') {
      badge.textContent = 'PostgreSQL Kalıcı (Render Uyku Korumalı)';
      badge.classList.add('badge-durable');
    } else if (st.ephemeralWarning) {
      badge.textContent = 'Geçici Disk Uyarısı · DATABASE_URL Önerilir';
      badge.classList.add('badge-warn');
    } else {
      badge.textContent = 'Kalıcı Disk Depolama (DATA_DIR)';
      badge.classList.add('badge-disk');
    }
  }

  _showStatus(msg, isError = false) {
    const el = document.getElementById('admin-global-status');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-error', isError);
    el.classList.remove('hidden');
    clearTimeout(this._statusTimer);
    this._statusTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 4500);
  }

  // =========================================================================
  // 3. TAB 1 — SPEED, SHOP PRICES & FULL BACKUP
  // =========================================================================
  _bindEconomyEvents() {
    const speedSlider = document.getElementById('admin-speed-slider');
    const speedVal = document.getElementById('admin-speed-val');
    if (speedSlider && speedVal) {
      speedSlider.addEventListener('input', () => {
        speedVal.textContent = `${Number(speedSlider.value).toFixed(2)}x`;
      });
    }

    document.querySelectorAll('[data-speed-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.speedPreset);
        if (speedSlider && speedVal && Number.isFinite(val)) {
          speedSlider.value = String(val);
          speedVal.textContent = `${val.toFixed(2)}x`;
        }
      });
    });

    const saveBtn = document.getElementById('btn-admin-save-economy');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        await this._saveEconomyConfig();
      });
    }

    const exportBtn = document.getElementById('btn-admin-backup-export');
    if (exportBtn) {
      exportBtn.addEventListener('click', async () => {
        try {
          const data = await this.liveClient.exportLiveOpsBackup();
          const json = JSON.stringify(data, null, 2);
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `prisma_slice_liveops_backup_${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          this._showStatus('Tüm canlı veriler ve Oyuncu ID yedeği indirildi.');
        } catch (err) {
          this._showStatus(err.message || 'Yedek indirilemedi.', true);
        }
      });
    }

    const importInput = document.getElementById('input-admin-backup-import');
    if (importInput) {
      importInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const parsed = JSON.parse(String(reader.result || ''));
            const res = await this.liveClient.importLiveOpsBackup(parsed);
            this._renderEconomyTab();
            this._showStatus(
              `Yedek geri yüklendi! (${res.restoredPlayers} oyuncu kaydı ve canlı ayarlar aktif.)`
            );
          } catch (err) {
            this._showStatus(err.message || 'Geçersiz yedek dosyası.', true);
          } finally {
            importInput.value = '';
          }
        };
        reader.readAsText(file);
      });
    }
  }

  _renderEconomyTab() {
    const cfg = this.liveClient.liveConfig;
    const speedSlider = document.getElementById('admin-speed-slider');
    const speedVal = document.getElementById('admin-speed-val');
    const speed = this.liveClient.getGameSpeed();
    if (speedSlider && speedVal) {
      speedSlider.value = String(speed);
      speedVal.textContent = `${speed.toFixed(2)}x`;
    }

    const revLabel = document.getElementById('admin-revision-label');
    if (revLabel) {
      revLabel.textContent = `Revizyon #${cfg.revision || 1}`;
    }

    const grid = document.getElementById('admin-prices-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const fields = [
      {
        group: 'ingame',
        key: 'ingamePowerupCost',
        label: 'Oyun İçi Güçlendirme Bedeli',
        val: this.liveClient.getIngamePowerupCost(),
      },
      {
        group: 'adRewardDust',
        key: 'adRewardDust',
        label: 'Ödüllü Reklam: Dust Ödülü',
        val: this.liveClient.getAdRewardDust(),
      },
      {
        group: 'adCooldownSec',
        key: 'adCooldownSec',
        label: 'Ödüllü Reklam: Bekleme (sn)',
        val: this.liveClient.getAdCooldownSec(),
      },
      {
        group: 'powerups',
        key: 'quake',
        label: 'Mağaza: Sarsıntı (+1)',
        val: this.liveClient.getPowerupShopCosts().quake,
      },
      {
        group: 'powerups',
        key: 'chroma',
        label: 'Mağaza: Renk Dönüştür (+1)',
        val: this.liveClient.getPowerupShopCosts().chroma,
      },
      {
        group: 'powerups',
        key: 'blade',
        label: 'Mağaza: Ekstra Kesik (+1)',
        val: this.liveClient.getPowerupShopCosts().blade,
      },
      ...WORKSHOP_BLOCK_THEMES.map((tItem) => ({
        group: 'themes',
        key: tItem.id,
        label: `Tema: ${tItem.nameTr}`,
        val: this.liveClient.getThemeCost(tItem.id, tItem.cost),
      })),
      ...WORKSHOP_TRAILS.map((tr) => ({
        group: 'trails',
        key: tr.id,
        label: `İz: ${tr.nameTr}`,
        val: this.liveClient.getTrailCost(tr.id, tr.cost),
      })),
      ...WORKSHOP_FINISHES.map((fin) => ({
        group: 'finishes',
        key: fin.id,
        label: `Cam: ${fin.nameTr}`,
        val: this.liveClient.getFinishCost(fin.id, fin.cost),
      })),
    ];

    for (const f of fields) {
      const row = document.createElement('div');
      row.className = 'admin-price-field';

      const lbl = document.createElement('label');
      lbl.textContent = f.label;
      lbl.htmlFor = `price-${f.group}-${f.key}`;

      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '50000';
      input.step = '1';
      input.id = `price-${f.group}-${f.key}`;
      input.className = 'admin-input tabular-nums';
      input.dataset.priceGroup = f.group;
      input.dataset.priceKey = f.key;
      input.value = String(f.val);

      row.appendChild(lbl);
      row.appendChild(input);
      grid.appendChild(row);
    }
  }

  async _saveEconomyConfig() {
    const speedSlider = document.getElementById('admin-speed-slider');
    const gameSpeed = Number(speedSlider?.value || 0.84);

    const shopPrices = {
      ingamePowerupCost: 50,
      adRewardDust: 50,
      adCooldownSec: 30,
      powerups: {},
      themes: {},
      trails: {},
      finishes: {},
    };

    document.querySelectorAll('[data-price-group]').forEach((input) => {
      const group = input.dataset.priceGroup;
      const key = input.dataset.priceKey;
      const num = Math.max(0, Math.round(Number(input.value) || 0));
      if (group === 'ingame') {
        shopPrices.ingamePowerupCost = num;
      } else if (group === 'adRewardDust') {
        shopPrices.adRewardDust = num;
      } else if (group === 'adCooldownSec') {
        shopPrices.adCooldownSec = Math.max(5, num);
      } else if (shopPrices[group]) {
        shopPrices[group][key] = num;
      }
    });

    const saveBtn = document.getElementById('btn-admin-save-economy');
    if (saveBtn) saveBtn.disabled = true;
    try {
      await this.liveClient.publishConfig({ gameSpeed, shopPrices });
      this._renderEconomyTab();
      this.app._refreshTitleSummary();
      this._showStatus(
        `Canlı güncellendi! Hız: ${gameSpeed.toFixed(2)}x ve güncel mağaza fiyatları yayınlandı.`
      );
    } catch (err) {
      this._showStatus(err.message || 'Fiyat/Hız ayarları kaydedilemedi.', true);
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  // =========================================================================
  // 4. TAB 2 — PLAYER ID REGISTRY
  // =========================================================================
  _bindPlayersEvents() {
    const searchInput = document.getElementById('admin-player-search');
    const refreshBtn = document.getElementById('btn-admin-players-refresh');

    if (searchInput) {
      let timer = null;
      searchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => this._loadAndRenderPlayers(), 240);
      });
    }
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => this._loadAndRenderPlayers());
    }
  }

  async _loadAndRenderPlayers() {
    const listEl = document.getElementById('admin-players-list');
    const countEl = document.getElementById('admin-players-count');
    const searchVal = document.getElementById('admin-player-search')?.value || '';
    if (!listEl) return;

    listEl.innerHTML = '';
    const loadingDiv = document.createElement('div');
    loadingDiv.className = 'admin-empty-state';
    loadingDiv.textContent = 'Oyuncu kayıtları yükleniyor...';
    listEl.appendChild(loadingDiv);

    try {
      const players = await this.liveClient.fetchPlayers(searchVal);
      if (countEl) countEl.textContent = `${players.length} Oyuncu`;
      listEl.innerHTML = '';

      if (players.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'admin-empty-state';
        const cleanQuery = searchVal.trim();
        if (cleanQuery) {
          empty.innerHTML = `<strong>Aramanızla eşleşen "@${cleanQuery.replace(/^@/, '')}" veya "${cleanQuery}" bu sunucu veritabanında bulunamadı.</strong><br><small style="color:#94A3B8; display:inline-block; margin-top:6px;">İpucu: AI Studio önizleme ile Render (onrender.com) iki bağımsız sunucudur. AI Studio'daki hesap ve ilerlemenizi Render'a aktarmak için Tab 4'ten <em>Live-Ops Yedek İndir</em> yapıp Render'da <em>Yedek Geri Yükle</em> yapabilirsiniz.</small>`;
        } else {
          empty.textContent = 'Henüz bu sunucuya kayıtlı hesap veya oyuncu yok. İlk hesap açıldığında otomatik olarak burada listelenir.';
        }
        listEl.appendChild(empty);
        return;
      }

      for (const p of players) {
        listEl.appendChild(this._buildPlayerRow(p));
      }
    } catch (err) {
      listEl.innerHTML = '';
      const errDiv = document.createElement('div');
      errDiv.className = 'admin-empty-state is-error';
      errDiv.textContent = err.message || 'Oyuncu listesi alınamadı.';
      listEl.appendChild(errDiv);
    }
  }

  _buildPlayerRow(p) {
    const row = document.createElement('div');
    row.className = 'admin-player-row';

    const info = document.createElement('div');
    info.className = 'admin-player-info';

    const idRow = document.createElement('div');
    idRow.className = 'admin-player-id-line';

    if (p.username) {
      const userBadge = document.createElement('span');
      userBadge.className = 'admin-player-username';
      userBadge.textContent = `@${p.username}`;
      idRow.appendChild(userBadge);
    }

    const idBadge = document.createElement('span');
    idBadge.className = 'admin-player-id tabular-nums';
    idBadge.textContent = p.playerId;
    idRow.appendChild(idBadge);

    if (p.accountId) {
      const accBadge = document.createElement('span');
      accBadge.className = 'admin-player-accid tabular-nums';
      accBadge.textContent = p.accountId;
      idRow.appendChild(accBadge);
    }

    if (!p.username || (p.nickname && p.nickname !== p.username)) {
      const nickSpan = document.createElement('span');
      nickSpan.className = 'admin-player-nick';
      nickSpan.textContent = p.nickname || 'Oyuncu';
      idRow.appendChild(nickSpan);
    }

    const currentSave = this.app.saveManager.data;
    const isSelf =
      p.playerId === currentSave.playerId ||
      (p.accountId && p.accountId === currentSave.account?.accountId);

    if (isSelf) {
      const selfTag = document.createElement('span');
      selfTag.className = 'admin-tag-self';
      selfTag.textContent = 'Bu Cihaz';
      idRow.appendChild(selfTag);
    }

    const meta = document.createElement('div');
    meta.className = 'admin-player-meta tabular-nums';
    meta.textContent = `Dust: ${p.prismDust} · Açık Svy: ${p.highestUnlockedLevel} · Tamamlanan: ${
      p.stats?.completedLevels || 0
    } · Yıldız: ${p.stats?.totalStars || 0} · ${
      p.unlockAllOverride ? 'TÜM BÖLÜMLER AÇIK' : 'Normal İlerleme'
    }`;

    info.append(idRow, meta);

    const actions = document.createElement('div');
    actions.className = 'admin-player-actions';

    const targetKey = p.username ? `@${p.username}` : p.playerId;

    const plus100 = document.createElement('button');
    plus100.type = 'button';
    plus100.className = 'btn-metal admin-btn-sm';
    plus100.textContent = '+100 Dust';
    plus100.addEventListener('click', () => this._mutatePlayer(targetKey, { addDust: 100 }, isSelf));

    const plus500 = document.createElement('button');
    plus500.type = 'button';
    plus500.className = 'btn-metal admin-btn-sm';
    plus500.textContent = '+500 Dust';
    plus500.addEventListener('click', () => this._mutatePlayer(targetKey, { addDust: 500 }, isSelf));

    const dustGroup = document.createElement('div');
    dustGroup.className = 'admin-player-field-group';

    const dustInput = document.createElement('input');
    dustInput.type = 'number';
    dustInput.min = '0';
    dustInput.max = '9999999';
    dustInput.value = String(p.prismDust);
    dustInput.className = 'admin-input admin-input-compact tabular-nums';
    dustInput.setAttribute('aria-label', `${targetKey} Dust miktarı`);

    const setDustBtn = document.createElement('button');
    setDustBtn.type = 'button';
    setDustBtn.className = 'btn-primary-gold admin-btn-sm';
    setDustBtn.textContent = 'Dust Ayarla';
    setDustBtn.addEventListener('click', () =>
      this._mutatePlayer(
        targetKey,
        { setDust: Math.max(0, Math.round(Number(dustInput.value) || 0)) },
        isSelf
      )
    );
    dustGroup.append(dustInput, setDustBtn);

    const lvlGroup = document.createElement('div');
    lvlGroup.className = 'admin-player-field-group';

    const maxLvls = Math.max(30, this.liveClient.getTotalLevelsCount());
    const lvlInput = document.createElement('input');
    lvlInput.type = 'number';
    lvlInput.min = '1';
    lvlInput.max = String(maxLvls);
    lvlInput.value = String(p.highestUnlockedLevel || 1);
    lvlInput.className = 'admin-input admin-input-compact tabular-nums';
    lvlInput.style.width = '72px';
    lvlInput.setAttribute('aria-label', `${targetKey} Açık Seviye`);

    const setLvlBtn = document.createElement('button');
    setLvlBtn.type = 'button';
    setLvlBtn.className = 'btn-metal admin-btn-sm';
    setLvlBtn.textContent = 'Seviye Ayarla';
    setLvlBtn.addEventListener('click', () =>
      this._mutatePlayer(
        targetKey,
        {
          highestUnlockedLevel: Math.max(
            1,
            Math.min(maxLvls, Math.round(Number(lvlInput.value) || 1))
          ),
        },
        isSelf
      )
    );
    lvlGroup.append(lvlInput, setLvlBtn);

    const unlockBtn = document.createElement('button');
    unlockBtn.type = 'button';
    unlockBtn.className = p.unlockAllOverride ? 'btn-danger-outline admin-btn-sm' : 'btn-metal admin-btn-sm';
    unlockBtn.textContent = p.unlockAllOverride ? 'Tüm Kilitleri Kapat' : 'Tüm Bölümleri Aç';
    unlockBtn.addEventListener('click', () =>
      this._mutatePlayer(targetKey, { unlockAllOverride: !p.unlockAllOverride }, isSelf)
    );

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-danger-outline admin-btn-sm';
    deleteBtn.textContent = 'Hesabı/Kaydı Sil';
    deleteBtn.title = 'Oyuncu ve hesap kaydını kalıcı olarak sil';
    deleteBtn.addEventListener('click', async () => {
      const confirmMsg = `${targetKey} oyuncu/hesap kaydı kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`;
      if (!window.confirm(confirmMsg)) return;
      try {
        await this.liveClient.deletePlayer(targetKey);
        if (isSelf) {
          this.liveClient.setSessionToken(null);
          this.app.saveManager.resetForLogout();
          this.app._initPreferences();
        }
        await this._loadAndRenderPlayers();
        this._showStatus(`${targetKey} kalıcı olarak silindi.`);
      } catch (err) {
        this._showStatus(err.message || 'Silme işlemi başarısız oldu.', true);
      }
    });

    actions.append(plus100, plus500, dustGroup, lvlGroup, unlockBtn, deleteBtn);
    row.append(info, actions);
    return row;
  }

  async _mutatePlayer(targetKey, patch, isSelf = false) {
    try {
      await this.liveClient.updatePlayer(targetKey, patch);
      if (
        isSelf ||
        targetKey === this.app.saveManager.data.playerId ||
        (this.app.saveManager.data.account?.username &&
          targetKey.replace(/^@/, '').toLowerCase() ===
            this.app.saveManager.data.account.username.toLowerCase())
      ) {
        await this.app._syncWithLiveServer();
      }
      await this._loadAndRenderPlayers();
      this._showStatus(`${targetKey} güncellendi.`);
    } catch (err) {
      this._showStatus(err.message || 'Oyuncu güncellenemedi.', true);
    }
  }

  // =========================================================================
  // 5. TAB 3 — NO-CODE DRAG & DROP CHAMBER STUDIO
  // =========================================================================
  _initEditorIfNeeded() {
    if (!this.editorLevel) {
      const levels = this.liveClient.getLevels();
      this.editorLevel = structuredClone(levels[0]);
      this.selectedItem = this.editorLevel.crystals.length > 0 ? { kind: 'crystal', index: 0 } : null;
    }
    this._populateEditorLevelDropdown();
  }

  _populateEditorLevelDropdown() {
    const select = document.getElementById('admin-editor-level-select');
    if (!select) return;
    const levels = this.liveClient.getLevels();
    const currentId = this.editorLevel?.id || levels[0].id;
    const overrides = this.liveClient.liveConfig?.levelOverrides || {};

    select.innerHTML = '';
    let hasCurrent = false;
    for (const lvl of levels) {
      const opt = document.createElement('option');
      opt.value = String(lvl.id);
      const tag = lvl.id > 30 ? ' [Özel]' : overrides[String(lvl.id)] ? ' [Düzenlendi]' : '';
      opt.textContent = `Bölüm ${lvl.id} — ${lvl.nameTr}${tag}`;
      if (lvl.id === currentId) {
        opt.selected = true;
        hasCurrent = true;
      }
      select.appendChild(opt);
    }
    if (!hasCurrent && this.editorLevel) {
      const draftOpt = document.createElement('option');
      draftOpt.value = String(this.editorLevel.id);
      draftOpt.textContent = `Bölüm ${this.editorLevel.id} — ${this.editorLevel.nameTr} [Taslak]`;
      draftOpt.selected = true;
      select.appendChild(draftOpt);
    }
  }

  _bindEditorEvents() {
    const select = document.getElementById('admin-editor-level-select');
    if (select) {
      select.addEventListener('change', () => {
        this._stopEditorPlayTest();
        const id = Number(select.value);
        const lvl = this.liveClient.getLevelById(id);
        this.editorLevel = structuredClone(lvl);
        this.selectedItem = this.editorLevel.crystals.length > 0 ? { kind: 'crystal', index: 0 } : null;
        this._renderEditorSidebar();
        this._drawEditorCanvas();
      });
    }

    const newBtn = document.getElementById('btn-editor-new-level');
    if (newBtn) {
      newBtn.addEventListener('click', () => {
        this._stopEditorPlayTest();
        const levels = this.liveClient.getLevels();
        const nextId = Math.max(30, ...levels.map((l) => l.id)) + 1;
        this.editorLevel = {
          id: nextId,
          chapter: Math.ceil(nextId / 5),
          nameTr: `Özel Oda ${nextId}`,
          nameEn: `Custom Chamber ${nextId}`,
          blades: 3,
          starScores: [450, 900, 1400],
          basin: 'funnel',
          crystals: [
            {
              color: 'amber',
              pinned: true,
              crystalType: 'normal',
              points: createCrystalPolygon('hex', 330, 175, 48, 0),
            },
            {
              color: 'cyan',
              pinned: true,
              crystalType: 'normal',
              points: createCrystalPolygon('dia', 570, 175, 48, 0),
            },
          ],
          blocks: [{ type: 'steel', x: 450, y: 385, w: 140, h: 16, angle: 0 }],
        };
        this.selectedItem = { kind: 'crystal', index: 0 };
        this._populateEditorLevelDropdown();
        this._renderEditorSidebar();
        this._drawEditorCanvas();
        this._showStatus(`Yeni taslak Bölüm ${nextId} oluşturuldu. Kaydetmek için "Canlı Yayınla"ya basın.`);
      });
    }

    const resetOrDelBtn = document.getElementById('btn-editor-delete-level');
    if (resetOrDelBtn) {
      resetOrDelBtn.addEventListener('click', async () => {
        if (!this.editorLevel) return;
        this._stopEditorPlayTest();
        const id = this.editorLevel.id;
        try {
          await this.liveClient.deleteLevel(id);
          const refreshed = this.liveClient.getLevels();
          const fallback = refreshed.find((l) => l.id === id) || refreshed[0];
          this.editorLevel = structuredClone(fallback);
          this.selectedItem = this.editorLevel.crystals.length > 0 ? { kind: 'crystal', index: 0 } : null;
          this._populateEditorLevelDropdown();
          this._renderEditorSidebar();
          this._drawEditorCanvas();
          this._showStatus(
            id <= 30
              ? `Bölüm ${id} orijinal haline sıfırlandı.`
              : `Özel Bölüm ${id} kaldırıldı.`
          );
        } catch (err) {
          this._showStatus(err.message || 'Bölüm silinemedi.', true);
        }
      });
    }

    // Palette quick-add buttons
    document.querySelectorAll('[data-add-piece]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.editorLevel || this.isTesting) return;
        this._addPalettePiece(btn.dataset.addPiece);
      });
    });

    // Live Test toggle
    const testBtn = document.getElementById('btn-editor-test');
    if (testBtn) {
      testBtn.addEventListener('click', () => {
        if (this.isTesting) {
          this._stopEditorPlayTest();
        } else {
          this._startEditorPlayTest();
        }
      });
    }

    // Publish Level button
    const publishBtn = document.getElementById('btn-editor-publish');
    if (publishBtn) {
      publishBtn.addEventListener('click', async () => {
        if (!this.editorLevel) return;
        publishBtn.disabled = true;
        try {
          await this.liveClient.publishLevel(this.editorLevel);
          this._populateEditorLevelDropdown();
          this.app._refreshTitleSummary();
          this._showStatus(`Bölüm ${this.editorLevel.id} canlı sunucuya yayınlandı!`);
        } catch (err) {
          this._showStatus(err.message || 'Bölüm yayınlanamadı.', true);
        } finally {
          publishBtn.disabled = false;
        }
      });
    }

    // Canvas drag & test events
    this._bindEditorCanvasPointer();
  }

  _addPalettePiece(kind) {
    const shape = document.getElementById('palette-crystal-shape')?.value || 'hex';
    const color = document.getElementById('palette-crystal-color')?.value || 'amber';
    const isResonance = Boolean(document.getElementById('palette-crystal-resonance')?.checked);
    const offset = (this.editorLevel.crystals.length + this.editorLevel.blocks.length) % 5;
    const cx = 360 + offset * 42;
    const cy = 220 + (offset % 3) * 38;

    if (kind === 'crystal') {
      this.editorLevel.crystals.push({
        color,
        pinned: true,
        crystalType: isResonance ? 'resonance' : 'normal',
        points: createCrystalPolygon(shape, cx, Math.min(260, cy), 46, 0),
      });
      this.selectedItem = { kind: 'crystal', index: this.editorLevel.crystals.length - 1 };
    } else if (kind === 'steel') {
      this.editorLevel.blocks.push({ type: 'steel', x: 450, y: 360, w: 160, h: 18, angle: 0 });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'ice') {
      this.editorLevel.blocks.push({ type: 'ice', x: 450, y: 340, w: 180, h: 24, angle: 0, hp: 2 });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'encased_ice') {
      this.editorLevel.blocks.push({
        type: 'ice',
        x: 450,
        y: 240,
        w: 96,
        h: 68,
        angle: 0,
        hp: 2,
        pinned: true,
        containsColor: color,
      });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'splitter') {
      this.editorLevel.blocks.push({ type: 'splitter', x: 450, y: 330, r: 26, angle: 0 });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'bumper') {
      this.editorLevel.blocks.push({ type: 'bumper', x: 300, y: 495, r: 28, power: 18, aimX: 450 });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'portal') {
      const hexCol = CRYSTAL_COLORS[color]?.glow || '#38BDF8';
      this.editorLevel.blocks.push({
        type: 'portal',
        x: 270,
        y: 450,
        targetX: 620,
        targetY: 200,
        r: 30,
        pairId: `P${this.editorLevel.blocks.length + 1}`,
        color: hexCol,
      });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'wind') {
      this.editorLevel.blocks.push({
        type: 'wind',
        x: 450,
        y: 310,
        w: 220,
        h: 110,
        fx: 0.0022,
        fy: -0.0005,
      });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'gravity_zone') {
      this.editorLevel.blocks.push({
        type: 'gravity_zone',
        x: 310,
        y: 380,
        w: 180,
        h: 180,
        mode: 'anti',
        fx: 0.0012,
      });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    } else if (kind === 'tint') {
      this.editorLevel.blocks.push({ type: 'tint', x: 450, y: 330, w: 145, h: 36, color });
      this.selectedItem = { kind: 'block', index: this.editorLevel.blocks.length - 1 };
    }

    this._renderEditorSidebar();
    this._drawEditorCanvas();
  }

  _canvasPointFromPointer(e) {
    const canvas = document.getElementById('admin-editor-canvas');
    if (!canvas) return { x: 450, y: 320 };
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * ARENA_WIDTH;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * ARENA_HEIGHT;
    return { x, y };
  }

  _hitTestEditorItem(pt) {
    if (!this.editorLevel) return null;

    // 1. Check Portal Exit handles first so users can drag destinations easily
    for (let i = this.editorLevel.blocks.length - 1; i >= 0; i--) {
      const b = this.editorLevel.blocks[i];
      if (b.type === 'portal') {
        if (Math.hypot(pt.x - b.targetX, pt.y - b.targetY) <= (b.r || 30) + 6) {
          return { kind: 'portalExit', index: i, offsetX: pt.x - b.targetX, offsetY: pt.y - b.targetY };
        }
      }
    }

    // 2. Check Crystals
    for (let i = this.editorLevel.crystals.length - 1; i >= 0; i--) {
      const c = this.editorLevel.crystals[i];
      if (pointInPolygon(pt, c.points)) {
        const cen = centroid(c.points);
        return { kind: 'crystal', index: i, offsetX: pt.x - cen.x, offsetY: pt.y - cen.y };
      }
    }

    // 3. Check Blocks
    for (let i = this.editorLevel.blocks.length - 1; i >= 0; i--) {
      const b = this.editorLevel.blocks[i];
      if (b.type === 'splitter' || b.type === 'bumper' || b.type === 'portal') {
        const r = b.r || 28;
        if (Math.hypot(pt.x - b.x, pt.y - b.y) <= r + 6) {
          return { kind: 'block', index: i, offsetX: pt.x - b.x, offsetY: pt.y - b.y };
        }
      } else {
        const poly = rectToPolygon(b.x, b.y, Math.max(30, b.w || 120), Math.max(24, b.h || 24), b.angle || 0);
        if (pointInPolygon(pt, poly)) {
          return { kind: 'block', index: i, offsetX: pt.x - b.x, offsetY: pt.y - b.y };
        }
      }
    }
    return null;
  }

  _bindEditorCanvasPointer() {
    const canvas = document.getElementById('admin-editor-canvas');
    if (!canvas) return;

    canvas.addEventListener('pointerdown', (e) => {
      const pt = this._canvasPointFromPointer(e);

      if (this.isTesting && this.testPhysics) {
        if (this.testPhysics.bladesLeft <= 0) return;
        this.testDrag.active = true;
        this.testDrag.pointerId = e.pointerId;
        this.testDrag.start = pt;
        this.testDrag.end = pt;
        this.testDrag.ribbon = [pt];
        try {
          canvas.setPointerCapture?.(e.pointerId);
        } catch {}
        return;
      }

      const hit = this._hitTestEditorItem(pt);
      if (hit) {
        this.selectedItem = { kind: hit.kind, index: hit.index };
        this.dragInfo = {
          kind: hit.kind,
          index: hit.index,
          offsetX: hit.offsetX,
          offsetY: hit.offsetY,
          lastX: pt.x,
          lastY: pt.y,
        };
        try {
          canvas.setPointerCapture?.(e.pointerId);
        } catch {}
      } else {
        this.selectedItem = null;
      }
      this._renderEditorSidebar();
      this._drawEditorCanvas();
    });

    canvas.addEventListener('pointermove', (e) => {
      const pt = this._canvasPointFromPointer(e);

      if (this.isTesting && this.testPhysics) {
        if (!this.testDrag.active || e.pointerId !== this.testDrag.pointerId) return;
        const preview = this.testPhysics.previewSlice(this.testDrag.start, pt);
        this.testDrag.end = preview.end;
        this.testDrag.clipped = preview.clipped;
        this.testDrag.blockedAll = preview.blockedAll;
        this.testDrag.hitPoint = preview.hit;
        this.testDrag.ribbon.push(preview.end);
        if (this.testDrag.ribbon.length > 12) this.testDrag.ribbon.shift();
        return;
      }

      if (!this.dragInfo || !this.editorLevel) return;

      const clampedX = Math.max(135, Math.min(765, pt.x - this.dragInfo.offsetX));
      const clampedY = Math.max(68, Math.min(552, pt.y - this.dragInfo.offsetY));

      if (this.dragInfo.kind === 'crystal') {
        const cr = this.editorLevel.crystals[this.dragInfo.index];
        if (cr) {
          const cen = centroid(cr.points);
          const dx = clampedX - cen.x;
          const dy = clampedY - cen.y;
          cr.points = translatePolygon(cr.points, dx, dy);
        }
      } else if (this.dragInfo.kind === 'portalExit') {
        const blk = this.editorLevel.blocks[this.dragInfo.index];
        if (blk && blk.type === 'portal') {
          blk.targetX = Math.round(clampedX);
          blk.targetY = Math.round(clampedY);
        }
      } else if (this.dragInfo.kind === 'block') {
        const blk = this.editorLevel.blocks[this.dragInfo.index];
        if (blk) {
          blk.x = Math.round(clampedX);
          blk.y = Math.round(clampedY);
        }
      }

      this._drawEditorCanvas();
    });

    const endPointer = (e) => {
      if (this.isTesting && this.testPhysics) {
        if (!this.testDrag.active) return;
        const start = { ...this.testDrag.start };
        const end = this._canvasPointFromPointer(e);
        this.testDrag.active = false;
        this.testDrag.pointerId = null;
        this.testDrag.ribbon = [];
        if (Math.hypot(end.x - start.x, end.y - start.y) >= 10) {
          this.testPhysics.executeSlice(start, end, null);
        }
        return;
      }

      if (this.dragInfo) {
        this.dragInfo = null;
        this._renderEditorSidebar();
      }
    };

    const cancelDrag = (e) => {
      if (e?.pointerId !== undefined) {
        try {
          if (canvas.hasPointerCapture?.(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        } catch {}
      }
      this.testDrag.active = false;
      this.testDrag.pointerId = null;
      this.testDrag.ribbon = [];
      if (this.dragInfo) {
        this.dragInfo = null;
        this._renderEditorSidebar();
      }
    };

    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', cancelDrag);
    canvas.addEventListener('lostpointercapture', cancelDrag);
    window.addEventListener('blur', () => cancelDrag());
  }

  _drawEditorCanvas() {
    if (this.isTesting) return;
    const canvas = document.getElementById('admin-editor-canvas');
    if (!canvas || !this.editorLevel) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = ARENA_WIDTH;
    canvas.height = ARENA_HEIGHT;

    // 1. Background & Subtle Grid
    ctx.fillStyle = '#090E1A';
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 150; x <= 750; x += 50) {
      ctx.beginPath();
      ctx.moveTo(x, CHAMBER_BOUNDS.innerTop);
      ctx.lineTo(x, CHAMBER_BOUNDS.innerBottom);
      ctx.stroke();
    }
    for (let y = 100; y <= 550; y += 50) {
      ctx.beginPath();
      ctx.moveTo(CHAMBER_BOUNDS.innerLeft, y);
      ctx.lineTo(CHAMBER_BOUNDS.innerRight, y);
      ctx.stroke();
    }

    // 2. Chamber Walls & Basin Floor
    ctx.fillStyle = '#1E293B';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.lineWidth = 2;
    ctx.fillRect(
      CHAMBER_BOUNDS.leftWallX - CHAMBER_BOUNDS.wallThickness * 0.5,
      CHAMBER_BOUNDS.ceilingY,
      CHAMBER_BOUNDS.wallThickness,
      CHAMBER_BOUNDS.floorY - CHAMBER_BOUNDS.ceilingY
    );
    ctx.fillRect(
      CHAMBER_BOUNDS.rightWallX - CHAMBER_BOUNDS.wallThickness * 0.5,
      CHAMBER_BOUNDS.ceilingY,
      CHAMBER_BOUNDS.wallThickness,
      CHAMBER_BOUNDS.floorY - CHAMBER_BOUNDS.ceilingY
    );
    ctx.fillRect(
      CHAMBER_BOUNDS.leftWallX,
      CHAMBER_BOUNDS.floorY - 12,
      CHAMBER_BOUNDS.rightWallX - CHAMBER_BOUNDS.leftWallX,
      24
    );
    if (this.editorLevel.basin !== 'flat') {
      ctx.beginPath();
      ctx.moveTo(CHAMBER_BOUNDS.innerLeft, 480);
      ctx.lineTo(CHAMBER_BOUNDS.innerLeft + 170, CHAMBER_BOUNDS.innerBottom);
      ctx.lineTo(CHAMBER_BOUNDS.innerLeft, CHAMBER_BOUNDS.innerBottom);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(CHAMBER_BOUNDS.innerRight, 480);
      ctx.lineTo(CHAMBER_BOUNDS.innerRight - 170, CHAMBER_BOUNDS.innerBottom);
      ctx.lineTo(CHAMBER_BOUNDS.innerRight, CHAMBER_BOUNDS.innerBottom);
      ctx.closePath();
      ctx.fill();
    }

    // 3. Draw Blocks
    this.editorLevel.blocks.forEach((b, idx) => {
      const isSelected =
        (this.selectedItem?.kind === 'block' || this.selectedItem?.kind === 'portalExit') &&
        this.selectedItem.index === idx;
      ctx.save();
      if (b.type === 'steel' || b.type === 'ice' || b.type === 'wind' || b.type === 'gravity_zone' || b.type === 'tint') {
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle || 0);
        const w = b.w || 140;
        const h = b.h || 24;
        if (b.type === 'steel') {
          ctx.fillStyle = '#334155';
          ctx.strokeStyle = isSelected ? '#FBBF24' : '#94A3B8';
        } else if (b.type === 'ice') {
          ctx.fillStyle = b.containsColor ? 'rgba(125, 211, 252, 0.36)' : 'rgba(186, 230, 253, 0.25)';
          ctx.strokeStyle = isSelected ? '#FBBF24' : '#7DD3FC';
        } else if (b.type === 'wind') {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
          ctx.strokeStyle = isSelected ? '#FBBF24' : '#38BDF8';
          ctx.setLineDash([6, 4]);
        } else if (b.type === 'gravity_zone') {
          ctx.fillStyle = b.mode === 'hyper' ? 'rgba(244, 63, 94, 0.14)' : 'rgba(167, 139, 250, 0.14)';
          ctx.strokeStyle = isSelected ? '#FBBF24' : '#A78BFA';
          ctx.setLineDash([6, 4]);
        } else {
          const tintCol = CRYSTAL_COLORS[b.color] || CRYSTAL_COLORS.cyan;
          ctx.fillStyle = tintCol.fill;
          ctx.strokeStyle = isSelected ? '#FBBF24' : tintCol.stroke;
        }
        ctx.lineWidth = isSelected ? 3 : 1.5;
        ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
        ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);

        if (b.type === 'ice' && b.containsColor) {
          const innerCol = CRYSTAL_COLORS[b.containsColor] || CRYSTAL_COLORS.ruby;
          ctx.fillStyle = innerCol.stroke;
          ctx.beginPath();
          ctx.arc(0, 0, Math.min(w, h) * 0.22, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (b.type === 'splitter' || b.type === 'bumper') {
        const r = b.r || 26;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.fillStyle = b.type === 'splitter' ? 'rgba(245, 158, 11, 0.28)' : 'rgba(251, 191, 36, 0.35)';
        ctx.strokeStyle = isSelected ? '#FFFFFF' : '#FBBF24';
        ctx.lineWidth = isSelected ? 3 : 2;
        ctx.fill();
        ctx.stroke();
      } else if (b.type === 'portal') {
        const r = b.r || 30;
        const pCol = b.color || '#38BDF8';
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = pCol;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.targetX, b.targetY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
        ctx.strokeStyle = isSelected ? '#FBBF24' : pCol;
        ctx.lineWidth = isSelected ? 3 : 2;
        ctx.fill();
        ctx.stroke();

        // Exit ring
        ctx.beginPath();
        ctx.arc(b.targetX, b.targetY, r * 0.72, 0, Math.PI * 2);
        ctx.strokeStyle = this.selectedItem?.kind === 'portalExit' && this.selectedItem.index === idx ? '#FBBF24' : pCol;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      ctx.restore();
    });

    // 4. Draw Crystals
    this.editorLevel.crystals.forEach((c, idx) => {
      const col = CRYSTAL_COLORS[c.color] || CRYSTAL_COLORS.amber;
      const isSelected = this.selectedItem?.kind === 'crystal' && this.selectedItem.index === idx;
      ctx.save();
      ctx.beginPath();
      const pts = c.points.map(normPt);
      pts.forEach(({ x: px, y: py }, i) => {
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = col.fill;
      ctx.strokeStyle = isSelected ? '#FFFFFF' : col.stroke;
      ctx.lineWidth = isSelected ? 3.2 : 2;
      ctx.fill();
      ctx.stroke();

      const cen = centroid(c.points);
      if (c.crystalType === 'resonance') {
        ctx.beginPath();
        ctx.arc(cen.x, cen.y, 12, 0, Math.PI * 2);
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (c.pinned) {
        ctx.beginPath();
        ctx.arc(cen.x, cen.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
      }
      ctx.restore();
    });
  }

  _renderEditorSidebar() {
    const lvl = this.editorLevel;
    if (!lvl) return;

    const propsEl = document.getElementById('admin-editor-level-props');
    if (propsEl) {
      propsEl.innerHTML = '';

      const makeInput = (label, type, val, onChange, extra = {}) => {
        const wrap = document.createElement('div');
        wrap.className = 'admin-prop-row';
        const l = document.createElement('label');
        l.textContent = label;
        const inp = document.createElement('input');
        inp.type = type;
        inp.className = 'admin-input';
        inp.value = String(val);
        Object.assign(inp, extra);
        inp.addEventListener('change', () => onChange(inp.value));
        wrap.append(l, inp);
        return wrap;
      };

      propsEl.appendChild(
        makeInput('Bölüm Adı (TR)', 'text', lvl.nameTr, (v) => {
          lvl.nameTr = v.trim() || lvl.nameTr;
        })
      );
      propsEl.appendChild(
        makeInput('Bölüm Adı (EN)', 'text', lvl.nameEn, (v) => {
          lvl.nameEn = v.trim() || lvl.nameEn;
        })
      );
      propsEl.appendChild(
        makeInput(
          'Kesik Hakkı (Blades)',
          'number',
          lvl.blades,
          (v) => {
            lvl.blades = Math.max(1, Math.min(25, Math.round(Number(v) || 3)));
          },
          { min: '1', max: '25' }
        )
      );

      const basinRow = document.createElement('div');
      basinRow.className = 'admin-prop-row';
      const bLbl = document.createElement('label');
      bLbl.textContent = 'Taban Tipi';
      const bSel = document.createElement('select');
      bSel.className = 'admin-input';
      for (const [val, txt] of [
        ['funnel', 'Huni (Eğimli)'],
        ['flat', 'Düz Taban'],
      ]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (lvl.basin === val) o.selected = true;
        bSel.appendChild(o);
      }
      bSel.addEventListener('change', () => {
        lvl.basin = bSel.value === 'flat' ? 'flat' : 'funnel';
        this._drawEditorCanvas();
      });
      basinRow.append(bLbl, bSel);
      propsEl.appendChild(basinRow);

      propsEl.appendChild(
        makeInput(
          '3★ Hedef Puanı',
          'number',
          lvl.starScores[2],
          (v) => {
            const s3 = Math.max(300, Math.round(Number(v) || 1200));
            lvl.starScores = [Math.round(s3 * 0.35), Math.round(s3 * 0.68), s3];
          },
          { min: '300', step: '50' }
        )
      );
    }

    // Selected Item Inspector
    const selEl = document.getElementById('admin-editor-selected-props');
    if (!selEl) return;
    selEl.innerHTML = '';

    if (!this.selectedItem) {
      const empty = document.createElement('p');
      empty.className = 'admin-muted-note';
      empty.textContent = 'Tuvalden bir kristal veya engel seçin ya da sol paletten yeni parça ekleyin.';
      selEl.appendChild(empty);
      return;
    }

    const { kind, index } = this.selectedItem;
    if (kind === 'crystal') {
      const cr = lvl.crystals[index];
      if (!cr) return;
      const cen = centroid(cr.points);

      const colorSelRow = document.createElement('div');
      colorSelRow.className = 'admin-prop-row';
      const clLbl = document.createElement('label');
      clLbl.textContent = 'Kristal Rengi';
      const clSel = document.createElement('select');
      clSel.className = 'admin-input';
      for (const [k, cObj] of Object.entries(CRYSTAL_COLORS)) {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = cObj.nameTr;
        if (cr.color === k) opt.selected = true;
        clSel.appendChild(opt);
      }
      clSel.addEventListener('change', () => {
        cr.color = clSel.value;
        this._drawEditorCanvas();
      });
      colorSelRow.append(clLbl, clSel);
      selEl.appendChild(colorSelRow);

      const toggleRow = document.createElement('div');
      toggleRow.className = 'admin-btn-row';
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = cr.pinned ? 'btn-primary-gold admin-btn-sm' : 'btn-metal admin-btn-sm';
      pinBtn.textContent = cr.pinned ? 'Asılı (Pinned): EVET' : 'Asılı (Pinned): HAYIR';
      pinBtn.addEventListener('click', () => {
        cr.pinned = !cr.pinned;
        this._renderEditorSidebar();
        this._drawEditorCanvas();
      });

      const resBtn = document.createElement('button');
      resBtn.type = 'button';
      resBtn.className = cr.crystalType === 'resonance' ? 'btn-primary-gold admin-btn-sm' : 'btn-metal admin-btn-sm';
      resBtn.textContent = cr.crystalType === 'resonance' ? 'Rezonans: AÇIK' : 'Rezonans: KAPALI';
      resBtn.addEventListener('click', () => {
        cr.crystalType = cr.crystalType === 'resonance' ? 'normal' : 'resonance';
        this._renderEditorSidebar();
        this._drawEditorCanvas();
      });
      toggleRow.append(pinBtn, resBtn);
      selEl.appendChild(toggleRow);

      const xformRow = document.createElement('div');
      xformRow.className = 'admin-btn-row';
      const rotL = document.createElement('button');
      rotL.type = 'button';
      rotL.className = 'btn-metal admin-btn-sm';
      rotL.textContent = '↺ -15°';
      rotL.addEventListener('click', () => {
        cr.points = rotatePolygonAroundCentroid(cr.points, -Math.PI / 12);
        this._drawEditorCanvas();
      });
      const rotR = document.createElement('button');
      rotR.type = 'button';
      rotR.className = 'btn-metal admin-btn-sm';
      rotR.textContent = '↻ +15°';
      rotR.addEventListener('click', () => {
        cr.points = rotatePolygonAroundCentroid(cr.points, Math.PI / 12);
        this._drawEditorCanvas();
      });
      const shrink = document.createElement('button');
      shrink.type = 'button';
      shrink.className = 'btn-metal admin-btn-sm';
      shrink.textContent = '− Boyut';
      shrink.addEventListener('click', () => {
        cr.points = scalePolygonAroundCentroid(cr.points, 0.9);
        this._drawEditorCanvas();
      });
      const grow = document.createElement('button');
      grow.type = 'button';
      grow.className = 'btn-metal admin-btn-sm';
      grow.textContent = '+ Boyut';
      grow.addEventListener('click', () => {
        cr.points = scalePolygonAroundCentroid(cr.points, 1.1);
        this._drawEditorCanvas();
      });
      xformRow.append(rotL, rotR, shrink, grow);
      selEl.appendChild(xformRow);

      const coordNote = document.createElement('div');
      coordNote.className = 'admin-muted-note tabular-nums';
      coordNote.textContent = `Merkez Konum: X=${Math.round(cen.x)}, Y=${Math.round(cen.y)}`;
      selEl.appendChild(coordNote);

      const actRow = document.createElement('div');
      actRow.className = 'admin-btn-row';
      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'btn-metal admin-btn-sm';
      dupBtn.textContent = 'Kopyala';
      dupBtn.addEventListener('click', () => {
        const copy = structuredClone(cr);
        copy.points = translatePolygon(copy.points, 45, 25);
        lvl.crystals.push(copy);
        this.selectedItem = { kind: 'crystal', index: lvl.crystals.length - 1 };
        this._renderEditorSidebar();
        this._drawEditorCanvas();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-danger-outline admin-btn-sm';
      delBtn.textContent = 'Kristali Sil';
      delBtn.addEventListener('click', () => {
        lvl.crystals.splice(index, 1);
        this.selectedItem = null;
        this._renderEditorSidebar();
        this._drawEditorCanvas();
      });
      actRow.append(dupBtn, delBtn);
      selEl.appendChild(actRow);
      return;
    }

    // Block / Portal Inspector
    const blk = lvl.blocks[index];
    if (!blk) return;

    const headerNote = document.createElement('div');
    headerNote.className = 'admin-muted-note tabular-nums';
    headerNote.textContent = `Seçili Engel: ${blk.type.toUpperCase()} (${Math.round(blk.x)}, ${Math.round(blk.y)})`;
    selEl.appendChild(headerNote);

    const addNumField = (label, currentVal, min, max, step, onSet) => {
      const wrap = document.createElement('div');
      wrap.className = 'admin-prop-row';
      const l = document.createElement('label');
      l.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.className = 'admin-input tabular-nums';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(currentVal);
      inp.addEventListener('change', () => {
        onSet(Number(inp.value));
        this._drawEditorCanvas();
      });
      wrap.append(l, inp);
      selEl.appendChild(wrap);
    };

    if ('w' in blk) {
      addNumField('Genişlik', blk.w, 14, 600, 5, (v) => {
        blk.w = Math.max(14, Math.min(600, Math.round(v || 100)));
      });
    }
    if ('h' in blk) {
      addNumField('Yükseklik', blk.h, 14, 480, 5, (v) => {
        blk.h = Math.max(14, Math.min(480, Math.round(v || 24)));
      });
    }
    if ('r' in blk) {
      addNumField('Yarıçap', blk.r, 16, 60, 2, (v) => {
        blk.r = Math.max(16, Math.min(60, Math.round(v || 28)));
      });
    }
    if ('angle' in blk || blk.type === 'steel' || blk.type === 'ice') {
      const deg = Math.round(((blk.angle || 0) * 180) / Math.PI);
      addNumField('Açı (Derece)', deg, -180, 180, 5, (v) => {
        blk.angle = ((Number(v) || 0) * Math.PI) / 180;
      });
    }
    if (blk.type === 'ice') {
      addNumField('Buz Dayanıklılığı (HP)', blk.hp || 2, 1, 4, 1, (v) => {
        blk.hp = Math.max(1, Math.min(4, Math.round(v || 2)));
      });
    }
    if (blk.type === 'bumper') {
      addNumField('Fırlatma Gücü', blk.power || 17, 8, 30, 1, (v) => {
        blk.power = Math.max(8, Math.min(30, Math.round(v || 17)));
      });
    }

    const delBlkBtn = document.createElement('button');
    delBlkBtn.type = 'button';
    delBlkBtn.className = 'btn-danger-outline admin-btn-sm';
    delBlkBtn.textContent = 'Engeli Sil';
    delBlkBtn.addEventListener('click', () => {
      lvl.blocks.splice(index, 1);
      this.selectedItem = null;
      this._renderEditorSidebar();
      this._drawEditorCanvas();
    });
    selEl.appendChild(delBlkBtn);
  }

  // =========================================================================
  // 6. LIVE PLAY-TEST INSIDE EDITOR
  // =========================================================================
  _startEditorPlayTest() {
    if (!this.editorLevel) return;
    const canvas = document.getElementById('admin-editor-canvas');
    const testBtn = document.getElementById('btn-editor-test');
    const statusPill = document.getElementById('admin-editor-test-hud');
    if (!canvas) return;

    this.isTesting = true;
    if (testBtn) testBtn.textContent = 'Düzenlemeye Dön';
    if (statusPill) {
      statusPill.classList.remove('hidden');
      statusPill.textContent = `CANLI TEST · Kesik: ${this.editorLevel.blades}`;
    }

    this.testParticles.clear();
    this.testVfx.clear();
    this.testRenderer = new Renderer(canvas, this.testParticles, this.testVfx);
    const applyTestViewport = () => {
      if (canvas.width !== ARENA_WIDTH || canvas.height !== ARENA_HEIGHT) {
        canvas.width = ARENA_WIDTH;
        canvas.height = ARENA_HEIGHT;
      }
      this.testRenderer.dpr = 1;
      this.testRenderer.viewWidth = ARENA_WIDTH;
      this.testRenderer.viewHeight = ARENA_HEIGHT;
      this.testRenderer.scale = 1;
      this.testRenderer.offsetX = 0;
      this.testRenderer.offsetY = 0;
      this.testRenderer.viewX = 0;
      this.testRenderer.viewY = 0;
    };
    applyTestViewport();

    this.testPhysics = new PhysicsEngine({
      onSliceSuccess: () => {
        if (statusPill && this.testPhysics) {
          statusPill.textContent = `CANLI TEST · Kesik: ${this.testPhysics.bladesLeft} · Puan: ${this.testPhysics.score}`;
        }
      },
      onCrystalShatter: ({ x, y, color, points }) => {
        const col = CRYSTAL_COLORS[color] || CRYSTAL_COLORS.amber;
        this.testParticles.spawnBurst(x, y, col.particle, 18, 1);
        this.testParticles.spawnPopup(x, y - 10, `+${points}`, col.particle, '');
        if (statusPill && this.testPhysics) {
          statusPill.textContent = `CANLI TEST · Kesik: ${this.testPhysics.bladesLeft} · Puan: ${this.testPhysics.score}`;
        }
      },
      onVictory: (summary) => {
        if (statusPill) {
          statusPill.textContent = `TEST BAŞARILI! (${summary.stars}★ · ${summary.score} Puan)`;
        }
      },
      onDefeat: () => {
        if (statusPill) {
          statusPill.textContent = 'TEST BİTTİ · Kesik yetmedi, Düzenlemeye Dön veya tekrar dene.';
        }
      },
    });
    this.testPhysics.loadLevel(structuredClone(this.editorLevel));

    let last = performance.now();
    const tick = (now) => {
      if (!this.isTesting || !this.testPhysics) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const simDt = dt * this.liveClient.getGameSpeed();
      this.testPhysics.step(simDt * 1000);
      this.testParticles.update(simDt);
      this.testVfx.update(simDt, this.testPhysics);
      this.testRenderer.update(simDt);

      applyTestViewport();
      this.testRenderer.render(this.testPhysics, this.testDrag);

      this.testRafId = requestAnimationFrame(tick);
    };
    this.testRafId = requestAnimationFrame(tick);
  }

  _stopEditorPlayTest() {
    if (!this.isTesting) return;
    this.isTesting = false;
    if (this.testRafId) {
      cancelAnimationFrame(this.testRafId);
      this.testRafId = null;
    }
    this.testDrag.active = false;
    this.testDrag.pointerId = null;
    this.testDrag.ribbon = [];
    this.testRenderer?.clear?.();
    this.testRenderer = null;
    this.testPhysics = null;
    const testBtn = document.getElementById('btn-editor-test');
    const statusPill = document.getElementById('admin-editor-test-hud');
    if (testBtn) testBtn.textContent = 'Canlı Test Et';
    if (statusPill) statusPill.classList.add('hidden');
    this._drawEditorCanvas();
  }
}
