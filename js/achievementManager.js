/**
 * PRISMA SLICE — Achievement Manager & Toast Queue
 * @module achievementManager
 */

import { TOTAL_LEVELS } from './config.js';
import { getLanguage, t } from './i18n.js';

export const ACHIEVEMENTS = [
  {
    id: 'first_cut',
    titleTr: 'İlk Kırılma',
    titleEn: 'First Fracture',
    descTr: 'İlk kristalini ikiye böl.',
    descEn: 'Slice your first crystal prism.',
    check: (s) => s.stats.totalSlices >= 1,
  },
  {
    id: 'glass_smith',
    titleTr: 'Cam Ustası',
    titleEn: 'Glass Artisan',
    descTr: 'Toplam 50 kesik gerçekleştir.',
    descEn: 'Perform 50 total slices.',
    check: (s) => s.stats.totalSlices >= 50,
  },
  {
    id: 'shatter_30',
    titleTr: 'Rezonans Kırıcı',
    titleEn: 'Resonance Breaker',
    descTr: '30 kristal parçası patlat.',
    descEn: 'Shatter 30 crystal shards.',
    check: (s) => s.stats.crystalsShattered >= 30,
  },
  {
    id: 'shatter_150',
    titleTr: 'Prizma Fırtınası',
    titleEn: 'Prism Tempest',
    descTr: '150 kristal parçası patlat.',
    descEn: 'Shatter 150 crystal shards.',
    check: (s) => s.stats.crystalsShattered >= 150,
  },
  {
    id: 'combo_3',
    titleTr: 'Harmonik Üçlü',
    titleEn: 'Harmonic Triad',
    descTr: 'Bir bölümde x3 komboya ulaş.',
    descEn: 'Reach a x3 combo in a chamber.',
    check: (s) => s.stats.highestCombo >= 3,
  },
  {
    id: 'combo_6',
    titleTr: 'Senfoni Şefi',
    titleEn: 'Symphony Conductor',
    descTr: 'Bir bölümde x6 komboya ulaş.',
    descEn: 'Reach a x6 combo in a chamber.',
    check: (s) => s.stats.highestCombo >= 6,
  },
  {
    id: 'frost_breaker',
    titleTr: 'Buzkıran',
    titleEn: 'Icebreaker',
    descTr: '10 adet buz bloğu parçala.',
    descEn: 'Shatter 10 frosted ice blocks.',
    check: (s) => s.stats.iceBroken >= 10,
  },
  {
    id: 'warp_traveler',
    titleTr: 'Boyut Gezgini',
    titleEn: 'Aperture Traveler',
    descTr: 'Boyut kapılarından 10 kez kristal geçir.',
    descEn: 'Warp crystals through portals 10 times.',
    check: (s) => s.stats.portalWarps >= 10,
  },
  {
    id: 'chapter_1_clear',
    titleTr: 'Çırak Mimar',
    titleEn: 'Apprentice Architect',
    descTr: 'İlk 5 bölümü tamamla.',
    descEn: 'Complete the first 5 chambers.',
    check: (s) => [1, 2, 3, 4, 5].every((id) => s.levels[id]?.completed),
  },
  {
    id: 'chapter_3_clear',
    titleTr: 'Kinetik Mühendis',
    titleEn: 'Kinetic Engineer',
    descTr: '15. bölümü tamamla.',
    descEn: 'Complete Chamber 15.',
    check: (s) => Boolean(s.levels[15]?.completed),
  },
  {
    id: 'all_25_clear',
    titleTr: 'Turgut Büyük Ustası',
    titleEn: 'Turgut Grandmaster',
    descTr: '25 bölümün tamamını bitir.',
    descEn: 'Complete all 25 chambers.',
    check: (s) => {
      for (let i = 1; i <= 25; i++) {
        if (!s.levels[i]?.completed) return false;
      }
      return true;
    },
  },
  {
    id: 'star_collector',
    titleTr: 'Yıldız Koleksiyoncusu',
    titleEn: 'Star Collector',
    descTr: 'Toplam 30 yıldız topla.',
    descEn: 'Earn 30 total stars.',
    check: (s) => Object.values(s.levels).reduce((acc, l) => acc + (l.stars || 0), 0) >= 30,
  },
  {
    id: 'workshop_buyer',
    titleTr: 'Atölye Hamisi',
    titleEn: 'Workshop Patron',
    descTr: 'Atölyeden yeni bir iz veya cam dokusu aç.',
    descEn: 'Unlock a new blade trail or glass finish in the Workshop.',
    check: (s) => s.workshop.unlockedTrails.length > 1 || s.workshop.unlockedFinishes.length > 1,
  },
  {
    id: 'tactician',
    titleTr: 'Taktik Dehası',
    titleEn: 'Tactical Mind',
    descTr: 'Güçlendirmeleri 5 kez kullan.',
    descEn: 'Activate power-ups 5 times.',
    check: (s) => s.stats.powerupsUsed >= 5,
  },
  {
    id: 'combo_10',
    titleTr: 'Prizma Şelalesi',
    titleEn: 'Prism Cascade',
    descTr: 'Bir bölümde x10 komboya ulaş.',
    descEn: 'Reach a x10 combo in a chamber.',
    check: (s) => s.stats.highestCombo >= 10,
  },
  {
    id: 'one_slice_master',
    titleTr: 'Tek Kesik Ustası',
    titleEn: 'One-Slice Virtuoso',
    descTr: '3 farklı bölümü tek kesikle tamamla.',
    descEn: 'Clear 3 chambers using only a single blade.',
    check: (s) => (s.stats.oneSliceClears || 0) >= 3,
  },
  {
    id: 'all_30_clear',
    titleTr: 'Zirve Hükümdarı',
    titleEn: 'Apex Sovereign',
    descTr: '30 bölümün tamamını bitir.',
    descEn: 'Complete all 30 chambers.',
    check: (s) => {
      for (let i = 1; i <= TOTAL_LEVELS; i++) {
        if (!s.levels[i]?.completed) return false;
      }
      return true;
    },
  },
];

export class AchievementManager {
  constructor(saveManager, onUnlockToast) {
    this.saveManager = saveManager;
    this.onUnlockToast = onUnlockToast;
  }

  evaluate() {
    const data = this.saveManager.data;
    const newlyUnlocked = [];
    for (const ach of ACHIEVEMENTS) {
      if (data.achievements.includes(ach.id)) continue;
      if (ach.check(data)) {
        data.achievements.push(ach.id);
        newlyUnlocked.push(ach);
      }
    }
    if (newlyUnlocked.length > 0) {
      this.saveManager.save();
      for (const ach of newlyUnlocked) {
        if (this.onUnlockToast) {
          const lang = getLanguage();
          this.onUnlockToast({
            kicker: t('ach_unlocked_kicker'),
            title: lang === 'en' ? ach.titleEn : ach.titleTr,
          });
        }
      }
    }
    return newlyUnlocked;
  }
}
