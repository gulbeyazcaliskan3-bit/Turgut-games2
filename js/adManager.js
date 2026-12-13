/**
 * PRISMA SLICE — Google Play AdMob Rewarded Ad Bridge & Mock Overlay
 * Supports native Android Webview (window.AndroidBridge / window.admob)
 * and provides a responsive in-game rewarded ad modal for Web & PWA.
 */

import { t } from './i18n.js';

export class AdManager {
  constructor(app) {
    this.app = app;
    this.cooldownSec = 30; // 30s cooldown between ad requests
    this.lastAdTime = 0;
    this.isShowing = false;
    this._countdownTimer = null;
    this._pendingFailure = null;
    this._initModalEvents();
  }

  _getEffectiveCooldownSec() {
    if (this.app?.liveClient?.getAdCooldownSec) {
      return this.app.liveClient.getAdCooldownSec();
    }
    return this.cooldownSec;
  }

  canShowRewardedAd() {
    const elapsed = (Date.now() - this.lastAdTime) / 1000;
    return elapsed >= this._getEffectiveCooldownSec() && !this.isShowing;
  }

  getRemainingCooldownSec() {
    const elapsed = (Date.now() - this.lastAdTime) / 1000;
    return Math.max(0, Math.ceil(this._getEffectiveCooldownSec() - elapsed));
  }

  _initModalEvents() {
    if (typeof document === 'undefined') return;
    const closeBtn = document.getElementById('btn-ad-modal-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        this._dismissAdModal(false);
      });
    }
  }

  /**
   * Request and show a rewarded ad.
   * @param {Object} opts
   * @param {'free_dust' | 'revive_blade'} opts.placement
   * @param {number} opts.amount
   * @param {Function} opts.onSuccess
   * @param {Function} [opts.onFailure]
   */
  showRewardedAd({ placement, amount = 50, onSuccess, onFailure }) {
    if (!this.canShowRewardedAd()) {
      const wait = this.getRemainingCooldownSec();
      this.app?._showAchievementToast?.({
        kicker: t('ad_cooldown_kicker'),
        title: t('ad_cooldown_wait').replace('{sec}', String(wait)),
      });
      if (onFailure) onFailure('cooldown');
      return;
    }

    this.isShowing = true;
    this.lastAdTime = Date.now();
    this._pendingFailure = onFailure || null;

    // 1. Native Android WebView Bridge Hook (if packaged into APK with Capacitor / TWA / Cordova)
    if (typeof window !== 'undefined' && window.AndroidBridge && typeof window.AndroidBridge.showRewardedAd === 'function') {
      try {
        window.__onAndroidRewardSuccess = () => {
          this.isShowing = false;
          this._pendingFailure = null;
          if (onSuccess) onSuccess();
        };
        window.__onAndroidRewardFailed = (err) => {
          this.isShowing = false;
          this._pendingFailure = null;
          if (onFailure) onFailure(err);
        };
        window.AndroidBridge.showRewardedAd(placement, amount);
        return;
      } catch (e) {
        console.warn('[AdManager] AndroidBridge error, falling back to simulated modal:', e);
      }
    }

    // 2. Web / PWA / Browser Simulated AdMob Experience
    this._showSimulatedAd({ placement, amount, onSuccess, onFailure });
  }

  _showSimulatedAd({ placement, amount, onSuccess }) {
    if (typeof document === 'undefined') {
      this.isShowing = false;
      this._pendingFailure = null;
      if (onSuccess) onSuccess();
      return;
    }
    const modal = document.getElementById('modal-ad-rewarded');
    const timerEl = document.getElementById('ad-countdown-seconds');
    const fillEl = document.getElementById('ad-progress-fill');
    const rewardDesc = document.getElementById('ad-reward-description');
    const closeBtn = document.getElementById('btn-ad-modal-close');

    if (!modal) {
      this.isShowing = false;
      this._pendingFailure = null;
      if (onSuccess) onSuccess();
      return;
    }

    const durationSec = 5; // Fast 5s video simulation for seamless UX
    let timeLeft = durationSec;

    if (rewardDesc) {
      const tpl = placement === 'revive_blade' ? t('ad_desc_revive') : t('ad_desc_dust');
      rewardDesc.textContent = tpl.replace('{amount}', String(amount));
    }

    if (closeBtn) {
      closeBtn.classList.add('hidden');
    }

    if (timerEl) timerEl.textContent = String(timeLeft);
    if (fillEl) fillEl.style.width = '0%';

    this.app._showModal('modal-ad-rewarded');

    const startTime = performance.now();
    clearInterval(this._countdownTimer);

    this._countdownTimer = setInterval(() => {
      const elapsed = (performance.now() - startTime) / 1000;
      timeLeft = Math.max(0, Math.ceil(durationSec - elapsed));
      const pct = Math.min(100, Math.round((elapsed / durationSec) * 100));

      if (timerEl) timerEl.textContent = String(timeLeft);
      if (fillEl) fillEl.style.width = `${pct}%`;

      if (elapsed >= durationSec) {
        clearInterval(this._countdownTimer);
        this._countdownTimer = null;
        this.isShowing = false;
        this._pendingFailure = null;
        this.app._hideAllModals();

        if (this.app?.audio?.playVictory) {
          this.app.audio.playVictory();
        }

        if (onSuccess) onSuccess();
      }
    }, 100);
  }

  _dismissAdModal(wasCompleted) {
    clearInterval(this._countdownTimer);
    this._countdownTimer = null;
    this.isShowing = false;
    const failureCb = !wasCompleted ? this._pendingFailure : null;
    this._pendingFailure = null;
    this.app?._hideAllModals?.();
    if (failureCb) failureCb('cancelled');
  }
}
