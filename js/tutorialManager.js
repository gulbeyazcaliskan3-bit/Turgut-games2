/**
 * PRISMA SLICE — Contextual Tutorial Hint Manager
 * @module tutorialManager
 */

import { t } from './i18n.js';

export class TutorialManager {
  constructor(bannerEl, badgeEl, textEl) {
    this.bannerEl = bannerEl;
    this.badgeEl = badgeEl;
    this.textEl = textEl;
    this.hideTimer = null;
  }

  showForLevel(level) {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (!level || !level.tutorialKey) {
      this.hide();
      return;
    }
    this.badgeEl.textContent = t('tutorial_badge');
    this.textEl.textContent = t(level.tutorialKey);
    this.bannerEl.classList.remove('hidden');

    this.hideTimer = setTimeout(() => {
      this.hide();
    }, 9500);
  }

  hide() {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.bannerEl) {
      this.bannerEl.classList.add('hidden');
    }
  }
}
